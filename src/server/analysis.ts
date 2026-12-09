import type { DatabaseSync } from 'node:sqlite';
import { dayOffset, incompleteTotal, metrics, type Account, type Analysis, type Metric, type Observation, type Query, type Summary } from '../shared/model.ts';
import { comparisonPeriod, dateWindows, monthPeriods, periodDays, yearPeriods, type Period } from '../shared/periods.ts';
import { creationDay, dailyHistory, isYouTubeTotalMetric, supportedHistoryMetric, youtubeVerificationRange } from './history-policy.ts';
import { youtubeTotalEvidence } from './youtube-verification.ts';
import { publicMonitoringRows } from './public-monitoring.ts';

const sourceOrder = { manual: 4, api: 3, import: 2, demo: 1 };

export function accountList(db: DatabaseSync, query: Partial<Query> = {}) {
  return db.prepare(`SELECT a.id,a.customerId,a.platform,a.handle,a.demo,a.lastSync,a.connectionStatus,a.connectionError,a.connectionLabel,a.connectionImage,a.externalId,
    a.quota,a.createdAt,a.monitoring,c.name AS customer FROM accounts a JOIN customers c ON c.id=a.customerId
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
  const observations = db.prepare("SELECT MIN(day) start, MAX(day) end FROM observations WHERE accountId=? AND day>=? AND status='observed'");
  const contents = db.prepare('SELECT substr(MIN(published),1,10) start, substr(MAX(published),1,10) end FROM contents WHERE accountId=? AND published>=?');
  const publicDays = db.prepare('SELECT MIN(day) start, MAX(day) end FROM youtube_public_samples WHERE accountId=?');
  let start:string|undefined, end:string|undefined;
  for (const account of selectedAccounts(db,query)) {
    const created = creationDay(account);
    const saved = observations.get(account.id,created ?? '')!;
    const local = account.monitoring ? publicDays.get(account.id)! : saved.start ? saved : contents.get(account.id,created ?? '')!;
    const bounds = account.platform === 'YouTube' && !account.monitoring && created && account.externalId
      && (account.connectionStatus === 'connected' || account.connectionStatus === 'error') ? dailyHistory(account.platform) : undefined;
    const first = bounds && created ? (created > bounds.start ? created : bounds.start) : undefined;
    const candidates = [local, ...(account.monitoring ? [contents.get(account.id,'')!] : []),
      ...(bounds && first && first <= bounds.end ? [{start:first,end:bounds.end}] : [])];
    for (const range of candidates) {
      if (typeof range.start === 'string' && (!start || range.start < start)) start = range.start;
      if (typeof range.end === 'string' && (!end || range.end > end)) end = range.end;
    }
  }
  return start && end ? {start,end} : null;
}

type Coverage = Summary['coverage'];
type Window = Pick<Summary, 'value' | 'currency' | 'coverage' | 'sources' | 'limitation' | 'daily'>
  & {activeIds:string[];stableCohort:boolean};

const percentageChange = (difference:number | null, base:number | null) =>
  difference !== null && base !== null && base > 0 ? difference/base*100 : null;

function summarize(window: Window, preceding: Window, explicitComparison=false): Summary {
  const {activeIds,stableCohort,...summary} = window;
  const changedCohort = !explicitComparison && (activeIds.length !== preceding.activeIds.length
    || activeIds.some((id,index) => id !== preceding.activeIds[index]) || !stableCohort || !preceding.stableCohort);
  const complete = window.value !== null && preceding.value !== null && window.currency === preceding.currency
    && window.coverage.observed === window.coverage.expected && preceding.coverage.observed === preceding.coverage.expected;
  const comparable = complete && !changedCohort;
  const difference = comparable ? window.value! - preceding.value! : null;
  const dailyDifference = comparable && window.daily?.value != null && preceding.daily?.value != null
    ? window.daily.value-preceding.daily.value : null;
  return { ...summary, previous: preceding.value, previousCurrency: preceding.currency, previousCoverage: preceding.coverage,
    comparisonLimitation:complete && changedCohort ? 'accountLifetime' : undefined,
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
  const selection = analysisScopes(db,query);
  const {start:compareStart,end:compareEnd} = comparisonPeriod(query);
  const publicMonitoring = publicMonitoringRows(db,selection.accounts,selection.comparison,query,{start:compareStart,end:compareEnd});
  const accounts = selection.accounts.filter(account => !account.monitoring);
  const comparison = selection.comparison.filter(account => !account.monitoring);
  const observations = new Map<string,Map<Metric,MetricIndex>>();
  const availability = new Map([...accounts,...comparison].map(account => [account.id,
    account.externalId && !account.demo ? dailyHistory(account.platform) : undefined]));
  const creation = new Map([...accounts,...comparison].map(account => [account.id,creationDay(account)]));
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
    const created = creation.get(id);
    for (const {start,end} of ranges) for (const row of load.iterate(id,created && created > start ? created : start,end) as unknown as Iterable<Observation>) {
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

  function window(selected: Account[], metric: Metric, start: string, end: string, verifyTotals = false): Window {
    const currencies = new Set<string>();
    const sources = new Set<Observation['source']>();
    const isStock = metrics[metric][2] === 'stock';
    const requestedDays = isStock ? 1 : periodDays(start,end);
    const coverage: Coverage = { observed:0,expected:0,missing:0,pending:0,restricted:0,unavailable:0,beforeCreation:0,zeroDays:0,notReturned:0 };
    const dailyValues = metrics[metric][2] === 'flow' ? new Map<string,{sum:number;count:number}>() : undefined;
    const activeIds:string[] = [];
    const activeStarts:string[] = [];
    let total = 0;
    let engagementInteractions = 0;
    let engagementViews = 0;
    let mixedCurrency = false;
    let verifiedDays = 0;
    for (const account of selected) {
      const index = observations.get(account.id);
      const bounds = availability.get(account.id);
      const isProvider = !!account.externalId && !account.demo;
      const requestedStart = isStock ? end : start;
      const created = creation.get(account.id);
      const from = created && created > requestedStart ? created : requestedStart;
      const expectedHere = from <= end ? periodDays(from,end) : 0;
      coverage.beforeCreation += requestedDays-expectedHere;
      if (!expectedHere) continue;
      activeIds.push(account.id);
      activeStarts.push(from);
      coverage.expected += expectedHere;
      coverage.missing += expectedHere;
      const unavailable = isProvider && (!supportedHistoryMetric(account.platform,metric)
        || metric === 'followers' && end < snapshot);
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
      const state = (row:Observation|undefined,day:string) => {
        const defaultStatus = fallback(day);
        if (!row || row.status === 'missing' || bounds && account.platform === 'YouTube' && row.source === 'api'
          && row.status === 'pending' && defaultStatus === 'missing') return defaultStatus;
        return row.status;
      };
      if (metric === 'engagement') {
        for (const [day] of sliceDays(index?.get('views'),from,end,false)) {
          const values = engagementKeys.map(key => index?.get(key)?.rows.get(day)?.get(''));
          const gap = values.find(row => row?.status !== 'observed');
          const defaultStatus = fallback(day);
          coverage[defaultStatus]--;
          if (values.every(row => row?.status === 'observed')) {
            coverage.observed++;
            engagementViews += values[0]!.value!;
            engagementInteractions += values.slice(1).reduce((sum, row) => sum + row!.value!, 0);
            for (const row of values) sources.add(row!.source);
          } else coverage[state(gap,day)]++;
        }
        continue;
      }
      let observedHere = 0, notReturnedHere = 0, subtotal = 0;
      let apiOnly = true;
      for (const [day, stored] of sliceDays(index?.get(metric),from,end,isStock)) {
        const values = [...stored.values()];
        const present = values.filter(item => item.status === 'observed');
        if (present.length > 1) mixedCurrency = true;
        const row = present[0] ?? values[0];
        coverage[fallback(day)]--;
        coverage[state(row,day)]++;
        if (row?.status === 'notReturned' && row.source === 'api') notReturnedHere++;
        if (row?.status === 'observed') {
          observedHere++;
          subtotal += row.value!;
          apiOnly &&= row.source === 'api' && row.currency === '' && present.length === 1;
          total += row.value!;
          sources.add(row.source);
          currencies.add(row.currency);
          if (dailyValues) {
            if (row.value === 0) coverage.zeroDays++;
            const point = dailyValues.get(day) ?? {sum:0,count:0};
            point.sum += row.value!;
            point.count++;
            dailyValues.set(day,point);
          }
        }
      }
      if (verifyTotals && notReturnedHere && observedHere+notReturnedHere === expectedHere && apiOnly && isYouTubeTotalMetric(metric)
        && Number.isSafeInteger(subtotal)) {
        const range = youtubeVerificationRange(account,{start,end},bounds,created);
        if (range && youtubeTotalEvidence(db,account.id,range,metric)?.value === subtotal) {
          verifiedDays += notReturnedHere;
          sources.add('api');
          currencies.add('');
        }
      }
    }
    const nonAdditive = (metric === 'reach' || metric === 'retention') && activeIds.length > 1;
    const limitation = mixedCurrency || currencies.size > 1 ? 'mixedCurrency' : nonAdditive ? 'nonAdditive' : undefined;
    if (verifiedDays && coverage.observed+verifiedDays === coverage.expected && !limitation) coverage.totalVerified = true;
    const value = (!coverage.observed && !coverage.totalVerified) || limitation ? null
      : metric === 'engagement' ? (engagementViews > 0 ? engagementInteractions / engagementViews * 100 : null) : total;
    activeStarts.sort();
    const applicableDays = activeStarts.length ? periodDays(activeStarts[0],end) : 0;
    let activeCount = 0;
    const completeDays = dailyValues && [...dailyValues].sort(([a],[b]) => a.localeCompare(b)).flatMap(([day,point]) => {
      while (activeCount < activeStarts.length && activeStarts[activeCount] <= day) activeCount++;
      return point.count === activeCount ? [point] : [];
    });
    const daily = completeDays ? {days:completeDays.length,expected:applicableDays,
      value:!limitation && completeDays.length ? completeDays.reduce((sum,point) => sum+point.sum,0)/completeDays.length : null} : null;
    const stableCohort = activeIds.length <= 1 || coverage.expected === applicableDays*activeIds.length;
    return { value, currency: currencies.size === 1 && !mixedCurrency ? [...currencies][0] : '', coverage, sources: [...sources], limitation,daily,activeIds,stableCohort };
  }

  const keys = Object.keys(metrics) as Metric[];
  const forMetric = (selected: Account[], key: Metric, basis = selected, explicitComparison=false) => summarize(window(selected,key,query.start,query.end,true),
    window(basis,key,compareStart,compareEnd,true),explicitComparison);
  const explicitComparison = !!(query.compareAccountId || query.compareCustomerId || query.comparePlatform);
  const summary = Object.fromEntries(keys.map(key => [key, forMetric(accounts,key,comparison,explicitComparison)])) as Analysis['summary'];
  const series: Analysis['series'] = [];
  if (periodDays(query.start,query.end) <= 62) for (const {start:day} of dateWindows(query,1)) {
    const point: Analysis['series'][number] = { day };
    for (const key of keys) {
      const current = window(accounts,key,day,day);
      point[key] = current.coverage.expected === current.coverage.observed && summary[key].limitation !== 'mixedCurrency' ? current.value : null;
    }
    series.push(point);
  }
  const byPlatform = [...new Set(accounts.map(account => account.platform))].flatMap(name => {
    const current = window(accounts.filter(account => account.platform === name),'views',query.start,query.end,true);
    return current.coverage.expected ? [{name,value:current.value,complete:!incompleteTotal(current.coverage)}] : [];
  });
  const years = yearPeriods(query);
  const periods = (years ?? monthPeriods(query)).map(({start,end}) => ({
    start,end,metrics:Object.fromEntries(keys.map(key => {
      const current = window(accounts,key,start,end);
      return [key,{value:current.value,daily:current.daily,currency:current.currency,
        complete:current.coverage.observed === current.coverage.expected}];
    })) as Analysis['months'][number]['metrics'],
  }));
  return { query: { ...query, compareStart, compareEnd }, summary, series, byPlatform, publicMonitoring,
    months:years ? [] : periods, yearRanges:years ? periods : undefined, accounts: accounts.map(account => ({
    ...account, views: forMetric([account],'views'), likes: forMetric([account],'likes'), followers: forMetric([account],'followers'),
  })) };
}
