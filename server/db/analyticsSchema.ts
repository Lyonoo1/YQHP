import path from 'node:path';
import { toPlainRow, withImmediateTransaction, type SqliteDb } from './sqlite';

export const ANALYTICS_DB_FILENAME = 'analytics.db';
export const ANALYTICS_SCHEMA_VERSION = 1;

export function getAnalyticsDbPath(analyticsDir: string): string {
  return path.join(path.resolve(analyticsDir), ANALYTICS_DB_FILENAME);
}

const ANALYTICS_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS analytics_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS device_first_seen (
  device_id TEXT PRIMARY KEY,
  first_date_key TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_device_first_seen_date ON device_first_seen(first_date_key);

CREATE TABLE IF NOT EXISTS track_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date_key TEXT NOT NULL,
  ts INTEGER NOT NULL,
  event TEXT NOT NULL,
  device_id TEXT NOT NULL,
  user_id TEXT,
  role TEXT NOT NULL,
  session_id TEXT NOT NULL,
  page TEXT,
  referrer_page TEXT,
  props_json TEXT,
  env_json TEXT NOT NULL,
  source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_track_events_date_ts ON track_events(date_key, ts);
CREATE INDEX IF NOT EXISTS idx_track_events_date_role ON track_events(date_key, role);
CREATE INDEX IF NOT EXISTS idx_track_events_device_date ON track_events(device_id, date_key);

CREATE TABLE IF NOT EXISTS daily_snapshots (
  date_key TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  snapshot_json TEXT NOT NULL
);
`;

export function initAnalyticsSchema(db: SqliteDb): void {
  withImmediateTransaction(db, () => {
    db.exec(ANALYTICS_SCHEMA_DDL);
    db.prepare(
      'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
    ).run(ANALYTICS_SCHEMA_VERSION, 'initial_analytics_schema', new Date().toISOString());
  });
}

export function getAnalyticsMeta(db: SqliteDb, key: string): string | null {
  const row = toPlainRow<{ value?: string }>(
    db.prepare('SELECT value FROM analytics_meta WHERE key = ?').get(key),
  );
  return typeof row?.value === 'string' ? row.value : null;
}

export function setAnalyticsMeta(db: SqliteDb, key: string, value: string): void {
  db.prepare(
    'INSERT INTO analytics_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}
