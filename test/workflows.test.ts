import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';
import { makeApp } from '../src/server/app.ts';
import { exportRows, readImport } from '../src/server/files.ts';
import { restoreBackup } from '../src/server/backup.ts';
import { advanceDue, nextDue } from '../src/server/schedule.ts';
import { type Analysis, type ReportOptions } from '../src/shared/model.ts';

const range = {start:'2026-10-07',end:'2026-10-08'};
const report = {...range,title:'Campaign snapshot',metrics:['views','likes'],chart:'area',
  color:'#7657e8',layout:'standard',language:'en'} satisfies ReportOptions;

test('customer, import, observations, coverage, content, PDF archive and restored backup',async t => {
  const temp = await mkdtemp(join(tmpdir(),'tracker-test-'));
  const {app} = await makeApp({data:temp,assets:false});
  t.after(async () => {
    await app.close();
    await rm(temp,{recursive:true,force:true});
  });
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
  const secondAccount = await call('/accounts','POST',{customerId,platform:'TikTok',handle:'@tiktok'});
  assert.equal(secondAccount.statusCode,200);
  const data = Buffer.from('day;metric;value;status;currency\n2026-10-05;views;9;observed;\n2026-10-06;views;1;observed;\n2026-10-07;views;0;observed;\n2026-10-08;views;;unavailable;').toString('base64');
  const preview = await call('/import','POST',{accountId,format:'csv',data});
  assert.equal(preview.json().count,4,preview.body);
  assert.equal(preview.json().committed,false);
  assert.equal((await call('/import','POST',{accountId,format:'csv',data,commit:true})).json().committed,true);
  const endpoint = '/analysis?' + new URLSearchParams({...range,accountId});
  let analysis:Analysis = (await call(endpoint)).json();
  assert.equal(analysis.summary.views.value,0);
  assert.equal(analysis.summary.views.coverage.unavailable,1);
  assert.equal(analysis.summary.views.previousCoverage.observed,2);
  assert.equal(analysis.summary.views.previous,10);
  assert.equal(analysis.summary.views.change,null);
  assert.equal(analysis.series[1].views,null);
  const manual = await call('/observations','POST',{accountId,day:range.end,metric:'views',value:20,status:'observed'});
  assert.equal(manual.statusCode,200,manual.body);
  analysis = (await call(endpoint)).json();
  assert.equal(analysis.summary.views.value,20);
  assert.equal(analysis.summary.views.change,100);
  const compareAccountId = secondAccount.json().id;
  for (const [day,value] of [[range.start,0],[range.end,5]] as const) {
    assert.equal((await call('/observations','POST',{accountId:compareAccountId,day,metric:'views',value,status:'observed'})).statusCode,200);
  }
  const customComparison = {...report,accountId,compareAccountId,compareStart:range.start,compareEnd:range.end};
  analysis = (await call('/analysis?' + new URLSearchParams({...range,accountId,compareAccountId,
    compareStart:range.start,compareEnd:range.end}))).json();
  assert.equal(analysis.summary.views.previous,5);
  assert.equal(analysis.summary.views.previousCoverage.observed,2);
  assert.equal(analysis.summary.views.change,300);
  const template = await call('/templates','POST',customComparison);
  assert.equal(template.statusCode,200,template.body);
  assert.equal((await call('/templates')).json()[0].compareAccountId,compareAccountId);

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

  const pdf = await call('/reports/preview','POST',{...customComparison,customerId});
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

test('CSV and Excel imports accept mapped columns, preserve zero, and block invalid batches',async t => {
  const {app,db} = await makeApp({database:':memory:',assets:false});
  t.after(() => app.close());
  const post = (url:string,payload:object) => app.inject({url:'/api'+url,method:'POST',payload,headers:{host:'127.0.0.1:3000'}});
  const customer = await post('/customers',{name:'Import tests'});
  const account = await post('/accounts',{customerId:customer.json().id,platform:'Instagram',handle:'mapped'});
  const accountId = account.json().id;
  const csv = Buffer.from('"Tag; UTC",Aufrufe,Likes,Einnahmen\n7.10.2026,0,20,"2,10"\n8.10.2026,42,,3').toString('base64');
  const columns = await post('/import/columns',{format:'csv',data:csv});
  assert.deepEqual(columns.json(),{columns:['Tag; UTC','Aufrufe','Likes','Einnahmen']});
  const args = {accountId,format:'csv',data:csv,mapping:{mode:'wide',day:0,columns:{views:1,likes:2,revenue:3},currency:'EUR'}};
  const preview = await post('/import',args);
  assert.equal(preview.statusCode,200,preview.body);
  assert.equal(preview.json().count,5);
  assert.equal(db.prepare('SELECT count(*) AS count FROM observations').get()?.count,0);
  assert.equal((await post('/import',{...args,commit:true})).json().committed,true);
  assert.equal((await post('/import',{...args,commit:true})).json().committed,true);
  assert.equal(db.prepare('SELECT count(*) AS count FROM observations').get()?.count,5);
  assert.equal(db.prepare("SELECT value FROM observations WHERE day=? AND metric='views'").get(range.start)?.value,0);
  assert.equal(db.prepare("SELECT value FROM observations WHERE day=? AND metric='revenue' AND currency='EUR'").get(range.start)?.value,2.1);
  assert.equal(db.prepare("SELECT value FROM observations WHERE day=? AND metric='likes'").get(range.end),undefined);
  assert.equal((await post('/import',{...args,mapping:{mode:'wide',day:0,columns:{views:0}},commit:true})).statusCode,400);

  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Account data');
  sheet.addRow(['Datum','Kennzahl','Messwert','Zustand']);
  sheet.addRow([new Date('2026-10-09'),'views',123,'observed']);
  sheet.getRow(5).values = ['31.02.2026','views',1,'observed'];
  const excel = Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
  const invalid = await post('/import',{accountId,format:'xlsx',data:excel,commit:true,
    mapping:{mode:'long',columns:{day:0,metric:1,value:2,status:3}}});
  assert.equal(invalid.statusCode,200,invalid.body);
  assert.equal(invalid.json().count,1);
  assert.equal(invalid.json().committed,false);
  assert.equal(invalid.json().errors[0].row,5);
  assert.equal(db.prepare("SELECT value FROM observations WHERE day='2026-10-09'").get(),undefined);
});

test('local schedules keep their wall-clock hour across daylight saving changes',() => {
  const zone = 'Europe/Berlin';
  const beforeSpring = nextDue(new Date('2026-03-28T00:00:00Z'),2,zone);
  assert.equal(beforeSpring,'2026-03-28T01:00:00.000Z');
  const spring = advanceDue(beforeSpring,1,2,zone);
  assert.equal(spring,'2026-03-29T01:00:00.000Z');
  assert.equal(advanceDue(spring,1,2,zone),'2026-03-30T00:00:00.000Z');
  const autumn = nextDue(new Date('2026-10-24T23:59:00Z'),2,zone);
  assert.equal(autumn,'2026-10-25T00:00:00.000Z');
  assert.equal(nextDue(new Date('2026-10-25T00:01:00Z'),2,zone),'2026-10-26T01:00:00.000Z');
  assert.equal(advanceDue(autumn,1,2,zone),'2026-10-26T01:00:00.000Z');
});

test('scheduled reports use the local day and existing UTC rules keep their next run when edited',async t => {
  const {app,db,automation} = await makeApp({database:':memory:',assets:false});
  t.after(() => app.close());
  const inject = (url:string, method:'GET'|'POST'|'PUT',payload?:object) =>
    app.inject({url:'/api'+url,method,payload,headers:{host:'127.0.0.1:3000'}});
  const customer = await inject('/customers','POST',{name:'Time zone tests'});
  const template = await inject('/templates','POST',{...report,start:range.end});
  const setup = {kind:'reports',scope:'customer',target:customer.json().id,enabled:true,
    hour:0,every:1,mode:'archive',templateId:template.json().id,recipients:[]};
  assert.equal((await inject('/automations','PUT',{...setup,timeZone:'Not/AZone'})).statusCode,400);
  const created = await inject('/automations','PUT',setup);
  assert.equal(created.statusCode,200,created.body);
  const id = created.json().id;
  const loadRule = () => JSON.parse(String(db.prepare('SELECT payload FROM rules WHERE id=?').get(id)?.payload));
  const saveRule = (rule:object) => db.prepare('UPDATE rules SET payload=? WHERE id=?').run(JSON.stringify(rule),id);
  const original = loadRule();
  assert.equal(original.timeZone,'UTC');
  const { timeZone: _legacyZone, ...legacy } = original;
  saveRule({...legacy,next:'2026-10-30T00:00:00.000Z'});
  await inject('/automations','PUT',{...setup,mode:'latest'});
  assert.equal(loadRule().next,'2026-10-30T00:00:00.000Z');
  assert.equal(loadRule().timeZone,'UTC');
  const changed = await inject('/automations','PUT',{...setup,timeZone:'Asia/Tokyo'});
  assert.equal(changed.statusCode,200,changed.body);
  assert.equal(loadRule().timeZone,'Asia/Tokyo');
  saveRule({...loadRule(),next:'2026-11-30T15:00:00.000Z'});
  await automation.tick(new Date('2026-11-30T15:30:00Z'));
  const saved = db.prepare('SELECT start,end FROM reports').get();
  assert.equal(saved?.start,'2026-11-30');
  assert.equal(saved?.end,'2026-11-30');
  assert.equal(loadRule().next,'2026-12-01T15:00:00.000Z');
});

test('YouTube authorization and sync use official endpoints with a one-use PKCE state',async t => {
  const {app,db} = await makeApp({database:':memory:',assets:false});
  t.after(() => app.close());
  let authorizedChannel = 'sample';
  const handler = t.mock.method(globalThis,'fetch',async (input:URL | string,options?:RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') {
      assert.ok(new URLSearchParams(options?.body as URLSearchParams).get('code_verifier'));
      return Response.json({access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:3600});
    }
    if (url.hostname === 'youtubeanalytics.googleapis.com') return Response.json({columnHeaders:[{name:'day'},{name:'views'}],rows:[[range.start,50]]});
    if (url.pathname === '/youtube/v3/channels' && url.searchParams.has('mine')) {
      return Response.json({items:[{id:authorizedChannel,snippet:{title:'Sample'}}]});
    }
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
  assert.match(url.searchParams.get('prompt') ?? '',/select_account/);
  const path = '/oauth/callback/YouTube?code=test&state='+url.searchParams.get('state');
  assert.equal((await inject(path)).headers.location,'/?connection=ok#connections');
  assert.notEqual((await inject(path)).headers.location,'/?connection=ok#connections');
  const sync = await inject('/accounts/'+id+'/sync','POST',range);
  assert.equal(sync.statusCode,200,sync.body);
  assert.ok(sync.json().observations > 0);
  assert.equal(db.prepare("SELECT value FROM observations WHERE metric='views' AND day=?").get(range.start)?.value,50);
  assert.equal(db.prepare('SELECT payload FROM secrets WHERE id=?').get('account:'+id)?.payload?.toString().includes('fixture-access'),false);
  assert.equal((await inject('/state')).json().accounts[0].connectionLabel,'Sample');
  assert.equal((await inject('/accounts/'+id+'/disconnect','POST',{})).statusCode,200);
  assert.equal(db.prepare('SELECT payload FROM secrets WHERE id=?').get('account:'+id),undefined);
  assert.equal(db.prepare("SELECT value FROM observations WHERE metric='views' AND day=?").get(range.start)?.value,50);
  const pending = new URL((await inject('/accounts/'+id+'/connect','POST',{})).json().url);
  await inject('/accounts/'+id+'/disconnect','POST',{});
  const cancelled = await inject('/oauth/callback/YouTube?code=test&state='+pending.searchParams.get('state'));
  assert.notEqual(cancelled.headers.location,'/?connection=ok#connections');
  authorizedChannel = 'other-channel';
  const reconnect = new URL((await inject('/accounts/'+id+'/connect','POST',{})).json().url);
  const redirected = await inject('/oauth/callback/YouTube?code=test&state='+reconnect.searchParams.get('state'));
  assert.match(decodeURIComponent(redirected.headers.location ?? ''),/different channel/);
  assert.equal(db.prepare('SELECT externalId FROM accounts WHERE id=?').get(id)?.externalId,'sample');
  assert.ok(handler.mock.calls.length >= 4);
  const blocked = await app.inject({url:'/api/demo',method:'POST',headers:{host:'127.0.0.1:3000',origin:'https://example.com'},payload:{}});
  assert.equal(blocked.statusCode,403);
});

test('YouTube refills delayed days and renews persisted authorization after restart',async t => {
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-07T08:00:00Z')});
  const data = await mkdtemp(join(tmpdir(),'tracker-youtube-'));
  let instance = await makeApp({data,assets:false});
  t.after(async () => {
    await instance.app.close();
    await rm(data,{recursive:true,force:true});
  });
  let refreshCount = 0;
  let emptyReport = false;
  let rejectedAccess = '';
  const requested: Array<[string|null,string|null]> = [];
  t.mock.method(globalThis,'fetch',async (input:URL | string,options?:RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') {
      const body = new URLSearchParams(options?.body as URLSearchParams);
      if (body.get('grant_type') === 'authorization_code') {
        return Response.json({access_token:'initial-access',refresh_token:'initial-refresh',expires_in:3600});
      }
      refreshCount++;
      assert.equal(body.get('grant_type'),'refresh_token');
      assert.equal(body.get('refresh_token'),refreshCount === 1 ? 'initial-refresh' : 'rotated-refresh');
      if (refreshCount === 1) return Response.json({access_token:'renewed-access',refresh_token:'rotated-refresh',expires_in:3600});
      if (refreshCount === 2) return Response.json({access_token:'retried-access',expires_in:3600});
      return Response.json({error:'invalid_grant',error_description:'provider detail is not logged'},{status:400});
    }
    if (url.hostname === 'youtubeanalytics.googleapis.com') {
      const access = new Headers(options?.headers).get('authorization');
      if (access === 'Bearer '+rejectedAccess) return Response.json({error:{code:401}},{status:401});
      const dates = [url.searchParams.get('startDate'),url.searchParams.get('endDate')] as const;
      requested.push([...dates]);
      const columnHeaders = [{name:'views'},{name:'day'},{name:'likes'}];
      if (dates[0] === range.start) return Response.json({columnHeaders,
        rows:emptyReport ? [[null,range.start,null]] : [[50,range.start,0]]});
      assert.equal(access,'Bearer renewed-access');
      return Response.json({columnHeaders,rows:[[5,'2026-12-04']]});
    }
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/youtube/v3/channels') {
      return Response.json({items:[{id:'sample',snippet:{title:'Sample'}}]});
    }
    throw new Error('Unexpected mocked endpoint');
  });
  const call = (path:string,method:'GET'|'POST'|'PUT' = 'GET',payload?:object) =>
    instance.app.inject({url:'/api'+path,method,payload,headers:{host:'127.0.0.1:3000'}});
  const customer = (await call('/customers','POST',{name:'Existing customer',group:'Local group',email:'reports@example.org'})).json().id;
  const account = (await call('/accounts','POST',{customerId:customer,platform:'YouTube',handle:'@sample'})).json().id;
  assert.equal((await call('/providers/YouTube','PUT',{clientId:'fixture',clientSecret:'fixture-secret'})).statusCode,200);
  const signIn = new URL((await call('/accounts/'+account+'/connect','POST',{})).json().url);
  assert.equal((await call('/oauth/callback/YouTube?code=test&state='+signIn.searchParams.get('state'))).headers.location,'/?connection=ok#connections');
  const sync = '/accounts/'+account+'/sync';
  assert.equal((await call(sync,'POST',range)).statusCode,200);
  emptyReport = true;
  assert.equal((await call(sync,'POST',{...range,refreshExisting:true})).statusCode,200);
  const metric = (day:string,key:string) => ({...instance.db.prepare('SELECT value,status FROM observations WHERE accountId=? AND day=? AND metric=?').get(account,day,key)});
  assert.deepEqual(metric(range.start,'views'),{value:50,status:'observed'});
  assert.deepEqual(metric(range.start,'likes'),{value:0,status:'observed'});
  assert.deepEqual(metric(range.end,'views'),{value:null,status:'notReturned'});
  const rule = await call('/automations','PUT',{kind:'sync',scope:'customer',target:customer,enabled:true,
    hour:9,every:1,mode:'archive',recipients:[],timeZone:'UTC'});
  assert.equal(rule.statusCode,200,rule.body);

  await instance.app.close();
  const priorVersion = new DatabaseSync(join(data,'tracker.sqlite'));
  try { priorVersion.exec(`ALTER TABLE accounts DROP COLUMN createdAt; ALTER TABLE accounts DROP COLUMN monitoring;
    DROP TABLE youtube_public_samples; DROP TABLE youtube_public_reports; DROP TABLE youtube_totals;
    DROP TABLE youtube_upload_scans; DROP TABLE youtube_video_details; DROP INDEX contents_account_views;
    UPDATE observations SET status='unavailable' WHERE status='notReturned'; PRAGMA user_version=3`); }
  finally { priorVersion.close(); }
  instance = await makeApp({data,assets:false});
  assert.equal(instance.db.prepare('PRAGMA user_version').get()?.user_version,7);
  const state = (await call('/state')).json();
  assert.equal(state.customers[0].email,'reports@example.org');
  assert.equal(state.customers[0].group,'Local group');
  assert.equal(state.accounts[0].id,account);
  assert.equal(state.connectors.YouTube,true);
  assert.equal((await call('/automations')).json().rules[0].id,rule.json().id);
  assert.deepEqual(metric(range.start,'views'),{value:50,status:'observed'});
  assert.deepEqual(metric(range.end,'views'),{value:null,status:'notReturned'});

  t.mock.timers.setTime(Date.parse('2026-12-07T09:01:00Z'));
  await instance.automation.tick();
  assert.equal(refreshCount,1);
  assert.deepEqual(requested.at(-1),['2026-12-03','2026-12-06']);
  assert.equal((await call('/automations')).json().jobs[0].status,'done');
  assert.deepEqual(metric('2026-12-04','views'),{value:5,status:'observed'});
  assert.deepEqual(metric('2026-12-04','likes'),{value:null,status:'pending'});
  const logs = '/accounts/'+account+'/logs';
  assert.match((await call(logs)).json()[0].message,/OAuth access renewed/);

  rejectedAccess = 'renewed-access';
  t.mock.timers.setTime(Date.parse('2026-12-07T09:15:00Z'));
  assert.equal((await call(sync,'POST',{...range,refreshExisting:true})).statusCode,200);
  assert.equal(refreshCount,2);
  t.mock.timers.setTime(Date.parse('2026-12-07T10:16:00Z'));
  const expired = await call(sync,'POST',range);
  assert.equal(expired.statusCode,401);
  assert.equal((await call('/state')).json().accounts[0].connectionStatus,'reauthorize');
  assert.equal(refreshCount,3);
  assert.match((await call(logs)).json()[0].message,/Reconnect the account/);
  assert.doesNotMatch((await call(logs)).body,/rotated-refresh|access-token|provider detail/);
});

test('one developer app connects discovered accounts straight to customer profiles',async t => {
  const {app,db} = await makeApp({database:':memory:',assets:false});
  t.after(() => app.close());
  let channels = ['channel-north'];
  t.mock.method(globalThis,'fetch',async (input:URL | string,options?:RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') {
      assert.equal(new URLSearchParams(options?.body as URLSearchParams).get('client_secret'),'fixture-secret');
      return Response.json({access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:3600});
    }
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/youtube/v3/channels' && url.searchParams.has('mine')) {
      return Response.json({items:channels.map(id => ({id,snippet:{title:id,customUrl:'@'+id,
        thumbnails:{default:{url:'https://example.org/'+id+'.png'}}}}))});
    }
    throw new Error('Unexpected mocked endpoint');
  });
  const call = (path:string,method:'GET'|'POST'|'PUT' = 'GET',payload?:object) =>
    app.inject({url:'/api'+path,method,payload,headers:{host:'127.0.0.1:3000'}});
  const north = (await call('/customers','POST',{name:'Studio North'})).json().id;
  const west = (await call('/customers','POST',{name:'Studio West'})).json().id;
  assert.equal((await call('/providers/YouTube','PUT',{clientId:'fixture',clientSecret:'fixture-secret',apiKey:'fixture-api-key'})).statusCode,200);
  assert.equal((await call('/providers/YouTube','PUT',{demographics:true})).statusCode,200);
  const settings = await call('/providers/YouTube');
  assert.deepEqual(settings.json(),{clientId:'fixture',demographics:true,hasClientSecret:true,hasApiKey:true});
  assert.doesNotMatch(settings.body,/fixture-secret|fixture-api-key/);
  const login = async (customerId:string) => {
    const start = await call('/connections/start','POST',{provider:'YouTube',customerId});
    assert.equal(start.statusCode,200,start.body);
    const url = new URL(start.json().url);
    assert.equal(url.searchParams.get('client_id'),'fixture');
    return call('/oauth/callback/YouTube?code=fixture&state='+url.searchParams.get('state'));
  };
  assert.equal((await login(north)).headers.location,'/?connection=ok#connections');
  assert.equal((await login(north)).headers.location,'/?connection=ok#connections');
  assert.match(decodeURIComponent((await login(west)).headers.location ?? ''),/already assigned/);
  assert.equal(db.prepare('SELECT count(*) AS total FROM accounts').get()?.total,1);
  channels = ['channel-west','channel-side'];
  const address = new URL((await login(west)).headers.location ?? '/', 'http://127.0.0.1:3000');
  const pending = '/connections/pending/'+address.searchParams.get('chooseAccount');
  const choice = await call(pending);
  assert.equal(choice.statusCode,200,choice.body);
  assert.equal(choice.json().customerId,west);
  assert.deepEqual(choice.json().assets.map((item:{label:string}) => item.label),channels);
  assert.doesNotMatch(choice.body,/fixture-access|fixture-refresh/);
  assert.equal((await call(pending,'POST',{assetId:'unauthorized'})).statusCode,400);
  assert.equal((await call(pending,'POST',{assetId:'channel-west'})).statusCode,200);
  assert.equal((await call(pending,'POST',{assetId:'channel-side'})).statusCode,404);
  const state = await call('/state');
  assert.doesNotMatch(state.body,/fixture-secret|fixture-api-key|fixture-access|fixture-refresh/);
  assert.deepEqual(state.json().accounts.map((item:{customerId:string;externalId:string;connectionLabel:string;connectionImage:string}) =>
    [item.customerId,item.externalId,item.connectionLabel,item.connectionImage]),[
    [north,'channel-north','channel-north','https://example.org/channel-north.png'],
    [west,'channel-west','channel-west','https://example.org/channel-west.png'],
  ]);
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
    const customer = await inject('/customers','POST',{name:mode,email:mode+'@example.org'});
    const account = await inject('/accounts','POST',{customerId:customer.json().id,platform:'YouTube',handle:'@'+mode});
    for (const day of ['2026-09-30','2026-10-01','2026-10-02']) {
      const observation = await inject('/observations','POST',{accountId:account.json().id,day,metric:'views',value:1,status:'observed'});
      assert.equal(observation.statusCode,200,observation.body);
    }
    const save = await inject('/automations','PUT',{kind:'reports',scope:'customer',target:customer.json().id,enabled:true,
      hour:8,every:1,mode,templateId:template.json().id,recipients:mode === 'latest' ? [] : ['report@example.org'],
      useCustomerEmail:mode === 'latest'});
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
  assert.deepEqual(db.prepare(`SELECT d.recipient FROM deliveries d JOIN reports r ON r.id=d.reportId
    JOIN jobs j ON j.reportId=r.id JOIN customers c ON c.id=j.customerId WHERE c.name='latest'`).all().map(row => row.recipient),['latest@example.org']);
  assert.equal(deliver.mock.callCount(),4);
});

test('TikTok and Meta use separate authorization and asset discovery paths',async t => {
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-07T08:00:00Z')});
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
  assert.equal(db.prepare("SELECT value FROM observations WHERE metric='reach' AND status='observed'").get()?.value,17);
});
