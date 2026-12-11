import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type SqliteDb = DatabaseSync;

const transactionDepthMap = new WeakMap<DatabaseSync, number>();
const closedDbSet = new WeakSet<DatabaseSync>();
const readonlyDbSet = new WeakSet<DatabaseSync>();

export interface OpenSqliteOptions {
  readonly?: boolean;
  skipIntegrityCheck?: boolean;
}

/**
 * Strip node:sqlite's null-prototype row wrapper so objects work cleanly with
 * assert.deepStrictEqual, Object.prototype methods, and JSON serialization.
 */
export function toPlainRow<T extends object>(row: unknown): T | undefined {
  if (row === undefined || row === null) return undefined;
  return Object.assign({}, row) as T;
}

export function toPlainRows<T extends object>(rows: unknown[]): T[] {
  return rows.map((row) => Object.assign({}, row) as T);
}

export function verifySqliteConnection(db: DatabaseSync, label = 'sqlite'): void {
  const raw = db.prepare('PRAGMA quick_check(1)').get();
  const row = toPlainRow<{ quick_check?: unknown }>(raw);
  const status = row ? Object.values(row)[0] : undefined;
  if (status !== 'ok') {
    throw new Error(
      `[SQLite] Integrity check failed for ${label}: ${String(status ?? 'unknown')}`,
    );
  }
}

export function verifySqliteFile(dbPath: string): void {
  const resolved = path.resolve(dbPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`[SQLite] Database file does not exist: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (stat.size <= 0) {
    throw new Error(`[SQLite] Database file is empty: ${resolved}`);
  }
  const db = new DatabaseSync(resolved, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    verifySqliteConnection(db, resolved);
  } finally {
    try {
      db.close();
    } catch {
      // Ignore close error after check
    }
  }
}

/**
 * Open a SQLite database with WAL + production pragmas and Fail-Fast corruption protection.
 * Compatible with Node v22.14.0+ (avoids v22.15+/v22.16+ only options/properties).
 */
export function openSqliteDatabase(
  dbPath: string,
  options?: OpenSqliteOptions,
): SqliteDb {
  const isMemory = dbPath === ':memory:';
  const resolvedPath = isMemory ? ':memory:' : path.resolve(dbPath);
  const readonly = Boolean(options?.readonly);

  let existedWithData = false;
  if (!isMemory) {
    if (readonly) {
      if (!fs.existsSync(resolvedPath)) {
        throw new Error(`[SQLite] Read-only database not found: ${resolvedPath}`);
      }
      existedWithData = fs.statSync(resolvedPath).size > 0;
    } else {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
      if (fs.existsSync(resolvedPath)) {
        existedWithData = fs.statSync(resolvedPath).size > 0;
      }
    }
  }

  let db: DatabaseSync;
  try {
    db = readonly
      ? new DatabaseSync(resolvedPath, { readOnly: true })
      : new DatabaseSync(resolvedPath);
  } catch (err) {
    throw new Error(
      `[SQLite] Failed to open database "${resolvedPath}": ${(err as Error).message}`,
    );
  }

  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    db.exec('PRAGMA foreign_keys = ON;');

    if (existedWithData && !options?.skipIntegrityCheck) {
      verifySqliteConnection(db, resolvedPath);
    }

    if (readonly) {
      readonlyDbSet.add(db);
    } else {
      if (!isMemory) {
        db.exec('PRAGMA journal_mode = WAL;');
      }
      db.exec('PRAGMA synchronous = NORMAL;');
      db.exec('PRAGMA temp_store = MEMORY;');
      db.exec('PRAGMA cache_size = -32768;');
    }
  } catch (err) {
    try {
      db.close();
    } catch {
      // Ignore secondary close error
    }
    throw new Error(
      `[SQLite] Database initialization failed for "${resolvedPath}" (Fail-Fast): ${(err as Error).message}`,
    );
  }

  return db;
}

/**
 * Execute `fn` atomically inside a BEGIN IMMEDIATE transaction.
 * Nested calls automatically degrade to SQLite SAVEPOINTs.
 */
export function withImmediateTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const depth = transactionDepthMap.get(db) ?? 0;

  if (depth === 0) {
    db.exec('BEGIN IMMEDIATE');
    transactionDepthMap.set(db, 1);
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if SQLite already auto-rolled back
      }
      throw err;
    } finally {
      transactionDepthMap.set(db, 0);
    }
  }

  const spName = `sp_yqhp_${depth}`;
  db.exec(`SAVEPOINT ${spName}`);
  transactionDepthMap.set(db, depth + 1);
  try {
    const result = fn();
    db.exec(`RELEASE SAVEPOINT ${spName}`);
    return result;
  } catch (err) {
    try {
      db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
      db.exec(`RELEASE SAVEPOINT ${spName}`);
    } catch {
      // Ignore savepoint cleanup error
    }
    throw err;
  } finally {
    transactionDepthMap.set(db, depth);
  }
}

/**
 * Online WAL-safe hot backup via `VACUUM INTO` -> integrity check -> atomic rename.
 */
export function vacuumBackupDatabase(db: DatabaseSync, destPath: string): void {
  const resolvedDest = path.resolve(destPath);
  const destDir = path.dirname(resolvedDest);
  fs.mkdirSync(destDir, { recursive: true });

  const tmpPath = path.join(
    destDir,
    `.${path.basename(resolvedDest)}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`,
  );

  try {
    if (fs.existsSync(tmpPath)) {
      fs.unlinkSync(tmpPath);
    }
    db.prepare('VACUUM INTO ?').run(tmpPath);
    verifySqliteFile(tmpPath);
    try {
      fs.chmodSync(tmpPath, 0o600);
    } catch {
      // Best-effort permissions on platforms supporting chmod
    }
    fs.renameSync(tmpPath, resolvedDest);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}

export function checkpointPassive(db: DatabaseSync): void {
  if (closedDbSet.has(db) || readonlyDbSet.has(db)) return;
  try {
    db.exec('PRAGMA wal_checkpoint(PASSIVE);');
  } catch {
    // Best-effort checkpoint
  }
}

export function checkpointAndClose(db: DatabaseSync): void {
  if (closedDbSet.has(db)) return;
  closedDbSet.add(db);
  if (!readonlyDbSet.has(db)) {
    try {
      db.exec('PRAGMA wal_checkpoint(PASSIVE);');
    } catch {
      // Best-effort checkpoint before closing
    }
  }
  try {
    db.close();
  } catch {
    // Already closed or closing error ignored during shutdown
  }
}
