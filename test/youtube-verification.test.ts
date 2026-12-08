import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../src/server/app.ts';
import { addObservations } from '../src/server/store.ts';
import { dayOffset, isPartialValue, type Analysis, type Observation } from '../src/shared/model.ts';
import { dateWindows } from '../src/shared/periods.ts';

async function fixture(t:TestContext) {
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-08T15:00:00Z')});
  const instance = await makeApp({database:':memory:',assets:false});
  t.after(() => instance.app.close());
  const call = (path:string,method:'GET'|'POST'|'PUT' = 'GET',payload?:object) =>
    instance.app.inject({url:'/api'+path,method,payload,headers:{host:'127.0.0.1:3000'}});
  const customerId = (await call('/customers','POST',{name:'Verification fixture'})).json().id as string;
  const accountId = (await call('/accounts','POST',{customerId,platform:'YouTube',handle:'@sample'})).json().id as string;
  const connect = async () => {
    assert.equal((await call('/providers/YouTube','PUT',{clientId:'fixture',clientSecret:'fixture-secret'})).statusCode,200);
    const url = new URL((await call('/accounts/'+accountId+'/connect','POST',{})).json().url);
    assert.equal((await call('/oauth/callback/YouTube?code=test&state='+url.searchParams.get('state'))).headers.location,'/?connection=ok#connections');
  };
  const analyze = async (start:string,end:string):Promise<Analysis> =>
    (await call('/analysis?'+new URLSearchParams({accountId,start,end}))).json();
  return {...instance,call,accountId,connect,analyze};
}

test('a dimensionless YouTube total verifies 7,544 views while 2,102 of 3,811 days have values',async t => {
  const {db,call,accountId,connect,analyze} = await fixture(t);
  const end = '2026-11-28';
  const firstDay = dayOffset(end,-3810);
  const start = dayOffset(firstDay,-10);
  let totalRequests = 0;
  t.mock.method(globalThis,'fetch',async (input:URL|string) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({access_token:'access',expires_in:3600});
    if (url.pathname === '/youtube/v3/channels') return Response.json({
      items:[{id:'sample',snippet:{title:'Sample',publishedAt:dayOffset(firstDay,1)+'T02:30:00Z'}}],
    });
    assert.equal(url.hostname,'youtubeanalytics.googleapis.com');
    assert.equal(url.searchParams.get('dimensions'),null);
    assert.equal(url.searchParams.get('sort'),null);
    assert.equal(url.searchParams.get('startDate'),firstDay);
    assert.equal(url.searchParams.get('endDate'),end);
    assert.equal(url.searchParams.get('ids'),'channel==sample');
    totalRequests++;
    const metrics = url.searchParams.get('metrics')!.split(',');
    assert.deepEqual(metrics.sort(),['likes','shares','views']);
    return Response.json({columnHeaders:[{name:'shares'},{name:'views'},{name:'likes'}],rows:[[null,7544,2]]});
  });
  await connect();
  const days = [...dateWindows({start:firstDay,end},1)];
  const put = (day:string,metric:Observation['metric'],value:number|null):Observation =>
    ({accountId,day,metric,value,currency:'',source:'api',status:value === null ? 'notReturned' : 'observed'});
  addObservations(db,days.flatMap(({start:day},index) => [
    put(day,'views',index === 0 ? 0 : day === end ? 1244 : index < 2101 ? 3 : null),
    put(day,'likes',day === end ? 1 : null),
    put(day,'shares',day === end ? 1 : null),
    put(day,'comments',index === 0 ? 1 : null),
  ]));
  addObservations(db,[put(start,'views',9999)]);
  const before = (await analyze(start,end)).summary.views;
  assert.equal(before.value,7544);
  assert.equal(isPartialValue(before.value,before.coverage),true);

  const options = {accountId,start,end,language:'de',color:'#7050df',layout:'compact',metrics:['views','likes','shares','comments']};
  const preview = await call('/reports/preview','POST',options);
  assert.equal(preview.statusCode,200,preview.body);
  assert.match(preview.headers['content-type']!,/^application\/pdf/);
  const result = await analyze(start,end);
  const stat = result.summary.views;
  assert.equal(stat.value,7544);
  assert.equal(stat.coverage.totalVerified,true);
  assert.equal(isPartialValue(stat.value,stat.coverage),false);
  assert.deepEqual([stat.coverage.observed,stat.coverage.expected,stat.coverage.notReturned,stat.coverage.beforeCreation,stat.coverage.zeroDays],
    [2102,3811,1709,10,1]);
  assert.deepEqual([stat.daily?.days,stat.daily?.expected],[2102,3811]);
  assert.equal(result.byPlatform[0]?.complete,true);
  for (const metric of ['likes','shares','comments'] as const) {
    const item = result.summary[metric];
    assert.equal(item.value,1);
    assert.equal(isPartialValue(item.value,item.coverage),true);
  }
  const archived = await call('/reports','POST',options);
  assert.equal(archived.statusCode,200,archived.body);
  assert.equal((await call('/reports/'+archived.json().id+'/pdf')).rawPayload.subarray(0,4).toString(),'%PDF');
  assert.equal(totalRequests,1);
  assert.equal((await analyze(start,dayOffset(end,-1))).summary.views.coverage.totalVerified,undefined);

  addObservations(db,[{...put(end,'views',1244),source:'manual'}]);
  const edited = (await analyze(start,end)).summary.views;
  assert.equal(edited.value,7544);
  assert.equal(isPartialValue(edited.value,edited.coverage),true);
});

test('never converts a missing request or delayed period into a verified total',async t => {
  const {db,call,accountId,connect,analyze} = await fixture(t);
  const requested:string[] = [];
  t.mock.method(globalThis,'fetch',async (input:URL|string) => {
    const url = new URL(input);
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({access_token:'access',expires_in:3600});
    if (url.pathname === '/youtube/v3/channels') return Response.json({
      items:[{id:'sample',snippet:{title:'Sample',publishedAt:'2026-11-01T14:00:00Z'}}],
    });
    assert.equal(url.searchParams.get('dimensions'),'day');
    const start = url.searchParams.get('startDate')!;
    requested.push(start);
    return Response.json({columnHeaders:[{name:'day'},{name:'views'}],rows:[]});
  });
  await connect();
  const start = '2026-12-03', end = '2026-12-07';
  addObservations(db,[
    {accountId,day:start,metric:'views',value:8,status:'observed',currency:'',source:'api'},
    {accountId,day:'2026-12-04',metric:'views',value:null,status:'pending',currency:'',source:'api'},
  ]);
  const before = (await analyze(start,end)).summary.views;
  assert.deepEqual([before.coverage.missing,before.coverage.pending,before.coverage.notReturned],[1,3,0]);
  const report = await call('/reports/preview','POST',{accountId,start,end,compareStart:start,compareEnd:end,
    language:'en',color:'#7050df',layout:'standard',metrics:['views']});
  assert.equal(report.statusCode,200);
  const after = (await analyze(start,end)).summary.views;
  assert.equal(after.value,8);
  assert.equal(isPartialValue(after.value,after.coverage),true);
  assert.deepEqual([after.coverage.missing,after.coverage.pending,after.coverage.notReturned],[0,3,1]);
  assert.equal(requested.at(-1),'2026-12-04');
});
