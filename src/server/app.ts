import Fastify from 'fastify';
import statics from '@fastify/static';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { openStore, addObservations, seedDemo, transaction } from './store.ts';
import { analyze, accountList, availablePeriod, selectedAccounts } from './analysis.ts';
import { HistoryBackfill } from './history.ts';
import { expirePublicData, removePublicReportsForAccount } from './public-monitoring.ts';
import { channelIdPattern } from './youtube-public.ts';
import { SecretStore } from './secrets.ts';
import { Connectors, ProviderError, supportedProviders } from './connectors.ts';
import { archiveReport, archiveSeparateReports, groupCustomers, makePdf } from './reports.ts';
import { saveBackup } from './backup.ts';
import { exportRows, inspectImport, readImport } from './files.ts';
import { Automation, inheritedRule, ruleList, type Rule } from './automation.ts';
import { nextDue } from './schedule.ts';
import { accountScope, color, httpUrl, id, logo, metric, name, platform, reportOptions, row, scope, checkRange } from './validation.ts';
import { catchupModes, dashboardRange, observationFields, today, type Account, type Customer, type ReportOptions } from '../shared/model.ts';

const payload = <T>(schema: z.ZodType<T>, value: unknown): T => schema.parse(value);
const publicRoot = resolve('dist/web');
const identifier = z.object({ id });
const credentials = z.object({clientId:name.optional(),clientSecret:z.string().min(1).max(500).optional(),
  apiKey:z.string().trim().max(500).optional(),redirect:httpUrl.nullable().optional(),
  graphVersion:z.string().regex(/^v\d{2}\.\d$/).nullable().optional(),monetary:z.boolean().optional(),demographics:z.boolean().optional()});
const timeZone = z.string().max(80).regex(/^[A-Za-z][A-Za-z0-9/_+.-]*$/).refine(value => {
  try { new Intl.DateTimeFormat('en',{timeZone:value}); return true; }
  catch { return false; }
},'Use a valid IANA time zone');
const ruleBody = z.object({kind:z.enum(['reports','sync','backup']),scope:z.enum(['global','group','customer']),
  target:z.string().max(120),enabled:z.boolean(),hour:z.number().int().min(0).max(23),every:z.number().int().min(1).max(90),
  mode:z.enum(catchupModes),templateId:id.optional(),recipients:z.array(z.email()).max(15),useCustomerEmail:z.boolean().default(false),timeZone:timeZone.optional()});
const fileType = z.enum(['csv','xlsx']);
const importFile = z.object({format:fileType,data:z.base64().max(6_000_000)});
const column = z.number().int().min(0).max(127);
const importMapping = z.discriminatedUnion('mode',[
  z.object({mode:z.literal('long'),columns:z.partialRecord(z.enum(observationFields),column)}),
  z.object({mode:z.literal('wide'),day:column,columns:z.partialRecord(metric.exclude(['engagement']),column),
    currency:z.string().regex(/^[A-Z]{3}$/).optional()}),
]);

