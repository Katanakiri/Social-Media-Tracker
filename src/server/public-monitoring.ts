import type { DatabaseSync } from 'node:sqlite';
import type { Account, Content, PublicMonitoringRow, PublicSnapshot } from '../shared/model.ts';
import type { Period } from '../shared/periods.ts';
import { transaction } from './store.ts';

const retention = 30*24*60*60_000;

type CustomerAccount = Account & {customer:string};

export function publicMonitoringRows(db:DatabaseSync,accounts:CustomerAccount[],comparison:CustomerAccount[],primary:Period,baseline:Period):PublicMonitoringRow[] {
  const selected = new Set(accounts.map(account => account.id));
  const compared = new Set(comparison.map(account => account.id));
  const read = db.prepare(`SELECT capturedAt,views,subscribers,videos FROM youtube_public_samples
    WHERE accountId=? AND day BETWEEN ? AND ? AND capturedAt>? ORDER BY day DESC LIMIT 1`);
  const latest = db.prepare(`SELECT capturedAt,views,subscribers,videos FROM youtube_public_samples
    WHERE accountId=? AND capturedAt>? ORDER BY day DESC LIMIT 1`);
  const videos = db.prepare(`SELECT COUNT(*) AS count,MIN(COALESCE(d.capturedAt,CAST(unixepoch(a.lastSync,'subsec')*1000 AS INTEGER))) AS oldest
    FROM contents p JOIN accounts a ON a.id=p.accountId LEFT JOIN youtube_video_details d ON d.contentId=p.id
    WHERE p.accountId=? AND p.published>=? AND p.published<=?
    AND COALESCE(d.capturedAt,CAST(unixepoch(a.lastSync,'subsec')*1000 AS INTEGER))>?`);
  const cutoff = Date.now()-retention;
  const snapshot = (id:string,{start,end}:Period) => read.get(id,start,end,cutoff) as PublicSnapshot | undefined;
  return [...new Map([...accounts,...comparison].filter(account => account.monitoring).map(account => [account.id,account])).values()]
    .map(account => {
      const lastSync = account.lastSync && Date.parse(account.lastSync) > cutoff ? account.lastSync : null;
      const currentScope = selected.has(account.id);
      const videoRange = currentScope ? videos.get(account.id,primary.start,primary.end+'\uffff',cutoff) : undefined;
      return {
        accountId:account.id,channelId:account.externalId!,label:lastSync && account.connectionLabel || account.handle,
        customer:account.customer,lastSync,
        current:currentScope ? snapshot(account.id,primary) ?? null : null,
        previous:compared.has(account.id) ? snapshot(account.id,baseline) ?? null : null,
        latest:(latest.get(account.id,cutoff) as PublicSnapshot | undefined) ?? null,
        publishedVideos:Number(videoRange?.count ?? 0),
        oldestVideoAt:typeof videoRange?.oldest === 'number' ? videoRange.oldest : null,
      };
    });
}

export function publicReportVideos(db:DatabaseSync,rows:PublicMonitoringRow[],range:Period) {
  const ids = rows.filter(row => row.publishedVideos).map(row => row.accountId);
  return db.prepare(`SELECT p.*,COALESCE(d.capturedAt,CAST(unixepoch(a.lastSync,'subsec')*1000 AS INTEGER)) AS capturedAt
    FROM contents p JOIN accounts a ON a.id=p.accountId LEFT JOIN youtube_video_details d ON d.contentId=p.id
    WHERE p.accountId IN (SELECT value FROM json_each(?)) AND p.published>=? AND p.published<=?
    AND COALESCE(d.capturedAt,CAST(unixepoch(a.lastSync,'subsec')*1000 AS INTEGER))>?
    ORDER BY p.accountId,p.published DESC,p.id`).iterate(
    JSON.stringify(ids),range.start,range.end+'\uffff',Date.now()-retention) as unknown as Iterable<Content & {capturedAt:number}>;
}

