import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { dayOffset, today, type Observation, type Platform, type Content } from '../shared/model.ts';
import { addObservations, transaction } from './store.ts';
import type { SecretStore } from './secrets.ts';

export const supportedProviders = ['YouTube','Instagram','TikTok','Facebook'] as const;
export type Provider = typeof supportedProviders[number];
export interface AppCredentials { clientId: string; clientSecret: string; redirect?: string; graphVersion?: string; monetary?: boolean; demographics?: boolean }
interface Token { access_token: string; refresh_token?: string; expires_in?: number; expiresAt?: number }
interface Attempt { provider: Provider; accountId: string; assetId?: string; verifier: string; redirect: string; expires: number; claimed?: boolean }
interface Asset { id: string; label: string; accessToken?: string }
type Post = Omit<Content,'id'> & {externalId:string};
interface SyncData {
  observations: Observation[]; posts: Post[]; quota?: string;
  audience?: Array<{age:string; gender:string; percentage:number}>;
}
const catalog = {
  YouTube: { authorize:'https://accounts.google.com/o/oauth2/v2/auth', token:'https://oauth2.googleapis.com/token' },
  TikTok: { authorize:'https://www.tiktok.com/v2/auth/authorize/', token:'https://open.tiktokapis.com/v2/oauth/token/' },
  Facebook: { authorize:'https://www.facebook.com', token:'https://graph.facebook.com' },
  Instagram: { authorize:'https://www.facebook.com', token:'https://graph.facebook.com' },
};

export class ProviderError extends Error {
  code: number;
  retryAt?: number;
  constructor(code: number, message: string, retryAt?: number) { super(message); this.code = code; this.retryAt = retryAt; }
}

const redirectPath = (platform: Provider) => '/api/oauth/callback/' + platform;
const graph = (config: AppCredentials) => 'https://graph.facebook.com/' + (config.graphVersion || 'v24.0');
const isMeta = (platform: Provider) => platform === 'Instagram' || platform === 'Facebook';

function endpoint(base: string, params: Record<string,string> = {}) {
  const url = new URL(base);
  for (const [key,value] of Object.entries(params)) url.searchParams.set(key,value);
  return url;
}

function assetSelection(assets: Asset[], id?: string) {
  const asset = id ? assets.find(asset => asset.id === id) : assets.length === 1 ? assets[0] : undefined;
  if (!asset) throw new ProviderError(400, assets.length > 1 ? 'Enter the official account or page ID when connecting multiple eligible accounts'
    : 'No eligible account found for this authorization');
  return asset;
}

async function request<T>(url: URL | string, init?: RequestInit): Promise<{body: T; response: Response}> {
  let response: Response;
  try { response = await fetch(url,{ ...init, signal: AbortSignal.timeout(20000), redirect: 'error' }); }
  catch { throw new ProviderError(503,'Provider unreachable'); }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || body.error && body.error.code !== 'ok') {
    const limited = response.status === 429 || body?.error?.code === 'rate_limit_exceeded'
      || body?.error?.errors?.some?.((error: {reason?:string}) => ['quotaExceeded','rateLimitExceeded'].includes(error.reason ?? ''));
    const retry = response.headers.get('retry-after');
    const wait = retry && /^\d+$/.test(retry) ? Date.now() + Number(retry)*1000 : Date.parse(retry ?? '');
    throw new ProviderError(limited ? 429 : response.status >= 400 ? response.status : 400,
      limited ? 'Provider rate limit reached' : 'Provider rejected the request (' + response.status + ')',
      limited ? Math.max(Date.now()+60_000,Number.isFinite(wait) ? wait : 0) : undefined);
  }
  return {body, response};
}

function bearer(access: string): RequestInit { return {headers:{Authorization:'Bearer ' + access}}; }

function addMetric(result: SyncData, accountId: string, day: string, metric: Observation['metric'], input: unknown, currency = '') {
  if (typeof input !== 'number' && (typeof input !== 'string' || !input.trim())) return;
  const value = Number(input);
  if (Number.isFinite(value) && value >= 0) result.observations.push({accountId,day,metric,value,currency,status:'observed',source:'api'});
}

