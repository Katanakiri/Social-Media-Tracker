import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../src/server/app.ts';
import { addObservations } from '../src/server/store.ts';
import { dayOffset, isPartialValue, type Analysis, type HistoryProgress } from '../src/shared/model.ts';
import { dateWindows, metricTrend, periodDays, type Period } from '../src/shared/periods.ts';

const range = {start:'2023-01-01',end:'2026-12-08'};

async function localApp() {
  const instance = await makeApp({database:':memory:',assets:false});
  const call = (path:string,method:'GET'|'POST'|'PUT' = 'GET',payload?:object) =>
    instance.app.inject({url:'/api'+path,method,payload,headers:{host:'127.0.0.1:3000'}});
  const account = async (label:string,platform = 'YouTube') => {
    const customer = (await call('/customers','POST',{name:label,group:label})).json().id as string;
    return (await call('/accounts','POST',{customerId:customer,platform,handle:'@'+label})).json().id as string;
  };
  const connect = async (id:string,provider:string) => {
    assert.equal((await call('/providers/'+provider,'PUT',{clientId:'fixture',clientSecret:'fixture-secret'})).statusCode,200);
    const signIn = new URL((await call('/accounts/'+id+'/connect','POST',{})).json().url);
    const callback = await call('/oauth/callback/'+provider+'?code=test&state='+signIn.searchParams.get('state'));
    assert.equal(callback.headers.location,'/?connection=ok#connections');
  };
  return {...instance,call,account,connect};
}

test('multi-year analysis and PDF exports retain sparse data, comparison dates and coverage',async t => {
  const {app,db,call,account} = await localApp();
  t.after(() => app.close());
  const id = await account('Example');
  const other = await account('Comparison');
  const empty = await account('Empty');
  for (const [accountId,day,value] of [[id,'2023-01-01',12],[id,'2024-02-29',0],[id,'2026-12-01',30],
    [id,'2026-12-08',null],[other,'2018-01-01',4],[other,'2020-12-31',18]] as const) {
    addObservations(db,[{accountId,day,metric:'views',value,status:value === null ? 'pending' : 'observed',currency:'',source:'api'}]);
  }
  const available = '/analysis/available-period?';
  assert.deepEqual((await call(available+new URLSearchParams({customerGroup:'Example',platform:'YouTube'}))).json(),
    {period:{start:'2023-01-01',end:'2026-12-01'}});
  assert.deepEqual((await call(available+'accountId='+other)).json(),{period:{start:'2018-01-01',end:'2020-12-31'}});
  assert.deepEqual((await call(available+'accountId='+empty)).json(),{period:null});
  const selection = {...range,accountId:id,compareMode:'custom' as const,compareStart:'2018-01-01',compareEnd:'2020-12-31',compareAccountId:other};
  const request = await call('/analysis?'+new URLSearchParams(selection));
  assert.equal(request.statusCode,200,request.body);
  const analysis:Analysis = request.json();
  assert.equal(analysis.summary.views.value,42);
  assert.equal(analysis.summary.views.previous,22);
  assert.equal(analysis.summary.views.difference,null);
  assert.equal(analysis.summary.views.coverage.pending,1);
  assert.equal(analysis.summary.views.coverage.missing,periodDays(range.start,range.end)-4);
  assert.equal(analysis.summary.views.daily?.days,3);
  assert.equal(analysis.series.length,0);
  const trend = metricTrend(analysis,'views');
  assert.equal(trend.interval,'month');
  assert.equal(trend.points[0].value,12);
  assert.equal(trend.points.find(point => point.start === '2024-02-01')?.value,0);
  assert.equal(trend.points[1].value,null);

  const pdfOptions = {...selection,language:'de',color:'#7050df',layout:'standard',metrics:['views'],metricCharts:{views:'area'}};
  const preview = await call('/reports/preview','POST',pdfOptions);
  assert.equal(preview.statusCode,200);
  assert.match(preview.headers['content-type']!,/^application\/pdf/);
  assert.equal(preview.rawPayload.subarray(0,4).toString(),'%PDF');
  assert.equal((await call('/templates','POST',pdfOptions)).statusCode,200);
  const archived = await call('/reports','POST',pdfOptions);
  assert.equal(archived.statusCode,200,archived.body);
  const exported = await call('/reports/'+archived.json().id+'/pdf');
  assert.equal(exported.rawPayload.subarray(0,4).toString(),'%PDF');
  assert.deepEqual((await call('/reports')).json().map(({start,end}:Period) => ({start,end})),[range]);
  assert.equal((await call('/reports/preview','POST',{...pdfOptions,accountId:empty})).statusCode,200);
  assert.equal((await call('/reports/preview','POST',{...pdfOptions,start:range.end,end:range.start})).statusCode,400);
  assert.equal((await call('/analysis?start=2023-02-29&end=2026-12-08')).statusCode,400);

  const wide:Analysis = (await call('/analysis?start=1900-01-01&end=2026-12-08&accountId='+id)).json();
  assert.equal(wide.summary.views.value,42);
  assert.equal(wide.months.length,0);
  assert.equal(metricTrend(wide,'views').interval,'year');
  assert.ok(wide.yearRanges?.length && wide.yearRanges.length <= 120);
});

