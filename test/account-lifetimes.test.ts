import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../src/server/app.ts';
import { addObservations } from '../src/server/store.ts';
import { dailyBaseline, isPartialValue, type Analysis, type HistoryProgress, type Observation, type Platform, type Query } from '../src/shared/model.ts';
import { dateWindows, periodDays, type Period } from '../src/shared/periods.ts';

async function localApp() {
  const instance = await makeApp({database:':memory:',assets:false});
  const call = (path:string,method:'GET'|'POST'|'PUT' = 'GET',payload?:object) =>
    instance.app.inject({url:'/api'+path,method,payload,headers:{host:'127.0.0.1:3000'}});
  const account = async (label:string,platform:Platform,group = 'Studios') => {
    const customerId = (await call('/customers','POST',{name:label,group})).json().id as string;
    return (await call('/accounts','POST',{customerId,platform,handle:'@'+label})).json().id as string;
  };
  const analyze = async (query:Query):Promise<Analysis> => {
    const params = new URLSearchParams(Object.entries(query));
    const response = await call('/analysis?'+params);
    assert.equal(response.statusCode,200,response.body);
    return response.json();
  };
  return {...instance,call,account,analyze};
}

test('YouTube stores the official channel creation time and excludes earlier days from history requests',async t => {
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-08T15:00:00Z')});
  const {app,db,call,account,analyze} = await localApp();
  t.after(() => app.close());
  const id = await account('YouTube fixture','YouTube');
  const stamp = '2024-06-02T03:00:00Z';
  const creation = '2024-06-01';
  let metadataCalls = 0, snapshotCalls = 0;
  let publishedAt:string|undefined;
  const historyRequests:Period[] = [];
  t.mock.method(globalThis,'fetch',async (input:URL|string) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({access_token:'access',refresh_token:'refresh',expires_in:3600});
    if (url.pathname === '/youtube/v3/channels') {
      if (url.searchParams.has('mine')) return Response.json({items:[{id:'sample',snippet:{title:'Sample',publishedAt}}]});
      if (url.searchParams.get('part') === 'statistics,contentDetails') {
        snapshotCalls++;
        return Response.json({items:[{id:'sample'}]});
      }
      metadataCalls++;
      assert.equal(url.searchParams.get('id'),'sample');
      assert.equal(url.searchParams.get('fields'),'items(id,snippet(publishedAt))');
      return Response.json({items:[{id:'other',snippet:{publishedAt:'2019-01-01T10:00:00Z'}},{id:'sample',snippet:{publishedAt:stamp}}]});
    }
    assert.equal(url.hostname,'youtubeanalytics.googleapis.com');
    const start = url.searchParams.get('startDate')!, end = url.searchParams.get('endDate')!;
    assert.ok(start >= creation);
    historyRequests.push({start,end});
    return Response.json({columnHeaders:[{name:'day'},{name:'views'}],rows:[...dateWindows({start,end},1)].map(({start:day}) => [day,0])});
  });
  assert.equal((await call('/providers/YouTube','PUT',{clientId:'fixture',clientSecret:'fixture-secret'})).statusCode,200);
  const connect = async () => {
    const signIn = new URL((await call('/accounts/'+id+'/connect','POST',{})).json().url);
    const callback = await call('/oauth/callback/YouTube?code=test&state='+signIn.searchParams.get('state'));
    assert.equal(callback.headers.location,'/?connection=ok#connections');
    return (await call('/state')).json().accounts[0].createdAt;
  };

  assert.equal(await connect(),null);
  addObservations(db,[{accountId:id,day:'2019-11-08',metric:'views',value:1909,status:'observed',currency:'',source:'import'}]);
  const earlier = {accountId:id,start:'2019-11-08',end:'2023-12-31'};
  const job = (await call('/history','POST',{...earlier,metrics:['views']})).json() as HistoryProgress;
  const preview = await call('/reports/preview','POST',{...earlier,language:'de',color:'#7050df',layout:'compact',metrics:['views']});
  assert.equal(preview.statusCode,200);
  const progress = (await call('/history/'+job.id)).json() as HistoryProgress;
  assert.deepEqual([progress.status,progress.total,progress.failed,progress.metadataUpdated],['done',0,0,true]);
  const available = await call('/analysis/available-period','POST',{accountId:id});
  assert.deepEqual(available.json(),{period:{start:creation,end:'2026-12-07'}});
  assert.equal(metadataCalls,1);
  const before = (await analyze(earlier)).summary.views;
  assert.equal(before.value,null);
  assert.deepEqual(before.coverage,{expected:0,observed:0,beforeCreation:periodDays(earlier.start,earlier.end),
    missing:0,pending:0,restricted:0,unavailable:0,zeroDays:0,notReturned:0});
  assert.equal((await call('/accounts/'+id+'/sync','POST',earlier)).statusCode,200);
  assert.equal(snapshotCalls,1);
  assert.deepEqual(historyRequests,[]);

  const present = {...earlier,end:'2024-06-02'};
  const options = {...present,language:'en',color:'#7050df',layout:'standard',metrics:['views']};
  const report = await call('/reports','POST',options);
  assert.equal(report.statusCode,200,report.body);
  assert.equal((await call('/reports/'+report.json().id+'/pdf')).rawPayload.subarray(0,4).toString(),'%PDF');
  assert.deepEqual(historyRequests,[{start:creation,end:present.end}]);
  const stat = (await analyze(present)).summary.views;
  assert.equal(stat.value,0);
  assert.equal(stat.coverage.zeroDays,2);
  assert.equal(stat.coverage.expected,2);
  assert.equal(stat.previousCoverage.expected,0);
  assert.equal(stat.difference,null);
  assert.equal(dailyBaseline(stat),null);
  assert.equal(isPartialValue(stat.value,stat.coverage),false);
  assert.equal((await call('/state')).json().accounts[0].createdAt,'2024-06-02T03:00:00.000Z');

  // Reauthorization keeps a verified date if the next OAuth response omits it.
  publishedAt = stamp;
  assert.equal(await connect(),'2024-06-02T03:00:00.000Z');
  publishedAt = undefined;
  assert.equal(await connect(),'2024-06-02T03:00:00.000Z');
  assert.equal((await call('/reports/preview','POST',options)).statusCode,200);
  assert.equal(historyRequests.length,1);
  assert.equal(metadataCalls,1);
});

