import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { makeApp } from '../src/server/app.ts';
import { exportRows, readImport } from '../src/server/files.ts';
import { restoreBackup } from '../src/server/backup.ts';
import { type Analysis, type ReportOptions } from '../src/shared/model.ts';

const range = {start:'2026-10-07',end:'2026-10-08'};
const report = {...range,title:'Campaign snapshot',metrics:['views','likes'],chart:'area',
  color:'#7657e8',layout:'standard',language:'en'} satisfies ReportOptions;

test('customer, import, observations, coverage, content, PDF archive and restored backup',async t => {
  const temp = await mkdtemp(join(tmpdir(),'tracker-test-'));
  t.after(() => rm(temp,{recursive:true,force:true}));
  const {app} = await makeApp({data:temp,assets:false});
  t.after(() => app.close());
  const call = (path:string,method:'GET'|'POST'|'PUT'|'DELETE' = 'GET',payload?:object) =>
    app.inject({url:'/api'+path,method,payload,headers:{host:'127.0.0.1:3000'}});
  const health = await call('/health');
  assert.equal(health.statusCode,200);

  const customer = await call('/customers','POST',{name:'Katanakri',group:'Creators'});
  assert.equal(customer.statusCode,200,customer.body);
  const customerId = customer.json().id;
  const account = await call('/accounts','POST',{customerId, platform:'Instagram', handle:'@test'});
  const accountId = account.json().id;
  assert.equal(account.statusCode,200,account.body);
  assert.equal((await call('/accounts','POST',{customerId,platform:'TikTok',handle:'@tiktok'})).statusCode,200);
  const data = Buffer.from('day;metric;value;status;currency\n2026-10-05;views;9;observed;\n2026-10-06;views;1;observed;\n2026-10-07;views;0;observed;\n2026-10-08;views;;unavailable;').toString('base64');
  const preview = await call('/import','POST',{accountId,format:'csv',data});
  assert.equal(preview.json().count,4,preview.body);
  assert.equal(preview.json().committed,false);
  assert.equal((await call('/import','POST',{accountId,format:'csv',data,commit:true})).json().committed,true);
  const endpoint = '/analysis?' + new URLSearchParams({...range,accountId});
  let analysis:Analysis = (await call(endpoint)).json();
  assert.equal(analysis.summary.views.value,0);
  assert.equal(analysis.summary.views.coverage.unavailable,1);
  assert.equal(analysis.summary.views.change,null);
  assert.equal(analysis.series[1].views,null);
  const manual = await call('/observations','POST',{accountId,day:range.end,metric:'views',value:20,status:'observed'});
  assert.equal(manual.statusCode,200,manual.body);
  analysis = (await call(endpoint)).json();
  assert.equal(analysis.summary.views.value,20);
  assert.equal(analysis.summary.views.change,100);

  const excel = await call('/export?format=xlsx&accountId='+accountId);
  assert.equal(excel.statusCode,200,excel.body);
  const parsed = await readImport(excel.rawPayload,'xlsx',accountId);
  assert.equal(parsed.count,5);
  assert.deepEqual(parsed.errors,[]);
  const csv = await exportRows([{handle:'=expression', value:0}],'csv');
  assert.ok(csv.toString().includes("'=expression"));
  const content = await call('/contents','POST',{accountId,title:'First reel',kind:'Reel',published:range.end,views:20,likes:2,comments:null,shares:0});
  assert.equal(content.statusCode,200,content.body);
  const snapshots = await call('/contents/'+content.json().id+'/samples');
  assert.equal(snapshots.json()[0].shares,0);

  const pdf = await call('/reports/preview','POST',{...report,customerId,accountId});
  assert.equal(pdf.statusCode,200,pdf.body);
  assert.match(pdf.headers['content-type']!,/^application\/pdf/);
  assert.equal(pdf.rawPayload.subarray(0,4).toString(),'%PDF');
  const archived = await call('/reports','POST',{...report,accountId});
  assert.equal(archived.statusCode,200,archived.body);
  const file = await call('/reports/'+archived.json().id+'/pdf');
  assert.equal(file.rawPayload.subarray(0,4).toString(),'%PDF');

  const backup = await call('/backup');
  assert.equal(backup.statusCode,200,backup.body);
  const path = join(temp,'export.sqlite');
  await writeFile(path,backup.rawPayload);
  await restoreBackup(path,join(temp,'migrated'));
  const restored = new DatabaseSync(join(temp,'migrated','tracker.sqlite'),{readOnly:true});
  try {
    assert.equal(restored.prepare('SELECT COUNT(*) AS count FROM reports').get()?.count,1);
    assert.equal(restored.prepare("SELECT payload FROM preferences WHERE name='schedulerPaused'").get()?.payload,'true');
    assert.equal(restored.prepare('SELECT COUNT(*) AS count FROM secrets').get()?.count,0);
  } finally { restored.close(); }
});

