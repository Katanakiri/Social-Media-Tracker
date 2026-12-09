import { backup, DatabaseSync } from 'node:sqlite';
import { chmod, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { databaseVersion, transaction } from './store.ts';
import { stripPublicDataFromBackup } from './public-monitoring.ts';

function stripMonitoringFromRecoveryCopy(path:string) {
  const copy = new DatabaseSync(path);
  try {
    if (Number(copy.prepare('PRAGMA user_version').get()?.user_version) < 6) return;
    copy.exec('PRAGMA secure_delete=ON');
    transaction(copy,() => stripPublicDataFromBackup(copy));
    if (Number(copy.prepare('PRAGMA user_version').get()?.user_version) >= 7) copy.exec('DELETE FROM youtube_upload_scans');
    copy.exec('VACUUM; PRAGMA journal_mode=DELETE');
  } finally { copy.close(); }
}

export async function saveBackup(db: DatabaseSync, path: string) {
  await mkdir(dirname(path), {recursive:true, mode:0o700});
  const staging = path + '.' + randomUUID() + '.tmp';
  try {
    await backup(db, staging);
    const copy = new DatabaseSync(staging);
    try {
      copy.exec('PRAGMA secure_delete=ON');
      if (Number(copy.prepare('PRAGMA user_version').get()?.user_version) >= 6) transaction(copy,() => stripPublicDataFromBackup(copy));
      if (Number(copy.prepare('PRAGMA user_version').get()?.user_version) >= 7) copy.exec('DELETE FROM youtube_upload_scans');
      copy.exec(`DELETE FROM secrets;
        UPDATE accounts SET connectionStatus=NULL,connectionError=NULL,quota=NULL;
        UPDATE reports SET delivery='archived' WHERE delivery IN ('queued','review');
        DELETE FROM deliveries WHERE status='queued';
        UPDATE jobs SET status='skipped', detail='Paused after restore' WHERE status IN ('queued','running');
        INSERT INTO preferences VALUES ('local','schedulerPaused','true')
          ON CONFLICT(workspace,name) DO UPDATE SET payload='true';
        VACUUM; PRAGMA journal_mode=DELETE`);
    } finally { copy.close(); }
    await chmod(staging, 0o600);
    await rename(staging,path);
  } finally { await rm(staging,{force:true}); }
  return path;
}

export async function restoreBackup(input: string, dataDirectory: string) {
  const target = join(dataDirectory,'tracker.sqlite');
  if (resolve(input) === resolve(target)) throw new Error('Choose a separate backup');
  const source = new DatabaseSync(input,{readOnly:true});
  await mkdir(dataDirectory,{recursive:true});
  try {
    const version = Number(source.prepare('PRAGMA user_version').get()?.user_version);
    if (source.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok'
      || !Number.isInteger(version) || version < 1 || version > databaseVersion) throw new Error('Invalid tracker backup');
    const backupFlag = source.prepare("SELECT payload FROM preferences WHERE workspace='local' AND name='schedulerPaused'").get();
    if (backupFlag?.payload !== 'true' || source.prepare('SELECT 1 FROM secrets LIMIT 1').get()) throw new Error('Expected an exported Tracker backup');
    const stage = target + '.' + randomUUID() + '.restore';
    const current = new DatabaseSync(target);
    try {
      const before = target + '.before-' + Date.now();
      await backup(current,before);
      stripMonitoringFromRecoveryCopy(before);
      current.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE');
    } finally { current.close(); }
    try { await backup(source,stage); await chmod(stage,0o600); await rename(stage,target); }
    finally { await rm(stage,{force:true}); }
  } finally { source.close(); }
}
