import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeApp } from '../src/server/app.ts';
import type { Analysis, HistoryProgress } from '../src/shared/model.ts';
import { publicReportVideos } from '../src/server/public-monitoring.ts';

const channelId = 'UC'+'a'.repeat(22);
const firstSync = '2026-12-10T00:05:00Z';
const oldRange = {start:'2026-11-07',end:'2026-12-09'};
const options = {...oldRange,title:'Upload regression',language:'de',color:'#7050df',layout:'compact',metrics:['views']};
const idFor = (index:number) => 'v'+String(index).padStart(10,'0');
const indexFor = (id:string) => Number(id.slice(1));

function page(start:number,total:number) {
  const end = Math.min(start+50,total);
  return {nextPageToken:end < total ? String(end) : undefined,
    items:Array.from({length:end-start},(_,i) => ({contentDetails:{videoId:idFor(start+i)}}))};
}
function video(id:string,privacyStatus='public') {
  const index = indexFor(id);
  const publishedAt = index === 1 ? '2026-11-07T00:15:00+01:00'
    : index === 2 ? '2026-11-08T01:00:00+01:00'
    : index === 2504 ? '2026-12-09T23:59:59Z' : '2012-07-12T12:06:00Z';
  return {id,snippet:{title:'Upload '+index,channelId,publishedAt,description:'Full description',tags:['fixture']},
    status:{privacyStatus},statistics:{viewCount:String(11+index),likeCount:'0'},contentDetails:{duration:'PT8M11S'}};
}

test('public scan resumes on disk across a quota interruption and preserves publication and snapshot dates',async t => {
  t.mock.timers.enable({apis:['Date'],now:new Date(firstSync)});
  const data = await mkdtemp(join(tmpdir(),'youtube-uploads-'));
  let instance = await makeApp({data,assets:false});
  t.after(async () => {await instance.app.close();await rm(data,{recursive:true,force:true});});
  const call = (path:string,method:'GET'|'POST'|'PUT' = 'GET',payload?:object) =>
    instance.app.inject({url:'/api'+path,method,payload,headers:{host:'127.0.0.1:3000'}});
  const total = 2505;
  let quota = true;
  const playlistCalls:number[] = [];
  const videoCalls:number[] = [];
  t.mock.method(globalThis,'fetch',async (input:URL|string,init?:RequestInit) => {
    const url = new URL(input);
    assert.equal(url.hostname,'www.googleapis.com');
    assert.equal(url.searchParams.get('key'),'public-key');
    assert.equal(new Headers(init?.headers).get('authorization'),null);
    if (url.pathname.endsWith('/channels')) return Response.json({items:[{
      id:channelId,snippet:{title:'Public channel'},status:{privacyStatus:'public'},
      statistics:{viewCount:'7544',videoCount:String(total)},contentDetails:{relatedPlaylists:{uploads:'UUfixture'}},
    }]});
    if (url.pathname.endsWith('/playlistItems')) {
      assert.match(url.searchParams.get('fields')!,/nextPageToken/);
      assert.equal(url.searchParams.get('maxResults'),'50');
      const start = Number(url.searchParams.get('pageToken') ?? 0);
      playlistCalls.push(start);
      return Response.json(page(start,total));
    }
    assert.ok(url.pathname.endsWith('/videos'));
    const ids = url.searchParams.get('id')!.split(',');
    const start = indexFor(ids[0]);
    videoCalls.push(start);
    assert.ok(ids.length <= 50);
    assert.match(url.searchParams.get('part')!,/contentDetails/);
    if (start === 50 && quota) return Response.json({error:{code:429}},{status:429,headers:{'retry-after':'120'}});
    return Response.json({items:ids.map(id => video(id,indexFor(id) === 51 ? 'private' : 'public'))});
  });
  const customerId = (await call('/customers','POST',{name:'Archive example'})).json().id;
  assert.equal((await call('/providers/YouTube','PUT',{apiKey:'public-key'})).statusCode,200);
  const account = await call('/monitoring/youtube','POST',{customerId,channelId,deferUploads:true});
  assert.equal(account.statusCode,200,account.body);
  const accountId = account.json().id;
  const sync = '/accounts/'+accountId+'/sync';
  assert.equal((await call(sync,'POST',{})).statusCode,429);
  assert.equal(instance.db.prepare('SELECT COUNT(*) AS count FROM contents').get()?.count,50);
  assert.equal((await call(sync,'POST',{})).statusCode,429);
  assert.deepEqual(playlistCalls,[0,50]);
  await instance.app.close();
  instance = await makeApp({data,assets:false});
  const progress:HistoryProgress = (await call(sync+'-progress')).json().progress;
  assert.deepEqual(progress.uploads,{pages:1,entries:50,videos:50,paused:true,retryAt:Date.parse(firstSync)+120_000});

  quota = false;
  t.mock.timers.setTime(Date.parse(firstSync)+121_000);
  const resumed = await call(sync,'POST',{});
  assert.equal(resumed.statusCode,200,resumed.body);
  assert.equal(resumed.json().contents,total-1);
  assert.equal(playlistCalls.length,52);
  assert.deepEqual(playlistCalls,videoCalls);
  assert.equal(playlistCalls.filter(value => value === 0).length,1);
  assert.equal(playlistCalls.filter(value => value === 50).length,2);
  assert.equal((await call(sync+'-progress')).json().progress,null);
  assert.equal(instance.db.prepare('SELECT COUNT(*) AS count FROM youtube_video_details').get()?.count,total-1);

  const items = (await call('/contents?'+new URLSearchParams({accountId,...oldRange}))).json();
  assert.equal(items.count,2);
  assert.ok(items.items.some((item:{title:string}) => item.title === 'Upload 2504'));
  const earliest = (await call('/contents?'+new URLSearchParams({accountId,start:'2012-01-01',end:'2012-12-31',page:'80'}))).json();
  assert.ok(earliest.count > 2400);
  assert.ok(earliest.items.length);
  const detail = (await call('/contents/'+items.items.find((item:{title:string}) => item.title === 'Upload 2').id+'/youtube')).json();
  assert.deepEqual(detail.details.contentDetails,{duration:'PT8M11S'});
  assert.equal(detail.details.snippet.description,'Full description');
  const analysis:Analysis = (await call('/analysis?'+new URLSearchParams({accountId,...oldRange}))).json();
  assert.equal(analysis.publicMonitoring[0].current,null);
  assert.equal(analysis.publicMonitoring[0].latest?.views,7544);
  assert.equal(analysis.publicMonitoring[0].publishedVideos,2);
  assert.deepEqual([...publicReportVideos(instance.db,analysis.publicMonitoring,oldRange)].map(item => item.title),['Upload 2504','Upload 2']);
  const inPeriod:Analysis = (await call('/analysis?'+new URLSearchParams({accountId,start:'2026-12-10',end:'2026-12-10'}))).json();
  assert.equal(inPeriod.publicMonitoring[0].current?.views,7544);

  const preview = await call('/reports/preview','POST',{...options,accountId});
  assert.equal(preview.statusCode,200,preview.body);
  assert.match(preview.headers['content-type']!,/^application\/pdf/);
  const archive = await call('/reports','POST',{...options,accountId});
  assert.equal(archive.statusCode,200,archive.body);
  assert.equal((await call('/reports/'+archive.json().id+'/pdf')).rawPayload.subarray(0,4).toString(),'%PDF');
});