test('YouTube authorization and sync use official endpoints with a one-use PKCE state',async t => {
  const {app,db} = await makeApp({database:':memory:',assets:false});
  t.after(() => app.close());
  const handler = t.mock.method(globalThis,'fetch',async (input:URL | string,options?:RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') {
      assert.ok(new URLSearchParams(options?.body as URLSearchParams).get('code_verifier'));
      return Response.json({access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:3600});
    }
    if (url.hostname === 'youtubeanalytics.googleapis.com') return Response.json({columnHeaders:[{name:'day'},{name:'views'}],rows:[[range.start,50]]});
    if (url.pathname === '/youtube/v3/channels' && url.searchParams.has('mine')) return Response.json({items:[{id:'sample',snippet:{title:'Sample'}}]});
    if (url.pathname === '/youtube/v3/channels') return Response.json({items:[]});
    throw new Error('Unexpected provider request');
  });
  const inject = (url:string,method:'GET'|'POST'|'PUT'='GET',payload?:object) =>
    app.inject({url:'/api'+url,method,payload,headers:{host:'127.0.0.1:3000'}});
  const profile = await inject('/customers','POST',{name:'Owner'});
  const account = await inject('/accounts','POST',{customerId:profile.json().id,platform:'YouTube',handle:'@owner'});
  const id = account.json().id;
  await inject('/providers/YouTube','PUT',{clientId:'fixture',clientSecret:'fixture-secret'});
  const start = await inject('/accounts/'+id+'/connect','POST',{});
  assert.equal(start.statusCode,200,start.body);
  const url = new URL(start.json().url);
  assert.equal(url.hostname,'accounts.google.com');
  assert.equal(url.searchParams.get('redirect_uri'),'http://127.0.0.1:3000/api/oauth/callback/YouTube');
  assert.equal(url.searchParams.get('code_challenge_method'),'S256');
  const path = '/oauth/callback/YouTube?code=test&state='+url.searchParams.get('state');
  assert.equal((await inject(path)).headers.location,'/?connection=ok#connections');
  assert.notEqual((await inject(path)).headers.location,'/?connection=ok#connections');
  const sync = await inject('/accounts/'+id+'/sync','POST',range);
  assert.equal(sync.statusCode,200,sync.body);
  assert.ok(sync.json().observations > 0);
  assert.equal(db.prepare("SELECT value FROM observations WHERE metric='views' AND day=?").get(range.start)?.value,50);
  assert.equal(db.prepare('SELECT payload FROM secrets WHERE id=?').get('account:'+id)?.payload?.toString().includes('fixture-access'),false);
  assert.ok(handler.mock.calls.length >= 4);
  const blocked = await app.inject({url:'/api/demo',method:'POST',headers:{host:'127.0.0.1:3000',origin:'https://example.com'},payload:{}});
  assert.equal(blocked.statusCode,403);
});

test('reports catch up idempotently and log review, skip, and latest decisions',async t => {
  const {app,db,automation} = await makeApp({database:':memory:',assets:false});
  t.after(() => app.close());
  const deliver = t.mock.method(automation,'deliver',async () => {});
  const inject = (url:string,method:'GET'|'POST'|'PUT'='GET',payload?:object) =>
    app.inject({url:'/api'+url,method,payload,headers:{host:'127.0.0.1:3000'}});
  const template = await inject('/templates','POST',report);
  assert.equal(template.statusCode,200,template.body);
  for (const mode of ['archive','latest','all','review','skip']) {
    const customer = await inject('/customers','POST',{name:mode});
    const account = await inject('/accounts','POST',{customerId:customer.json().id,platform:'YouTube',handle:'@'+mode});
    for (const day of ['2026-09-30','2026-10-01','2026-10-02']) {
      const observation = await inject('/observations','POST',{accountId:account.json().id,day,metric:'views',value:1,status:'observed'});
      assert.equal(observation.statusCode,200,observation.body);
    }
    const save = await inject('/automations','PUT',{kind:'reports',scope:'customer',target:customer.json().id,enabled:true,
      hour:8,every:1,mode,templateId:template.json().id,recipients:['report@example.org']});
    assert.equal(save.statusCode,200,save.body);
    const id = save.json().id;
    const value = JSON.parse(String(db.prepare('SELECT payload FROM rules WHERE id=?').get(id)?.payload));
    value.next = '2026-10-01T08:00:00.000Z';
    db.prepare('UPDATE rules SET payload=? WHERE id=?').run(JSON.stringify(value),id);
  }
  const time = new Date('2026-10-04T07:25:00Z');
  await automation.tick(time);
  await automation.tick(time);
  for (const mode of ['archive','latest','all','review','skip']) {
    const records = db.prepare(`SELECT j.status,r.delivery FROM jobs j JOIN customers c ON c.id=j.customerId
      LEFT JOIN reports r ON r.id=j.reportId WHERE c.name=? ORDER BY j.due`).all(mode);
    assert.equal(records.length,3);
    const delivery = records.map(record => record.delivery);
    if (mode === 'archive') assert.deepEqual(delivery,['archived','archived','archived']);
    if (mode === 'review') assert.deepEqual(delivery,['review','review','review']);
    if (mode === 'skip') assert.deepEqual(records.map(record => record.status),['skipped','skipped','skipped']);
    if (mode === 'latest') assert.deepEqual(delivery,['archived','archived','queued']);
    if (mode === 'all') assert.deepEqual(delivery,['queued','queued','queued']);
  }
  assert.equal(deliver.mock.callCount(),4);
});

