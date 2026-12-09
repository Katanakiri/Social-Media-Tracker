import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { dayOffset, today, type Observation, type Platform, type Content, type HistoryProgress } from '../shared/model.ts';
import { dateWindows, periodDays, type Period } from '../shared/periods.ts';
import { addObservations, transaction } from './store.ts';
import { nextDue, scheduledDay } from './schedule.ts';
import type { SecretStore } from './secrets.ts';
import { creationDay, dailyHistory, limitHistory, providerMetrics, instagramBatchDays, youtubeBatchDays, youtubeDailyMetrics,
  youtubeTotalMetrics, type YouTubeTotalMetric } from './history-policy.ts';
import { removePublicData, removePublicReportsForAccount } from './public-monitoring.ts';
import { channelIdPattern, readYouTubePublicChannel, searchYouTubeChannels, youtubeLookup, type Read } from './youtube-public.ts';
import { scanYouTubeUploads, uploadCheckpoint } from './youtube-uploads.ts';

export const supportedProviders = ['YouTube','Instagram','TikTok','Facebook'] as const;
export type Provider = typeof supportedProviders[number];
export interface AppCredentials { clientId: string; clientSecret: string; apiKey?: string; redirect?: string | null; graphVersion?: string | null; monetary?: boolean; demographics?: boolean }
interface Token { access_token: string; refresh_token?: string; expires_in?: number; expiresAt?: number }
type Target = {customerId:string;accountId?:string};
interface Attempt extends Target { provider: Provider; assetId?: string; verifier: string; redirect: string; expires: number; claimed?: boolean }
interface Asset { id: string; label: string; photo?:string; handle?:string; accessToken?: string; createdAt?:string }
interface Connection { token:Token;asset:Asset }
interface AccountSelection extends Target {provider:Provider;assets:Asset[];token:Token;expires:number}
type Post = Omit<Content,'id'> & {externalId:string};
interface SyncData {
  observations: Observation[]; posts: Post[]; quota?: string;
  uploads?:number;
  audience?: Array<{age:string; gender:string; percentage:number}>;
  history?: 'limited'|'snapshots';
}
type DailyBatch = (period:Period, metrics:Observation['metric'][], currency:string,
  load:() => Promise<Observation[]>) => Promise<void>;
const catalog = {
  YouTube: { authorize:'https://accounts.google.com/o/oauth2/v2/auth', token:'https://oauth2.googleapis.com/token' },
  TikTok: { authorize:'https://www.tiktok.com/v2/auth/authorize/', token:'https://open.tiktokapis.com/v2/oauth/token/' },
  Facebook: { authorize:'https://www.facebook.com', token:'https://graph.facebook.com' },
  Instagram: { authorize:'https://www.facebook.com', token:'https://graph.facebook.com' },
};

export class ProviderError extends Error {
  code: number;
  retryAt?: number;
  reason?:string;
  constructor(code: number, message: string, retryAt?: number, reason?:string) {
    super(message);
    this.code = code;
    this.retryAt = retryAt;
    this.reason = reason;
  }
}

const redirectPath = (platform: Provider) => '/api/oauth/callback/' + platform;
const graph = (config: AppCredentials) => 'https://graph.facebook.com/' + (config.graphVersion || 'v24.0');
const isMeta = (platform: Provider) => platform === 'Instagram' || platform === 'Facebook';
const creationTimestamp = z.iso.datetime({offset:true}).transform(value => new Date(value).toISOString());
const channelEndpoint = 'https://www.googleapis.com/youtube/v3/channels';
const analyticsEndpoint = 'https://youtubeanalytics.googleapis.com/v2/reports';
type YouTubeRows = {columnHeaders?:Array<{name:string}>;rows?:Array<Array<number|string|null>>};

function endpoint(base: string, params: Record<string,string> = {}) {
  const url = new URL(base);
  for (const [key,value] of Object.entries(params)) url.searchParams.set(key,value);
  return url;
}

function profilePhoto(value?:string) {
  const url = value && URL.parse(value);
  return url && url.protocol === 'https:' && !url.username && !url.password && !url.port
    && !url.searchParams.has('access_token') && !url.searchParams.has('refresh_token') ? url.href : undefined;
}

async function request<T>(url: URL | string, init?: RequestInit): Promise<{body: T; response: Response}> {
  let response: Response;
  try { response = await fetch(url,{ ...init, signal: AbortSignal.timeout(20000), redirect: 'error' }); }
  catch { throw new ProviderError(503,'Provider unreachable'); }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || body.error && body.error.code !== 'ok') {
    const host = new URL(url).hostname;
    if ((url === catalog.YouTube.token || url === catalog.TikTok.token) && body?.error === 'invalid_grant'
      || host === 'graph.facebook.com' && body?.error?.code === 190
      || host === 'open.tiktokapis.com' && body?.error?.code === 'access_token_invalid') {
      throw new ProviderError(401,'Authorization expired or was revoked. Reconnect the account.');
    }
    const limited = response.status === 429 || body?.error?.code === 'rate_limit_exceeded'
      || host === 'graph.facebook.com' && [4,17,32,613].includes(body?.error?.code)
      || body?.error?.errors?.some?.((error: {reason?:string}) =>
        ['dailyLimitExceeded','quotaExceeded','rateLimitExceeded','userRateLimitExceeded'].includes(error.reason ?? ''));
    const retry = response.headers.get('retry-after');
    const wait = retry && /^\d+$/.test(retry) ? Date.now() + Number(retry)*1000 : Date.parse(retry ?? '');
    const dailyQuota = host === 'www.googleapis.com' && body?.error?.errors?.some?.((error:{reason?:string}) =>
      error.reason === 'quotaExceeded' || error.reason === 'dailyLimitExceeded');
    throw new ProviderError(limited ? 429 : response.status >= 400 ? response.status : 400,
      limited ? 'Provider rate limit reached' : 'Provider rejected the request (' + response.status + ')',
      limited ? Math.max(Date.now()+60_000,Number.isFinite(wait) ? wait : dailyQuota ? Date.parse(nextDue(new Date(),0,'America/Los_Angeles')) : 0) : undefined,
      body?.error?.errors?.[0]?.reason);
  }
  return {body, response};
}

