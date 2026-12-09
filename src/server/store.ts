import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { dayOffset, today, type Observation } from '../shared/model.ts';

const workspace = 'local';
export const databaseVersion = 7;
const migration = `
  CREATE TABLE workspaces(id TEXT PRIMARY KEY, actor TEXT NOT NULL);
  INSERT INTO workspaces VALUES ('local','operator');
  CREATE TABLE customers(
    id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id), name TEXT NOT NULL,
    "group" TEXT NOT NULL DEFAULT '', logo TEXT, color TEXT NOT NULL, demo INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE accounts(
    id TEXT PRIMARY KEY, customerId TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    platform TEXT NOT NULL, handle TEXT NOT NULL, demo INTEGER NOT NULL DEFAULT 0,
    externalId TEXT, lastSync TEXT, connectionStatus TEXT, connectionError TEXT, quota TEXT
  );
  CREATE INDEX accounts_customer ON accounts(customerId);
  CREATE TABLE observations(
    accountId TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, day TEXT NOT NULL,
    metric TEXT NOT NULL, value REAL, status TEXT NOT NULL, currency TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL, PRIMARY KEY (accountId, day, metric, currency, source),
    CHECK ((status = 'observed') = (value IS NOT NULL))
  ) WITHOUT ROWID;
  CREATE TABLE contents(
    id TEXT PRIMARY KEY, accountId TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    title TEXT NOT NULL, kind TEXT NOT NULL, published TEXT NOT NULL, url TEXT NOT NULL,
    views REAL, likes REAL, comments REAL, shares REAL
  );
  CREATE INDEX contents_account ON contents(accountId, published);
  CREATE TABLE content_samples(
    contentId TEXT NOT NULL REFERENCES contents(id) ON DELETE CASCADE, day TEXT NOT NULL,
    views REAL, likes REAL, comments REAL, shares REAL,
    PRIMARY KEY(contentId,day)
  ) WITHOUT ROWID;
  CREATE TABLE demographics(
    accountId TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, start TEXT NOT NULL, end TEXT NOT NULL,
    age TEXT NOT NULL, gender TEXT NOT NULL, percentage REAL NOT NULL,
    PRIMARY KEY(accountId,start,end,age,gender)
  ) WITHOUT ROWID;
  CREATE TABLE secrets(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
  CREATE TABLE sync_logs(id TEXT PRIMARY KEY, accountId TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    time TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL);
  CREATE TABLE templates(id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id), payload TEXT NOT NULL);
  CREATE TABLE reports(id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id), title TEXT NOT NULL,
    start TEXT NOT NULL, end TEXT NOT NULL, created TEXT NOT NULL, delivery TEXT NOT NULL, pdf BLOB NOT NULL);
  CREATE TABLE rules(id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id), kind TEXT NOT NULL,
    scope TEXT NOT NULL, target TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(workspace, kind, scope, target));
  CREATE TABLE jobs(id TEXT PRIMARY KEY, ruleId TEXT NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
    customerId TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE, due TEXT NOT NULL, status TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '', reportId TEXT REFERENCES reports(id), UNIQUE(ruleId, customerId, due));
  CREATE TABLE deliveries(reportId TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE, recipient TEXT NOT NULL,
    status TEXT NOT NULL, PRIMARY KEY(reportId,recipient));
  CREATE TABLE goals(id TEXT PRIMARY KEY, customerId TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    metric TEXT NOT NULL, target REAL NOT NULL, mode TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE notices(id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id), at TEXT NOT NULL,
    kind TEXT NOT NULL, message TEXT NOT NULL);
  CREATE TABLE preferences(workspace TEXT NOT NULL REFERENCES workspaces(id), name TEXT NOT NULL,
    payload TEXT NOT NULL, PRIMARY KEY(workspace,name));
  PRAGMA user_version=1;
`;