test('TikTok and Meta use separate authorization and asset discovery paths',async t => {
  const {app,db} = await makeApp({database:':memory:',assets:false});
  t.after(() => app.close());
  t.mock.method(globalThis,'fetch',async (input:URL | string,options?:RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'open.tiktokapis.com') {
      if (url.pathname === '/v2/oauth/token/') {
        assert.ok(new URLSearchParams(options?.body as URLSearchParams).get('code_verifier'));
        return Response.json({access_token:'tiktok-fixture',expires_in:3600});
      }
      if (url.pathname === '/v2/user/info/') return Response.json({data:{user:{open_id:'tiktok-id',display_name:'Creator'}}});
      if (url.pathname === '/v2/video/list/') return Response.json({data:{videos:[{id:'video1',title:'Clip',create_time:1762000000,
        share_url:'https://www.tiktok.com/@creator/video/1',view_count:0,like_count:10,comment_count:3,share_count:2}]}});
    }
    if (url.hostname === 'graph.facebook.com') {
      if (url.pathname.endsWith('/oauth/access_token')) return Response.json({access_token:'meta-fixture'});
      if (url.pathname.endsWith('/me/accounts')) return Response.json({data:[{id:'page-id',name:'Page',access_token:'page-fixture',
        instagram_business_account:{id:'ig-id',username:'studio'}}]});
      if (url.pathname.endsWith('/ig-id')) return Response.json({followers_count:20},{headers:{'x-app-usage':'{"call_count":5}'}});
      if (url.pathname.endsWith('/page-id')) return Response.json({followers_count:0});
      if (url.pathname.endsWith('/ig-id/insights')) return Response.json({data:[{values:[{value:17,end_time:range.end+'T00:00:00+0000'}]}]});
      if (url.pathname.endsWith('/ig-id/media')) return Response.json({data:[{id:'media-id',caption:'Reel',media_product_type:'REELS',
        timestamp:range.start+'T10:00:00+0000',like_count:17,comments_count:1}]});
      if (url.pathname.endsWith('/page-id/posts')) return Response.json({data:[{id:'post-id',message:'Post',created_time:range.start+'T10:00:00+0000',
        likes:{summary:{total_count:9}},comments:{summary:{total_count:2}}}]});
    }
    throw new Error('Unexpected mocked endpoint');
  });
  const inject = (url:string,method:'GET'|'POST'|'PUT'='GET',payload?:object) =>
    app.inject({url:'/api'+url,method,payload,headers:{host:'127.0.0.1:3000'}});
  const profile = await inject('/customers','POST',{name:'Owner'});
  for (const [platform,host] of [['TikTok','www.tiktok.com'],['Instagram','www.facebook.com'],['Facebook','www.facebook.com']]) {
    const account = await inject('/accounts','POST',{customerId:profile.json().id,platform,handle:'@owner'});
    const id = account.json().id;
    const configured = await inject('/providers/'+platform,'PUT',{clientId:'fixture',clientSecret:'fixture-secret'});
    assert.equal(configured.statusCode,200,configured.body);
    const start = await inject('/accounts/'+id+'/connect','POST',{});
    assert.equal(start.statusCode,200,start.body);
    const url = new URL(start.json().url);
    assert.equal(url.hostname,host);
    assert.equal((await inject('/oauth/callback/'+platform+'?code=test&state='+url.searchParams.get('state'))).headers.location,'/?connection=ok#connections');
    const sync = await inject('/accounts/'+id+'/sync','POST',range);
    assert.equal(sync.statusCode,200,sync.body);
    assert.equal(sync.json().contents,1);
    const samples = db.prepare('SELECT s.* FROM content_samples s JOIN contents p ON p.id=s.contentId WHERE p.accountId=?').all(id);
    assert.equal(samples.length,1);
    assert.equal(samples[0].views,platform === 'TikTok' ? 0 : null);
  }
  assert.equal(db.prepare("SELECT value FROM observations WHERE metric='reach'").get()?.value,17);
});