function bearer(access: string): RequestInit { return {headers:{Authorization:'Bearer ' + access}}; }

function addMetric(result: SyncData, accountId: string, day: string, metric: Observation['metric'], input: unknown, currency = '') {
  if (typeof input !== 'number' && (typeof input !== 'string' || !input.trim())) return;
  const value = Number(input);
  if (Number.isFinite(value) && value >= 0) result.observations.push({accountId,day,metric,value,currency,status:'observed',source:'api'});
}

async function availableAssets(provider: Provider, config: AppCredentials, token: Token): Promise<Asset[]> {
  const auth = bearer(token.access_token);
  if (provider === 'YouTube') {
    const {body} = await request<{items?: Array<{id:string;snippet:{title:string;customUrl?:string;publishedAt?:string;thumbnails?:{default?:{url?:string}}}}> }>(
      endpoint(channelEndpoint,{part:'snippet',mine:'true',maxResults:'50'}),auth);
    return (body.items ?? []).map(({id,snippet}) => ({id,label:snippet.title,
      photo:profilePhoto(snippet.thumbnails?.default?.url),handle:snippet.customUrl,createdAt:creationTimestamp.safeParse(snippet.publishedAt).data}));
  }
  if (provider === 'TikTok') {
    const {body} = await request<{data:{user:{open_id:string;display_name:string;avatar_url?:string}}}>(
      endpoint('https://open.tiktokapis.com/v2/user/info/',{fields:'open_id,display_name,avatar_url'}),auth);
    if (!body.data?.user?.open_id) throw new ProviderError(400,'TikTok returned no account');
    const user = body.data.user;
    return [{id:user.open_id,label:user.display_name,photo:profilePhoto(user.avatar_url)}];
  }
  type Page = {id:string;name:string;access_token?:string;picture?:{data?:{url?:string}};
    instagram_business_account?:{id:string;name?:string;username?:string;profile_picture_url?:string}};
  const fields = provider === 'Instagram' ? 'id,name,access_token,instagram_business_account{id,name,username,profile_picture_url}'
    : 'id,name,access_token,picture{url}';
  const pages: Page[] = [];
  let after = '';
  for (let page=0; page<5; page++) {
    const {body} = await request<{data:Page[];paging?:{next?:string;cursors?:{after?:string}}}>(
      endpoint(graph(config) + '/me/accounts',{fields,limit:'100',...(after ? {after} : {})}),auth);
    pages.push(...body.data);
    after = body.paging?.next ? body.paging.cursors?.after ?? '' : '';
    if (!after) break;
  }
  return pages.flatMap(page => {
    if (!page.access_token) return [];
    if (provider === 'Facebook') return [{id:page.id,label:page.name,photo:profilePhoto(page.picture?.data?.url),accessToken:page.access_token}];
    const account = page.instagram_business_account;
    return account ? [{id:account.id,label:account.name || account.username || page.name,
      handle:account.username ? '@'+account.username : undefined,photo:profilePhoto(account.profile_picture_url),accessToken:page.access_token}] : [];
  });
}

