import type { DatabaseSync } from 'node:sqlite';
import { dayOffset, metrics, type Account, type Analysis, type Metric, type Observation, type Query, type Summary } from '../shared/model.ts';
import { comparisonPeriod, dateWindows, monthPeriods, periodDays, yearPeriods, type Period } from '../shared/periods.ts';
import { dailyHistory, supportedHistoryMetric } from './history-policy.ts';

const sourceOrder = { manual: 4, api: 3, import: 2, demo: 1 };

export function accountList(db: DatabaseSync, query: Partial<Query> = {}) {
  return db.prepare(`SELECT a.id,a.customerId,a.platform,a.handle,a.demo,a.lastSync,a.connectionStatus,a.connectionError,a.connectionLabel,a.connectionImage,a.externalId,
    a.quota,c.name AS customer FROM accounts a JOIN customers c ON c.id=a.customerId
    WHERE c.workspace='local' AND (?='' OR a.customerId=?) AND (?='' OR c."group"=?) AND (?='' OR a.platform=?) AND (?='' OR a.id=?)
    ORDER BY c.name,a.platform,a.handle`).all(query.customerId ?? '',query.customerId ?? '',query.customerGroup ?? '',query.customerGroup ?? '',
      query.platform ?? '', query.platform ?? '',
      query.accountId ?? '', query.accountId ?? '') as unknown as Analysis['accounts'];
}

export function selectedAccounts(db:DatabaseSync, query:Partial<Query>) {
  const accounts = accountList(db,query);
  if (query.accountId || query.customerId || query.customerGroup) return accounts;
  const hasReal = db.prepare("SELECT 1 FROM customers WHERE workspace='local' AND demo=0 LIMIT 1").get();
  return hasReal ? accounts.filter(account => !account.demo) : accounts;
}

export function analysisScopes(db:DatabaseSync, query:Query) {
  const accounts = selectedAccounts(db,query);
  const comparison = query.compareAccountId || query.compareCustomerId || query.comparePlatform
    ? selectedAccounts(db,{accountId:query.compareAccountId,customerId:query.compareCustomerId,platform:query.comparePlatform}) : accounts;
  return {accounts,comparison};
}

export function availablePeriod(db:DatabaseSync, query:Partial<Query>):Period|null {
  const accounts = selectedAccounts(db,query);
  const bounds = (sql:string) => {
    const statement = db.prepare(sql);
    let start:string|undefined, end:string|undefined;
    for (const {id} of accounts) {
      const row = statement.get(id) as {start:string|null;end:string|null};
      if (row.start && (!start || row.start < start)) start = row.start;
      if (row.end && (!end || row.end > end)) end = row.end;
    }
    return start && end ? {start,end} : null;
  };
  return bounds("SELECT MIN(day) start, MAX(day) end FROM observations WHERE accountId=? AND status='observed'")
    ?? bounds('SELECT substr(MIN(published),1,10) start, substr(MAX(published),1,10) end FROM contents WHERE accountId=?');
}

type Coverage = Summary['coverage'];
type Window = Pick<Summary, 'value' | 'currency' | 'coverage' | 'sources' | 'limitation' | 'daily'>;

const percentageChange = (difference:number | null, base:number | null) =>
  difference !== null && base !== null && base > 0 ? difference/base*100 : null;

function summarize(window: Window, preceding: Window): Summary {
  const comparable = window.value !== null && preceding.value !== null && window.currency === preceding.currency
    && window.coverage.observed === window.coverage.expected && preceding.coverage.observed === preceding.coverage.expected;
  const difference = comparable ? window.value! - preceding.value! : null;
  const dailyDifference = comparable && window.daily?.value != null && preceding.daily?.value != null
    ? window.daily.value-preceding.daily.value : null;
  return { ...window, previous: preceding.value, previousCurrency: preceding.currency, previousCoverage: preceding.coverage,
    previousDaily:preceding.daily,dailyDifference,dailyChange:percentageChange(dailyDifference,preceding.daily?.value ?? null),
    difference,change:percentageChange(difference,preceding.value) };
}

type ObservedDays = Map<string,Map<string,Observation>>;
type MetricIndex = {rows:ObservedDays;dates:string[]};
const engagementKeys = ['views','likes','comments','shares'] as const;