test('authorized scans paginate with OAuth and fall back when owner-only video fields are denied',async t => {
  t.mock.timers.enable({apis:['Date'],now:new Date(firstSync)});
  const {app,db} = await makeApp({database:':memory:',assets:false});
  t.after(() => app.close());
  const call = (path:string,method:'GET'|'PUT'|'POST' = 'GET',payload?:object) =>
    app.inject({url:'/api'+path,method,payload,headers:{host:'127.0.0.1:3000'}});
  let denied = 0;
  let batches = 0;
  t.mock.method(globalThis,'fetch',async (input:URL|string,init?:RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({access_token:'oauth-fixture',expires_in:3600});
    assert.equal(new Headers(init?.headers).get('authorization'),'Bearer oauth-fixture');
    assert.equal(url.searchParams.has('key'),false);
    if (url.hostname === 'youtubeanalytics.googleapis.com') return Response.json({
      columnHeaders:[{name:'day'},{name:'views'}],rows:[['2026-11-07',17]],
    });
    if (url.pathname.endsWith('/channels')) return Response.json({items:[{
      id:channelId,snippet:{title:'Authorized channel',publishedAt:'2010-01-01T10:00:00Z'},
      statistics:{subscriberCount:'150'},contentDetails:{relatedPlaylists:{uploads:'UUfixture'}},
    }]});
    if (url.pathname.endsWith('/playlistItems')) return Response.json(page(Number(url.searchParams.get('pageToken') ?? 0),106));
    assert.ok(url.pathname.endsWith('/videos'));
    const parts = url.searchParams.get('part')!;
    if (parts.includes('fileDetails') || parts === 'brandPartner') {
      denied++;
      return Response.json({error:{code:403}},{status:403});
    }
    const ids = url.searchParams.get('id')!.split(',');
    if (parts === 'processingDetails') return Response.json({items:ids.map(id => ({id,processingDetails:{processingStatus:'succeeded'}}))});
    if (parts === 'suggestions') return Response.json({items:ids.map(id => ({id}))});
    batches++;
    return Response.json({items:ids.map(id => ({...video(id,'private'),
      ...(parts.includes('processingDetails') ? {processingDetails:{processingStatus:'succeeded'}} : {})}))});
  });
  const customerId = (await call('/customers','POST',{name:'Authorized example'})).json().id;
  await call('/providers/YouTube','PUT',{clientId:'oauth-id',clientSecret:'oauth-secret'});
  const signIn = new URL((await call('/connections/start','POST',{customerId,provider:'YouTube'})).json().url);
  assert.equal((await call('/oauth/callback/YouTube?code=test&state='+signIn.searchParams.get('state'))).headers.location,'/?connection=ok#connections');
  const accountId = (await call('/state')).json().accounts[0].id;
  const result = await call('/accounts/'+accountId+'/sync','POST',oldRange);
  assert.equal(result.statusCode,200,result.body);
  assert.equal(result.json().contents,106);
  assert.equal(denied,3);
  assert.equal(batches,3);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM content_samples').get()?.count,106);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM youtube_video_details WHERE json_extract(details,'$.processingDetails.processingStatus')='succeeded'").get()?.count,106);
  const analysis:Analysis = (await call('/analysis?'+new URLSearchParams({accountId,...oldRange}))).json();
  assert.equal(analysis.summary.views.value,17);
  assert.equal(analysis.publicMonitoring.length,0);
});
