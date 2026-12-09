import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { type Account, type HistoryProgress, type Metric, type Observation, type Query } from '../shared/model.ts';
import { comparisonPeriod, dateWindows, periodDays, type Period } from '../shared/periods.ts';
import { analysisScopes } from './analysis.ts';
import { ProviderError, type Connectors } from './connectors.ts';
import { creationDay, dailyHistory, isYouTubeTotalMetric, limitHistory, instagramBatchDays, youtubeBatchDays,
  youtubeVerificationRange } from './history-policy.ts';
import { addObservations } from './store.ts';
import { pendingYouTubeTotals, saveYouTubeTotals } from './youtube-verification.ts';

type HistoryMetric = Observation['metric'];
type Task = {account:Account;range:Period;metrics:HistoryMetric[]};
type Run = {key:string;progress:HistoryProgress;ready:Promise<void>;finished?:number};
const engagementParts = ['views','likes','comments','shares'] as const;
const recentDelay = 15*60_000;

export class HistoryBackfill {
  #db:DatabaseSync;
  #connectors:Connectors;
  #runs = new Map<string,Run>();
  #retry = new Map<string,number>();
  #verificationRetry = new Map<string,number>();
  #recent = new Map<string,number>();
  #queue = Promise.resolve();
  #stopped = false;

  constructor(db:DatabaseSync,connectors:Connectors) {
    this.#db = db;
    this.#connectors = connectors;
  }

