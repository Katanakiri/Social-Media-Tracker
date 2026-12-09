import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import nodemailer from 'nodemailer';
import { makeApp } from '../src/server/app.ts';
import { saveBackup, restoreBackup } from '../src/server/backup.ts';
import { openStore } from '../src/server/store.ts';

const options = {start:'2026-10-07',end:'2026-10-07',metrics:['views','likes'],
  metricCharts:{views:'area'},overviewChart:true,color:'#7657e8',layout:'standard',language:'en'};

test('group reports keep their member list and manual mail uses the confirmed saved address',async t => {
  const {app,db} = await makeApp({database:':memory:',assets:false});
  t.after(() => app.close());
  const mail: Array<{to:string;subject:string;attachments:Array<{content:Buffer}>}> = [];
  const verify = t.mock.fn(async () => true);
  t.mock.method(nodemailer,'createTransport',() => ({
    sendMail:async (message:typeof mail[number]) => {
      mail.push(message);
      return {accepted:[message.to]};
    },
    verify,close() {},
  }));
  const call = (path:string,method:'GET'|'POST'|'PUT' = 'GET',payload?:object) =>
    app.inject({url:'/api'+path,method,payload,headers:{host:'127.0.0.1:3000'}});
  const first = await call('/customers','POST',{name:'Studio Nord',group:'Studio',email:'nord@example.org'});
  const second = await call('/customers','POST',{name:'Studio West',group:'Studio',email:'west@example.org'});
  const outside = await call('/customers','POST',{name:'Other',email:'other@example.org'});
  const north = first.json().id, west = second.json().id, other = outside.json().id;

  for (const [customerId,value] of [[north,12],[west,20],[other,50]] as Array<[string,number]>) {
    const account = await call('/accounts','POST',{customerId,platform:'YouTube',handle:'@'+customerId});
    assert.equal(account.statusCode,200,account.body);
    const row = await call('/observations','POST',{accountId:account.json().id,day:options.start,metric:'views',value,status:'observed'});
    assert.equal(row.statusCode,200,row.body);
  }
  const analysis = await call('/analysis?'+new URLSearchParams({start:options.start,end:options.end,customerGroup:'Studio'}));
  assert.equal(analysis.json().summary.views.value,32);

  const invalidCharts = await call('/reports','POST',{...options,customerGroup:'Studio',metricCharts:{comments:'bar'}});
  assert.equal(invalidCharts.statusCode,400);
  const report = await call('/reports','POST',{...options,customerGroup:'Studio'});
  assert.equal(report.statusCode,200,report.body);
  const reportId = report.json().id;
  const entry = (await call('/reports')).json().find((item:{id:string}) => item.id === reportId);
  assert.equal(entry.title,'Social Media Report');
  assert.deepEqual(entry.customerIds,[north,west]);
  const separate = await call('/reports/separate','POST',{...options,customerGroup:'Studio'});
  assert.equal(separate.statusCode,200,separate.body);
  assert.equal(separate.json().ids.length,2);
  assert.deepEqual(db.prepare('SELECT customerIds FROM reports WHERE id=?').get(separate.json().ids[0])?.customerIds,JSON.stringify([north]));

  const set = await call('/smtp','PUT',{host:'smtp.example.org',port:587,from:'tracker@example.org',secure:false,user:'',password:''});
  assert.equal(set.statusCode,200,set.body);
  assert.equal((await call('/smtp/verify','POST',{})).statusCode,200);
  assert.equal(verify.mock.callCount(),1);
  const delivery = '/reports/'+reportId+'/send';
  assert.equal((await call(delivery,'POST',{customerId:other,email:'other@example.org'})).statusCode,409);
  assert.equal((await call(delivery,'POST',{customerId:north,email:'wrong@example.org'})).statusCode,409);
  assert.equal(mail.length,0);
  const sent = await call(delivery,'POST',{customerId:north,email:'nord@example.org'});
  assert.deepEqual(sent.json(),{delivery:'sent',alreadySent:false});
  const repeated = await call(delivery,'POST',{customerId:north,email:'nord@example.org'});
  assert.deepEqual(repeated.json(),{delivery:'sent',alreadySent:true});
  assert.equal(mail.length,1);
  assert.equal(mail[0].to,'nord@example.org');
  assert.equal(mail[0].subject,'Social Media Report');
  assert.equal(mail[0].attachments[0].content.subarray(0,4).toString(),'%PDF');
});

test('legacy tracker backups are restored and upgraded with reports and customers intact',async t => {
  const directory = await mkdtemp(join(tmpdir(),'smt-legacy-'));
  t.after(() => rm(directory,{recursive:true,force:true}));
  const source = openStore(join(directory,'old.sqlite'));
  const backupPath = join(directory,'backup.sqlite');
  try {
    source.exec(`ALTER TABLE customers DROP COLUMN email;
      ALTER TABLE reports DROP COLUMN customerIds;
      ALTER TABLE accounts DROP COLUMN connectionLabel;
      ALTER TABLE accounts DROP COLUMN connectionImage;
      ALTER TABLE accounts DROP COLUMN createdAt;
      ALTER TABLE accounts DROP COLUMN monitoring;
      DROP TABLE youtube_public_samples;
      DROP TABLE youtube_public_reports;
      DROP TABLE youtube_upload_scans;
      DROP TABLE youtube_video_details;
      DROP INDEX contents_account_views;
      DROP TABLE youtube_totals;
      INSERT INTO customers (id,workspace,name,"group",color,demo) VALUES ('old','local','Existing customer','Existing group','#7657e8',0);
      INSERT INTO reports VALUES ('saved','local','Old report','2026-01-01','2026-01-01','2026-01-02','archived',X'25504446');
      PRAGMA user_version=1;`);
    await saveBackup(source,backupPath);
  } finally { source.close(); }
  const restored = join(directory,'restored');
  await restoreBackup(backupPath,restored);
  const migrated = openStore(join(restored,'tracker.sqlite'));
  try {
    assert.equal(migrated.prepare('PRAGMA user_version').get()?.user_version,7);
    assert.deepEqual({...migrated.prepare('SELECT name,email FROM customers WHERE id=?').get('old')},{name:'Existing customer',email:''});
    assert.equal(migrated.prepare('SELECT customerIds FROM reports WHERE id=?').get('saved')?.customerIds,'[]');
  } finally { migrated.close(); }
});
