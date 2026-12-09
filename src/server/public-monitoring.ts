import type { DatabaseSync } from 'node:sqlite';
import type { Account, PublicMonitoringRow, PublicSnapshot } from '../shared/model.ts';
import type { Period } from '../shared/periods.ts';
import { transaction } from './store.ts';

const retention = 30*24*60*60_000;

type CustomerAccount = Account & {customer:string};

export function publicMonitoringRows(db:DatabaseSync,accounts:CustomerAccount[],comparison:CustomerAccount[],primary:Period,baseline:Period):PublicMonitoringRow[] {
  const selected = new Set(accounts.map(account => account.id));
  const compared = new Set(comparison.map(account => account.id));
  const read = db.prepare(`SELECT capturedAt,views,subscribers,videos FROM youtube_public_samples
    WHERE accountId=? AND day BETWEEN ? AND ? AND capturedAt>? ORDER BY day DESC LIMIT 1`);
  const cutoff = Date.now()-retention;
  const snapshot = (id:string,{start,end}:Period) => read.get(id,start,end,cutoff) as PublicSnapshot | undefined;
  return [...new Map([...accounts,...comparison].filter(account => account.monitoring).map(account => [account.id,account])).values()]
    .map(account => {
      const lastSync = account.lastSync && Date.parse(account.lastSync) > cutoff ? account.lastSync : null;
      return {
        accountId:account.id,channelId:account.externalId!,label:lastSync && account.connectionLabel || account.handle,
        customer:account.customer,lastSync,
        current:selected.has(account.id) ? snapshot(account.id,primary) ?? null : null,
        previous:compared.has(account.id) ? snapshot(account.id,baseline) ?? null : null,
      };
    });
}

export function storePublicReport(db:DatabaseSync,reportId:string,rows:PublicMonitoringRow[]) {
  if (!rows.length) return;
  const profile = db.prepare('SELECT 1 FROM accounts WHERE monitoring=1 AND id=? AND lastSync IS ?');
  const sample = db.prepare('SELECT 1 FROM youtube_public_samples WHERE accountId=? AND capturedAt=? AND views IS ? AND subscribers IS ? AND videos IS ?');
  for (const row of rows) {
    if (!profile.get(row.accountId,row.lastSync) || [row.current,row.previous].some(value =>
      value && !sample.get(row.accountId,value.capturedAt,value.views,value.subscribers,value.videos))) {
      throw new Error('Public monitoring data changed during PDF creation');
    }
  }
  const stamps = rows.flatMap(row => [row.current?.capturedAt,row.previous?.capturedAt,row.lastSync ? Date.parse(row.lastSync) : undefined]);
  const expiresAt = Math.min(Date.now(),...stamps.filter((stamp):stamp is number => stamp !== undefined))+retention;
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
  db.prepare('DELETE FROM contents WHERE accountId=?').run(accountId);
  db.prepare('UPDATE accounts SET connectionLabel=NULL,connectionImage=NULL,createdAt=NULL,lastSync=NULL WHERE id=? AND monitoring=1').run(accountId);
}

export function expirePublicData(db:DatabaseSync) {
  const now = Date.now();
  const cutoff = now-retention;
  if (!db.prepare('SELECT 1 FROM youtube_public_samples WHERE capturedAt<=? LIMIT 1').get(cutoff)
    && !db.prepare('SELECT 1 FROM youtube_public_reports WHERE expiresAt<=? LIMIT 1').get(now)) return;
  transaction(db,() => {
    deletePublicReports(db,'expiresAt<=?',[now]);
    db.prepare('DELETE FROM youtube_public_samples WHERE capturedAt<=?').run(cutoff);
    const expired = 'SELECT id FROM accounts WHERE monitoring=1 AND lastSync<=?';
    const before = new Date(cutoff).toISOString();
    db.prepare('DELETE FROM contents WHERE accountId IN ('+expired+')').run(before);
    db.prepare('UPDATE accounts SET connectionLabel=NULL,connectionImage=NULL,createdAt=NULL,lastSync=NULL WHERE id IN ('+expired+')').run(before);
  });
}

export function stripPublicDataFromBackup(db:DatabaseSync) {
  deletePublicReports(db,'1');
  db.exec(`DELETE FROM youtube_public_samples;
    DELETE FROM contents WHERE accountId IN (SELECT id FROM accounts WHERE monitoring=1);
    UPDATE accounts SET connectionLabel=NULL,connectionImage=NULL,createdAt=NULL,lastSync=NULL WHERE monitoring=1`);
}
