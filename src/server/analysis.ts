import type { DatabaseSync } from 'node:sqlite';
import { dayOffset, metrics, type Account, type Analysis, type Metric, type Observation, type Query, type Summary } from '../shared/model.ts';

const sourceOrder = { manual: 4, api: 3, import: 2, demo: 1 };

export function accountList(db: DatabaseSync, query: Partial<Query> = {}) {
  return db.prepare(`SELECT a.id,a.customerId,a.platform,a.handle,a.demo,a.lastSync,a.connectionStatus,a.connectionError,
    a.quota,c.name AS customer FROM accounts a JOIN customers c ON c.id=a.customerId
    WHERE c.workspace='local' AND (?='' OR a.customerId=?) AND (?='' OR a.platform=?) AND (?='' OR a.id=?)
    ORDER BY c.name,a.platform,a.handle`).all(query.customerId ?? '', query.customerId ?? '', query.platform ?? '', query.platform ?? '',
      query.accountId ?? '', query.accountId ?? '') as unknown as Analysis['accounts'];
}

type Coverage = Summary['coverage'];
type Window = Pick<Summary, 'value' | 'currency' | 'coverage' | 'sources' | 'limitation'>;

function summarize(window: Window, preceding: Window): Summary {
  const comparable = window.value !== null && preceding.value !== null && window.currency === preceding.currency
    && window.coverage.observed === window.coverage.expected && preceding.coverage.observed === preceding.coverage.expected;
  const difference = comparable ? window.value! - preceding.value! : null;
  return { ...window, previous: preceding.value, previousCurrency: preceding.currency, previousCoverage: preceding.coverage,
    difference, change: difference !== null && preceding.value! > 0
    ? difference / preceding.value! * 100 : null };
}

export function analyze(db: DatabaseSync, query: Query): Analysis {
  const hasReal = db.prepare("SELECT 1 FROM customers WHERE workspace='local' AND demo=0 LIMIT 1").get();
  const select = (selection: Partial<Query>) => {
    const accounts = accountList(db,selection);
    return !selection.accountId && !selection.customerId && hasReal ? accounts.filter(account => !account.demo) : accounts;
  };
  const accounts = select(query);
  const comparison = query.compareAccountId || query.compareCustomerId || query.comparePlatform
    ? select({accountId:query.compareAccountId,customerId:query.compareCustomerId,platform:query.comparePlatform}) : accounts;
  const duration = Math.round((Date.parse(query.end) - Date.parse(query.start)) / 86400000) + 1;
  const compareEnd = query.compareEnd ?? dayOffset(query.start, -1);
  const compareStart = query.compareStart ?? dayOffset(compareEnd, 1 - duration);
  const accountIds = new Set([...accounts,...comparison].map(account => account.id));
  const rows = db.prepare(`SELECT o.* FROM observations o JOIN accounts a ON a.id=o.accountId
      JOIN customers c ON c.id=a.customerId WHERE c.workspace='local' AND o.day BETWEEN ? AND ?`)
    .all([query.start, compareStart].sort()[0], [query.end, compareEnd].sort()[1]) as unknown as Observation[];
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
        }
      }
    }
    const nonAdditive = (metric === 'reach' || metric === 'retention') && selected.length > 1;
    const limitation = mixedCurrency || currencies.size > 1 ? 'mixedCurrency' : nonAdditive ? 'nonAdditive' : undefined;
    const value = !coverage.observed || limitation ? null
      : metric === 'engagement' ? (engagementViews > 0 ? engagementInteractions / engagementViews * 100 : null) : total;
    return { value, currency: currencies.size === 1 && !mixedCurrency ? [...currencies][0] : '', coverage, sources: [...sources], limitation };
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
      point[key] = current.coverage.expected === current.coverage.observed ? current.value : null;
    }
    series.push(point);
  }
  const byPlatform = [...new Set(accounts.map(account => account.platform))].map(name => {
    const current = window(accounts.filter(account => account.platform === name),'views',query.start,query.end);
    return { name, value: current.value, complete: current.coverage.expected === current.coverage.observed };
  });
  return { query: { ...query, compareStart, compareEnd }, summary, series, byPlatform, accounts: accounts.map(account => ({
    ...account, views: forMetric([account],'views'), likes: forMetric([account],'likes'), followers: forMetric([account],'followers'),
  })) };
}
