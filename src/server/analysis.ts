import type { DatabaseSync } from 'node:sqlite';
import { dayOffset, metrics, type Account, type Analysis, type Metric, type Observation, type Query, type Summary } from '../shared/model.ts';
import { comparisonPeriod, monthPeriods, periodDays } from '../shared/periods.ts';

const sourceOrder = { manual: 4, api: 3, import: 2, demo: 1 };

export function accountList(db: DatabaseSync, query: Partial<Query> = {}) {
  return db.prepare(`SELECT a.id,a.customerId,a.platform,a.handle,a.demo,a.lastSync,a.connectionStatus,a.connectionError,a.connectionLabel,a.connectionImage,a.externalId,
    a.quota,c.name AS customer FROM accounts a JOIN customers c ON c.id=a.customerId
    WHERE c.workspace='local' AND (?='' OR a.customerId=?) AND (?='' OR c."group"=?) AND (?='' OR a.platform=?) AND (?='' OR a.id=?)
    ORDER BY c.name,a.platform,a.handle`).all(query.customerId ?? '',query.customerId ?? '',query.customerGroup ?? '',query.customerGroup ?? '',
      query.platform ?? '', query.platform ?? '',
      query.accountId ?? '', query.accountId ?? '') as unknown as Analysis['accounts'];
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

export function analyze(db: DatabaseSync, query: Query): Analysis {
  const hasReal = db.prepare("SELECT 1 FROM customers WHERE workspace='local' AND demo=0 LIMIT 1").get();
  const select = (selection: Partial<Query>) => {
    const accounts = accountList(db,selection);
    return !selection.accountId && !selection.customerId && !selection.customerGroup && hasReal ? accounts.filter(account => !account.demo) : accounts;
  };
  const accounts = select(query);
  const comparison = query.compareAccountId || query.compareCustomerId || query.comparePlatform
    ? select({accountId:query.compareAccountId,customerId:query.compareCustomerId,platform:query.comparePlatform}) : accounts;
  const {start:compareStart,end:compareEnd} = comparisonPeriod(query);
  const accountIds = new Set([...accounts,...comparison].map(account => account.id));
  const rows = db.prepare(`SELECT o.* FROM observations o JOIN accounts a ON a.id=o.accountId
      JOIN customers c ON c.id=a.customerId WHERE c.workspace='local'
      AND (o.day BETWEEN ? AND ? OR o.day BETWEEN ? AND ?)`)
    .all(query.start,query.end,compareStart,compareEnd) as unknown as Observation[];
  const observations = new Map<string, Map<string, Observation>>();
  for (const row of rows) {
    if (!accountIds.has(row.accountId)) continue;
    const key = [row.accountId, row.day, row.metric].join('|');
    const values = observations.get(key) ?? new Map<string,Observation>();
    const previous = values.get(row.currency);
    if (!previous || (row.status === 'observed' && previous.status !== 'observed')
      || (previous.status === 'observed' ? row.status === 'observed' : true) && sourceOrder[row.source] > sourceOrder[previous.source]) {
      values.set(row.currency,row);
      observations.set(key,values);
    }
  }

  function window(selected: Account[], metric: Metric, start: string, end: string): Window {
    const coverage: Coverage = { observed: 0, expected: 0, missing: 0, pending: 0, restricted: 0, unavailable: 0 };
    const currencies = new Set<string>();
    const sources = new Set<Observation['source']>();
    const isStock = metrics[metric][2] === 'stock';
    const dailyValues = metrics[metric][2] === 'flow' ? new Map<string,{sum:number;count:number}>() : undefined;
    let total = 0;
    let engagementInteractions = 0;
    let engagementViews = 0;
    let mixedCurrency = false;
    for (const account of selected) {
      for (let day = isStock ? end : start; day <= end; day = dayOffset(day, 1)) {
        coverage.expected++;
        if (metric === 'engagement') {
          const values = ['views','likes','comments','shares'].map(key => observations.get([account.id,day,key].join('|'))?.get(''));
          const gap = values.find(row => row?.status !== 'observed');
          if (values.every(row => row?.status === 'observed')) {
            coverage.observed++;
            engagementViews += values[0]!.value!;
            engagementInteractions += values.slice(1).reduce((sum, row) => sum + row!.value!, 0);
            for (const row of values) sources.add(row!.source);
          } else coverage[gap?.status ?? 'missing']++;
          continue;
        }
        const values = [...(observations.get([account.id,day,metric].join('|'))?.values() ?? [])];
        const present = values.filter(item => item.status === 'observed');
        if (present.length > 1) mixedCurrency = true;
        const row = present[0] ?? values[0];
        coverage[row?.status ?? 'missing']++;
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
  for (let day = query.start; day <= query.end; day = dayOffset(day, 1)) {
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
  const months = monthPeriods(query).map(({start,end}) => ({
    start,end,metrics:Object.fromEntries(keys.map(key => {
      const current = window(accounts,key,start,end);
      return [key,{value:current.value,daily:current.daily,currency:current.currency,
        complete:current.coverage.observed === current.coverage.expected}];
    })) as Analysis['months'][number]['metrics'],
  }));
  return { query: { ...query, compareStart, compareEnd }, summary, series, byPlatform, months, accounts: accounts.map(account => ({
    ...account, views: forMetric([account],'views'), likes: forMetric([account],'likes'), followers: forMetric([account],'followers'),
  })) };
}
