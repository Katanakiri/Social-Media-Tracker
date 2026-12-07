import { resolve } from 'node:path';
import { makeApp } from './app.ts';
import { restoreBackup } from './backup.ts';

const data = resolve(process.env.SMT_DATA_DIR ?? 'data');
const args = process.argv.slice(2);
if (args[0] === '--restore') {
  if (!args[1]) throw new Error('Provide the backup file path');
  await restoreBackup(args[1],data);
  console.log('Backup restored. Automations are paused.');
} else {
  const port = Number(process.env.SMT_PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SMT_PORT');
  const { app } = await makeApp({data, key:process.env.SMT_KEY_FILE,port,demo:args.includes('--demo'),timer:true});
  await app.listen({host:'127.0.0.1',port});
  console.log('Social Media Tracker is running at http://127.0.0.1:' + port);
  const stop = () => void app.close().catch(() => { process.exitCode = 1; });
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
}