test('YouTube saves completed chunks and skips their covered dates when resuming after a rate limit',async t => {
  const now = new Date('2026-12-08T15:00:00Z');
  t.mock.timers.enable({apis:['Date'],now});
  const {app,db,call,account,connect} = await localApp();
  t.after(() => app.close());
  const windows:Period[] = [];
  let blocked = true, snapshots = 0;
  t.mock.method(globalThis,'fetch',async (input:URL|string) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({access_token:'fixture-access',expires_in:3600});
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/youtube/v3/channels') {
      if (url.searchParams.get('part') === 'statistics,contentDetails') snapshots++;
      return Response.json({items:[{id:'sample',snippet:{title:'Sample',publishedAt:'2019-11-08T12:00:00Z'}}]});
    }
    assert.equal(url.hostname,'youtubeanalytics.googleapis.com');
    const start = url.searchParams.get('startDate')!, end = url.searchParams.get('endDate')!;
    windows.push({start,end});
    assert.equal(Number(url.searchParams.get('maxResults')),periodDays(start,end));
    assert.ok(periodDays(start,end) <= 366);
    if (blocked && windows.length === 2) return Response.json({error:{code:429}},{status:429,headers:{'retry-after':'90'}});
    const keys = url.searchParams.get('metrics')!.split(',');
    return Response.json({columnHeaders:['day',...keys].map(name => ({name})),
      rows:[...dateWindows({start,end},1)].map(({start:day}) => [day,...keys.map(() => 1)])});
  });
  const id = await account('Channel');
  await connect(id,'YouTube');
  const path = '/accounts/'+id+'/sync';
  assert.equal((await call(path,'POST',range)).statusCode,429);
  assert.equal(db.prepare("SELECT count(*) AS count FROM observations WHERE metric='views' AND status='observed'").get()?.count,366);
  assert.equal((await call(path,'POST',range)).statusCode,429);
  assert.equal(windows.length,2);
  blocked = false;
  t.mock.timers.setTime(now.getTime()+91_000);
  const result = await call(path,'POST',range);
  assert.equal(result.statusCode,200,result.body);
  assert.equal(windows.filter(window => window.start === range.start).length,1);
  const batches = [windows[0],...windows.slice(2)];
  assert.equal(batches.at(-1)?.end,range.end);
  batches.slice(1).forEach(({start},index) => assert.equal(start,dayOffset(batches[index].end,1)));
  assert.equal(db.prepare("SELECT SUM(value) AS total FROM observations WHERE metric='views'").get()?.total,periodDays(range.start,range.end));
  assert.equal(snapshots,1);
  assert.equal((await call(path,'POST',{...batches[0],refreshExisting:true})).statusCode,200);
  assert.equal(windows.filter(window => window.start === range.start).length,2);
  assert.equal(db.prepare("SELECT SUM(value) AS total FROM observations WHERE metric='views'").get()?.total,periodDays(range.start,range.end));
});

test('Instagram fetches only the retained insight history in non-overlapping requests',async t => {
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-09T15:00:00Z')});
  const {app,db,call,account,connect} = await localApp();
  t.after(() => app.close());
  const windows:Period[] = [];
  t.mock.method(globalThis,'fetch',async (input:URL|string) => {
    const url = new URL(input);
    assert.equal(url.hostname,'graph.facebook.com');
    if (url.pathname.endsWith('/oauth/access_token')) return Response.json({access_token:'fixture-meta'});
    if (url.pathname.endsWith('/me/accounts')) return Response.json({data:[{id:'page',name:'Page',access_token:'fixture-page',
      instagram_business_account:{id:'sample',username:'sample'}}]});
    if (url.pathname.endsWith('/sample/insights')) {
      const start = url.searchParams.get('since')!, until = url.searchParams.get('until')!;
      const end = dayOffset(until,-1);
      windows.push({start,end});
      assert.equal(periodDays(start,end),30);
      return Response.json({data:[{values:[{value:3,end_time:until+'T00:00:00Z'}]}]});
    }
    return Response.json({});
  });
  const id = await account('Instagram','Instagram');
  await connect(id,'Instagram');
  const result = await call('/accounts/'+id+'/sync','POST',range);
  assert.equal(result.statusCode,200,result.body);
  assert.equal(result.json().history,'limited');
  assert.equal(windows.length,3);
  assert.equal(windows[0].start,dayOffset('2026-12-09',-90));
  assert.equal(windows.at(-1)?.end,range.end);
  windows.slice(1).forEach(({start},index) => assert.equal(start,dayOffset(windows[index].end,1)));
  assert.equal(db.prepare("SELECT count(*) AS count FROM observations WHERE metric='reach' AND status='observed'").get()?.count,3);
});

