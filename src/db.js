import Database from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';

const dbPath = process.env.DATABASE_PATH || './data/fandscalping.sqlite';
const absolutePath = path.resolve(dbPath);
fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
export const db = new Database(absolutePath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS mt5_accounts (
  id TEXT PRIMARY KEY,
  app_account_id TEXT NOT NULL,
  metaapi_account_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  broker_server TEXT NOT NULL,
  environment TEXT NOT NULL CHECK(environment IN ('demo','real')),
  platform TEXT NOT NULL DEFAULT 'mt5',
  created_at TEXT NOT NULL,
  last_sync_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'PENDING'
);
CREATE INDEX IF NOT EXISTS idx_mt5_app_account ON mt5_accounts(app_account_id);
CREATE TABLE IF NOT EXISTS mt5_deals (
  id TEXT PRIMARY KEY,
  mt5_account_id TEXT NOT NULL,
  app_account_id TEXT NOT NULL,
  deal_ticket TEXT NOT NULL,
  position_id TEXT,
  payload_json TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  UNIQUE(mt5_account_id, deal_ticket)
);
CREATE INDEX IF NOT EXISTS idx_mt5_deals_app ON mt5_deals(app_account_id);
`);