export function storePublicReport(db:DatabaseSync,reportId:string,rows:PublicMonitoringRow[]) {
  if (!rows.length) return;
  const profile = db.prepare('SELECT 1 FROM accounts WHERE monitoring=1 AND id=? AND lastSync IS ?');
  const sample = db.prepare('SELECT 1 FROM youtube_public_samples WHERE accountId=? AND capturedAt=? AND views IS ? AND subscribers IS ? AND videos IS ?');
  for (const row of rows) {
    if (!profile.get(row.accountId,row.lastSync) || [row.current,row.previous,row.latest].some(value =>
      value && !sample.get(row.accountId,value.capturedAt,value.views,value.subscribers,value.videos))) {
      throw new Error('Public monitoring data changed during PDF creation');
    }
  }
  const stamps = rows.flatMap(row => [row.current?.capturedAt,row.previous?.capturedAt,row.latest?.capturedAt,row.oldestVideoAt,
    row.lastSync ? Date.parse(row.lastSync) : undefined]);
  const expiresAt = stamps.reduce<number>((oldest,stamp) => typeof stamp === 'number' ? Math.min(oldest,stamp) : oldest,Date.now())+retention;
  db.prepare('INSERT INTO youtube_public_reports VALUES (?,?,?)').run(reportId,expiresAt,JSON.stringify(rows.map(row => row.accountId)));
}

// Detach job references before removing a stored PDF and its dependent delivery rows.
function deletePublicReports(db:DatabaseSync,condition:string,args:(number|string)[] = []) {
  const ids = 'SELECT reportId FROM youtube_public_reports WHERE '+condition;
  db.prepare('UPDATE jobs SET reportId=NULL WHERE reportId IN ('+ids+')').run(...args);
  db.prepare('DELETE FROM reports WHERE id IN ('+ids+')').run(...args);
}

export function removePublicReportsForAccount(db:DatabaseSync,accountId:string) {
  deletePublicReports(db,'EXISTS (SELECT 1 FROM json_each(accountIds) WHERE value=?)',[accountId]);
}

export function removePublicData(db:DatabaseSync,accountId:string) {
  removePublicReportsForAccount(db,accountId);
  db.prepare('DELETE FROM youtube_public_samples WHERE accountId=?').run(accountId);
  db.prepare('DELETE FROM youtube_upload_scans WHERE accountId=?').run(accountId);
  db.prepare('DELETE FROM contents WHERE accountId=?').run(accountId);
  db.prepare('UPDATE accounts SET connectionLabel=NULL,connectionImage=NULL,createdAt=NULL,lastSync=NULL WHERE id=? AND monitoring=1').run(accountId);
}

export function expirePublicData(db:DatabaseSync) {
  const now = Date.now();
  const cutoff = now-retention;
  const expiredVideos = `SELECT d.contentId FROM youtube_video_details d JOIN contents p ON p.id=d.contentId
    JOIN accounts a ON a.id=p.accountId WHERE d.capturedAt<=? AND a.monitoring=1`;
  if (!db.prepare('SELECT 1 FROM youtube_public_samples WHERE capturedAt<=? LIMIT 1').get(cutoff)
    && !db.prepare('SELECT 1 FROM youtube_public_reports WHERE expiresAt<=? LIMIT 1').get(now)
    && !db.prepare(expiredVideos+' LIMIT 1').get(cutoff)
    && !db.prepare('SELECT 1 FROM youtube_upload_scans s JOIN accounts a ON a.id=s.accountId WHERE a.monitoring=1 AND s.startedAt<=? LIMIT 1').get(cutoff)) return;
  transaction(db,() => {
    deletePublicReports(db,'expiresAt<=?',[now]);
    db.prepare('DELETE FROM youtube_public_samples WHERE capturedAt<=?').run(cutoff);
    db.prepare('DELETE FROM contents WHERE id IN ('+expiredVideos+')').run(cutoff);
    db.prepare('DELETE FROM youtube_upload_scans WHERE startedAt<=? AND accountId IN (SELECT id FROM accounts WHERE monitoring=1)').run(cutoff);
    const expired = 'SELECT id FROM accounts WHERE monitoring=1 AND lastSync<=?';
    const before = new Date(cutoff).toISOString();
    db.prepare('DELETE FROM contents WHERE accountId IN ('+expired+') AND id NOT IN (SELECT contentId FROM youtube_video_details)').run(before);
    db.prepare('UPDATE accounts SET connectionLabel=NULL,connectionImage=NULL,createdAt=NULL,lastSync=NULL WHERE id IN ('+expired+')').run(before);
  });
}

export function stripPublicDataFromBackup(db:DatabaseSync) {
  deletePublicReports(db,'1');
  db.exec(`DELETE FROM youtube_public_samples;
    DELETE FROM contents WHERE accountId IN (SELECT id FROM accounts WHERE monitoring=1);
    UPDATE accounts SET connectionLabel=NULL,connectionImage=NULL,createdAt=NULL,lastSync=NULL WHERE monitoring=1`);
}