test('mixed customer reports count each account from creation and compare matching account cohorts',async t => {
  const {app,db,call,account,analyze} = await localApp();
  t.after(() => app.close());
  const north = await account('North','YouTube');
  const west = await account('West','Instagram');
  const unknown = await account('Unknown age','Facebook','Independent');
  const setCreation = db.prepare('UPDATE accounts SET createdAt=? WHERE id=?');
  setCreation.run('2026-01-02T18:00:00Z',north);
  setCreation.run('2026-01-04T18:00:00Z',west);
  const put = (accountId:string,day:string,value:number|null,status:Observation['status']='observed') =>
    addObservations(db,[{accountId,day,metric:'views',value,status,currency:'',source:'manual'}]);
  put(north,'2025-01-01',1000);
  for (const [index,{start}] of [...dateWindows({start:'2026-01-02',end:'2026-01-06'},1)].entries()) put(north,start,index === 0 ? 0 : 5);
  put(west,'2026-01-04',20);
  put(west,'2026-01-05',null,'pending');
  put(west,'2026-01-06',null,'unavailable');
  put(unknown,'2026-01-05',0);
  const scope = {customerGroup:'Studios',start:'2026-01-01',end:'2026-01-06'};
  const mixed = await analyze(scope);
  assert.deepEqual(mixed.summary.views.coverage,{observed:6,expected:8,beforeCreation:4,zeroDays:1,
    missing:0,pending:1,unavailable:1,restricted:0,notReturned:0});
  assert.equal(mixed.summary.views.value,40);
  assert.equal(isPartialValue(mixed.summary.views.value,mixed.summary.views.coverage),true);
  assert.deepEqual(mixed.summary.views.daily,{days:3,expected:5,value:10});
  assert.deepEqual(mixed.series.map(row => row.views),[null,0,5,25,null,null]);
  assert.equal(mixed.accounts.find(row => row.id === west)?.views.coverage.expected,3);
  assert.equal(mixed.summary.followers.previousCoverage.beforeCreation,2);
  const {period} = (await call('/analysis/available-period','POST',{customerGroup:'Studios'})).json();
  assert.deepEqual(period,{start:'2026-01-02',end:'2026-01-06'});
  const withoutDate = (await analyze({start:scope.start,end:scope.end,accountId:unknown})).summary.views;
  assert.deepEqual([withoutDate.coverage.expected,withoutDate.coverage.beforeCreation,withoutDate.coverage.missing],[6,0,5]);

  const options = {...scope,language:'de',color:'#7050df',layout:'compact',metrics:['views','followers'],overviewChart:true};
  assert.equal((await call('/reports/preview','POST',options)).statusCode,200);
  const report = await call('/reports','POST',options);
  assert.equal(report.statusCode,200,report.body);
  assert.match((await call('/reports/'+report.json().id+'/pdf')).headers['content-type']!,/^application\/pdf/);

  const enteringPeriod = {...scope,start:'2026-01-03',end:'2026-01-04',compareStart:'2026-01-02',compareEnd:'2026-01-03'};
  const entering = (await analyze(enteringPeriod)).summary.views;
  assert.equal(entering.coverage.observed,entering.coverage.expected);
  assert.equal(entering.comparisonLimitation,'accountLifetime');
  assert.equal(entering.change,null);
  assert.equal(entering.dailyDifference,null);
  assert.equal(dailyBaseline(entering),null);
  assert.equal((await analyze({...enteringPeriod,compareAccountId:north})).summary.views.dailyDifference,12.5);

  put(west,'2026-01-05',20);
  put(west,'2026-01-06',30);
  const stable = (await analyze({...scope,start:'2026-01-05',compareStart:'2026-01-04',compareEnd:'2026-01-05'})).summary.views;
  assert.equal(stable.comparisonLimitation,undefined);
  assert.equal(stable.dailyDifference,5);
  assert.equal(stable.dailyChange,20);
});