interface Options { database?: string; data?: string; key?: string; port?: number; demo?: boolean; timer?: boolean; assets?: boolean }
export async function makeApp(options: Options = {}) {
  const data = options.data ?? resolve('data'), port = options.port ?? 3000;
  const db = openStore(options.database ?? join(data,'tracker.sqlite'));
  const app = Fastify({bodyLimit:7_000_000, requestTimeout:45000, logger:false});
  const secrets = new SecretStore(db,options.database === ':memory:' ? undefined : options.key ?? join(data,'.key'));
  const connectors = new Connectors(db,secrets,port);
  const history = new HistoryBackfill(db,connectors);
  const automation = new Automation(db,secrets,connectors,data,history);
  expirePublicData(db);
  if (options.demo && (!db.prepare('SELECT 1 FROM customers LIMIT 1').get() || db.prepare('SELECT 1 FROM customers WHERE demo=1 LIMIT 1').get())) seedDemo(db);

  app.addHook('onRequest', async (request,reply) => {
    const host = request.headers.host ?? '';
    if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) {
      return reply.code(403).send({error:'Invalid host'});
    }
    const origin = request.headers.origin;
    if (origin && /^(POST|PUT|PATCH|DELETE)$/.test(request.method)) {
      let valid = false;
      try {
        const url = new URL(origin);
        valid = ['http:','https:'].includes(url.protocol) && (url.host === host
          || url.hostname === '127.0.0.1' && url.port === '5173' && host === '127.0.0.1:' + port);
      } catch { /* Invalid origins are rejected below. */ }
      if (!valid) return reply.code(403).send({error:'Invalid origin'});
    }
    if (request.url.startsWith('/api')) {
      reply.header('Cache-Control','no-store');
      expirePublicData(db);
    }
    reply.header('X-Content-Type-Options','nosniff').header('Referrer-Policy','no-referrer')
      .header('Content-Security-Policy',"frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof z.ZodError) return reply.code(400).send({error:error.issues.map(issue =>
      [issue.path.join('.'),issue.message].filter(Boolean).join(' ')).join('; ')});
    if (error instanceof ProviderError) return reply.code(error.code).send({error:error.message});
    const status = (error as {statusCode?:number}).statusCode;
    if (status && status < 500) return reply.code(status).send({error:'Request blocked or invalid'});
    console.error(error instanceof Error ? error.name : 'Internal error');
    return reply.code(500).send({error:'Internal error'});
  });

  const requireCustomer = (customerId: string) => {
    const customer = db.prepare("SELECT * FROM customers WHERE id=? AND workspace='local'").get(customerId);
    if (!customer) throw new ProviderError(404,'Customer not found');
    return customer as unknown as Customer;
  };
  const requireAccount = (accountId: string) => {
    const account = db.prepare(`SELECT a.* FROM accounts a JOIN customers c ON c.id=a.customerId
      WHERE a.id=? AND c.workspace='local'`).get(accountId);
    if (!account) throw new ProviderError(404,'Account not found');
    return account as unknown as Account;
  };
  const requireReport = (reportId: string) => {
    const report = db.prepare("SELECT * FROM reports WHERE workspace='local' AND id=?").get(reportId);
    if (!report) throw new ProviderError(404,'Report not found');
    return report;
  };
  const validReport = (body:unknown) => {
    const options = payload(reportOptions,body);
    if (options.customerGroup && !groupCustomers(db,options.customerGroup).length) throw new ProviderError(404,'Customer group not found');
    for (const [customerId,accountId,platform] of [
      [options.customerId,options.accountId,options.platform],
      [options.compareCustomerId,options.compareAccountId,options.comparePlatform],
    ]) {
      if (customerId) requireCustomer(customerId);
      if (!accountId) continue;
      const account = requireAccount(accountId);
      if (customerId && account.customerId !== customerId || platform && account.platform !== platform) {
        throw new ProviderError(400,'The selected account does not belong to the selected customer or platform');
      }
    }
    return options;
  };

  app.get('/api/health',async () => ({status:'ok'}));
  app.get('/api/state',async () => {
    const customers = db.prepare("SELECT * FROM customers WHERE workspace='local' ORDER BY demo,name").all() as unknown as Customer[];
    const rules = ruleList(db);
    const accounts = accountList(db).map(account => {
      const customer = customers.find(customer => customer.id === account.customerId);
      const rule = customer && inheritedRule(rules,customer,'sync');
      const active = account.monitoring ? connectors.publicConfigured() : account.connectionStatus && account.connectionStatus !== 'reauthorize';
      return {...account,nextSync:rule?.enabled && !automation.paused && active ? rule.next : null};
    });
    return {customers, accounts, supported:supportedProviders, connectors:Object.fromEntries(supportedProviders.map(provider =>
      [provider,connectors.configured(provider)])), youtubeMonitoring:connectors.publicConfigured(),
      callbackBase:'http://127.0.0.1:'+port, schedulerPaused:automation.paused, smtp:!!secrets.get('smtp')};
  });
  const customerBody = z.object({name,group:z.string().trim().max(80).default(''),color:color.default('#7657e8'),logo:logo.nullable().default(null),
    email:z.union([z.email().max(254),z.literal('')]).optional()});
  app.post('/api/customers',async request => {
    const value = payload(customerBody,request.body), customerId = randomUUID();
    db.prepare(`INSERT INTO customers (id,workspace,name,"group",logo,color,demo,email) VALUES (?,'local',?,?,?,?,0,?)`)
      .run(customerId,value.name,value.group,value.logo,value.color,value.email ?? '');
    return {id:customerId};
  });
  app.put('/api/customers/:id',async request => {
    const customerId = payload(identifier,request.params).id;
    const customer = requireCustomer(customerId);
    const value = payload(customerBody,request.body);
    db.prepare('UPDATE customers SET name=?,"group"=?,logo=?,color=?,email=? WHERE id=?')
      .run(value.name,value.group,value.logo,value.color,value.email ?? customer.email,customerId);
    return {ok:true};
  });
  app.delete('/api/customers/:id',async request => {
    const customer = requireCustomer(payload(identifier,request.params).id);
    const accounts = accountList(db,{customerId:customer.id});
    if (automation.isHandlingCustomer(customer.id) || accounts.some(account => connectors.isSyncing(account.id))) {
      throw new ProviderError(409,'Wait until the customer’s current task finishes');
    }
    transaction(db,() => {
      for (const account of accounts) {
        if (account.monitoring) removePublicReportsForAccount(db,account.id);
        secrets.remove('account:'+account.id);
      }
      db.prepare(`DELETE FROM deliveries WHERE status='queued'
        AND reportId IN (SELECT reportId FROM jobs WHERE customerId=?)`).run(customer.id);
      db.prepare(`UPDATE reports SET delivery='archived' WHERE workspace='local' AND delivery IN ('queued','review')
        AND id IN (SELECT reportId FROM jobs WHERE customerId=?)`).run(customer.id);
      db.prepare("DELETE FROM rules WHERE workspace='local' AND scope='customer' AND target=?").run(customer.id);
      db.prepare("DELETE FROM customers WHERE workspace='local' AND id=?").run(customer.id);
    });
    return {ok:true};
  });
  app.post('/api/demo',async () => { seedDemo(db); return {ok:true}; });
  app.delete('/api/demo',async () => {
    db.prepare("DELETE FROM customers WHERE workspace='local' AND demo=1").run();
    return {ok:true};
  });
  app.post('/api/accounts',async request => {
    const value = payload(z.object({customerId:id,platform,handle:name}),request.body), accountId = randomUUID();
    const customer = requireCustomer(value.customerId);
    db.prepare('INSERT INTO accounts (id,customerId,platform,handle,demo) VALUES (?,?,?,?,?)')
      .run(accountId,value.customerId,value.platform,value.handle,customer.demo);
    return {id:accountId};
  });
  app.delete('/api/accounts/:id',async request => {
    const accountId = payload(identifier,request.params).id;
    const account = requireAccount(accountId);
    if (connectors.isSyncing(accountId)) throw new ProviderError(409,'Wait until the current sync finishes');
    transaction(db,() => {
      if (account.monitoring) removePublicReportsForAccount(db,accountId);
      secrets.remove('account:' + accountId);
      db.prepare('DELETE FROM accounts WHERE id=?').run(accountId);
    });
    return {ok:true};
  });
  app.get('/api/analysis',async request => analyze(db,payload(scope.refine(checkRange),{...dashboardRange(),...(request.query as object)})));
  app.get('/api/analysis/available-period',async request => ({period:availablePeriod(db,payload(accountScope,request.query))}));
  app.post('/api/analysis/available-period',async request => {
    const filter = payload(accountScope,request.body);
    await connectors.fillAccountCreationDates(selectedAccounts(db,filter).map(account => account.id));
    return {period:availablePeriod(db,filter)};
  });
  app.post('/api/history',async request => {
    const {metrics:requested,...query} = payload(scope.extend({metrics:z.array(metric).min(1).max(13).optional()}).refine(checkRange),request.body);
    return history.start(query,requested);
  });
  app.get('/api/history/:id',async request => {
    const progress = history.progress(payload(identifier,request.params).id);
    if (!progress) throw new ProviderError(404,'History job not found');
    return progress;
  });
  app.get('/api/contents',async request => {
    const filters = payload(accountScope.extend({
      start:z.iso.date().optional(),end:z.iso.date().optional(),search:z.string().max(150).default(''),
      sort:z.enum(['views','likes','comments','shares','published']).default('views'),
      monitoringOnly:z.literal('true').optional(),page:z.coerce.number().int().min(1).default(1)}),request.query);
    const accounts = selectedAccounts(db,filters).filter(account => !filters.monitoringOnly || account.monitoring);
    if (!accounts.length) return {items:[],count:0};
    const criteria = ['p.accountId IN (SELECT value FROM json_each(?))'];
    const args = [JSON.stringify(accounts.map(account => account.id))];
    if (filters.start) {criteria.push('p.published>=?');args.push(filters.start);}
    if (filters.end) {criteria.push('p.published<=?');args.push(filters.end+'\uffff');}
    if (filters.search) {criteria.push('instr(lower(p.title),lower(?))>0');args.push(filters.search);}
    const where = ' WHERE '+criteria.join(' AND ');
    const count = Number(db.prepare('SELECT COUNT(*) AS count FROM contents p'+where).get(...args)?.count);
    if (filters.page > Math.ceil(count/30)) return {items:[],count};
    const items = db.prepare(`SELECT p.*,a.platform,CASE WHEN a.monitoring=1 THEN COALESCE(a.connectionLabel,a.handle) ELSE a.handle END AS handle,
      a.monitoring,c.name AS customer,d.capturedAt FROM contents p JOIN accounts a ON a.id=p.accountId
      JOIN customers c ON c.id=a.customerId LEFT JOIN youtube_video_details d ON d.contentId=p.id ${where}
      ORDER BY p.${filters.sort} DESC NULLS LAST,p.id LIMIT 30 OFFSET ?`).all(...args,(filters.page-1)*30);
    return {items,count};
  });
  app.get('/api/contents/:id/youtube',async request => {
    const {id:contentId} = payload(z.object({id:z.string().regex(/^[\da-f-]{36,64}$/i)}),request.params);
    const result = db.prepare(`SELECT d.details,d.capturedAt FROM youtube_video_details d JOIN contents p ON p.id=d.contentId
      JOIN accounts a ON a.id=p.accountId JOIN customers c ON c.id=a.customerId WHERE c.workspace='local' AND p.id=?`).get(contentId);
    return result ? {details:JSON.parse(String(result.details)),capturedAt:result.capturedAt} : {details:null};
  });
  app.get('/api/contents/:id/samples',async request => {
    const {id:contentId} = payload(z.object({id:z.string().regex(/^[\da-f-]{36,64}$/i)}),request.params);
    return db.prepare(`SELECT s.day,s.views,s.likes,s.comments,s.shares FROM content_samples s
      JOIN contents p ON p.id=s.contentId JOIN accounts a ON a.id=p.accountId JOIN customers c ON c.id=a.customerId
      WHERE c.workspace='local' AND p.id=? ORDER BY s.day DESC LIMIT 60`).all(contentId).reverse();
  });
  app.get('/api/accounts/:id/audience',async request => {
    const account = requireAccount(payload(identifier,request.params).id);
    const {start,end} = payload(scope.refine(checkRange),{...dashboardRange(),...(request.query as object)});
    return db.prepare('SELECT age,gender,percentage FROM demographics WHERE accountId=? AND start=? AND end=? ORDER BY age,gender')
      .all(account.id,start,end);
  });
  app.post('/api/contents',async request => {
    const value = payload(z.object({accountId:id,title:name,kind:z.enum(['Post','Video','Reel','Short','Story']),published:z.iso.date(),
      url:z.union([httpUrl,z.literal('')]).default(''),views:z.number().nonnegative().nullable(),likes:z.number().nonnegative().nullable(),
      comments:z.number().nonnegative().nullable(),shares:z.number().nonnegative().nullable()}),request.body);
    if (requireAccount(value.accountId).monitoring) throw new ProviderError(400,'Use a connected or import account for manual content');
    const postId = randomUUID();
    transaction(db,() => {
      db.prepare('INSERT INTO contents VALUES (?,?,?,?,?,?,?,?,?,?)').run(postId,value.accountId,value.title,value.kind,value.published,
        value.url,value.views,value.likes,value.comments,value.shares);
      db.prepare('INSERT INTO content_samples VALUES (?,?,?,?,?,?)').run(postId,today(),value.views,value.likes,value.comments,value.shares);
    });
    return {id:postId};
  });
  app.post('/api/observations',async request => {
    const value = payload(row,request.body);
    if (requireAccount(value.accountId).monitoring) throw new ProviderError(400,'Use a connected or import account for manual observations');
    addObservations(db,[{...value,source:'manual'}]);
    return {ok:true};
  });
  app.post('/api/import/columns',async request => {
    const file = payload(importFile,request.body);
    try { return {columns:await inspectImport(Buffer.from(file.data,'base64'),file.format)}; }
    catch { throw new ProviderError(400,'Cannot read CSV/XLSX header. Verify file type and size.'); }
  });
  app.post('/api/import',async request => {
    const value = payload(importFile.extend({accountId:id,mapping:importMapping.optional(),commit:z.boolean().default(false)}),request.body);
    if (requireAccount(value.accountId).monitoring) throw new ProviderError(400,'Use a connected or import account for imports');
    let result: Awaited<ReturnType<typeof readImport>>;
    try {
      result = await readImport(Buffer.from(value.data,'base64'),value.format,value.accountId,value.mapping);
    } catch { throw new ProviderError(400,'Cannot read CSV/XLSX. Verify file type, column assignments and size.'); }
    const committed = value.commit && !result.errors.length && result.count > 0;
    if (committed) addObservations(db,result.items);
    return {count:result.count,errors:result.errors.slice(0,100),preview:result.items.slice(0,8),committed};
  });
  app.get('/api/export',async (request,reply) => {
    const format = payload(z.object({format:fileType,accountId:id.optional()}),request.query);
    const rows = db.prepare(`SELECT o.*,a.platform,a.handle FROM observations o JOIN accounts a ON a.id=o.accountId
      JOIN customers c ON c.id=a.customerId WHERE c.workspace='local' AND (?='' OR o.accountId=?)
      ORDER BY o.accountId,o.day,o.metric LIMIT 100001`).all(format.accountId ?? '',format.accountId ?? '');
    if (rows.length > 100000) throw new ProviderError(400,'Export exceeds 100,000 rows. Export per account.');
    return reply.header('Content-Disposition','attachment; filename="observations.'+format.format+'"')
      .type(format.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(await exportRows(rows,format.format));
  });

  const providerName = z.enum(supportedProviders);
  const selectionId = z.object({id:z.string().regex(/^[A-Za-z0-9_-]{43}$/)});
  const asset = z.string().regex(/^[\w-]{1,200}$/);
  app.get('/api/providers/:provider',async request => {
    const {provider} = payload(z.object({provider:providerName}),request.params);
    return connectors.settings(provider);
  });
  app.put('/api/providers/:provider',async request => {
    const {provider} = payload(z.object({provider:providerName}),request.params);
    connectors.configure(provider,payload(credentials,request.body));
    return {ok:true};
  });
  app.post('/api/monitoring/youtube/search',async request => {
    const {query} = payload(z.object({query:z.string().trim().min(1).max(500)}),request.body);
    return {channels:await connectors.searchPublicYouTube(query)};
  });
  app.post('/api/monitoring/youtube',async request => {
    const {customerId,channelId,deferUploads} = payload(z.object({customerId:id,channelId:z.string().regex(channelIdPattern),
      deferUploads:z.boolean().default(false)}),request.body);
    if (requireCustomer(customerId).demo) throw new ProviderError(400,'Create a real customer profile to monitor a channel');
    return {id:await connectors.addPublicYouTube(customerId,channelId,deferUploads)};
  });
  app.post('/api/connections/start',async request => {
    const {customerId,provider} = payload(z.object({customerId:id,provider:providerName}),request.body);
    const customer = requireCustomer(customerId);
    if (customer.demo) throw new ProviderError(400,'Create a real customer profile to connect an account');
    return {url:connectors.start(provider,{customerId})};
  });
  app.get('/api/connections/pending/:id',async request => connectors.accountSelection(payload(selectionId,request.params).id));
  app.post('/api/connections/pending/:id',async request => {
    const {id:pending} = payload(selectionId,request.params);
    const {assetId} = payload(z.object({assetId:asset}),request.body);
    return {id:connectors.confirmAccount(pending,assetId)};
  });
  app.post('/api/accounts/:id/connect',async request => {
    const account = requireAccount(payload(identifier,request.params).id);
    const value = payload(z.object({assetId:asset.optional()}),request.body);
    if (account.demo) throw new ProviderError(400,'Create a real customer profile to connect an account');
    return {url:connectors.start(payload(providerName,account.platform),{customerId:account.customerId,accountId:account.id},value.assetId)};
  });
  app.get('/api/oauth/callback/:provider',async (request,reply) => {
    const {provider} = payload(z.object({provider:providerName}),request.params);
    try {
      const query = payload(z.object({state:z.string().min(20).max(100),code:z.string().min(1).max(2000)}),request.query);
      const pending = await connectors.finish(provider,query.state,query.code);
      if (pending) return reply.redirect('/?chooseAccount='+pending+'#connections');
      return reply.redirect('/?connection=ok#connections');
    } catch (error) {
      const reason = error instanceof ProviderError ? error.message : 'Authorization declined or invalid';
      return reply.redirect('/?connection=' + encodeURIComponent(reason) + '#connections');
    }
  });
  app.post('/api/accounts/:id/sync',async request => {
    const account = requireAccount(payload(identifier,request.params).id);
    const query = payload(scope.extend({refreshExisting:z.boolean().default(false)}).refine(checkRange),{...dashboardRange(),...(request.body as object)});
    return connectors.sync(account.id,account.platform,query.start,query.end,{refreshExisting:query.refreshExisting});
  });
  app.get('/api/accounts/:id/sync-progress',async request => {
    const account = requireAccount(payload(identifier,request.params).id);
    return {progress:connectors.syncProgress(account.id)};
  });
  app.post('/api/accounts/:id/disconnect',async request => {
    const account = requireAccount(payload(identifier,request.params).id);
    if (account.monitoring) throw new ProviderError(400,'Remove the monitoring account to stop monitoring');
    connectors.disconnect(account.id);
    return {ok:true};
  });
  app.get('/api/accounts/:id/logs',async request => {
    const account = requireAccount(payload(identifier,request.params).id);
    return db.prepare('SELECT time,status,message FROM sync_logs WHERE accountId=? ORDER BY time DESC LIMIT 50').all(account.id);
  });

  app.get('/api/reports',async () => db.prepare(`SELECT id,title,start,end,created,delivery,customerIds,p.expiresAt AS publicExpiresAt
    FROM reports LEFT JOIN youtube_public_reports p ON p.reportId=reports.id WHERE workspace='local' ORDER BY created DESC LIMIT 100`)
    .all().map(row => ({...row,customerIds:JSON.parse(String(row.customerIds)) as string[]})));
  app.post('/api/reports/preview',async (request,reply) => {
    const options = validReport(request.body);
    await history.ensure(options,options.metrics);
    return reply.type('application/pdf').send(await makePdf(db,options));
  });
  app.post('/api/reports',async request => {
    const options = validReport(request.body);
    await history.ensure(options,options.metrics);
    return {id:await archiveReport(db,options)};
  });
  app.post('/api/reports/separate',async request => {
    const options = validReport(request.body);
    if (!options.customerGroup) throw new ProviderError(400,'Choose a customer group to create separate reports');
    await history.ensure(options,options.metrics);
    return {ids:await archiveSeparateReports(db,options,groupCustomers(db,options.customerGroup))};
  });
  app.post('/api/reports/:id/send',async request => {
    const reportId = payload(identifier,request.params).id;
    const {customerId,email} = payload(z.object({customerId:id,email:z.email().max(254)}),request.body);
    const report = requireReport(reportId);
    if (db.prepare('SELECT 1 FROM youtube_public_reports WHERE reportId=?').get(reportId)) {
      throw new ProviderError(400,'Download public monitoring reports from the archive');
    }
    const customer = requireCustomer(customerId);
    const scoped = (JSON.parse(String(report.customerIds)) as string[]).includes(customerId);
    if (!scoped || customer.email !== email) throw new ProviderError(409,'The confirmed address or customer does not match this report');
    if (['review','queued'].includes(String(report.delivery))) throw new ProviderError(409,'Resolve the pending report delivery first');
    if (!secrets.get('smtp')) throw new ProviderError(400,'Configure SMTP before sending reports');
    const previous = db.prepare('SELECT status FROM deliveries WHERE reportId=? AND recipient=?').get(reportId,email);
    if (previous?.status === 'sent') return {delivery:'sent',alreadySent:true};
    if (previous) throw new ProviderError(409,'An earlier attempt could not be confirmed. Check the recipient mailbox first.');
    transaction(db,() => {
      db.prepare("INSERT INTO deliveries VALUES (?,?,'queued')").run(reportId,email);
      db.prepare("UPDATE reports SET delivery='queued' WHERE id=?").run(reportId);
    });
    await automation.deliver(reportId,email);
    const delivered = db.prepare('SELECT status FROM deliveries WHERE reportId=? AND recipient=?').get(reportId,email);
    return {delivery:delivered?.status ?? 'uncertain',alreadySent:false};
  });
  app.get('/api/reports/:id/pdf',async (request,reply) => {
    const report = requireReport(payload(identifier,request.params).id);
    return reply.header('Content-Disposition','inline; filename="report.pdf"').type('application/pdf').send(Buffer.from(report.pdf as Uint8Array));
  });
  app.post('/api/reports/:id/approve',async request => {
    const report = requireReport(payload(identifier,request.params).id);
    if (report.delivery !== 'review') throw new ProviderError(400,'Report is not waiting for approval');
    db.prepare("UPDATE reports SET delivery='queued' WHERE id=?").run(report.id as string);
    try { await automation.deliver(report.id as string); }
    catch {
      db.prepare("UPDATE reports SET delivery='review' WHERE id=?").run(report.id as string);
      throw new ProviderError(400,'SMTP is not configured or no queued recipients');
    }
    return {ok:true};
  });
  app.get('/api/templates',async () => db.prepare("SELECT * FROM templates WHERE workspace='local'").all()
    .map(row => ({...JSON.parse(String(row.payload)) as ReportOptions,id:row.id})));
  app.post('/api/templates',async request => {
    const value = validReport(request.body), templateId = randomUUID();
    db.prepare("INSERT INTO templates VALUES (?,'local',?)").run(templateId,JSON.stringify(value));
    return {id:templateId};
  });
  app.get('/api/automations',async () => ({
    rules:ruleList(db),jobs:db.prepare(`SELECT j.*,c.name AS customer FROM jobs j JOIN customers c ON c.id=j.customerId
      WHERE c.workspace='local' ORDER BY j.due DESC LIMIT 60`).all(),
  }));
  app.put('/api/automations',async request => {
    const value = payload(ruleBody,request.body);
    const target = value.scope === 'global' ? '' : value.target.trim();
    if (value.scope === 'customer') requireCustomer(payload(id,target));
    if (value.scope === 'group' && !target) throw new ProviderError(400,'Choose a customer group');
    if (value.kind === 'reports' && !db.prepare("SELECT 1 FROM templates WHERE workspace='local' AND id=?").get(value.templateId ?? ''))
      throw new ProviderError(400,'Choose a report template');
    const stored = db.prepare("SELECT payload FROM rules WHERE workspace='local' AND kind=? AND scope=? AND target=?").get(value.kind,value.scope,target);
    const before = stored ? JSON.parse(String(stored.payload)) as Rule : undefined;
    const zone = value.timeZone ?? before?.timeZone ?? 'UTC';
    const sameSchedule = before && before.hour === value.hour && before.every === value.every && before.enabled === value.enabled
      && (before.timeZone ?? 'UTC') === zone;
    const now = new Date();
    const rule:Rule = {...value,target,timeZone:zone,id:before?.id ?? randomUUID(),
      next:sameSchedule ? before.next : nextDue(now,value.hour,zone),activated:now.toISOString()};
    db.prepare(`INSERT INTO rules VALUES (?,'local',?,?,?,?) ON CONFLICT(workspace,kind,scope,target)
      DO UPDATE SET payload=excluded.payload`).run(rule.id,rule.kind,rule.scope,rule.target,JSON.stringify(rule));
    return {id:rule.id};
  });
  app.put('/api/scheduler',async request => {
    const {paused} = payload(z.object({paused:z.boolean()}),request.body);
    db.prepare(`INSERT INTO preferences VALUES ('local','schedulerPaused',?)
      ON CONFLICT(workspace,name) DO UPDATE SET payload=excluded.payload`).run(JSON.stringify(paused));
    return {ok:true};
  });
  app.put('/api/smtp',async request => {
    const value = payload(z.object({host:z.hostname(),port:z.number().int().min(1).max(65535),secure:z.boolean(),
      from:z.email(),user:z.string().max(200),password:z.string().max(500)}),request.body);
    secrets.put('smtp',value);
    return {ok:true};
  });
  app.post('/api/smtp/verify',async () => {
    try { await automation.verifyMail(); }
    catch { throw new ProviderError(400,'SMTP verification failed. Check the host, TLS mode and credentials.'); }
    return {ok:true};
  });
  app.get('/api/goals',async () => db.prepare(`SELECT g.*,c.name AS customer FROM goals g JOIN customers c ON c.id=g.customerId
    WHERE c.workspace='local'`).all());
  app.post('/api/goals',async request => {
    const value = payload(z.object({customerId:id,metric,target:z.number().positive(),mode:z.enum(['target','change'])}),request.body);
    requireCustomer(value.customerId);
    const goalId = randomUUID();
    db.prepare('INSERT INTO goals VALUES (?,?,?,?,?,0)').run(goalId,value.customerId,value.metric,value.target,value.mode);
    return {id:goalId};
  });
  app.delete('/api/goals/:id',async request => {
    db.prepare("DELETE FROM goals WHERE id=? AND customerId IN (SELECT id FROM customers WHERE workspace='local')")
      .run(payload(identifier,request.params).id);
    return {ok:true};
  });
  app.get('/api/notices',async () => db.prepare("SELECT * FROM notices WHERE workspace='local' ORDER BY at DESC LIMIT 60").all());
  app.get('/api/backup',async (_request,reply) => {
    const path = join(tmpdir(),'tracker-' + randomUUID() + '.sqlite');
    try {
      await saveBackup(db,path);
      return reply.type('application/vnd.sqlite3').header('Content-Disposition','attachment; filename="tracker-backup.sqlite"').send(await readFile(path));
    } finally { await rm(path,{force:true}); }
  });
  if (options.assets !== false && existsSync(publicRoot)) {
    await app.register(statics,{root:publicRoot});
    app.setNotFoundHandler((request,reply) => request.url.startsWith('/api/') ? reply.code(404).send({error:'Not found'}) : reply.sendFile('index.html'));
  }
  let pending: Promise<void> | undefined;
  const run = () => {
    expirePublicData(db);
    pending ??= automation.tick().catch(() => console.error('Automation tick failed')).finally(() => { pending = undefined; });
  };
  const timer = options.timer ? setInterval(run,30000) : undefined;
  if (options.timer) app.addHook('onListen',async () => { run(); });
  app.addHook('onClose',async () => { clearInterval(timer); await history.close(); await pending; db.close(); });
  return {app,db,automation};
}
