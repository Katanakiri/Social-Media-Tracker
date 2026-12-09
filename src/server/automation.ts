import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import nodemailer from 'nodemailer';
import { dayOffset, type Catchup, type Customer, type Metric, type ReportOptions } from '../shared/model.ts';
import { analyze, accountList } from './analysis.ts';
import { archiveReport } from './reports.ts';
import { saveBackup } from './backup.ts';
import { notice } from './store.ts';
import { advanceDue, scheduledDay } from './schedule.ts';
import type { SecretStore } from './secrets.ts';
import type { Connectors } from './connectors.ts';
import { youtubeReportingLagDays } from './history-policy.ts';
import type { HistoryBackfill } from './history.ts';

export interface Rule {
  id: string; kind: 'reports' | 'sync' | 'backup'; scope: 'global' | 'group' | 'customer'; target: string;
  enabled: boolean; hour: number; every: number; mode: Catchup; templateId?: string; recipients: string[];
  useCustomerEmail?: boolean;
  timeZone?: string;
  next: string; activated: string;
}
interface Job { id: string; ruleId: string; customerId: string; due: string; status: string; detail: string; reportId: string | null }
export interface MailSettings { host: string; port: number; secure: boolean; user: string; password: string; from: string }

export function ruleList(db: DatabaseSync) {
  return db.prepare("SELECT payload FROM rules WHERE workspace='local'").all().map(row => JSON.parse(String(row.payload)) as Rule);
}

function reportWindow(template: ReportOptions, customerId: string, due: string, timeZone: string): ReportOptions {
  const duration = Math.round((Date.parse(template.end)-Date.parse(template.start))/86400000);
  const end = dayOffset(scheduledDay(due,timeZone),-1);
  return {...template,customerId,customerGroup:undefined,accountId:undefined,start:dayOffset(end,-duration),end,
    compareMode:template.compareMode === 'custom' ? undefined : template.compareMode,compareStart:undefined,compareEnd:undefined,
    compareCustomerId:undefined,compareAccountId:undefined,comparePlatform:undefined};
}

export function inheritedRule(rules: Rule[], customer: Customer, kind: Rule['kind']) {
  const candidates = rules.filter(rule => rule.kind === kind);
  return candidates.find(rule => rule.scope === 'customer' && rule.target === customer.id)
    ?? candidates.find(rule => rule.scope === 'group' && rule.target === customer.group)
    ?? candidates.find(rule => rule.scope === 'global');
}

export class Automation {
  #db: DatabaseSync;
  #secrets: SecretStore;
  #connectors: Connectors;
  #history: HistoryBackfill;
  #data: string;
  #running = false;
  #activeCustomer?: string;
  #sending = new Set<string>();

  constructor(db: DatabaseSync, secrets: SecretStore, connectors: Connectors, data: string,history:HistoryBackfill) {
    this.#db = db;
    this.#secrets = secrets;
    this.#connectors = connectors;
    this.#data = data;
    this.#history = history;
  }

  get paused() { return this.#db.prepare("SELECT payload FROM preferences WHERE workspace='local' AND name='schedulerPaused'").get()?.payload === 'true'; }

  isHandlingCustomer(customerId:string) {
    return this.#activeCustomer === customerId || this.#sending.size > 0
      && [...this.#sending].some(reportId => {
        const report = this.#db.prepare("SELECT customerIds FROM reports WHERE workspace='local' AND id=?").get(reportId);
        return report && (JSON.parse(String(report.customerIds)) as string[]).includes(customerId);
      });
  }

