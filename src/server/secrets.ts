import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export class SecretStore {
  #key: Buffer;
  #db: DatabaseSync;

  constructor(db: DatabaseSync, path?: string) {
    this.#db = db;
    if (!path) {
      this.#key = randomBytes(32);
      return;
    }
    mkdirSync(dirname(path), {recursive:true, mode:0o700});
    try { writeFileSync(path, randomBytes(32), {flag:'wx', mode:0o600}); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    this.#key = readFileSync(path);
    if (this.#key.length !== 32) throw new Error('Invalid encryption key');
  }

  put(id: string, value: unknown) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm',this.#key,nonce);
    cipher.setAAD(Buffer.from(id));
    const data = Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
    const payload = Buffer.concat([nonce,cipher.getAuthTag(),data]).toString('base64');
    this.#db.prepare('INSERT INTO secrets VALUES (?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').run(id,payload);
  }

  get<T>(id: string): T | undefined {
    const row = this.#db.prepare('SELECT payload FROM secrets WHERE id=?').get(id);
    if (!row) return undefined;
    const bytes = Buffer.from(String(row.payload),'base64');
    const cipher = createDecipheriv('aes-256-gcm',this.#key,bytes.subarray(0,12));
    cipher.setAAD(Buffer.from(id));
    cipher.setAuthTag(bytes.subarray(12,28));
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8')) as T;
  }

  remove(id: string) { this.#db.prepare('DELETE FROM secrets WHERE id=?').run(id); }
}