async function youtube(accountId: string, asset: Asset, token: Token, start: string, end: string, config: AppCredentials,
    historical: boolean, batch:DailyBatch, requested:Observation['metric'][]|undefined,createdAt:string|undefined,
    scan:(read:Read,playlist:string)=>Promise<number>): Promise<SyncData> {
  const data: SyncData = {observations:[],posts:[]};
  const auth = bearer(token.access_token);
  const providerDay = scheduledDay(new Date().toISOString(),'America/Los_Angeles');
  const bounds = dailyHistory('YouTube')!;
  const recent = bounds.pendingFrom;
  const created = creationDay({platform:'YouTube',createdAt});
  const period = limitHistory({start:created && created > start ? created : start,end},{...bounds,end:providerDay});
  if (period.start !== start || period.end !== end) data.history = 'limited';
  const known = {...youtubeDailyMetrics,estimatedRevenue:'revenue'} as const;
  const query = async (range:Period, keys: Array<keyof typeof known>, currency = '') => {
    const {start,end} = range;
    const {body} = await request<YouTubeRows>(endpoint(analyticsEndpoint,{
      ids:'channel==' + asset.id, startDate:start, endDate:end, dimensions:'day', metrics:keys.join(','), sort:'day',
      maxResults:String(periodDays(start,end)), ...(currency ? {currency} : {}),
    }),auth);
    const columns = body.columnHeaders?.map(({name}) => name) ?? [];
    const dayIndex = columns.indexOf('day');
    const days = new Map((body.rows ?? []).map(row => [row[dayIndex],row]));
    const selection = keys.map(key => ({metric:known[key],index:columns.indexOf(key)}));
    const result:Observation[] = [];
    for (const {start:day} of dateWindows(range,1)) {
      const row = days.get(day);
      for (const {metric,index} of selection) {
        const value = metricNumber(row?.[index]);
        result.push({accountId,day,metric,value,currency,source:'api',
          status:value !== null ? 'observed' : day >= recent ? 'pending' : index < 0 || dayIndex < 0 ? 'unavailable' : 'notReturned'});
      }
    }
    return result;
  };
  const keys = (Object.keys(youtubeDailyMetrics) as Array<keyof typeof youtubeDailyMetrics>)
    .filter(key => !requested || requested.includes(known[key]));
  for (const range of dateWindows(period,youtubeBatchDays)) {
    if (keys.length) await batch(range,keys.map(key => known[key]),'',() => query(range,keys));
    if (config.monetary && (!requested || requested.includes('revenue'))) await batch(range,['revenue'],'EUR',() => query(range,['estimatedRevenue'],'EUR'));
  }
  if (config.demographics && !historical && period.start <= period.end) {
    try {
      const {body} = await request<YouTubeRows>(endpoint(analyticsEndpoint,{
        ids:'channel==' + asset.id, startDate:period.start, endDate:period.end, dimensions:'ageGroup,gender', metrics:'viewerPercentage',
      }),auth);
      data.audience = (body.rows ?? []).flatMap(([age,gender,percentage]) => typeof age === 'string' && typeof gender === 'string'
        && typeof percentage === 'number' && percentage >= 0 && percentage <= 100 ? [{age,gender,percentage}] : []);
    } catch (error) {
      if (!(error instanceof ProviderError) || ![400,403].includes(error.code)) throw error;
    }
  }
  if (historical) return data;

  const channel = await request<{items?:Array<{statistics?:{subscriberCount?:string;hiddenSubscriberCount?:boolean};
      contentDetails?:{relatedPlaylists?:{uploads?:string}}}>}>(endpoint(channelEndpoint,{
    id:asset.id,part:'statistics,contentDetails',
  }),auth);
  const item = channel.body.items?.[0];
  if (!item?.statistics?.hiddenSubscriberCount) addMetric(data,accountId,today(),'followers',item?.statistics?.subscriberCount);
  const uploads = item?.contentDetails?.relatedPlaylists?.uploads;
  if (uploads) data.uploads = await scan(async <T>(resource:string,params:Record<string,string>) =>
    (await request<T>(endpoint('https://www.googleapis.com/youtube/v3/'+resource,params),auth)).body,uploads);
  return data;
}