  async deliver(reportId: string, recipient?:string) {
    if (this.#sending.has(reportId)) throw new Error('Report delivery already in progress');
    this.#sending.add(reportId);
    try { await this.#deliver(reportId,recipient); }
    finally { this.#sending.delete(reportId); }
  }

  #mailTransport() {
    const config = this.#secrets.get<MailSettings>('smtp');
    if (!config) throw new Error('SMTP is not configured');
    const transport = nodemailer.createTransport({host:config.host,port:config.port,secure:config.secure,
      requireTLS:!config.secure, ...(config.user ? {auth:{user:config.user,pass:config.password}} : {}),
      connectionTimeout:15000,greetingTimeout:15000,socketTimeout:25000});
    return {transport,from:config.from};
  }

  async verifyMail() {
    const {transport} = this.#mailTransport();
    try { await transport.verify(); }
    finally { transport.close(); }
  }

  async #deliver(reportId: string, onlyRecipient?:string) {
    if (this.#db.prepare('SELECT 1 FROM youtube_public_reports WHERE reportId=?').get(reportId)) {
      throw new Error('Download public monitoring reports from the archive');
    }
    const report = this.#db.prepare("SELECT title,pdf FROM reports WHERE workspace='local' AND id=?").get(reportId);
    if (!report) throw new Error('Report not found');
    const recipients = this.#db.prepare("SELECT recipient FROM deliveries WHERE reportId=? AND status='queued' AND (? IS NULL OR recipient=?)")
      .all(reportId,onlyRecipient ?? null,onlyRecipient ?? null);
    if (!recipients.length) throw new Error('No queued recipients');
    const {transport,from} = this.#mailTransport();
    for (const {recipient} of recipients) {
      this.#db.prepare("UPDATE deliveries SET status='uncertain' WHERE reportId=? AND recipient=? AND status='queued'").run(reportId,recipient);
      try {
        const sent = await transport.sendMail({from,to:String(recipient),subject:String(report.title),text:String(report.title),
          attachments:[{filename:'report.pdf',content:Buffer.from(report.pdf as Uint8Array)}]});
        if (!sent.accepted?.length) throw new Error('Recipient was not accepted');
        this.#db.prepare("UPDATE deliveries SET status='sent' WHERE reportId=? AND recipient=?").run(reportId,recipient);
      } catch {
        notice(this.#db,'mail','An SMTP attempt could not be confirmed');
      }
    }
    transport.close();
    const incomplete = this.#db.prepare("SELECT 1 FROM deliveries WHERE reportId=? AND status!='sent'").get(reportId);
    this.#db.prepare('UPDATE reports SET delivery=? WHERE id=?').run(incomplete ? 'uncertain' : 'sent',reportId);
  }

  async tick(now = new Date()) {
    if (this.#running || this.paused) return;
    this.#running = true;
    try {
      const current = now.toISOString();
      const missedBy = (due:string) => now.getTime() - Date.parse(due) >= 3600000;
      const customers = this.#db.prepare("SELECT * FROM customers WHERE workspace='local' AND demo=0 ORDER BY id").all() as unknown as Customer[];
      const rules = ruleList(this.#db);
      for (const rule of rules) {
        if (!rule.enabled || rule.next > current) continue;
        const timeZone = rule.timeZone ?? 'UTC';
        const advance = (due:string) => advanceDue(due,rule.every,rule.hour,timeZone);
        const applicable = customers.filter(customer => inheritedRule(rules,customer,rule.kind)?.id === rule.id);
        const dueDates = [];
        for (let due = rule.next; due <= current && dueDates.length < 366; due = advance(due)) dueDates.push(due);
        const storedTemplate = rule.kind === 'reports'
          ? this.#db.prepare("SELECT payload FROM templates WHERE id=? AND workspace='local'").get(rule.templateId ?? '') : undefined;
        const template = storedTemplate ? JSON.parse(String(storedTemplate.payload)) as ReportOptions : undefined;
        for (const customer of applicable) {
          if (!this.#db.prepare("SELECT 1 FROM customers WHERE id=? AND workspace='local'").get(customer.id)) continue;
          const missedDates = dueDates.filter(missedBy);
          let latestMissed = missedDates.at(-1);
          if (rule.kind === 'reports' && rule.mode === 'latest' && template) {
            latestMissed = undefined;
            for (const due of [...missedDates].reverse()) {
              const options = reportWindow(template,customer.id,due,timeZone);
              await this.#history.ensure(options,options.metrics);
              if (this.#hasReportData(options)) {latestMissed = due;break;}
            }
          }
          for (const due of dueDates) {
            const missed = missedBy(due);
            this.#db.prepare("INSERT OR IGNORE INTO jobs(id,ruleId,customerId,due,status) VALUES (?,?,?,?,'queued')")
              .run(randomUUID(),rule.id,customer.id,due);
            const job = this.#db.prepare('SELECT * FROM jobs WHERE ruleId=? AND customerId=? AND due=?')
              .get(rule.id,customer.id,due) as unknown as Job;
            if (job.status !== 'queued' && job.status !== 'running') continue;
            this.#activeCustomer = customer.id;
            try {
              if (missed && (rule.mode === 'skip' || rule.kind === 'backup' && due !== latestMissed)) {
                this.#db.prepare("UPDATE jobs SET status='skipped', detail='Catch-up rule' WHERE id=?").run(job.id);
                continue;
              }
              this.#db.prepare("UPDATE jobs SET status='running' WHERE id=?").run(job.id);
              if (rule.kind === 'reports') {
                if (!template) throw new Error('Report template missing');
                const recipients = [...new Set([...rule.recipients,...(rule.useCustomerEmail && customer.email ? [customer.email] : [])])];
                await this.#report(rule,recipients,job,reportWindow(template,customer.id,due,timeZone),missed,latestMissed);
              }
              if (rule.kind === 'sync') {
                const end = dayOffset(scheduledDay(due,timeZone),-1);
                const start = dayOffset(end,1-rule.every);
                const accounts = accountList(this.#db,{customerId:customer.id})
                  .filter(account => account.monitoring ? this.#connectors.publicConfigured()
                    : account.connectionStatus && account.connectionStatus !== 'reauthorize');
                if (!accounts.length) throw new Error('No connected accounts');
                const outcomes = await Promise.allSettled(accounts.filter(account => !account.monitoring).map(account => {
                  // Recent YouTube reports can arrive after the initial scheduled fetch.
                  const from = account.platform === 'YouTube' && !missed ? dayOffset(start,-youtubeReportingLagDays) : start;
                  return this.#connectors.sync(account.id,account.platform,from,end,{historical:missed});
                }));
                let failures = outcomes.filter(outcome => outcome.status === 'rejected').length;
                const publicAccounts = accounts.filter(account => account.monitoring);
                if (due === dueDates.at(-1)) {
                  for (const account of publicAccounts) {
                    if (missed && account.lastSync?.slice(0,10) === current.slice(0,10)
                      && !this.#connectors.syncProgress(account.id)?.uploads?.paused) continue;
                    try { await this.#connectors.sync(account.id,account.platform); }
                    catch { failures++; }
                  }
                } else if (publicAccounts.length && !outcomes.length) {
                  this.#db.prepare("UPDATE jobs SET status='skipped', detail='Public snapshots cannot be backfilled' WHERE id=?").run(job.id);
                  continue;
                }
                if (failures) throw new Error(failures + ' account syncs failed or cannot be backfilled');
              }
              if (rule.kind === 'backup') await saveBackup(this.#db,join(this.#data,'backups',scheduledDay(due,timeZone)+'-'+rule.id+'.sqlite'));
              this.#db.prepare("UPDATE jobs SET status='done' WHERE id=?").run(job.id);
            } catch (error) {
              const detail = error instanceof Error ? error.message : 'Automation failed';
              this.#db.prepare("UPDATE jobs SET status='error',detail=? WHERE id=?").run(detail,job.id);
              notice(this.#db,'automation',rule.kind + ' · ' + customer.name + ' · ' + detail);
            } finally { this.#activeCustomer = undefined; }
          }
        }
        const last = dueDates.at(-1);
        if (last) {
          const stored = this.#db.prepare('SELECT payload FROM rules WHERE id=?').get(rule.id);
          if (stored && (JSON.parse(String(stored.payload)) as Rule).activated === rule.activated) {
            rule.next = advance(last);
            this.#db.prepare('UPDATE rules SET payload=? WHERE id=?').run(JSON.stringify(rule),rule.id);
          }
        }
      }
      this.checkGoals(now);
    } finally { this.#running = false; }
  }

  #hasReportData(options: ReportOptions) {
    const data = analyze(this.#db, options);
    return options.metrics.some(metric => data.summary[metric].value !== null);
  }

  async #report(rule: Rule, recipients:string[], job: Job, options: ReportOptions, missed: boolean, latestMissed?: string) {
    await this.#history.ensure(options,options.metrics);
    const eligible = recipients.length > 0 && this.#hasReportData(options);
    const send = eligible && (!missed || rule.mode === 'all' || rule.mode === 'latest' && job.due === latestMissed);
    const review = eligible && missed && rule.mode === 'review';
    const id = await archiveReport(this.#db,options,review ? 'review' : send ? 'queued' : 'archived',job.id,!send && !review);
    this.#db.prepare('UPDATE jobs SET reportId=? WHERE id=?').run(id,job.id);
    for (const recipient of recipients) {
      if (send || review) this.#db.prepare("INSERT OR IGNORE INTO deliveries VALUES (?,?,'queued')").run(id,recipient);
    }
    const pending = this.#db.prepare("SELECT COUNT(*) AS count FROM deliveries WHERE reportId=? AND status='queued'").get(id);
    if (send && Number(pending?.count)) {
      try { await this.deliver(id); }
      catch {
        this.#db.prepare("UPDATE reports SET delivery='review' WHERE id=?").run(id);
        throw new Error('SMTP is not configured. Report is awaiting manual approval.');
      }
    }
  }

  checkGoals(now = new Date()) {
    const end = dayOffset(now.toISOString().slice(0,10),-1), start = dayOffset(end,-6);
    const goals = this.#db.prepare(`SELECT g.*,c.name FROM goals g JOIN customers c ON c.id=g.customerId WHERE c.workspace='local'`)
      .all() as unknown as Array<{id:string;customerId:string;metric:Metric;target:number;mode:string;active:number;name:string}>;
    const cache = new Map<string,ReturnType<typeof analyze>>();
    for (const goal of goals) {
      const analysis = cache.get(goal.customerId) ?? analyze(this.#db,{customerId:goal.customerId,start,end});
      cache.set(goal.customerId,analysis);
      const metric = analysis.summary[goal.metric];
      if (!metric.coverage.expected || metric.coverage.observed !== metric.coverage.expected) continue;
      const value = goal.mode === 'change' ? metric.change : metric.value;
      if (value === null) continue;
      const active = goal.mode === 'change' ? Math.abs(value) >= goal.target : value >= goal.target;
      if (active && !goal.active) notice(this.#db,goal.mode,goal.name + ' · ' + goal.metric + ' · ' + value.toFixed(2));
      if (active !== !!goal.active) this.#db.prepare('UPDATE goals SET active=? WHERE id=?').run(active ? 1 : 0,goal.id);
    }
  }
}
