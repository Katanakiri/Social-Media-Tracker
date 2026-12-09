import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { makeApp } from '../src/server/app.ts';
import type { Analysis } from '../src/shared/model.ts';

const channelId = 'UC'+'a'.repeat(22), otherId = 'UC'+'b'.repeat(22);
const videoId = 'v'.repeat(11), privateId = 'p'.repeat(11);
const fixed = '2026-12-08T15:00:00Z', date = fixed.slice(0,10);
const profile = {title:'Example public channel',publishedAt:'2017-01-03T00:00:00Z',
  thumbnails:{default:{url:'https://yt3.googleusercontent.com/channel-photo'}}};
const report = (accountId:string,end = date) => ({accountId,start:date,end,
  title:'YouTube report',language:'de',color:'#7050df',layout:'compact',metrics:['views']});

async function fixture(t:TestContext) {
  t.mock.timers.enable({apis:['Date'],now:new Date(fixed)});
  const instance = await makeApp({database:':memory:',assets:false});
  t.after(() => instance.app.close());
  const call = (path:string,method:'GET'|'POST'|'PUT'|'DELETE' = 'GET',payload?:object) =>
    instance.app.inject({url:'/api'+path,method,payload,headers:{host:'127.0.0.1:3000'}});
  const customerId = (await call('/customers','POST',{name:'Public fixtures',email:'reports@example.org'})).json().id as string;
  assert.equal((await call('/providers/YouTube','PUT',{apiKey:'fixture-api-key'})).statusCode,200);
  const add = async () => {
    const response = await call('/monitoring/youtube','POST',{customerId,channelId});
    assert.equal(response.statusCode,200,response.body);
    return response.json().id as string;
  };
  const load = async (params:Record<string,string>) =>
    (await call('/analysis?'+new URLSearchParams({start:date,end:date,...params}))).json() as Analysis;
  const requests:URL[] = [];
  const control = {views:'7544',hidden:false,removed:false,quota:false,removedVideo:false};
  t.mock.method(globalThis,'fetch',async (input:URL|string,init?:RequestInit) => {
    const url = new URL(input);
    requests.push(url);
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({access_token:'fixture-access',expires_in:3600});
    assert.equal(url.hostname,'www.googleapis.com');
    const params = url.searchParams;
    if (params.get('mine') === 'true') return Response.json({items:[{id:channelId,snippet:profile}]});
    assert.equal(params.get('key'),'fixture-api-key');
    assert.equal(new Headers(init?.headers).get('authorization'),null);
    if (control.quota) return Response.json({error:{errors:[{reason:'quotaExceeded'}]}},{status:403});
    if (url.pathname.endsWith('/search')) {
      assert.equal(params.get('type'),'channel');
      assert.equal(params.get('q'),'Example channel');
      return Response.json({items:[channelId,otherId,channelId].map(channelId => ({id:{channelId},snippet:profile}))});
    }
    if (url.pathname.endsWith('/channels')) {
      if (control.removed) return Response.json({items:[]});
      const id = params.get('id') ?? channelId;
      return Response.json({items:[{id,snippet:profile,status:{privacyStatus:'public'},
        contentDetails:{relatedPlaylists:{uploads:'uploads-list'}},statistics:{viewCount:control.views,
          subscriberCount:'1230',hiddenSubscriberCount:control.hidden,videoCount:'0'}}]});
    }
    if (url.pathname.endsWith('/playlistItems')) {
      assert.equal(params.get('playlistId'),'uploads-list');
      assert.equal(params.get('maxResults'),'50');
      return Response.json({items:[videoId,privateId,videoId].map(videoId => ({contentDetails:{videoId}}))});
    }
    assert.ok(url.pathname.endsWith('/videos'));
    const video = (id:string,privacyStatus:string) => ({id,status:{privacyStatus},snippet:{title:'Example upload',channelId,publishedAt:fixed},
      statistics:{viewCount:'21',likeCount:'0'}});
    if (params.get('id') === videoId) return Response.json({items:[video(videoId,'public')]});
    assert.equal(params.get('id'),videoId+','+privateId);
    return Response.json({items:[...(control.removedVideo ? [] : [video(videoId,'public')]),video(privateId,'private')]});
  });
  return {...instance,call,customerId,add,load,requests,control};
}