export function openStore(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
  if (version > databaseVersion) {
    db.close();
    throw new Error('Unsupported database version');
  }
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; PRAGMA busy_timeout=5000');
  if (version < databaseVersion) transaction(db, () => {
    if (version === 0) db.exec(migration);
    if (version < 2) db.exec(`ALTER TABLE customers ADD COLUMN email TEXT NOT NULL DEFAULT '';
      ALTER TABLE reports ADD COLUMN customerIds TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE accounts ADD COLUMN connectionLabel TEXT;
      PRAGMA user_version=2;`);
    if (version < 3) db.exec(`ALTER TABLE accounts ADD COLUMN connectionImage TEXT;
      PRAGMA user_version=3;`);
    if (version < 4) db.exec(`ALTER TABLE accounts ADD COLUMN createdAt TEXT;
      PRAGMA user_version=4;`);
    if (version < 5) db.exec(`
      CREATE TABLE youtube_totals(
        accountId TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        start TEXT NOT NULL, end TEXT NOT NULL, metric TEXT NOT NULL, value REAL, checkedAt INTEGER NOT NULL,
        PRIMARY KEY(accountId,start,end,metric)
      ) WITHOUT ROWID;
      UPDATE observations SET status='notReturned'
        WHERE source='api' AND status='unavailable' AND accountId IN (SELECT id FROM accounts WHERE platform='YouTube')
        AND metric IN ('views','likes','comments','shares','watchMinutes','retention','subscribersGained','revenue');
      PRAGMA user_version=5;`);
    if (version < 6) db.exec(`
      ALTER TABLE accounts ADD COLUMN monitoring INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE youtube_public_samples(
        accountId TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        day TEXT NOT NULL, capturedAt INTEGER NOT NULL, views INTEGER, subscribers INTEGER, videos INTEGER,
        PRIMARY KEY(accountId,day)
      ) WITHOUT ROWID;
      CREATE INDEX youtube_public_sample_age ON youtube_public_samples(capturedAt);
      CREATE TABLE youtube_public_reports(
        reportId TEXT PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
        expiresAt INTEGER NOT NULL, accountIds TEXT NOT NULL
      ) WITHOUT ROWID;
      PRAGMA user_version=6;`);
    if (version < 7) db.exec(`
      CREATE TABLE youtube_upload_scans(
        accountId TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        playlist TEXT NOT NULL, cursor TEXT, generation TEXT NOT NULL, startedAt INTEGER NOT NULL,
        pages INTEGER NOT NULL, entries INTEGER NOT NULL, videos INTEGER NOT NULL
      ) WITHOUT ROWID;
      CREATE TABLE youtube_video_details(
        contentId TEXT PRIMARY KEY REFERENCES contents(id) ON DELETE CASCADE,
        generation TEXT NOT NULL, capturedAt INTEGER NOT NULL, details TEXT NOT NULL
      ) WITHOUT ROWID;
      CREATE INDEX youtube_video_capture ON youtube_video_details(capturedAt);
      CREATE INDEX contents_account_views ON contents(accountId,views DESC,id);
      INSERT INTO youtube_video_details (contentId,generation,capturedAt,details)
        SELECT p.id,'',CAST(unixepoch(a.lastSync,'subsec')*1000 AS INTEGER),'{}'
        FROM contents p JOIN accounts a ON a.id=p.accountId WHERE a.monitoring=1 AND unixepoch(a.lastSync) IS NOT NULL;
      PRAGMA user_version=7;`);
  });
  return db;
}

export function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function addObservations(db: DatabaseSync, rows: Observation[]) {
  const write = db.prepare(`INSERT INTO observations VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(accountId,day,metric,currency,source) DO UPDATE SET value=excluded.value,status=excluded.status
    WHERE NOT (excluded.source='api' AND observations.status='observed' AND excluded.status<>'observed')`);
  transaction(db, () => {
    for (const row of rows) write.run(row.accountId, row.day, row.metric, row.value, row.status, row.currency, row.source);
  });
}