  progress(id:string) { return this.#runs.get(id)?.progress; }
  start(query:Query,metrics?:Metric[]) { return this.#run(query,metrics).progress; }
  async ensure(query:Query,metrics?:Metric[]) { await this.#run(query,metrics).ready; }
  async close() { this.#stopped = true; await this.#queue; }

  #run(query:Query,metrics?:Metric[]) {
    const key = JSON.stringify([query.start,query.end,query.customerId,query.customerGroup,query.accountId,query.platform,
      query.compareStart,query.compareEnd,query.compareMode,query.compareCustomerId,query.compareAccountId,query.comparePlatform,
      metrics && [...new Set(metrics)].sort()]);
    const now = Date.now();
    for (const [id,run] of this.#runs) if (run.finished && run.finished+recentDelay < now) this.#runs.delete(id);
    for (const [id,expires] of this.#recent) if (expires <= now) this.#recent.delete(id);
    for (const [account,expires] of this.#retry) if (expires <= now) this.#retry.delete(account);
    for (const [account,expires] of this.#verificationRetry) if (expires <= now) this.#verificationRetry.delete(account);
    const existing = [...this.#runs.values()].find(run => run.key === key && !run.finished);
    if (existing) return existing;
    const progress:HistoryProgress = {id:randomUUID(),status:'queued',total:0,completed:0,failed:0};
    const run:Run = {key,progress,ready:this.#queue.then(async () => {
      if (this.#stopped) return;
      const {accounts,comparison} = analysisScopes(this.#db,query);
      progress.metadataUpdated = await this.#connectors.fillAccountCreationDates([...accounts,...comparison].map(account => account.id));
      if (this.#stopped) return;
      const tasks = this.#plan(query,metrics);
      progress.total = tasks.length;
      progress.status = 'running';
      for (const task of tasks) {
        if (this.#stopped) break;
        const {account,range,metrics} = task;
        progress.current = {account:account.connectionLabel || account.handle,...range};
        if (this.#retry.has(account.id)) {progress.failed++;progress.completed++;continue;}
        try {
          await this.#connectors.sync(account.id,account.platform,range.start,range.end,{historical:true,metrics});
          const bounds = dailyHistory(account.platform)!;
          if (range.end >= bounds.pendingFrom) {
            for (const {start:day} of dateWindows(limitHistory(range,{start:bounds.pendingFrom,end:bounds.end}),1)) {
              for (const metric of metrics) this.#recent.set([account.id,metric,day].join('|'),Date.now()+recentDelay);
            }
          }
        } catch (error) {
          if (error instanceof ProviderError && error.code === 403) {
            addObservations(this.#db,[...dateWindows(range,1)].flatMap(({start:day}) => metrics.map(metric => ({accountId:account.id,
              day,metric,currency:metric === 'revenue' ? 'EUR' : '',value:null,status:'restricted',source:'api'}))));
          }
          this.#retry.set(account.id,Date.now()+recentDelay);
          progress.failed++;
        } finally { progress.completed++; }
      }
      if (!this.#stopped) await this.#verify(query,progress,metrics);
    }).catch(() => { progress.failed++; }).finally(() => {
      progress.status = 'done';
      delete progress.current;
      run.finished = Date.now();
    })};
    this.#queue = run.ready;
    this.#runs.set(progress.id,run);
    return run;
  }

  async #verify(query:Query,progress:HistoryProgress,requested?:Metric[]) {
    const metrics = (requested ?? this.#connectors.historyMetrics('YouTube')).filter(isYouTubeTotalMetric);
    if (!metrics.length) return;
    const {accounts,comparison} = analysisScopes(this.#db,query);
    for (const [selection,period] of [[accounts,query],[comparison,comparisonPeriod(query)]] as const) {
      for (const account of selection) {
        if (this.#stopped) return;
        if (account.monitoring || this.#retry.has(account.id) || this.#verificationRetry.has(account.id)
          || (account.connectionStatus !== 'connected' && account.connectionStatus !== 'error')) continue;
        const range = youtubeVerificationRange(account,period);
        if (!range) continue;
        const missing = pendingYouTubeTotals(this.#db,account.id,range,metrics);
        if (!missing.length) continue;
        progress.total++;
        progress.current = {account:account.connectionLabel || account.handle,...range};
        try {
          const totals = await this.#connectors.youtubeTotals(account.id,range,missing);
          if (totals) saveYouTubeTotals(this.#db,account.id,range,totals);
        } catch {
          this.#verificationRetry.set(account.id,Date.now()+recentDelay);
          progress.failed++;
        } finally { progress.completed++; }
      }
    }
  }

  #plan(query:Query,requested?:Metric[]):Task[] {
    const {accounts,comparison} = analysisScopes(this.#db,query);
    const windows = new Map<string,{account:Account;periods:Period[]}>();
    const select = (items:Account[],period:Period) => {
      for (const account of items) {
        if (account.monitoring || !account.externalId || !account.connectionStatus || account.connectionStatus === 'reauthorize' || !dailyHistory(account.platform)) continue;
        const entry = windows.get(account.id) ?? {account,periods:[]};
        entry.periods.push(period);
        windows.set(account.id,entry);
      }
    };
    select(accounts,{start:query.start,end:query.end});
    select(comparison,comparisonPeriod(query));
    const wants = requested && new Set([...requested,...(requested.includes('engagement') ? engagementParts : [])]);
    const tasks:Task[] = [];
    for (const {account,periods} of windows.values()) {
      const metrics = this.#connectors.historyMetrics(account.platform).filter(metric => !wants || wants.has(metric));
      if (!metrics.length) continue;
      const bounds = dailyHistory(account.platform)!;
      const created = creationDay(account);
      if (created && created > bounds.start) bounds.start = created;
      periods.sort((a,b) => a.start.localeCompare(b.start));
      if (periods[1] && periodDays(periods[0].end,periods[1].start) <= 2) {
        const later = periods.pop()!;
        if (later.end > periods[0].end) periods[0].end = later.end;
      }
      for (const period of periods) {
        const range = limitHistory(period,bounds);
        if (range.start > range.end) continue;
        if (this.#retry.has(account.id)) continue;
        for (const group of [metrics.filter(metric => metric !== 'revenue'),metrics.filter(metric => metric === 'revenue')]) {
          if (group.length) this.#scheduleGaps(tasks,account,range,group);
        }
      }
    }
    return tasks;
  }

  #scheduleGaps(tasks:Task[],account:Account,range:Period,metrics:HistoryMetric[]) {
    const checked = new Set(this.#db.prepare(`SELECT day FROM observations WHERE accountId=? AND day BETWEEN ? AND ?
      AND (status='observed' OR (source='api' AND status IN ('unavailable','notReturned'))) AND metric IN (${metrics.map(() => '?').join(',')})
      GROUP BY day HAVING COUNT(DISTINCT metric)=?`).all(account.id,range.start,range.end,...metrics,metrics.length).map(row => row.day));
    const batchDays = account.platform === 'YouTube' ? youtubeBatchDays : instagramBatchDays;
    let task:Task|undefined;
    for (const {start:day} of dateWindows(range,1)) {
      if (checked.has(day) || metrics.every(metric => this.#recent.has([account.id,metric,day].join('|')))) continue;
      // A few checked days between gaps are cheaper to re-read than a new request per gap.
      if (!task || periodDays(task.range.end,day) > 8 || periodDays(task.range.start,day) > batchDays) {
        task = {account,range:{start:day,end:day},metrics};
        tasks.push(task);
      } else task.range.end = day;
    }
  }
}