test('YouTube key-only lookup compares official public snapshots without adding them to period totals',async t => {
  const {call,db,customerId,add,load,requests,control,automation} = await fixture(t);
  const state = (await call('/state')).json();
  assert.equal(state.youtubeMonitoring,true);
  assert.equal(state.connectors.YouTube,false);
  assert.equal(JSON.stringify((await call('/providers/YouTube')).json()).includes('fixture-api-key'),false);
  assert.equal((await call('/connections/start','POST',{customerId,provider:'YouTube'})).statusCode,400);
  const search = (query:string) => call('/monitoring/youtube/search','POST',{query});
  for (const [term,field,expected] of [
    ['@example','forHandle','@example'],['youtube.com/@beispiel/videos','forHandle','@beispiel'],
    ['https://www.youtube.com/channel/'+channelId,'id',channelId],[channelId,'id',channelId],
    ['https://youtube.com/user/oldname','forUsername','oldname'],['https://youtu.be/'+videoId,'id',channelId],
  ]) {
    const result = await search(term);
    assert.equal(result.statusCode,200,result.body);
    assert.equal(result.json().channels[0].id,channelId);
    assert.equal(requests.at(-1)?.searchParams.get(field),expected);
  }
  assert.deepEqual((await search('Example channel')).json().channels.map((item:{id:string}) => item.id),[channelId,otherId]);
  assert.equal((await search('https://youtube.com.example.org/@fake')).statusCode,400);
  const accountId = await add();
  const observed = (await call('/state')).json().accounts[0];
  assert.equal(observed.monitoring,1);
  assert.equal(observed.connectionLabel,profile.title);
  assert.equal(observed.connectionImage,profile.thumbnails.default.url);
  assert.ok(observed.createdAt);
  assert.equal(db.prepare('SELECT count(*) AS count FROM observations').get()?.count,0);
  const before = requests.length;
  assert.equal(await add(),accountId);
  assert.equal(requests.length,before);
  const unrelated = (await call('/customers','POST',{name:'Other customer'})).json().id;
  assert.equal((await call('/monitoring/youtube','POST',{customerId:unrelated,channelId})).statusCode,409);
  assert.deepEqual((await call('/contents?accountId='+accountId)).json().items.map((item:{views:number}) => item.views),[21]);

  const manual = (await call('/accounts','POST',{customerId,handle:'@import',platform:'YouTube'})).json().id;
  await call('/observations','POST',{accountId:manual,day:date,metric:'views',value:100,status:'observed'});
  const combined = await load({customerId});
  assert.equal(combined.summary.views.value,100);
  assert.equal(combined.publicMonitoring[0].current?.views,7544);
  assert.equal(combined.publicMonitoring[0].current?.videos,0);
  assert.equal(combined.publicMonitoring[0].current?.subscribers,1230);
  assert.equal(combined.publicMonitoring[0].previous,null);
  assert.equal((await call('/analysis/available-period?accountId='+accountId)).json().period.start,date);
  assert.equal((await call('/observations','POST',{accountId,day:date,metric:'views',value:90,status:'observed'})).statusCode,400);

  const job = await call('/automations','PUT',{kind:'sync',scope:'customer',target:customerId,enabled:true,
    hour:10,every:1,mode:'archive',recipients:[],timeZone:'UTC'});
  assert.equal(job.statusCode,200,job.body);
  t.mock.timers.setTime(Date.parse('2026-12-10T15:00:00Z'));
  control.views = '7600';
  control.removedVideo = true;
  await automation.tick(new Date());
  const jobs = (await call('/automations')).json().jobs;
  assert.ok(jobs.some((row:{status:string}) => row.status === 'skipped'));
  assert.ok(jobs.some((row:{status:string}) => row.status === 'done'));
  const dates = {start:'2026-12-10',end:'2026-12-10',compareStart:date,compareEnd:date,accountId};
  const comparison = (await load(dates)).publicMonitoring[0];
  assert.equal(comparison.current?.views,7600);
  assert.equal(comparison.previous?.views,7544);
  assert.equal((await call('/contents?accountId='+accountId)).json().count,0);
  assert.equal(db.prepare('SELECT count(*) AS count FROM youtube_public_samples').get()?.count,2);
  assert.equal((await call('/reports/preview','POST',{...report(accountId),...dates})).statusCode,200);
  assert.equal(requests.filter(url => url.searchParams.get('part')?.startsWith('snippet,statistics,contentDetails')).length,2);
  const second = await call('/monitoring/youtube','POST',{customerId,channelId:otherId});
  assert.equal(second.statusCode,200);
  const crossAccount = await load({...dates,compareAccountId:second.json().id,compareStart:dates.start,compareEnd:dates.end});
  assert.deepEqual(crossAccount.publicMonitoring.map(row => [row.channelId,row.current?.views,row.previous?.views]),
    [[channelId,7600,undefined],[otherId,undefined,7600]]);
});

