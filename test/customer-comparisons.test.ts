import test from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../src/server/app.ts';
import { addObservations } from '../src/server/store.ts';
import { dayOffset, type Analysis, type Observation } from '../src/shared/model.ts';
import { comparisonPeriod, completedMonths } from '../src/shared/periods.ts';

const calls = async () => {
  const {app,db} = await makeApp({database:':memory:',assets:false});
  return {app,db,call:(url:string,method:'GET'|'POST'|'PUT'|'DELETE' = 'GET',payload?:object) =>
    app.inject({url:'/api'+url,method,payload,headers:{host:'127.0.0.1:3000'}})};
};

test('customer deletion removes linked data and stops queued delivery while preserving PDF archive',async t => {
  const {app,db,call} = await calls();
  t.after(() => app.close());
  const customerId = (await call('/customers','POST',{name:'To remove'})).json().id;
  const otherId = (await call('/customers','POST',{name:'To retain'})).json().id;
  const accountId = (await call('/accounts','POST',{customerId,platform:'YouTube',handle:'@delete'})).json().id;
  const otherAccount = (await call('/accounts','POST',{customerId:otherId,platform:'YouTube',handle:'@keep'})).json().id;
  for (const id of [accountId,otherAccount]) {
    const saved = await call('/observations','POST',{accountId:id,day:'2026-01-21',metric:'views',value:42,status:'observed'});
    assert.equal(saved.statusCode,200,saved.body);
    db.prepare('INSERT INTO secrets VALUES (?,?)').run('account:'+id,'test ciphertext only');
  }
  const opts = {customerId,title:'Stored before deletion',start:'2026-01-21',end:'2026-01-21',
    metrics:['views'],chart:'area',color:'#7050df',language:'de',layout:'standard'};
  const exported = await call('/reports','POST',opts);
  assert.equal(exported.statusCode,200,exported.body);
  const reportId = exported.json().id;
  const templateId = (await call('/templates','POST',opts)).json().id;
  const rule = await call('/automations','PUT',{kind:'reports',scope:'customer',target:customerId,enabled:true,
    hour:8,every:1,mode:'latest',templateId,recipients:['report@example.org']});
  assert.equal(rule.statusCode,200,rule.body);
  db.prepare("INSERT INTO jobs(id,ruleId,customerId,due,status,reportId) VALUES ('job',?,?,?,'done',?)")
    .run(rule.json().id,customerId,'2026-01-22T08:00:00.000Z',reportId);
  db.prepare("UPDATE reports SET delivery='review' WHERE id=?").run(reportId);
  db.prepare("INSERT INTO deliveries VALUES (?,?,'queued')").run(reportId,'report@example.org');

  const deleted = await call('/customers/'+customerId,'DELETE');
  assert.equal(deleted.statusCode,200,deleted.body);
  assert.equal((await call('/customers/'+customerId,'DELETE')).statusCode,404);
  assert.deepEqual((await call('/state')).json().customers.map((item:{id:string}) => item.id),[otherId]);
  for (const table of ['accounts','observations','secrets']) {
    assert.equal(db.prepare('SELECT count(*) AS count FROM '+table).get()?.count,1);
  }
  for (const table of ['rules','jobs','deliveries']) {
    assert.equal(db.prepare('SELECT count(*) AS count FROM '+table).get()?.count,0);
  }
  assert.equal((await call('/reports')).json()[0].delivery,'archived');
  assert.equal((await call('/reports/'+reportId+'/pdf')).rawPayload.subarray(0,4).toString(),'%PDF');
});

test('comparison presets choose complete months and handle leap days',() => {
  const four = completedMonths(4,'2026-12-07');
  assert.deepEqual(four,{start:'2026-08-01',end:'2026-11-30'});
  assert.deepEqual(comparisonPeriod(four),{start:'2026-04-01',end:'2026-07-31'});
  assert.deepEqual(comparisonPeriod({...four,compareMode:'month'}),{start:'2026-07-01',end:'2026-07-31'});
  assert.deepEqual(comparisonPeriod({...four,compareMode:'year'}),{start:'2025-08-01',end:'2025-11-30'});
  assert.deepEqual(comparisonPeriod({start:'2024-02-29',end:'2024-03-15',compareMode:'year'}),{start:'2023-02-28',end:'2023-03-15'});
});

test('daily comparison handles unequal period lengths and reports incomplete coverage',async t => {
  const {app,db,call} = await calls();
  t.after(() => app.close());
  const customerId = (await call('/customers','POST',{name:'Calendar test'})).json().id;
  const accountId = (await call('/accounts','POST',{customerId,platform:'YouTube',handle:'@test'})).json().id;
  const entries:Observation[] = [];
  for (let day='2026-02-01';day<='2026-03-31';day=dayOffset(day,1)) {
    const current = day >= '2026-03-01';
    entries.push({accountId,day,metric:'clicks',value:current ? 20 : 10,status:'observed',currency:'',source:'import'});
    if (day !== '2026-03-31') entries.push({accountId,day,metric:'subscribersGained',value:current ? 2 : 1,status:'observed',currency:'',source:'import'});
    if (day >= '2026-02-28') entries.push({accountId,day,metric:'followers',value:120,status:'observed',currency:'',source:'import'});
  }
  addObservations(db,entries);
  const response = await call('/analysis?start=2026-03-01&end=2026-03-31&compareMode=month&accountId='+accountId);
  assert.equal(response.statusCode,200,response.body);
  const result:Analysis = response.json();
  assert.equal(result.summary.clicks.difference,340);
  assert.equal(result.summary.clicks.dailyDifference,10);
  assert.equal(result.summary.clicks.dailyChange,100);
  assert.deepEqual(result.summary.clicks.daily,{value:20,days:31,expected:31});
  assert.deepEqual(result.summary.clicks.previousDaily,{value:10,days:28,expected:28});
  assert.deepEqual(result.summary.subscribersGained.daily,{value:2,days:30,expected:31});
  assert.equal(result.summary.subscribersGained.dailyDifference,null);
  assert.equal(result.summary.followers.daily,null);
  assert.equal(result.months[0].metrics.clicks.daily?.value,20);
});