async function selectAsset(provider: Provider, config: AppCredentials, token: Token, assetId?: string): Promise<Asset> {
  const auth = bearer(token.access_token);
  if (provider === 'YouTube') {
    const {body} = await request<{items?: Array<{id:string;snippet:{title:string}}> }>(
      endpoint('https://www.googleapis.com/youtube/v3/channels',{part:'snippet',mine:'true',maxResults:'50'}),auth);
    return assetSelection((body.items ?? []).map(item => ({id:item.id,label:item.snippet.title})),assetId);
  }
  if (provider === 'TikTok') {
    const {body} = await request<{data:{user:{open_id:string;display_name:string}}}>(
      endpoint('https://open.tiktokapis.com/v2/user/info/',{fields:'open_id,display_name'}),auth);
    if (!body.data?.user?.open_id) throw new ProviderError(400,'TikTok returned no account');
    return assetSelection([{id:body.data.user.open_id,label:body.data.user.display_name}],assetId);
  }
  type Page = {id:string;name:string;access_token?:string;instagram_business_account?:{id:string;username?:string}};
  const fields = provider === 'Instagram' ? 'id,name,access_token,instagram_business_account{id,username}' : 'id,name,access_token';
  const pages: Page[] = [];
  let after = '';
  for (let page=0; page<5; page++) {
    const {body} = await request<{data:Page[];paging?:{next?:string;cursors?:{after?:string}}}>(
      endpoint(graph(config) + '/me/accounts',{fields,limit:'100',...(after ? {after} : {})}),auth);
    pages.push(...body.data);
    after = body.paging?.next ? body.paging.cursors?.after ?? '' : '';
    if (!after) break;
  }
  return assetSelection(pages.flatMap(page => {
    if (!page.access_token) return [];
    if (provider === 'Facebook') return [{id:page.id,label:page.name,accessToken:page.access_token}];
    const account = page.instagram_business_account;
    return account ? [{id:account.id,label:account.username ?? page.name,accessToken:page.access_token}] : [];
  }),assetId);
}

async function youtube(accountId: string, asset: Asset, token: Token, start: string, end: string, config: AppCredentials, historical: boolean): Promise<SyncData> {
  const data: SyncData = {observations:[],posts:[]};
  const auth = bearer(token.access_token);
  const known = {views:'views',likes:'likes',comments:'comments',shares:'shares',estimatedMinutesWatched:'watchMinutes',
    averageViewPercentage:'retention',estimatedRevenue:'revenue',subscribersGained:'subscribersGained'} as const;
  type Response = {columnHeaders?: Array<{name: keyof typeof known | 'day'}>; rows?: Array<Array<number|string>>};
  const query = async (keys: string, currency = '') => {
    const {body} = await request<Response>(endpoint('https://youtubeanalytics.googleapis.com/v2/reports',{
      ids:'channel==' + asset.id, startDate:start, endDate:end, dimensions:'day', metrics:keys, sort:'day', ...(currency ? {currency} : {}),
    }),auth);
    const days = new Set<string>();
    for (const row of body.rows ?? []) {
      const day = String(row[0]);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      days.add(day);
      body.columnHeaders?.forEach(({name}, index) => {
        if (name !== 'day' && known[name]) addMetric(data,accountId,day,known[name],row[index],currency);
      });
    }
    for (let day=start; day<=end; day=dayOffset(day,1)) {
      if (days.has(day)) continue;
      for (const key of keys.split(',') as Array<keyof typeof known>) {
        data.observations.push({accountId,day,metric:known[key],value:null,status:day >= dayOffset(today(),-3) ? 'pending' : 'missing',currency,source:'api'});
      }
    }
  };
  await query('views,likes,comments,shares,estimatedMinutesWatched,averageViewPercentage,subscribersGained');
  if (config.monetary) await query('estimatedRevenue','EUR');
  if (config.demographics) {
    try {
      const {body} = await request<Response>(endpoint('https://youtubeanalytics.googleapis.com/v2/reports',{
        ids:'channel==' + asset.id, startDate:start, endDate:end, dimensions:'ageGroup,gender', metrics:'viewerPercentage',
      }),auth);
      data.audience = (body.rows ?? []).flatMap(([age,gender,percentage]) => typeof age === 'string' && typeof gender === 'string'
        && typeof percentage === 'number' && percentage >= 0 && percentage <= 100 ? [{age,gender,percentage}] : []);
    } catch (error) {
      if (!(error instanceof ProviderError) || ![400,403].includes(error.code)) throw error;
    }
  }
  if (historical) return data;

  const channel = await request<{items?:Array<{statistics?:{subscriberCount?:string;hiddenSubscriberCount?:boolean};
      contentDetails?:{relatedPlaylists?:{uploads?:string}}}>}>(endpoint('https://www.googleapis.com/youtube/v3/channels',{
    id:asset.id,part:'statistics,contentDetails',
  }),auth);
  const item = channel.body.items?.[0];
  if (!item?.statistics?.hiddenSubscriberCount) addMetric(data,accountId,today(),'followers',item?.statistics?.subscriberCount);
  const uploads = item?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) return data;
  const {body} = await request<{items?:Array<{contentDetails:{videoId:string}}> }>(
    endpoint('https://www.googleapis.com/youtube/v3/playlistItems',{playlistId:uploads,part:'contentDetails',maxResults:'50'}),auth);
  const ids = (body.items ?? []).map(item => item.contentDetails.videoId);
  if (!ids.length) return data;
  const {body:videos} = await request<{items?:Array<{id:string;snippet:{title:string;publishedAt:string};statistics?:Record<string,string>}>}>(
    endpoint('https://www.googleapis.com/youtube/v3/videos',{id:ids.join(','),part:'snippet,statistics'}),auth);
  for (const video of videos.items ?? []) data.posts.push({accountId,externalId:video.id,title:video.snippet.title,kind:'Video',published:video.snippet.publishedAt,
    url:'https://www.youtube.com/watch?v=' + encodeURIComponent(video.id),views:metricNumber(video.statistics?.viewCount),
    likes:metricNumber(video.statistics?.likeCount),comments:metricNumber(video.statistics?.commentCount),shares:null});
  return data;
}