test('public caches and reports expire, stay out of backups, and clear on privacy changes or deletion',async t => {
  const {db,call,customerId,add,load,control} = await fixture(t);
  const accountId = await add();
  const archive = async (end = date) => {
    const response = await call('/reports','POST',report(accountId,end));
    assert.equal(response.statusCode,200,response.body);
    return response.json().id as string;
  };
  const first = await archive();
  const reportPath = (id:string) => '/reports/'+id+'/pdf';
  assert.match((await call(reportPath(first))).headers['content-type']!,/^application\/pdf/);
  assert.equal((await call('/reports/'+first+'/send','POST',{customerId,email:'reports@example.org'})).statusCode,400);
  const directory = await mkdtemp(join(tmpdir(),'youtube-monitoring-'));
  t.after(() => rm(directory,{force:true,recursive:true}));
  const backupPath = join(directory,'backup.sqlite');
  const backup = await call('/backup');
  assert.equal(backup.statusCode,200,backup.body);
  await writeFile(backupPath,backup.rawPayload);
  const saved = new DatabaseSync(backupPath);
  try {
    assert.equal(saved.prepare('SELECT count(*) AS count FROM youtube_public_samples').get()?.count,0);
    assert.equal(saved.prepare('SELECT count(*) AS count FROM contents').get()?.count,0);
    assert.equal(saved.prepare('SELECT count(*) AS count FROM reports').get()?.count,0);
    assert.deepEqual({...saved.prepare('SELECT monitoring,externalId,connectionLabel FROM accounts').get()},
      {monitoring:1,externalId:channelId,connectionLabel:null});
  } finally { saved.close(); }

  control.hidden = true;
  assert.equal((await call('/accounts/'+accountId+'/sync','POST',{})).statusCode,200);
  assert.equal((await load({accountId})).publicMonitoring[0].current?.subscribers,null);
  assert.equal((await call(reportPath(first))).statusCode,404);
  control.removed = true;
  const removed = await archive();
  assert.equal((await call('/accounts/'+accountId+'/sync','POST',{})).statusCode,404);
  assert.equal((await call(reportPath(removed))).statusCode,404);
  assert.equal(db.prepare('SELECT count(*) AS count FROM youtube_public_samples').get()?.count,0);
  control.removed = false;
  assert.equal((await call('/accounts/'+accountId+'/sync','POST',{})).statusCode,200);
  const expiring = await archive();
  assert.equal((await call('/reports')).json()[0].publicExpiresAt,Date.parse(fixed)+30*86400000);
  t.mock.timers.setTime(Date.parse(fixed)+30*86400000);
  assert.equal((await call(reportPath(expiring))).statusCode,404);
  assert.equal((await load({accountId})).publicMonitoring[0].current,null);
  assert.equal((await call('/contents?accountId='+accountId)).json().count,0);
  assert.equal((await call('/state')).json().accounts[0].connectionImage,null);
  assert.equal((await call('/accounts/'+accountId+'/sync','POST',{})).statusCode,200);
  const withData = await archive('2027-01-07');
  assert.equal((await call('/accounts/'+accountId,'DELETE')).statusCode,200);
  assert.equal((await call(reportPath(withData))).statusCode,404);
  assert.equal(db.prepare('SELECT count(*) AS count FROM youtube_public_samples').get()?.count,0);
});

test('a daily Data API limit blocks repeated requests and leaves OAuth upgrade available',async t => {
  const {db,call,add,requests,control} = await fixture(t);
  const accountId = await add();
  control.quota = true;
  const sync = '/accounts/'+accountId+'/sync';
  assert.equal((await call(sync,'POST',{})).statusCode,429);
  const stopped = requests.length;
  assert.equal((await call('/monitoring/youtube/search','POST',{query:'@example'})).statusCode,429);
  assert.equal(requests.length,stopped);
  assert.equal((await call('/providers/YouTube','PUT',{clientId:'oauth-id',clientSecret:'oauth-secret'})).statusCode,200);
  const signIn = new URL((await call('/accounts/'+accountId+'/connect','POST',{})).json().url);
  const callback = await call('/oauth/callback/YouTube?code=test&state='+signIn.searchParams.get('state'));
  assert.equal(callback.headers.location,'/?connection=ok#connections');
  assert.equal((await call('/state')).json().accounts[0].id,accountId);
  assert.equal((await call('/state')).json().accounts[0].monitoring,0);
  assert.equal(db.prepare('SELECT count(*) AS count FROM youtube_public_samples').get()?.count,0);
  assert.equal(db.prepare('SELECT count(*) AS count FROM contents').get()?.count,0);
});
