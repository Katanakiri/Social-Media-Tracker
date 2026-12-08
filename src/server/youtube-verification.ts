import type { DatabaseSync } from 'node:sqlite';
import type { Period } from '../shared/periods.ts';
import { periodDays } from '../shared/periods.ts';
import type { YouTubeTotalMetric } from './history-policy.ts';
import { transaction } from './store.ts';

type Total = {metric:YouTubeTotalMetric;value:number|null};
const cacheAge = 7*24*60*60_000;

export function youtubeTotalEvidence(db:DatabaseSync,accountId:string,{start,end}:Period,metric:YouTubeTotalMetric) {
  return db.prepare('SELECT value FROM youtube_totals WHERE accountId=? AND start=? AND end=? AND metric=? AND checkedAt>?')
    .get(accountId,start,end,metric,Date.now()-cacheAge);
}

export function pendingYouTubeTotals(db:DatabaseSync,accountId:string,range:Period,metrics:YouTubeTotalMetric[]) {
  const pending = metrics.filter(metric => !youtubeTotalEvidence(db,accountId,range,metric));
  if (!pending.length) return [];
  // The totals endpoint can silently shorten the range. Require a dated API value at or past the end for each metric.
  const rows = db.prepare(`SELECT metric FROM observations o WHERE accountId=? AND source='api' AND currency=''
    AND day BETWEEN ? AND ? AND metric IN (${pending.map(() => '?').join(',')})
    AND status IN ('observed','notReturned')
    GROUP BY metric HAVING COUNT(*)=? AND COUNT(CASE WHEN status='notReturned' THEN 1 END)>0
    AND EXISTS (SELECT 1 FROM observations d WHERE d.accountId=o.accountId AND d.metric=o.metric
      AND d.source='api' AND d.currency='' AND d.status='observed' AND d.day>=?)`)
    .all(accountId,range.start,range.end,...pending,periodDays(range.start,range.end),range.end);
  return rows.map(row => row.metric as YouTubeTotalMetric);
}

export function saveYouTubeTotals(db:DatabaseSync,accountId:string,{start,end}:Period,totals:Total[]) {
  const write = db.prepare(`INSERT INTO youtube_totals VALUES (?,?,?,?,?,?)
    ON CONFLICT(accountId,start,end,metric) DO UPDATE SET value=excluded.value,checkedAt=excluded.checkedAt`);
  const now = Date.now();
  transaction(db,() => {
    db.prepare('DELETE FROM youtube_totals WHERE accountId=? AND checkedAt<=?').run(accountId,now-cacheAge);
    for (const {metric,value} of totals) write.run(accountId,start,end,metric,value,now);
  });
}