function metricNumber(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

async function tiktok(accountId: string, token: Token): Promise<SyncData> {
  const data: SyncData = {observations:[],posts:[]};
  type Video = { id:string; title?:string; create_time:number; share_url?:string; view_count?:number; like_count?:number; comment_count?:number; share_count?:number };
  let cursor: number | undefined;
  for (let page=0; page<3; page++) {
    const {body} = await request<{data:{videos?:Video[];cursor?:number;has_more?:boolean}}>(
      endpoint('https://open.tiktokapis.com/v2/video/list/',{fields:'id,title,create_time,share_url,view_count,like_count,comment_count,share_count'}),
      {method:'POST',headers:{Authorization:'Bearer ' + token.access_token,'Content-Type':'application/json'},
        body:JSON.stringify({max_count:20,...(cursor === undefined ? {} : {cursor})})});
    for (const video of body.data?.videos ?? []) data.posts.push({accountId,externalId:video.id,title:video.title || 'TikTok ' + video.id,kind:'Video',
      published:new Date(video.create_time*1000).toISOString(),url:video.share_url ?? '',
      views:metricNumber(video.view_count),likes:metricNumber(video.like_count),comments:metricNumber(video.comment_count),shares:metricNumber(video.share_count)});
    cursor = body.data?.cursor;
    if (!body.data?.has_more || cursor === undefined) break;
  }
  return data;
}

async function meta(provider: 'Instagram' | 'Facebook', config: AppCredentials, accountId: string, asset: Asset, token: Token, start: string, end: string, historical: boolean): Promise<SyncData> {
  const data: SyncData = {observations:[],posts:[]};
  const base = graph(config) + '/' + encodeURIComponent(asset.id);
  const auth = bearer(asset.accessToken ?? token.access_token);
  if (provider === 'Instagram') {
    const {body,response} = await request<{followers_count?:number}>(
      endpoint(base,{fields:'followers_count'}),auth);
    data.quota = response.headers.get('x-app-usage')?.slice(0,300) ?? undefined;
    if (!historical) addMetric(data,accountId,today(),'followers',body.followers_count);
    const {body:insights} = await request<{data?:Array<{values?:Array<{value?:number;end_time:string}>}>}>(
      endpoint(base + '/insights',{metric:'reach',period:'day',since:start,until:dayOffset(end,1)}),auth);
    for (const item of insights.data ?? []) for (const point of item.values ?? []) {
      const day = dayOffset(point.end_time.slice(0,10),-1);
      addMetric(data,accountId,day,'reach',point.value);
    }
    if (historical) return data;
    const {body:media} = await request<{data?:Array<{id:string;caption?:string;media_product_type?:string;media_type?:string;
      timestamp:string;permalink?:string;like_count?:number;comments_count?:number}>}>(
      endpoint(base + '/media',{fields:'id,caption,media_type,media_product_type,timestamp,permalink,like_count,comments_count',limit:'50'}),auth);
    for (const item of media.data ?? []) data.posts.push({accountId,externalId:item.id,title:item.caption?.slice(0,200) || 'Instagram ' + item.id,
      kind:item.media_product_type === 'REELS' ? 'Reel' : item.media_type ?? 'Post',published:item.timestamp,
      url:item.permalink || 'https://www.instagram.com/',views:null,likes:metricNumber(item.like_count),
      comments:metricNumber(item.comments_count),shares:null});
    return data;
  }
  const {body,response} = await request<{followers_count?:number}>(endpoint(base,{fields:'followers_count'}),auth);
  data.quota = response.headers.get('x-page-usage')?.slice(0,300) ?? response.headers.get('x-app-usage')?.slice(0,300) ?? undefined;
  if (historical) return data;
  addMetric(data,accountId,today(),'followers',body.followers_count);
  const {body:posts} = await request<{data?:Array<{id:string;message?:string;created_time:string;permalink_url?:string;
    likes?:{summary?:{total_count?:number}};comments?:{summary?:{total_count?:number}};shares?:{count?:number}}>}>(
    endpoint(base + '/posts',{fields:'id,message,created_time,permalink_url,likes.limit(0).summary(true),comments.limit(0).summary(true),shares',limit:'50'}),auth);
  for (const item of posts.data ?? []) data.posts.push({accountId,externalId:item.id,title:item.message?.slice(0,200) || 'Facebook ' + item.id,
    kind:'Post',published:item.created_time,url:item.permalink_url || 'https://www.facebook.com/' + item.id,
    views:null,likes:metricNumber(item.likes?.summary?.total_count),comments:metricNumber(item.comments?.summary?.total_count),shares:metricNumber(item.shares?.count)});
  return data;
}

function csrfState() { return randomBytes(32).toString('base64url'); }

export class Connectors {
  #db: DatabaseSync;
  #secrets: SecretStore;
  #attempts = new Map<string,Attempt>();
  #running = new Set<string>();
  #port: number;

  constructor(db: DatabaseSync, secrets: SecretStore, port: number) {
    this.#db = db;
    this.#secrets = secrets;
    this.#port = port;
  }

  configured(provider: Provider) { return !!this.#secrets.get<AppCredentials>('provider:' + provider); }
  configure(provider: Provider, config: AppCredentials) { this.#secrets.put('provider:' + provider,config); }
  isSyncing(accountId: string) { return this.#running.has(accountId); }

  start(provider: Provider, accountId: string, assetId?: string) {
    if (this.isSyncing(accountId)) throw new ProviderError(409,'Wait until the current sync finishes');
    const config = this.#config(provider);
    const redirect = config.redirect || 'http://127.0.0.1:' + this.#port + redirectPath(provider);
    const destination = new URL(redirect);
    const local = ['127.0.0.1','localhost','[::1]'].includes(destination.hostname);
    if (!local || !['http:','https:'].includes(destination.protocol) || destination.pathname !== redirectPath(provider)
      || destination.search || destination.hash || destination.username || destination.password) {
      throw new ProviderError(400,'Use a registered local callback for this provider');
    }
    for (const [key,attempt] of this.#attempts) {
      if (attempt.expires <= Date.now() || attempt.accountId === accountId) this.#attempts.delete(key);
    }
    if (this.#attempts.size >= 100) throw new ProviderError(429,'Too many pending authorizations');
    const state = csrfState(), verifier = csrfState();
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    this.#attempts.set(state,{provider,accountId,assetId,verifier,redirect,expires:Date.now()+600000});
    const options = {redirect_uri:redirect,response_type:'code',state};
    if (provider === 'YouTube') return endpoint(catalog.YouTube.authorize,{...options,client_id:config.clientId,
      scope:'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly'
      + (config.monetary ? ' https://www.googleapis.com/auth/yt-analytics-monetary.readonly' : ''),
      access_type:'offline',prompt:'select_account consent',code_challenge:challenge,code_challenge_method:'S256'}).href;
    if (provider === 'TikTok') return endpoint(catalog.TikTok.authorize,{...options,client_key:config.clientId,
      scope:'user.info.basic,video.list',code_challenge:createHash('sha256').update(verifier).digest('hex'),code_challenge_method:'S256'}).href;
    return endpoint(catalog[provider].authorize + '/' + (config.graphVersion || 'v24.0') + '/dialog/oauth',{
      ...options,client_id:config.clientId,scope: provider === 'Instagram'
        ? 'pages_show_list,pages_read_engagement,instagram_basic,instagram_manage_insights'
        : 'pages_show_list,pages_read_engagement,read_insights',
    }).href;
  }

  async finish(provider: Provider, state: string, code: string) {
    const attempt = this.#attempts.get(state);
    if (!attempt || attempt.claimed || attempt.provider !== provider || attempt.expires <= Date.now()) {
      throw new ProviderError(400,'Authorization attempt expired or invalid');
    }
    attempt.claimed = true;
    try {
      const config = this.#config(provider);
      const token = await this.#token(provider,config,
        {grant_type:'authorization_code',code,redirect_uri:attempt.redirect,...(!isMeta(provider) ? {code_verifier:attempt.verifier} : {})});
      const asset = await selectAsset(provider,config,token,attempt.assetId);
      if (!this.#attempts.has(state)) throw new ProviderError(409,'Authorization was cancelled');
      if (this.isSyncing(attempt.accountId)) throw new ProviderError(409,'Wait until the current sync finishes');
      const account = this.#db.prepare(`SELECT a.id,a.externalId FROM accounts a JOIN customers c ON c.id=a.customerId
        WHERE a.id=? AND c.workspace='local' AND a.platform=?`).get(attempt.accountId,provider);
      if (!account) throw new ProviderError(404,'Account removed');
      if (account.externalId && account.externalId !== asset.id) {
        throw new ProviderError(409,'This profile is linked to a different channel. Create a separate platform account to keep its history distinct.');
      }
      transaction(this.#db, () => {
        this.#secrets.put('account:' + attempt.accountId,{token,asset});
        this.#db.prepare("UPDATE accounts SET externalId=?,connectionLabel=?,connectionStatus='connected',connectionError=NULL WHERE id=?")
          .run(asset.id,asset.label,attempt.accountId);
      });
    } finally { this.#attempts.delete(state); }
  }

  disconnect(accountId: string) {
    if (this.isSyncing(accountId)) throw new ProviderError(409,'Wait until the current sync finishes');
    for (const [key,attempt] of this.#attempts) if (attempt.accountId === accountId) this.#attempts.delete(key);
    transaction(this.#db, () => {
      this.#secrets.remove('account:' + accountId);
      this.#db.prepare('UPDATE accounts SET connectionStatus=NULL,connectionError=NULL,quota=NULL WHERE id=?').run(accountId);
    });
  }

  #config(provider: Provider) {
    const config = this.#secrets.get<AppCredentials>('provider:' + provider);
    if (!config) throw new ProviderError(400,'Register the provider app first');
    return config;
  }

  async #token(provider: Provider, config: AppCredentials, options: Record<string,string>) {
    const data = new URLSearchParams({...options,[provider === 'TikTok' ? 'client_key' : 'client_id']:config.clientId,
      client_secret:config.clientSecret});
    const url = isMeta(provider) ? graph(config) + '/oauth/access_token' : catalog[provider].token;
    const {body} = isMeta(provider) ? await request<Token>(endpoint(url,Object.fromEntries(data)))
      : await request<Token>(url,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:data});
    if (!body.access_token) throw new ProviderError(400,'Authorization did not return an access token');
    if (isMeta(provider) && options.grant_type === 'authorization_code') {
      const long = await request<Token>(endpoint(url,{grant_type:'fb_exchange_token',client_id:config.clientId,
        client_secret:config.clientSecret,fb_exchange_token:body.access_token}));
      return {...long.body,expiresAt:long.body.expires_in ? Date.now()+long.body.expires_in*1000 : undefined};
    }
    return {...body,expiresAt:body.expires_in ? Date.now()+body.expires_in*1000 : undefined};
  }

  async sync(accountId: string, platform: Platform, start = dayOffset(today(),-30), end = dayOffset(today(),-1), historical = false) {
    if (this.#running.has(accountId)) throw new ProviderError(409,'A sync is already running');
    if (!(supportedProviders as readonly string[]).includes(platform)) throw new ProviderError(400,'No official connector configured');
    const provider = platform as Provider;
    const config = this.#config(provider);
    const cooldown = this.#db.prepare("SELECT payload FROM preferences WHERE workspace='local' AND name=?").get('cooldown:' + provider);
    if (Number(cooldown?.payload) > Date.now()) {
      throw new ProviderError(429,'Provider rate limit until ' + new Date(Number(cooldown?.payload)).toISOString());
    }
    const connection = this.#secrets.get<{token:Token;asset:Asset}>('account:' + accountId);
    if (!connection) throw new ProviderError(400,'Authorize this account first');
    this.#running.add(accountId);
    try {
      if (connection.token.expiresAt && connection.token.expiresAt < Date.now()+60000 && (!isMeta(provider) || !connection.asset.accessToken)) {
        const refresh = connection.token.refresh_token;
        if (!refresh) throw new ProviderError(401,'Authorization expired. Reconnect the account.');
        connection.token = await this.#token(provider,config,{grant_type:'refresh_token',refresh_token:refresh});
        connection.token.refresh_token ??= refresh;
        this.#secrets.put('account:' + accountId,connection);
      }
      if (historical && (provider === 'TikTok' || provider === 'Facebook'))
        throw new ProviderError(422,'The connected product does not provide these historical snapshots');
      const data = provider === 'YouTube' ? await youtube(accountId,connection.asset,connection.token,start,end,config,historical)
        : provider === 'TikTok' ? await tiktok(accountId,connection.token)
        : await meta(provider,config,accountId,connection.asset,connection.token,start,end,historical);
      addObservations(this.#db,data.observations);
      const put = this.#db.prepare(`INSERT INTO contents VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        title=excluded.title,kind=excluded.kind,published=excluded.published,url=excluded.url,
        views=excluded.views,likes=excluded.likes,comments=excluded.comments,shares=excluded.shares`);
      const sample = this.#db.prepare(`INSERT INTO content_samples VALUES (?,?,?,?,?,?) ON CONFLICT(contentId,day)
        DO UPDATE SET views=excluded.views,likes=excluded.likes,comments=excluded.comments,shares=excluded.shares`);
      transaction(this.#db, () => {
        for (const item of data.posts) {
          const key = createHash('sha256').update(accountId + '|' + item.externalId).digest('hex');
          put.run(key,accountId,item.title,item.kind,item.published,item.url,item.views,item.likes,item.comments,item.shares);
          sample.run(key,today(),item.views,item.likes,item.comments,item.shares);
        }
        if (data.audience) {
          this.#db.prepare('DELETE FROM demographics WHERE accountId=? AND start=? AND end=?').run(accountId,start,end);
          const insert = this.#db.prepare('INSERT INTO demographics VALUES (?,?,?,?,?,?)');
          for (const item of data.audience) insert.run(accountId,start,end,item.age,item.gender,item.percentage);
        }
        this.#db.prepare("UPDATE accounts SET lastSync=?,connectionStatus='connected',connectionError=NULL,quota=? WHERE id=?")
          .run(new Date().toISOString(),data.quota ?? null,accountId);
        this.#db.prepare("INSERT INTO sync_logs VALUES (?,?,?,'ok',?)")
          .run(randomUUID(),accountId,new Date().toISOString(),data.observations.length + ' observations, ' + data.posts.length + ' contents');
      });
      return { observations: data.observations.length, contents: data.posts.length };
    } catch (error) {
      const message = error instanceof ProviderError ? error.message : 'Sync failed';
      if (error instanceof ProviderError && error.retryAt) this.#db.prepare(`INSERT INTO preferences VALUES ('local',?,?)
        ON CONFLICT(workspace,name) DO UPDATE SET payload=excluded.payload`).run('cooldown:' + provider,String(error.retryAt));
      this.#db.prepare("UPDATE accounts SET connectionStatus='error',connectionError=? WHERE id=?").run(message,accountId);
      this.#db.prepare("INSERT INTO sync_logs VALUES (?,?,?,'error',?)").run(randomUUID(),accountId,new Date().toISOString(),message);
      throw new ProviderError(error instanceof ProviderError ? error.code : 500,message);
    } finally { this.#running.delete(accountId); }
  }
}