function metricNumber(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

async function tiktok(accountId: string, token: Token): Promise<SyncData> {
  const data: SyncData = {observations:[],posts:[],history:'snapshots'};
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

async function meta(provider: 'Instagram' | 'Facebook', config: AppCredentials, accountId: string, asset: Asset, token: Token, start: string, end: string, historical: boolean, batch:DailyBatch): Promise<SyncData> {
  const data: SyncData = {observations:[],posts:[]};
  const base = graph(config) + '/' + encodeURIComponent(asset.id);
  const auth = bearer(asset.accessToken ?? token.access_token);
  if (provider === 'Instagram') {
    const bounds = dailyHistory(provider)!;
    const period = limitHistory({start,end},bounds);
    if (period.start !== start || period.end !== end) data.history = 'limited';
    for (const range of dateWindows(period,instagramBatchDays)) {
      await batch(range,['reach'],'',async () => {
        const {body:insights,response} = await request<{data?:Array<{values?:Array<{value?:number;end_time:string}>}>}>(
          endpoint(base + '/insights',{metric:'reach',period:'day',since:range.start,until:dayOffset(range.end,1)}),auth);
        data.quota = response.headers.get('x-app-usage')?.slice(0,300) ?? data.quota;
        const values = new Map<string,number>();
        for (const item of insights.data ?? []) for (const point of item.values ?? []) {
          const day = dayOffset(point.end_time.slice(0,10),-1);
          const value = metricNumber(point.value);
          if (day >= range.start && day <= range.end && value !== null) values.set(day,value);
        }
        return [...dateWindows(range,1)].map(({start:day}) => ({accountId,day,metric:'reach',value:values.get(day) ?? null,
          currency:'',status:values.has(day) ? 'observed' : day >= bounds.pendingFrom ? 'pending' : 'unavailable',source:'api'}));
      });
    }
    if (historical) return data;
    const {body,response} = await request<{followers_count?:number}>(endpoint(base,{fields:'followers_count'}),auth);
    data.quota = response.headers.get('x-app-usage')?.slice(0,300) ?? data.quota;
    addMetric(data,accountId,today(),'followers',body.followers_count);
    const {body:media} = await request<{data?:Array<{id:string;caption?:string;media_product_type?:string;media_type?:string;
      timestamp:string;permalink?:string;like_count?:number;comments_count?:number}>}>(
      endpoint(base + '/media',{fields:'id,caption,media_type,media_product_type,timestamp,permalink,like_count,comments_count',limit:'50'}),auth);
    for (const item of media.data ?? []) data.posts.push({accountId,externalId:item.id,title:item.caption?.slice(0,200) || 'Instagram ' + item.id,
      kind:item.media_product_type === 'REELS' ? 'Reel' : item.media_type ?? 'Post',published:item.timestamp,
      url:item.permalink || 'https://www.instagram.com/',views:null,likes:metricNumber(item.like_count),
      comments:metricNumber(item.comments_count),shares:null});
    return data;
  }
  data.history = 'snapshots';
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
  #selections = new Map<string,AccountSelection>();
  #running = new Set<string>();
  #progress = new Map<string,HistoryProgress>();
  #creationRetry = new Map<string,number>();
  #creationProbes = new Map<string,Promise<boolean>>();
  #port: number;

  constructor(db: DatabaseSync, secrets: SecretStore, port: number) {
    this.#db = db;
    this.#secrets = secrets;
    this.#port = port;
  }

  configured(provider: Provider) {
    const config = this.#secrets.get<AppCredentials>('provider:' + provider);
    return !!(config?.clientId && config.clientSecret);
  }
  publicConfigured() { return !!this.#secrets.get<AppCredentials>('provider:YouTube')?.apiKey; }
  historyMetrics(platform:Platform) {
    const config = this.#secrets.get<AppCredentials>('provider:'+platform);
    return config && this.configured(platform as Provider) ? providerMetrics(platform,!!config.monetary) : [];
  }
  settings(provider:Provider) {
    const stored: Partial<AppCredentials> = this.#secrets.get<AppCredentials>('provider:'+provider) ?? {};
    const {clientSecret,apiKey,...settings} = stored;
    return {...settings,hasClientSecret:!!clientSecret,hasApiKey:!!apiKey};
  }
  configure(provider: Provider, config: Partial<AppCredentials>) {
    const stored = this.#secrets.get<AppCredentials>('provider:'+provider);
    const next = {...stored,...config};
    const oauth = !!next.clientId && !!next.clientSecret;
    if (!oauth && (provider !== 'YouTube' || next.clientId || next.clientSecret || (!next.apiKey && !stored?.apiKey))) {
      throw new ProviderError(400,'Enter OAuth credentials or a YouTube Data API key');
    }
    this.#redirect(provider,next.redirect);
    this.#secrets.put('provider:' + provider,next);
    if (stored && (stored.clientId !== next.clientId || stored.clientSecret !== next.clientSecret || stored.redirect !== next.redirect)) {
      for (const [key,attempt] of this.#attempts) if (attempt.provider === provider) this.#attempts.delete(key);
      for (const [key,selection] of this.#selections) if (selection.provider === provider) this.#selections.delete(key);
    }
  }
  isSyncing(accountId: string) { return this.#running.has(accountId); }
  syncProgress(accountId:string):HistoryProgress|null {
    const active = this.#progress.get(accountId);
    if (active) return active;
    const checkpoint = uploadCheckpoint(this.#db,accountId);
    if (!checkpoint) return null;
    const monitoring = this.#db.prepare('SELECT monitoring FROM accounts WHERE id=?').get(accountId)?.monitoring;
    const retryAt = this.#cooldown(monitoring ? 'YouTubeData' : 'YouTube');
    return {id:accountId,status:'done',completed:0,total:0,failed:1,uploads:{...checkpoint,
      retryAt:retryAt > Date.now() ? retryAt : undefined}};
  }

  #redirect(provider:Provider, custom?:string|null) {
    const redirect = custom || 'http://127.0.0.1:' + this.#port + redirectPath(provider);
    const destination = new URL(redirect);
    const local = ['127.0.0.1','localhost','[::1]'].includes(destination.hostname);
    if (!local || !['http:','https:'].includes(destination.protocol) || destination.pathname !== redirectPath(provider)
      || destination.search || destination.hash || destination.username || destination.password) {
      throw new ProviderError(400,'Use a registered local callback for this provider');
    }
    return redirect;
  }

  start(provider: Provider, target: Target, assetId?: string) {
    if (target.accountId && this.isSyncing(target.accountId)) throw new ProviderError(409,'Wait until the current sync finishes');
    const config = this.#config(provider);
    const redirect = this.#redirect(provider,config.redirect);
    for (const [key,attempt] of this.#attempts) {
      if (attempt.expires <= Date.now() || target.accountId && attempt.accountId === target.accountId) this.#attempts.delete(key);
    }
    for (const [key,selection] of this.#selections) {
      if (selection.expires <= Date.now() || target.accountId && selection.accountId === target.accountId) this.#selections.delete(key);
    }
    if (this.#attempts.size+this.#selections.size >= 100) throw new ProviderError(429,'Too many pending authorizations');
    const state = csrfState(), verifier = csrfState();
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    this.#attempts.set(state,{...target,provider,assetId,verifier,redirect,expires:Date.now()+600000});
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
      let assets = await availableAssets(provider,config,token);
      if (!this.#attempts.has(state)) throw new ProviderError(409,'Authorization was cancelled');
      if (attempt.assetId) assets = assets.filter(asset => asset.id === attempt.assetId);
      if (!assets.length) throw new ProviderError(400,'No eligible account found for this authorization');
      if (attempt.accountId) {
        const account = this.#db.prepare('SELECT externalId FROM accounts WHERE id=? AND customerId=? AND platform=?')
          .get(attempt.accountId,attempt.customerId,provider);
        if (!account) throw new ProviderError(404,'Account removed');
        if (account.externalId) {
          assets = assets.filter(asset => asset.id === account.externalId);
          if (!assets.length) throw new ProviderError(409,'This profile is linked to a different channel. Create a separate platform account to keep its history distinct.');
        }
      }
      if (assets.length === 1) {
        this.#saveAccount(attempt,provider,assets[0],token);
        return;
      }
      const selection = csrfState();
      this.#selections.set(selection,{provider,customerId:attempt.customerId,accountId:attempt.accountId,assets,token,expires:Date.now()+600000});
      return selection;
    } finally { this.#attempts.delete(state); }
  }

  accountSelection(id:string) {
    const {provider,customerId,assets} = this.#selection(id);
    return {provider,customerId,assets:assets.map(({id,label,photo,handle}) => ({id,label,photo,handle}))};
  }

  confirmAccount(id:string,assetId:string) {
    const pending = this.#selection(id);
    const asset = pending.assets.find(item => item.id === assetId);
    if (!asset) throw new ProviderError(400,'Choose an authorized account');
    const accountId = this.#saveAccount(pending,pending.provider,asset,pending.token);
    this.#selections.delete(id);
    return accountId;
  }

  #selection(id:string) {
    const pending = this.#selections.get(id);
    if (pending && pending.expires > Date.now()) return pending;
    this.#selections.delete(id);
    throw new ProviderError(404,'Account selection expired. Start the connection again.');
  }

  #saveAccount(target:Target, provider:Provider, asset:Asset, token:Token) {
    const customer = this.#db.prepare("SELECT id FROM customers WHERE id=? AND workspace='local' AND demo=0").get(target.customerId);
    if (!customer) throw new ProviderError(404,'Customer profile no longer available');
    const duplicate = this.#db.prepare(`SELECT a.id,a.customerId,a.monitoring FROM accounts a JOIN customers c ON c.id=a.customerId
      WHERE c.workspace='local' AND a.platform=? AND a.externalId=? ORDER BY a.customerId=? DESC LIMIT 1`)
      .get(provider,asset.id,target.customerId);
    const account = target.accountId ? this.#db.prepare('SELECT id,externalId,monitoring FROM accounts WHERE id=? AND customerId=? AND platform=?')
      .get(target.accountId,target.customerId,provider) : undefined;
    if (target.accountId && !account) throw new ProviderError(404,'Account removed');
    if (account?.externalId && account.externalId !== asset.id) throw new ProviderError(409,'This profile is linked to a different channel.');
    if (duplicate && duplicate.id !== account?.id && (account || duplicate.customerId !== target.customerId)) {
      throw new ProviderError(409,'This platform account is already assigned. Use its existing connection.');
    }
    const existing = account?.id ?? duplicate?.id;
    const accountId = String(existing ?? randomUUID());
    if (this.isSyncing(accountId)) throw new ProviderError(409,'Wait until the current sync finishes');
    transaction(this.#db, () => {
      if (!existing) this.#db.prepare('INSERT INTO accounts (id,customerId,platform,handle) VALUES (?,?,?,?)')
        .run(accountId,target.customerId,provider,(asset.handle || asset.label || provider).slice(0,120));
      if ((account ?? duplicate)?.monitoring) removePublicData(this.#db,accountId);
      this.#secrets.put('account:' + accountId,{token,asset});
      this.#db.prepare(`UPDATE accounts SET externalId=?,connectionLabel=?,connectionImage=?,createdAt=COALESCE(?,createdAt),
        monitoring=0,connectionStatus='connected',connectionError=NULL WHERE id=?`).run(asset.id,asset.label,asset.photo ?? null,asset.createdAt ?? null,accountId);
    });
    this.#creationRetry.delete(accountId);
    return accountId;
  }

  disconnect(accountId: string) {
    if (this.isSyncing(accountId)) throw new ProviderError(409,'Wait until the current sync finishes');
    for (const [key,attempt] of this.#attempts) if (attempt.accountId === accountId) this.#attempts.delete(key);
    for (const [key,selected] of this.#selections) if (selected.accountId === accountId) this.#selections.delete(key);
    transaction(this.#db, () => {
      this.#secrets.remove('account:' + accountId);
      this.#db.prepare('UPDATE accounts SET connectionStatus=NULL,connectionError=NULL,quota=NULL WHERE id=?').run(accountId);
    });
  }

  #config(provider: Provider) {
    const config = this.#secrets.get<AppCredentials>('provider:' + provider);
    if (!config?.clientId || !config.clientSecret) throw new ProviderError(400,'Register the provider OAuth app first');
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

  async #authorized<T>(id:string,provider:Provider,config:AppCredentials,connection:Connection,pull:(token:Token)=>Promise<T>) {
    let renewed = false;
    const renew = async () => {
      const refresh = connection.token.refresh_token;
      if (!refresh) throw new ProviderError(401,'Authorization expired. Reconnect the account.');
      connection.token = await this.#token(provider,config,{grant_type:'refresh_token',refresh_token:refresh});
      connection.token.refresh_token ??= refresh;
      this.#secrets.put('account:'+id,connection);
      renewed = true;
    };
    if (connection.token.expiresAt && connection.token.expiresAt < Date.now()+60000 && (!isMeta(provider) || !connection.asset.accessToken)) {
      await renew();
    }
    try { return {data:await pull(connection.token),renewed}; }
    catch (error) {
      if (isMeta(provider) || renewed || !(error instanceof ProviderError) || error.code !== 401) throw error;
      await renew();
      return {data:await pull(connection.token),renewed};
    }
  }

  async #youtubeCreationDate(accountId:string, asset:Asset, token:Token) {
    const stored = this.#db.prepare('SELECT createdAt FROM accounts WHERE id=?').get(accountId)?.createdAt;
    if (typeof stored === 'string') return stored;
    if ((this.#creationRetry.get(accountId) ?? 0) > Date.now()) return;
    const {body} = await request<{items?:Array<{id:string;snippet?:{publishedAt?:string}}> }>(
      endpoint(channelEndpoint,{id:asset.id,part:'snippet',fields:'items(id,snippet(publishedAt))'}),bearer(token.access_token));
    const value = creationTimestamp.safeParse(body.items?.find(item => item.id === asset.id)?.snippet?.publishedAt).data;
    if (value) {
      this.#db.prepare('UPDATE accounts SET createdAt=? WHERE id=? AND externalId=?').run(value,accountId,asset.id);
      this.#creationRetry.delete(accountId);
    }
    else this.#creationRetry.set(accountId,Date.now()+60*60_000);
    return value;
  }

  async fillAccountCreationDates(ids:string[]) {
    let changed = false;
    const lookup = this.#db.prepare(`SELECT a.id FROM accounts a JOIN customers c ON c.id=a.customerId
      WHERE a.id=? AND c.workspace='local' AND a.platform='YouTube' AND a.monitoring=0 AND a.createdAt IS NULL AND a.externalId IS NOT NULL
      AND a.connectionStatus IN ('connected','error')`);
    const config = this.#secrets.get<AppCredentials>('provider:YouTube');
    if (!config) return false;
    for (const id of new Set(ids)) {
      const inFlight = this.#creationProbes.get(id);
      if (inFlight) { changed = await inFlight || changed; continue; }
      if (this.#cooldown('YouTube') > Date.now()) break;
      if (this.#running.has(id) || (this.#creationRetry.get(id) ?? 0) > Date.now() || !lookup.get(id)) continue;
      const connection = this.#secrets.get<Connection>('account:'+id);
      if (!connection) continue;
      this.#running.add(id);
      const probe = this.#authorized(id,'YouTube',config,connection,token => this.#youtubeCreationDate(id,connection.asset,token))
        .then(({data}) => !!data).catch(error => {
          this.#saveCooldown('YouTube',error);
          this.#creationRetry.set(id,Date.now()+15*60_000);
          return false;
        }).finally(() => {
          this.#running.delete(id);
          this.#creationProbes.delete(id);
        });
      this.#creationProbes.set(id,probe);
      changed = await probe || changed;
    }
    return changed;
  }

  #cooldown(provider:Provider|'YouTubeData') {
    return Number(this.#db.prepare("SELECT payload FROM preferences WHERE workspace='local' AND name=?").get('cooldown:' + provider)?.payload ?? 0);
  }

  #saveCooldown(provider:Provider|'YouTubeData',error:unknown) {
    if (error instanceof ProviderError && error.retryAt) this.#db.prepare(`INSERT INTO preferences VALUES ('local',?,?)
      ON CONFLICT(workspace,name) DO UPDATE SET payload=excluded.payload`).run('cooldown:' + provider,String(error.retryAt));
  }

  #publicReader() {
    const key = this.#secrets.get<AppCredentials>('provider:YouTube')?.apiKey;
    if (!key) throw new ProviderError(400,'Save a YouTube Data API key in Platform Integrations');
    return async <T>(resource:string,params:Record<string,string>) => {
      const cooldown = this.#cooldown('YouTubeData');
      if (cooldown > Date.now()) throw new ProviderError(429,'YouTube Data API quota exhausted until '+new Date(cooldown).toISOString());
      try {
        const {body} = await request<T>(endpoint('https://www.googleapis.com/youtube/v3/'+resource,{...params,key}));
        return body;
      } catch (error) {
        this.#saveCooldown('YouTubeData',error);
        throw error;
      }
    };
  }

  async searchPublicYouTube(term:string) {
    const lookup = youtubeLookup(term);
    if (!lookup) throw new ProviderError(400,'Enter a YouTube channel name, handle, ID or YouTube URL');
    return searchYouTubeChannels(this.#publicReader(),lookup);
  }

  #publicAccount(channelId:string) {
    return this.#db.prepare(`SELECT a.id,a.customerId,a.monitoring FROM accounts a JOIN customers c ON c.id=a.customerId
      WHERE c.workspace='local' AND a.platform='YouTube' AND a.externalId=?`).get(channelId);
  }

  async addPublicYouTube(customerId:string,channelId:string,deferUploads = false) {
    if (!channelIdPattern.test(channelId)) throw new ProviderError(400,'Choose a valid YouTube channel');
    const duplicate = () => {
      const account = this.#publicAccount(channelId);
      if (!account) return;
      if (account.customerId === customerId && account.monitoring) return String(account.id);
      throw new ProviderError(409,'This YouTube channel is already assigned');
    };
    const existing = duplicate();
    if (existing) return existing;
    const read = this.#publicReader();
    const channel = await readYouTubePublicChannel(read,channelId);
    if (!channel) throw new ProviderError(404,'Public YouTube channel not found');
    const {id,created} = transaction(this.#db,() => {
      const repeated = duplicate();
      if (repeated) return {id:repeated,created:false};
      if (!this.#db.prepare("SELECT id FROM customers WHERE id=? AND workspace='local' AND demo=0").get(customerId)) {
        throw new ProviderError(404,'Customer profile no longer available');
      }
      const id = randomUUID();
      this.#db.prepare("INSERT INTO accounts (id,customerId,platform,handle,externalId,monitoring) VALUES (?,?,'YouTube',?,?,1)")
        .run(id,customerId,channelId,channelId);
      this.#storePublicYouTube(id,channel);
      return {id,created:true};
    });
    if (created && !deferUploads && channel.uploads) await this.#syncPublicYouTube(id,channelId,channel.uploads);
    return id;
  }

  #storePublicYouTube(accountId:string,channel:NonNullable<Awaited<ReturnType<typeof readYouTubePublicChannel>>>) {
    const now = new Date();
    const at = now.toISOString();
    const day = at.slice(0,10);
    const {views,subscribers,videos} = channel.counts;
    if (channel.hiddenSubscribers) {
      const {changes} = this.#db.prepare('UPDATE youtube_public_samples SET subscribers=NULL WHERE accountId=? AND subscribers IS NOT NULL').run(accountId);
      if (changes) removePublicReportsForAccount(this.#db,accountId);
    }
    this.#db.prepare('INSERT INTO youtube_public_samples VALUES (?,?,?,?,?,?) ON CONFLICT(accountId,day) '
      +'DO UPDATE SET capturedAt=excluded.capturedAt,views=excluded.views,subscribers=excluded.subscribers,videos=excluded.videos')
      .run(accountId,day,now.getTime(),views,subscribers,videos);
    this.#db.prepare("UPDATE accounts SET lastSync=?,connectionLabel=?,connectionImage=?,createdAt=?,connectionStatus='public',connectionError=NULL WHERE id=?")
      .run(at,channel.label,channel.photo ?? null,channel.createdAt ?? null,accountId);
  }

  async #scanUploads(accountId:string,channelId:string,playlist:string,monitoring:boolean,read:Read,progress:HistoryProgress) {
    try {
      return await scanYouTubeUploads(this.#db,read,{accountId,channelId,playlist,monitoring,progress,
        optionalPartsDenied:error => error instanceof ProviderError && [400,403].includes(error.code)});
    } catch (error) {
      if (error instanceof ProviderError && error.reason === 'invalidPageToken') {
        this.#db.prepare('DELETE FROM youtube_upload_scans WHERE accountId=?').run(accountId);
        throw new ProviderError(error.code,'The YouTube continuation expired. Start the scan again; saved videos remain available.');
      }
      throw error;
    }
  }

  async #syncPublicYouTube(accountId:string,channelId:string,initialPlaylist?:string) {
    if (this.#running.has(accountId)) throw new ProviderError(409,'A sync is already running');
    this.#running.add(accountId);
    const progress:HistoryProgress = {id:accountId,status:'running',completed:0,total:0,failed:0,
      uploads:{pages:0,entries:0,videos:0}};
    this.#progress.set(accountId,progress);
    try {
      const read = this.#publicReader();
      let playlist = initialPlaylist;
      if (playlist === undefined) {
        const channel = await readYouTubePublicChannel(read,channelId).catch(error => {
          if (error instanceof ProviderError && error.reason === 'channelNotFound') return undefined;
          throw error;
        });
        if (!channel) {
          transaction(this.#db,() => removePublicData(this.#db,accountId));
          throw new ProviderError(404,'Public YouTube channel no longer available');
        }
        transaction(this.#db,() => this.#storePublicYouTube(accountId,channel));
        playlist = channel.uploads;
      }
      const count = playlist ? await this.#scanUploads(accountId,channelId,playlist,true,read,progress) : 0;
      const at = new Date().toISOString();
      transaction(this.#db,() => {
        this.#db.prepare("UPDATE accounts SET connectionStatus='public',connectionError=NULL WHERE id=?").run(accountId);
        this.#db.prepare("INSERT INTO sync_logs VALUES (?,?,?,'ok',?)")
          .run(randomUUID(),accountId,at,'YouTube Data API · '+count+' public videos');
      });
      return {observations:0,contents:count,history:'snapshots' as const};
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Public sync failed';
      this.#db.prepare("UPDATE accounts SET connectionStatus='error',connectionError=? WHERE id=?").run(message,accountId);
      this.#db.prepare("INSERT INTO sync_logs VALUES (?,?,?,'error',?)").run(randomUUID(),accountId,new Date().toISOString(),message);
      throw new ProviderError(error instanceof ProviderError ? error.code : 500,message);
    } finally { this.#running.delete(accountId);this.#progress.delete(accountId); }
  }

  async youtubeTotals(accountId:string,range:Period,metrics:YouTubeTotalMetric[]) {
    if (this.#running.has(accountId) || this.#cooldown('YouTube') > Date.now()) return;
    const config = this.#config('YouTube');
    const connection = this.#secrets.get<Connection>('account:'+accountId);
    if (!connection) return;
    this.#running.add(accountId);
    try {
      const {data} = await this.#authorized(accountId,'YouTube',config,connection,token => request<YouTubeRows>(endpoint(analyticsEndpoint,{
        ids:'channel=='+connection.asset.id,startDate:range.start,endDate:range.end,metrics:metrics.map(metric => youtubeTotalMetrics[metric]).join(','),
      }),bearer(token.access_token)));
      const {columnHeaders,rows} = data.body;
      const columns = columnHeaders?.map(column => column.name) ?? [];
      const knownColumns = new Set<string>(metrics.map(metric => youtubeTotalMetrics[metric]));
      const row = rows?.length === 1 && columns.every(name => knownColumns.has(name)) && new Set(columns).size === columns.length
        ? rows[0] : undefined;
      return metrics.map(metric => {
        const index = columns.indexOf(youtubeTotalMetrics[metric]);
        const value = row?.[index];
        return {metric,value:typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null};
      });
    } catch (error) {
      this.#saveCooldown('YouTube',error);
      throw error;
    } finally { this.#running.delete(accountId); }
  }

  async sync(accountId: string, platform: Platform, start = dayOffset(today(),-30), end = dayOffset(today(),-1),
    {historical = false,refreshExisting = false,metrics}:{historical?:boolean;refreshExisting?:boolean;metrics?:Observation['metric'][]} = {}) {
    const publicAccount = this.#db.prepare('SELECT externalId FROM accounts WHERE id=? AND monitoring=1').get(accountId);
    if (publicAccount) {
      if (historical) throw new ProviderError(422,'Public YouTube snapshots cannot be backfilled');
      return this.#syncPublicYouTube(accountId,String(publicAccount.externalId));
    }
    const probe = this.#creationProbes.get(accountId);
    if (probe) await probe;
    if (this.#running.has(accountId)) throw new ProviderError(409,'A sync is already running');
    if (!(supportedProviders as readonly string[]).includes(platform)) throw new ProviderError(400,'No official connector configured');
    const provider = platform as Provider;
    const config = this.#config(provider);
    const cooldown = this.#cooldown(provider);
    if (cooldown > Date.now()) {
      throw new ProviderError(429,'Provider rate limit until ' + new Date(cooldown).toISOString());
    }
    const connection = this.#secrets.get<Connection>('account:' + accountId);
    if (!connection) throw new ProviderError(400,'Authorize this account first');
    this.#running.add(accountId);
    const bounds = !historical && dailyHistory(platform);
    let progress:HistoryProgress|undefined;
    if (bounds) {
      const youtube = platform === 'YouTube';
      const period = limitHistory({start,end},youtube ? {...bounds,end:dayOffset(bounds.end,1)} : bounds);
      const sections = Math.max(0,Math.ceil(periodDays(period.start,period.end)/(youtube ? youtubeBatchDays : instagramBatchDays)));
      progress = {id:accountId,status:'running',completed:0,failed:0,total:sections*(youtube && config.monetary ? 2 : 1)};
      this.#progress.set(accountId,progress);
    }
    let savedObservations = 0;
    const completed = new Set<string>();
    const refreshFrom = dailyHistory('YouTube')!.pendingFrom;
    const batch:DailyBatch = async ({start,end},keys,currency,load) => {
      const signature = [start,end,currency,...keys].join('|');
      if (completed.has(signature)) return;
      if (progress) progress.current = {account:connection.asset.label,start,end};
      if (!refreshExisting && end < refreshFrom) {
        const count = this.#db.prepare(`SELECT COUNT(*) AS count FROM observations
          WHERE accountId=? AND day BETWEEN ? AND ? AND source='api' AND status IN ('observed','unavailable','notReturned') AND currency=?
          AND metric IN (${keys.map(() => '?').join(',')})`).get(accountId,start,end,currency,...keys)?.count;
        if (count === periodDays(start,end)*keys.length) {
          completed.add(signature);
          if (progress) progress.completed++;
          return;
        }
      }
      const rows = await load();
      if (rows.length) addObservations(this.#db,rows);
      savedObservations += rows.filter(row => row.status === 'observed').length;
      completed.add(signature);
      if (progress) progress.completed++;
    };
    try {
      if (historical && (provider === 'TikTok' || provider === 'Facebook'))
        throw new ProviderError(422,'The connected product does not provide these historical snapshots');
      const {data,renewed} = await this.#authorized(accountId,provider,config,connection,async token => {
        if (provider === 'YouTube') {
          const createdAt = await this.#youtubeCreationDate(accountId,connection.asset,token).catch(error => {
            if (error instanceof ProviderError && [401,429].includes(error.code)) throw error;
            this.#creationRetry.set(accountId,Date.now()+15*60_000);
            return undefined;
          });
          if (progress && bounds && createdAt) {
            const startDay = creationDay({platform,createdAt})!;
            const period = limitHistory({start:startDay > start ? startDay : start,end},{...bounds,end:dayOffset(bounds.end,1)});
            progress.total = Math.max(0,Math.ceil(periodDays(period.start,period.end)/youtubeBatchDays))*(config.monetary ? 2 : 1);
          }
          return youtube(accountId,connection.asset,token,start,end,config,historical,batch,metrics,createdAt,
            (read,playlist) => this.#scanUploads(accountId,connection.asset.id,playlist,false,read,progress!));
        }
        return provider === 'TikTok' ? tiktok(accountId,token) : meta(provider,config,accountId,connection.asset,token,start,end,historical,batch);
      });
      addObservations(this.#db,data.observations);
      const observationCount = savedObservations + data.observations.length;
      const contentCount = data.uploads ?? data.posts.length;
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
          .run(randomUUID(),accountId,new Date().toISOString(),`${start} – ${end} · ${observationCount} observations, ${data.posts.length} contents`
            + (data.history === 'limited' ? ' · Parts of the period are outside provider history' : '')
            + (data.history === 'snapshots' ? ' · Current snapshots only' : '')
            + (renewed ? ' · OAuth access renewed' : ''));
      });
      return { observations: observationCount, contents: contentCount, history:data.history };
    } catch (error) {
      const message = (error instanceof ProviderError ? error.message : 'Sync failed')
        + (savedObservations ? ` · ${savedObservations} observations saved from completed requests` : '');
      this.#saveCooldown(provider,error);
      this.#db.prepare('UPDATE accounts SET connectionStatus=?,connectionError=? WHERE id=?')
        .run(error instanceof ProviderError && error.code === 401 ? 'reauthorize' : 'error',message,accountId);
      this.#db.prepare("INSERT INTO sync_logs VALUES (?,?,?,'error',?)").run(randomUUID(),accountId,new Date().toISOString(),message);
      throw new ProviderError(error instanceof ProviderError ? error.code : 500,message);
    } finally { this.#running.delete(accountId);this.#progress.delete(accountId); }
  }
}