test('history and reports backfill missing daily views without replacing lifetime counters or refetching settled days',async t => {
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-08T15:00:00Z')});
  const {app,db,call,account,connect} = await localApp();
  t.after(() => app.close());
  const id = await account('Example');
  const chosen = {start:'2019-11-08',end:'2026-12-08',accountId:id,compareMode:'custom' as const,
    compareStart:'2019-11-08',compareEnd:'2026-12-08'};
  assert.equal((await call('/contents','POST',{accountId:id,title:'Fixture video',kind:'Video',published:chosen.start,views:1909,
    likes:null,comments:null,shares:null})).statusCode,200);
  const existing = {start:'2026-11-01',end:'2026-11-28'};
  addObservations(db,[...dateWindows(existing,1)].map(({start:day},index) => ({accountId:id,day,metric:'views',value:index%2,
    status:'observed',currency:'',source:'api'})));

  const seen:Period[] = [];
  let markStarted!:()=>void, unblock!:()=>void;
  const started = new Promise<void>(resolve => {markStarted = resolve;});
  const blocked = new Promise<void>(resolve => {unblock = resolve;});
  let canLoad = true;
  t.mock.method(globalThis,'fetch',async (input:URL|string) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({access_token:'fixture-access',expires_in:3600});
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/youtube/v3/channels' && url.searchParams.has('mine')) {
      return Response.json({items:[{id:'sample',snippet:{title:'Sample'}}]});
    }
    if (url.hostname === 'www.googleapis.com' && url.pathname === '/youtube/v3/channels') return Response.json({items:[]});
    assert.equal(url.hostname,'youtubeanalytics.googleapis.com');
    assert.equal(url.searchParams.get('metrics'),'views');
    assert.ok(canLoad,'Settled historical windows should be reused');
    const period = {start:url.searchParams.get('startDate')!,end:url.searchParams.get('endDate')!};
    assert.ok(periodDays(period.start,period.end) <= 366);
    assert.ok(period.start > existing.end || period.end < existing.start,'Avoid fetching the 28 recorded days');
    seen.push(period);
    if (seen.length === 1) {markStarted();await blocked;}
    return Response.json({columnHeaders:[{name:'day'},{name:'views'}],
      rows:period.start === chosen.start ? [[chosen.start,100]] : []});
  });
  await connect(id,'YouTube');
  const analysisPath = '/analysis?'+new URLSearchParams(chosen);
  const before = (await call(analysisPath)).json() as Analysis;
  assert.equal(before.summary.views.value,14);
  assert.equal(before.summary.views.coverage.observed,28);
  assert.equal(before.summary.views.coverage.expected,2588);
  assert.equal(isPartialValue(before.summary.views.value,before.summary.views.coverage),true);

  const job = (await call('/history','POST',{...chosen,metrics:['views']})).json() as HistoryProgress;
  await started;
  try {
    const progress = (await call('/history/'+job.id)).json() as HistoryProgress;
    assert.equal(progress.status,'running');
    assert.ok(progress.total > 1);
    assert.equal(progress.completed,0);
    assert.equal(progress.current?.start,chosen.start);
    const same = (await call('/history','POST',{...chosen,metrics:['views']})).json() as HistoryProgress;
    assert.equal(same.id,job.id);
  } finally {unblock();}

  const options = {...chosen,language:'de',color:'#7050df',layout:'standard',metrics:['views'],metricCharts:{views:'area'}};
  const preview = await call('/reports/preview','POST',options);
  assert.equal(preview.statusCode,200);
  const finished = (await call('/history/'+job.id)).json() as HistoryProgress;
  assert.equal(finished.status,'done');
  assert.equal(finished.failed,0);
  assert.equal(finished.completed,seen.length);
  assert.equal(seen.at(-1)?.end,'2026-12-07');
  const after = (await call(analysisPath)).json() as Analysis;
  assert.equal(after.summary.views.value,114);
  assert.equal(after.summary.views.coverage.observed,29);
  assert.equal(after.summary.views.coverage.pending,4);
  assert.equal(after.summary.views.coverage.notReturned,2555);
  assert.equal(after.summary.views.coverage.missing,0);
  assert.equal(after.summary.views.difference,null);
  assert.equal((await call('/contents?'+new URLSearchParams(chosen))).json().items[0].views,1909);

  canLoad = false;
  const previousCalls = seen.length;
  const report = await call('/reports','POST',options);
  assert.equal(report.statusCode,200,report.body);
  assert.equal((await call('/reports/'+report.json().id+'/pdf')).rawPayload.subarray(0,4).toString(),'%PDF');
  assert.equal(seen.length,previousCalls);
});