export function seedDemo(db: DatabaseSync) {
  const catalog = [
    { client: 'Studio Nord', color: '#765ae8', platform: 'YouTube', handle: '@studionord', weight: 0.41 },
    { client: 'Studio Nord', color: '#765ae8', platform: 'Instagram', handle: '@studio.nord', weight: 0.27 },
    { client: 'Bloom Creative', color: '#eb78b6', platform: 'TikTok', handle: '@bloomcreative', weight: 0.22 },
    { client: 'Urban Collective', color: '#38af9a', platform: 'Facebook', handle: '@urbancollective', weight: 0.10 },
  ];
  const clients = new Map<string, string>();
  const save = db.prepare('INSERT OR IGNORE INTO observations VALUES (?,?,?,?,?,?,?)');
  const existingDemo = !!db.prepare("SELECT 1 FROM customers WHERE demo=1 AND workspace=?").get(workspace);
  const end = dayOffset(today(), -1);
  transaction(db, () => {
    catalog.forEach((item, index) => {
      let account: string;
      if (existingDemo) {
        const existing = db.prepare(`SELECT a.id FROM accounts a JOIN customers c ON c.id=a.customerId
          WHERE a.demo=1 AND c.workspace=? AND a.platform=? AND a.handle=?`).get(workspace,item.platform,item.handle);
        if (!existing) return;
        account = String(existing.id);
      } else {
        const customer = clients.get(item.client) ?? randomUUID();
        if (!clients.has(item.client)) {
          clients.set(item.client, customer);
        const group = item.client === 'Studio Nord' || item.client === 'Urban Collective' ? 'Studio-Verbund' : '';
        db.prepare('INSERT INTO customers (id,workspace,name,"group",logo,color,demo) VALUES (?,?,?,?,?,?,1)')
          .run(customer, workspace, item.client, group, null, item.color);
        }
        account = randomUUID();
        db.prepare('INSERT INTO accounts (id,customerId,platform,handle,demo) VALUES (?,?,?,?,1)')
          .run(account, customer, item.platform, item.handle);
      }
      for (let offset = -760; offset <= 0; offset++) {
        const elapsed = offset + 400;
        const day = dayOffset(end, offset);
        const wave = Math.sin(elapsed * 0.52) * 820 + Math.sin(elapsed * 0.23) * 1050 + Math.cos(elapsed * 1.94) * 350;
        const trend = elapsed < 0 ? 1200 + 600 * Math.exp(elapsed/90) : 1800 + elapsed * 16;
        const views = Math.max(120, Math.round((trend + wave) * item.weight));
        const values = { views, clicks:Math.round(views*0.12), subscribersGained:Math.round(views*0.017),
          likes: Math.round(views * (0.069 + index * 0.007)), comments: Math.round(views * 0.018),
          shares: Math.round(views * 0.024), followers: Math.round((56000 + elapsed * 112) * item.weight),
          impressions: Math.round(views * 1.75), watchMinutes: Math.round(views * 1.6) };
        for (const [key, value] of Object.entries(values)) {
          save.run(account, day, key, value, 'observed', '', 'demo');
        }
      }
      if (existingDemo) return;
      const titles = ['Behind the scenes', 'A week in motion', 'The little things', 'New perspectives'];
      titles.forEach((title, post) => {
        const contentId = randomUUID();
        const values = [29000 - post * 3800 - index * 5400,1700 - post * 250,231 - post * 31,120 - post * 18];
        const published = dayOffset(end, -post * 4 - index);
        db.prepare('INSERT INTO contents VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(contentId, account, title, ['Video', 'Reel', 'Short', 'Post'][index], published,'',...values);
        for (let day = published; day <= end; day = dayOffset(day,1)) {
          const progress = (Date.parse(day) - Date.parse(published) + 86400000) / (Date.parse(end) - Date.parse(published) + 86400000);
          db.prepare('INSERT INTO content_samples VALUES (?,?,?,?,?,?)').run(contentId,day,...values.map(value => Math.round(value*progress)));
        }
      });
    });
  });
}

export function notice(db: DatabaseSync, kind: string, message: string) {
  db.prepare('INSERT INTO notices VALUES (?,?,?,?,?)').run(randomUUID(), workspace, new Date().toISOString(), kind, message);
}