function* sliceDays(index:MetricIndex|undefined, start:string, end:string, stock:boolean) {
  if (!index) return;
  if (stock) {
    const values = index.rows.get(end);
    if (values) yield [end,values] as const;
    return;
  }
  let low = 0, high = index.dates.length;
  while (low < high) {
    const middle = Math.floor((low+high)/2);
    if (index.dates[middle] < start) low = middle+1;
    else high = middle;
  }
  for (let i=low; i<index.dates.length && index.dates[i]<=end; i++) {
    const day = index.dates[i];
    yield [day,index.rows.get(day)!] as const;
  }
}

export function analyze(db: DatabaseSync, query: Query): Analysis {
  const {accounts,comparison} = analysisScopes(db,query);
  const {start:compareStart,end:compareEnd} = comparisonPeriod(query);
  const observations = new Map<string,Map<Metric,MetricIndex>>();
  const availability = new Map([...accounts,...comparison].map(account => [account.id,
    account.externalId && !account.demo ? dailyHistory(account.platform) : undefined]));
  const snapshot = new Date().toISOString().slice(0,10);
  const load = db.prepare('SELECT * FROM observations WHERE accountId=? AND day BETWEEN ? AND ? ORDER BY day');
  const ranges = [{start:query.start,end:query.end},{start:compareStart,end:compareEnd}].sort((a,b) => a.start.localeCompare(b.start));
  if (ranges[0].end >= ranges[1].start) {
    const second = ranges.pop()!;
    if (second.end > ranges[0].end) ranges[0].end = second.end;
  }
  for (const id of new Set([...accounts,...comparison].map(account => account.id))) {
    const index = new Map<Metric,MetricIndex>();
    observations.set(id,index);
    for (const {start,end} of ranges) for (const row of load.iterate(id,start,end) as unknown as Iterable<Observation>) {
      let metric = index.get(row.metric);
      if (!metric) index.set(row.metric,metric = {rows:new Map(),dates:[]});
      let values = metric.rows.get(row.day);
      if (!values) {
        metric.rows.set(row.day,values = new Map());
        metric.dates.push(row.day);
      }
      const previous = values.get(row.currency);
      if (!previous || (row.status === 'observed' && previous.status !== 'observed')
        || (previous.status === 'observed' ? row.status === 'observed' : true) && sourceOrder[row.source] > sourceOrder[previous.source]) {
        values.set(row.currency,row);
      }
    }
  }

  function window(selected: Account[], metric: Metric, start: string, end: string): Window {
    const currencies = new Set<string>();
    const sources = new Set<Observation['source']>();
    const isStock = metrics[metric][2] === 'stock';
    const expected = selected.length * (isStock ? 1 : periodDays(start,end));
    const coverage: Coverage = { observed: 0, expected, missing: expected, pending: 0, restricted: 0, unavailable: 0 };
    const dailyValues = metrics[metric][2] === 'flow' ? new Map<string,{sum:number;count:number}>() : undefined;
    let total = 0;
    let engagementInteractions = 0;
    let engagementViews = 0;
    let mixedCurrency = false;
    for (const account of selected) {
      const index = observations.get(account.id);
      const bounds = availability.get(account.id);
      const isProvider = !!account.externalId && !account.demo;
      const from = isStock ? end : start;
      const unavailable = isProvider && (!supportedHistoryMetric(account.platform,metric)
        || metric === 'followers' && end < snapshot);
      const expectedHere = isStock ? 1 : periodDays(start,end);
      if (unavailable) {
        coverage.unavailable += expectedHere;
        coverage.missing -= expectedHere;
      } else if (bounds && metric !== 'followers') {
        const past = from < bounds.start ? Math.min(expectedHere,periodDays(from,bounds.start)-1) : 0;
        const pending = end >= bounds.pendingFrom ? Math.min(expectedHere,periodDays(bounds.pendingFrom,end)) : 0;
        coverage.unavailable += past;
        coverage.pending += pending;
        coverage.missing -= past+pending;
      }
      const fallback = (day:string) => unavailable || bounds && metric !== 'followers' && day < bounds.start ? 'unavailable'
        : bounds && metric !== 'followers' && day >= bounds.pendingFrom ? 'pending' : 'missing';
      if (metric === 'engagement') {
        for (const [day] of sliceDays(index?.get('views'),start,end,false)) {
          const values = engagementKeys.map(key => index?.get(key)?.rows.get(day)?.get(''));
          const gap = values.find(row => row?.status !== 'observed');
          const defaultStatus = fallback(day);
          coverage[defaultStatus]--;
          if (values.every(row => row?.status === 'observed')) {
            coverage.observed++;
            engagementViews += values[0]!.value!;
            engagementInteractions += values.slice(1).reduce((sum, row) => sum + row!.value!, 0);
            for (const row of values) sources.add(row!.source);
          } else coverage[gap && gap.status !== 'missing' ? gap.status : defaultStatus]++;
        }
        continue;
      }
      for (const [day, stored] of sliceDays(index?.get(metric),start,end,isStock)) {
        const values = [...stored.values()];
        const present = values.filter(item => item.status === 'observed');
        if (present.length > 1) mixedCurrency = true;
        const row = present[0] ?? values[0];
        const defaultStatus = fallback(day);
        coverage[defaultStatus]--;
        coverage[row && row.status !== 'missing' ? row.status : defaultStatus]++;
        if (row?.status === 'observed') {
          total += row.value!;
          sources.add(row.source);
          currencies.add(row.currency);
          if (dailyValues) {
            const point = dailyValues.get(day) ?? {sum:0,count:0};
            point.sum += row.value!;
            point.count++;
            dailyValues.set(day,point);
          }
        }
      }
    }
    const nonAdditive = (metric === 'reach' || metric === 'retention') && selected.length > 1;
    const limitation = mixedCurrency || currencies.size > 1 ? 'mixedCurrency' : nonAdditive ? 'nonAdditive' : undefined;
    const value = !coverage.observed || limitation ? null
      : metric === 'engagement' ? (engagementViews > 0 ? engagementInteractions / engagementViews * 100 : null) : total;
    const completeDays = dailyValues && [...dailyValues.values()].filter(point => point.count === selected.length);
    const daily = completeDays ? {days:completeDays.length,expected:periodDays(start,end),
      value:!limitation && completeDays.length ? completeDays.reduce((sum,point) => sum+point.sum,0)/completeDays.length : null} : null;
    return { value, currency: currencies.size === 1 && !mixedCurrency ? [...currencies][0] : '', coverage, sources: [...sources], limitation,daily };
  }

  const keys = Object.keys(metrics) as Metric[];
  const forMetric = (selected: Account[], key: Metric, basis = selected) => summarize(window(selected,key,query.start,query.end),
    window(basis,key,compareStart,compareEnd));
  const summary = Object.fromEntries(keys.map(key => [key, forMetric(accounts,key,comparison)])) as Analysis['summary'];
  const series: Analysis['series'] = [];
  if (periodDays(query.start,query.end) <= 62) for (const {start:day} of dateWindows(query,1)) {
    const point: Analysis['series'][number] = { day };
    for (const key of keys) {
      const current = window(accounts,key,day,day);
      point[key] = current.coverage.expected === current.coverage.observed && summary[key].limitation !== 'mixedCurrency' ? current.value : null;
    }
    series.push(point);
  }
  const byPlatform = [...new Set(accounts.map(account => account.platform))].map(name => {
    const current = window(accounts.filter(account => account.platform === name),'views',query.start,query.end);
    return { name, value: current.value, complete: current.coverage.expected === current.coverage.observed };
  });
  const years = yearPeriods(query);
  const periods = (years ?? monthPeriods(query)).map(({start,end}) => ({
    start,end,metrics:Object.fromEntries(keys.map(key => {
      const current = window(accounts,key,start,end);
      return [key,{value:current.value,daily:current.daily,currency:current.currency,
        complete:current.coverage.observed === current.coverage.expected}];
    })) as Analysis['months'][number]['metrics'],
  }));
  return { query: { ...query, compareStart, compareEnd }, summary, series, byPlatform,
    months:years ? [] : periods, yearRanges:years ? periods : undefined, accounts: accounts.map(account => ({
    ...account, views: forMetric([account],'views'), likes: forMetric([account],'likes'), followers: forMetric([account],'followers'),
  })) };
}
