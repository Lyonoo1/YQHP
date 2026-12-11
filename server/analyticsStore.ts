import path from 'node:path';
import { getShanghaiDateParts, shiftShanghaiPeriod, type ShanghaiDateParts } from '../src/shared/aiAnalytics';
import {
  addDaysToDateKey,
  aggregateDayEvents,
  buildEnvAnalytics,
  buildFeaturesAnalytics,
  buildMembersAnalytics,
  buildOverviewAnalytics,
  buildPagesAnalytics,
  buildRetentionAnalytics,
  DAILY_SNAPSHOT_VERSION,
  getShanghaiDateKey,
  type DailyAnalyticsSnapshot,
} from '../src/shared/trackAnalytics';
import {
  isAdminPage,
  isRegisteredEvent,
  type TrackEnv,
  type TrackEvent,
  type TrackPeriod,
  type TrackRole,
  type TrackRoleFilter,
} from '../src/shared/trackEvents';
import type {
  AnalyticsConfigResponse,
  AnalyticsEnvResponse,
  AnalyticsFeaturesResponse,
  AnalyticsMemberProfile,
  AnalyticsMembersResponse,
  AnalyticsOverviewResponse,
  AnalyticsPagesResponse,
  AnalyticsRetentionResponse,
  PublicPlayer,
} from '../src/shared/types';
import {
  getAnalyticsDbPath,
  getAnalyticsMeta,
  initAnalyticsSchema,
  setAnalyticsMeta,
} from './db/analyticsSchema';
import { migrateAnalyticsLegacyToSqlite } from './db/legacyMigration';
import {
  checkpointAndClose,
  checkpointPassive,
  openSqliteDatabase,
  toPlainRow,
  toPlainRows,
  withImmediateTransaction,
  type SqliteDb,
} from './db/sqlite';

export const ANALYTICS_RETENTION_DAYS = 365;
export const MAX_ANALYTICS_BATCH_SIZE = 50;
export const MAX_ANALYTICS_EVENT_BYTES = 2048;
export const ANALYTICS_DEVICE_RATE_LIMIT_PER_MINUTE = 300;
export const ANALYTICS_RATE_WINDOW_MS = 60_000;
export const ANALYTICS_MAINTENANCE_INTERVAL_MS = 10 * 60 * 1000;

const TRACK_ID_RE = /^[A-Za-z0-9_.:-]{4,128}$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PAGE_LEN = 100;
const MAX_PROPS_KEYS = 20;
const MAX_PROP_STR_LEN = 120;
const MAX_PROP_KEY_LEN = 64;
const MAX_ENV_STR_LEN = 32;
const MAX_DAILY_CACHE_ENTRIES = 420;
const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const DEFAULT_DATA_DIR = process.env.DATA_DIR?.trim()
  ? path.resolve(process.env.DATA_DIR.trim())
  : path.resolve(process.cwd(), 'data');

const DEFAULT_ANALYTICS_DIR = path.join(DEFAULT_DATA_DIR, 'analytics');

interface TrackEventDbRow {
  ts: number;
  event: string;
  device_id: string;
  user_id: string | null;
  role: string;
  session_id: string;
  page: string | null;
  referrer_page: string | null;
  props_json: string | null;
  env_json: string;
  source: string;
}

export interface AnalyticsQueryParams {
  period: TrackPeriod;
  offset: number;
  role: TrackRoleFilter;
  nowMs?: number;
  memberProfiles?: Record<string, AnalyticsMemberProfile>;
}

export interface RecordServerEventParams {
  event: string;
  user?: PublicPlayer | null;
  deviceId?: string;
  sessionId?: string;
  page?: string;
  referrerPage?: string;
  props?: Record<string, string | number | boolean>;
  env?: Partial<TrackEnv>;
  nowMs?: number;
}

export type IngestClientBatchResult =
  | {
      ok: true;
      status: 200;
      accepted: number;
      dropped: number;
      rateLimited: number;
    }
  | {
      ok: false;
      status: 400 | 403 | 429;
      disabled?: boolean;
      error: string;
      accepted?: number;
      dropped?: number;
      rateLimited?: number;
    };

export interface AnalyticsMaintenanceResult {
  dateKey: string;
  aggregatedDates: string[];
  prunedJsonlDates: string[];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getMonthEndDateKey(year: number, month: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0));
  return `${lastDay.getUTCFullYear()}-${pad2(lastDay.getUTCMonth() + 1)}-${pad2(lastDay.getUTCDate())}`;
}

function getPeriodDateBounds(
  period: TrackPeriod,
  parts: ShanghaiDateParts,
): { startDateKey: string; endDateKey: string } {
  if (period === 'daily') {
    return { startDateKey: parts.dateKey, endDateKey: parts.dateKey };
  }
  if (period === 'weekly') {
    return { startDateKey: parts.weekStartDateKey, endDateKey: parts.weekEndDateKey };
  }
  return {
    startDateKey: `${parts.monthKey}-01`,
    endDateKey: getMonthEndDateKey(parts.year, parts.month),
  };
}

function normalizeTrackRole(role: unknown): TrackRole {
  if (
    role === 'super_admin' ||
    role === 'admin' ||
    role === 'player' ||
    role === 'spectator' ||
    role === 'anonymous'
  ) {
    return role;
  }
  return 'anonymous';
}

function sanitizeOptionalShortText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function sanitizeProps(raw: unknown): Record<string, string | number | boolean> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const clean: Record<string, string | number | boolean> = {};
  let count = 0;
  let inspected = 0;

  for (const [rawKey, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_PROPS_KEYS || inspected >= 100) break;
    inspected += 1;

    const key = rawKey.trim().slice(0, MAX_PROP_KEY_LEN);
    if (!key || UNSAFE_OBJECT_KEYS.has(key)) continue;

    if (typeof value === 'string') {
      clean[key] = value.slice(0, MAX_PROP_STR_LEN);
      count += 1;
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) {
        clean[key] = value;
        count += 1;
      }
    } else if (typeof value === 'boolean') {
      clean[key] = value;
      count += 1;
    }
  }

  return count > 0 ? clean : undefined;
}

function sanitizeEnv(raw: unknown): TrackEnv {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    standalone: Boolean(obj.standalone),
    os: typeof obj.os === 'string' ? obj.os.trim().slice(0, MAX_ENV_STR_LEN) : '',
    browser: typeof obj.browser === 'string' ? obj.browser.trim().slice(0, MAX_ENV_STR_LEN) : '',
    in_wechat: Boolean(obj.in_wechat),
    viewport: typeof obj.viewport === 'string' ? obj.viewport.trim().slice(0, MAX_ENV_STR_LEN) : '',
  };
}

function buildFallbackServerDeviceId(user?: PublicPlayer | null): string {
  if (!user?.id) return 'srv_anonymous';
  const safeUserPart = user.id.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 120);
  const candidate = `srv_u_${safeUserPart}`;
  return TRACK_ID_RE.test(candidate) ? candidate : 'srv_anonymous';
}

function isValidDailySnapshot(
  data: unknown,
  expectedDateKey?: string,
): data is DailyAnalyticsSnapshot {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  if (obj.version !== 1 && obj.version !== DAILY_SNAPSHOT_VERSION) return false;
  if (typeof obj.dateKey !== 'string' || !DATE_KEY_RE.test(obj.dateKey)) return false;
  if (expectedDateKey && obj.dateKey !== expectedDateKey) return false;
  if (!obj.byRole || typeof obj.byRole !== 'object' || Array.isArray(obj.byRole)) return false;
  return true;
}

function mapDbRowToTrackEvent(row: TrackEventDbRow): TrackEvent {
  let props: Record<string, string | number | boolean> | undefined;
  if (row.props_json) {
    try {
      props = JSON.parse(row.props_json) as Record<string, string | number | boolean>;
    } catch {
      props = undefined;
    }
  }
  let env: TrackEnv;
  try {
    env = sanitizeEnv(JSON.parse(row.env_json));
  } catch {
    env = sanitizeEnv({});
  }
  return {
    event: row.event,
    ts: Number(row.ts),
    device_id: row.device_id,
    ...(row.user_id ? { user_id: row.user_id } : {}),
    role: normalizeTrackRole(row.role),
    session_id: row.session_id,
    ...(row.page ? { page: row.page } : {}),
    ...(row.referrer_page ? { referrer_page: row.referrer_page } : {}),
    ...(props ? { props } : {}),
    env,
    source: row.source === 'server' ? 'server' : 'client',
  };
}

export class AnalyticsStore {
  private readonly dataDir: string;
  private readonly db: SqliteDb;
  private readonly nowFn: () => number;

  private trackingEnabled: boolean;
  private updatedAt: string | null;
  private currentDateKey: string;
  private todaySnapshotDirty = true;
  private todaySnapshotCache: { dateKey: string; snapshot: DailyAnalyticsSnapshot } | null = null;
  private dailySnapshotCache = new Map<string, DailyAnalyticsSnapshot>();
  private rateBuckets = new Map<string, number[]>();
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options?: { dataDir?: string; nowFn?: () => number }) {
    this.dataDir = options?.dataDir ? path.resolve(options.dataDir) : DEFAULT_ANALYTICS_DIR;
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.db = openSqliteDatabase(getAnalyticsDbPath(this.dataDir));
    initAnalyticsSchema(this.db);

    try {
      migrateAnalyticsLegacyToSqlite(this.db, this.dataDir);
    } catch (err) {
      console.error('Failed to migrate legacy analytics files:', err);
    }

    const enabledRaw = getAnalyticsMeta(this.db, 'tracking_enabled');
    const updatedAtRaw = getAnalyticsMeta(this.db, 'updated_at');
    const migratedRaw = getAnalyticsMeta(this.db, 'migrated_analytics_legacy');
    if (enabledRaw === null) {
      this.trackingEnabled = true;
      this.updatedAt = null;
      withImmediateTransaction(this.db, () => {
        setAnalyticsMeta(this.db, 'tracking_enabled', '1');
        setAnalyticsMeta(this.db, 'migrated_analytics_legacy', '1');
      });
    } else {
      this.trackingEnabled = enabledRaw !== '0';
      this.updatedAt = updatedAtRaw;
      if (migratedRaw !== '1') {
        withImmediateTransaction(this.db, () => {
          setAnalyticsMeta(this.db, 'migrated_analytics_legacy', '1');
        });
      }
    }

    this.currentDateKey = getShanghaiDateKey(this.nowFn());
  }

  public getDataDir(): string {
    return this.dataDir;
  }

  public close(): void {
    this.stopScheduler();
    checkpointAndClose(this.db);
  }

  private checkAndConsumeDeviceRateLimit(deviceId: string, nowMs: number): boolean {
    const cutoff = nowMs - ANALYTICS_RATE_WINDOW_MS;
    const existing = this.rateBuckets.get(deviceId) ?? [];
    const recent = existing.filter((t) => t > cutoff);
    if (recent.length >= ANALYTICS_DEVICE_RATE_LIMIT_PER_MINUTE) {
      this.rateBuckets.set(deviceId, recent);
      return false;
    }
    recent.push(nowMs);
    this.rateBuckets.set(deviceId, recent);
    return true;
  }

  private pruneRateBuckets(nowMs: number): void {
    const cutoff = nowMs - ANALYTICS_RATE_WINDOW_MS;
    for (const [deviceId, list] of this.rateBuckets.entries()) {
      const recent = list.filter((t) => t > cutoff);
      if (recent.length === 0) {
        this.rateBuckets.delete(deviceId);
      } else {
        this.rateBuckets.set(deviceId, recent);
      }
    }
  }

  private cacheDailySnapshot(snapshot: DailyAnalyticsSnapshot): void {
    if (this.dailySnapshotCache.has(snapshot.dateKey)) {
      this.dailySnapshotCache.delete(snapshot.dateKey);
    }
    this.dailySnapshotCache.set(snapshot.dateKey, snapshot);
    while (this.dailySnapshotCache.size > MAX_DAILY_CACHE_ENTRIES) {
      const oldestKey = this.dailySnapshotCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.dailySnapshotCache.delete(oldestKey);
      } else {
        break;
      }
    }
  }

  private queryEventsForDate(dateKey: string): TrackEvent[] {
    const rows = toPlainRows<TrackEventDbRow>(
      this.db
        .prepare(
          `SELECT ts, event, device_id, user_id, role, session_id, page, referrer_page, props_json, env_json, source
           FROM track_events
           WHERE date_key = ?
           ORDER BY ts ASC, id ASC`,
        )
        .all(dateKey),
    );
    return rows.map(mapDbRowToTrackEvent);
  }

  private getFirstSeenMapForDate(dateKey: string): Record<string, string> {
    const rows = toPlainRows<{ device_id: string }>(
      this.db
        .prepare('SELECT device_id FROM device_first_seen WHERE first_date_key = ?')
        .all(dateKey),
    );
    const map: Record<string, string> = {};
    for (const row of rows) {
      map[row.device_id] = dateKey;
    }
    return map;
  }

  private readDailySnapshotFromDb(dateKey: string): DailyAnalyticsSnapshot | null {
    const cached = this.dailySnapshotCache.get(dateKey);
    if (cached) return cached;

    const row = toPlainRow<{ snapshot_json?: string }>(
      this.db
        .prepare('SELECT snapshot_json FROM daily_snapshots WHERE date_key = ?')
        .get(dateKey),
    );
    if (!row?.snapshot_json) return null;

    try {
      const parsed = JSON.parse(row.snapshot_json) as unknown;
      if (isValidDailySnapshot(parsed, dateKey)) {
        this.cacheDailySnapshot(parsed);
        return parsed;
      }
    } catch {
      // Ignore corrupted snapshot and allow re-aggregation from raw events
    }
    return null;
  }

  private saveDailySnapshotToDb(snapshot: DailyAnalyticsSnapshot): void {
    const updatedAt =
      typeof snapshot.updatedAt === 'string' ? snapshot.updatedAt : new Date(this.nowFn()).toISOString();
    withImmediateTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO daily_snapshots (date_key, version, updated_at, snapshot_json)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(date_key) DO UPDATE SET
             version = excluded.version,
             updated_at = excluded.updated_at,
             snapshot_json = excluded.snapshot_json`,
        )
        .run(snapshot.dateKey, snapshot.version, updatedAt, JSON.stringify(snapshot));
    });
    this.cacheDailySnapshot(snapshot);
  }

  private getTodaySnapshot(): DailyAnalyticsSnapshot {
    if (
      !this.todaySnapshotDirty &&
      this.todaySnapshotCache &&
      this.todaySnapshotCache.dateKey === this.currentDateKey
    ) {
      return this.todaySnapshotCache.snapshot;
    }
    const events = this.queryEventsForDate(this.currentDateKey);
    const firstSeenMap = this.getFirstSeenMapForDate(this.currentDateKey);
    const snapshot = aggregateDayEvents(this.currentDateKey, events, firstSeenMap);
    this.todaySnapshotCache = {
      dateKey: this.currentDateKey,
      snapshot,
    };
    this.todaySnapshotDirty = false;
    return snapshot;
  }

  private persistEventsBatch(events: TrackEvent[], targetDateKey: string): void {
    if (events.length === 0) return;

    withImmediateTransaction(this.db, () => {
      const insertEvent = this.db.prepare(
        `INSERT INTO track_events (
          date_key, ts, event, device_id, user_id, role, session_id,
          page, referrer_page, props_json, env_json, source
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const upsertFirstSeen = this.db.prepare(
        `INSERT INTO device_first_seen (device_id, first_date_key)
         VALUES (?, ?)
         ON CONFLICT(device_id) DO UPDATE SET
           first_date_key = excluded.first_date_key
         WHERE excluded.first_date_key < device_first_seen.first_date_key`,
      );

      for (const evt of events) {
        insertEvent.run(
          targetDateKey,
          evt.ts,
          evt.event,
          evt.device_id,
          evt.user_id ?? null,
          evt.role,
          evt.session_id,
          evt.page ?? null,
          evt.referrer_page ?? null,
          evt.props ? JSON.stringify(evt.props) : null,
          JSON.stringify(evt.env),
          evt.source,
        );
        if (evt.device_id && !UNSAFE_OBJECT_KEYS.has(evt.device_id)) {
          upsertFirstSeen.run(evt.device_id, targetDateKey);
        }
      }

      if (targetDateKey !== this.currentDateKey) {
        // Invalidate any previously frozen snapshot for backdated events so next query/maintenance re-aggregates cleanly
        this.db.prepare('DELETE FROM daily_snapshots WHERE date_key = ?').run(targetDateKey);
      }
    });

    if (targetDateKey === this.currentDateKey) {
      this.todaySnapshotDirty = true;
    } else {
      this.dailySnapshotCache.delete(targetDateKey);
    }
  }

  public isTrackingEnabled(): boolean {
    return this.trackingEnabled;
  }

  public getConfig(): AnalyticsConfigResponse {
    return {
      trackingEnabled: this.trackingEnabled,
      updatedAt: this.updatedAt,
      retentionDays: ANALYTICS_RETENTION_DAYS,
    };
  }

  public setTrackingEnabled(enabled: boolean): AnalyticsConfigResponse {
    this.trackingEnabled = Boolean(enabled);
    this.updatedAt = new Date(this.nowFn()).toISOString();
    withImmediateTransaction(this.db, () => {
      setAnalyticsMeta(this.db, 'tracking_enabled', this.trackingEnabled ? '1' : '0');
      setAnalyticsMeta(this.db, 'updated_at', this.updatedAt!);
    });
    return this.getConfig();
  }

  public ingestClientBatch(
    rawEvents: unknown,
    authContext: { user: PublicPlayer | null },
    nowMs: number = this.nowFn(),
  ): IngestClientBatchResult {
    if (!this.trackingEnabled) {
      return {
        ok: false,
        status: 403,
        disabled: true,
        error: '埋点采集已关闭',
      };
    }

    if (!Array.isArray(rawEvents)) {
      return {
        ok: false,
        status: 400,
        error: '事件列表格式无效',
      };
    }

    if (rawEvents.length > MAX_ANALYTICS_BATCH_SIZE) {
      return {
        ok: false,
        status: 400,
        error: `单批最多上报 ${MAX_ANALYTICS_BATCH_SIZE} 条事件`,
      };
    }

    const safeNowMs = Number.isFinite(nowMs) ? nowMs : this.nowFn();
    const targetDateKey = getShanghaiDateKey(safeNowMs);
    if (targetDateKey > this.currentDateKey) {
      this.runMaintenance(safeNowMs);
    }

    const forcedUserId =
      typeof authContext?.user?.id === 'string' && authContext.user.id.trim()
        ? authContext.user.id.trim()
        : undefined;
    const forcedRole = normalizeTrackRole(authContext?.user?.role ?? 'anonymous');

    const acceptedEvents: TrackEvent[] = [];
    let dropped = 0;
    let rateLimited = 0;

    for (const rawItem of rawEvents) {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
        dropped += 1;
        continue;
      }

      const item = rawItem as Record<string, unknown>;
      if (typeof item.event !== 'string' || !isRegisteredEvent(item.event)) {
        dropped += 1;
        continue;
      }

      if (typeof item.device_id !== 'string' || !TRACK_ID_RE.test(item.device_id)) {
        dropped += 1;
        continue;
      }

      if (typeof item.session_id !== 'string' || !TRACK_ID_RE.test(item.session_id)) {
        dropped += 1;
        continue;
      }

      const page = sanitizeOptionalShortText(item.page, MAX_PAGE_LEN);
      if (
        (item.event === 'page_view' ||
          item.event === 'page_leave' ||
          item.event === 'session_start') &&
        isAdminPage(page)
      ) {
        dropped += 1;
        continue;
      }
      const rawReferrerPage = sanitizeOptionalShortText(item.referrer_page, MAX_PAGE_LEN);
      const referrerPage = isAdminPage(rawReferrerPage) ? undefined : rawReferrerPage;
      const props = sanitizeProps(item.props);
      const env = sanitizeEnv(item.env);

      const cleanEvent: TrackEvent = {
        event: item.event,
        ts: safeNowMs,
        device_id: item.device_id,
        ...(forcedUserId ? { user_id: forcedUserId } : {}),
        role: forcedRole,
        session_id: item.session_id,
        ...(page ? { page } : {}),
        ...(referrerPage ? { referrer_page: referrerPage } : {}),
        ...(props ? { props } : {}),
        env,
        source: 'client',
      };

      const serialized = JSON.stringify(cleanEvent);
      if (Buffer.byteLength(serialized, 'utf8') > MAX_ANALYTICS_EVENT_BYTES) {
        dropped += 1;
        continue;
      }

      if (!this.checkAndConsumeDeviceRateLimit(cleanEvent.device_id, safeNowMs)) {
        rateLimited += 1;
        continue;
      }

      acceptedEvents.push(cleanEvent);
    }

    if (acceptedEvents.length === 0 && rateLimited > 0) {
      return {
        ok: false,
        status: 429,
        error: '埋点上报频率过高',
        accepted: 0,
        dropped,
        rateLimited,
      };
    }

    this.persistEventsBatch(acceptedEvents, targetDateKey);

    return {
      ok: true,
      status: 200,
      accepted: acceptedEvents.length,
      dropped,
      rateLimited,
    };
  }

  public recordServerEvent(params: RecordServerEventParams): boolean {
    if (!this.trackingEnabled) {
      return false;
    }
    if (!params || typeof params.event !== 'string' || !isRegisteredEvent(params.event)) {
      return false;
    }

    const safeNowMs =
      typeof params.nowMs === 'number' && Number.isFinite(params.nowMs)
        ? params.nowMs
        : this.nowFn();
    const targetDateKey = getShanghaiDateKey(safeNowMs);
    if (targetDateKey > this.currentDateKey) {
      this.runMaintenance(safeNowMs);
    }

    const rawDeviceId = typeof params.deviceId === 'string' ? params.deviceId.trim() : '';
    const deviceId = TRACK_ID_RE.test(rawDeviceId)
      ? rawDeviceId
      : buildFallbackServerDeviceId(params.user);

    const rawSessionId = typeof params.sessionId === 'string' ? params.sessionId.trim() : '';
    const sessionId = TRACK_ID_RE.test(rawSessionId)
      ? rawSessionId
      : `srv_sess_${targetDateKey}`;

    const userId =
      typeof params.user?.id === 'string' && params.user.id.trim()
        ? params.user.id.trim()
        : undefined;
    const role = normalizeTrackRole(params.user?.role ?? 'anonymous');
    const page = sanitizeOptionalShortText(params.page, MAX_PAGE_LEN);
    const referrerPage = sanitizeOptionalShortText(params.referrerPage, MAX_PAGE_LEN);
    const props = sanitizeProps(params.props);
    const env = sanitizeEnv(params.env);

    const cleanEvent: TrackEvent = {
      event: params.event,
      ts: safeNowMs,
      device_id: deviceId,
      ...(userId ? { user_id: userId } : {}),
      role,
      session_id: sessionId,
      ...(page ? { page } : {}),
      ...(referrerPage ? { referrer_page: referrerPage } : {}),
      ...(props ? { props } : {}),
      env,
      source: 'server',
    };

    if (Buffer.byteLength(JSON.stringify(cleanEvent), 'utf8') > MAX_ANALYTICS_EVENT_BYTES) {
      return false;
    }

    this.persistEventsBatch([cleanEvent], targetDateKey);
    return true;
  }

  public runMaintenance(nowMs: number = this.nowFn()): AnalyticsMaintenanceResult {
    const safeNowMs = Number.isFinite(nowMs) ? nowMs : this.nowFn();
    const todayKey = getShanghaiDateKey(safeNowMs);

    const historicalDateRows = toPlainRows<{ date_key: string }>(
      this.db
        .prepare(
          'SELECT DISTINCT date_key FROM track_events WHERE date_key < ? ORDER BY date_key ASC',
        )
        .all(todayKey),
    );

    const aggregatedDates: string[] = [];
    const prunedJsonlDates: string[] = [];

    for (const { date_key: dateKey } of historicalDateRows) {
      const existingSnap = this.readDailySnapshotFromDb(dateKey);
      if (existingSnap && existingSnap.version >= DAILY_SNAPSHOT_VERSION) continue;

      const events = this.queryEventsForDate(dateKey);
      const firstSeenMap = this.getFirstSeenMapForDate(dateKey);
      const snapshot = aggregateDayEvents(dateKey, events, firstSeenMap);
      this.saveDailySnapshotToDb(snapshot);
      aggregatedDates.push(dateKey);
    }

    const retentionCutoffKey = addDaysToDateKey(todayKey, -ANALYTICS_RETENTION_DAYS);
    const expiredDateRows = toPlainRows<{ date_key: string }>(
      this.db
        .prepare(
          'SELECT DISTINCT date_key FROM track_events WHERE date_key < ? ORDER BY date_key ASC',
        )
        .all(retentionCutoffKey),
    );

    if (expiredDateRows.length > 0) {
      withImmediateTransaction(this.db, () => {
        const delStmt = this.db.prepare('DELETE FROM track_events WHERE date_key = ?');
        for (const { date_key: dateKey } of expiredDateRows) {
          if (!this.readDailySnapshotFromDb(dateKey)) {
            continue;
          }
          delStmt.run(dateKey);
          prunedJsonlDates.push(dateKey);
        }
      });
    }

    if (todayKey !== this.currentDateKey) {
      this.currentDateKey = todayKey;
      this.todaySnapshotDirty = true;
      this.todaySnapshotCache = null;
    }

    this.pruneRateBuckets(safeNowMs);

    try {
      this.db.exec('PRAGMA optimize;');
    } catch {
      // Non-fatal
    }

    return {
      dateKey: todayKey,
      aggregatedDates,
      prunedJsonlDates,
    };
  }

  public startScheduler(options?: { intervalMs?: number; runOnStart?: boolean }): void {
    this.stopScheduler();

    if (options?.runOnStart !== false) {
      try {
        this.runMaintenance(this.nowFn());
      } catch (err) {
        console.error('Analytics initial maintenance error:', err);
      }
    }

    const intervalMs = Math.max(50, options?.intervalMs ?? ANALYTICS_MAINTENANCE_INTERVAL_MS);
    this.schedulerTimer = setInterval(() => {
      try {
        this.runMaintenance(this.nowFn());
      } catch (err) {
        console.error('Analytics scheduled maintenance error:', err);
      }
    }, intervalMs);
    this.schedulerTimer.unref?.();
  }

  public stopScheduler(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  public flushSync(): void {
    this.runMaintenance(this.nowFn());
    checkpointPassive(this.db);
  }

  private loadSnapshotsInRange(startDateKey: string, endDateKey: string): DailyAnalyticsSnapshot[] {
    const byDate = new Map<string, DailyAnalyticsSnapshot>();

    const snapRows = toPlainRows<{ date_key: string; snapshot_json: string }>(
      this.db
        .prepare(
          `SELECT date_key, snapshot_json
           FROM daily_snapshots
           WHERE date_key >= ? AND date_key <= ? AND date_key != ?
           ORDER BY date_key ASC`,
        )
        .all(startDateKey, endDateKey, this.currentDateKey),
    );

    for (const row of snapRows) {
      const cached = this.dailySnapshotCache.get(row.date_key);
      if (cached) {
        byDate.set(row.date_key, cached);
        continue;
      }
      try {
        const parsed = JSON.parse(row.snapshot_json) as unknown;
        if (isValidDailySnapshot(parsed, row.date_key)) {
          this.cacheDailySnapshot(parsed);
          byDate.set(row.date_key, parsed);
        }
      } catch {
        // Ignore corrupted snapshot and fall back to track_events if present
      }
    }

    if (this.currentDateKey >= startDateKey && this.currentDateKey <= endDateKey) {
      byDate.set(this.currentDateKey, this.getTodaySnapshot());
    }

    // Fallback & v1->v2 upgrade for any date in track_events whose snapshot is missing or outdated
    const eventDatesInRange = toPlainRows<{ date_key: string }>(
      this.db
        .prepare(
          `SELECT DISTINCT date_key
           FROM track_events
           WHERE date_key >= ? AND date_key <= ? AND date_key != ?
           ORDER BY date_key ASC`,
        )
        .all(startDateKey, endDateKey, this.currentDateKey),
    );

    for (const { date_key: dateKey } of eventDatesInRange) {
      const existing = byDate.get(dateKey);
      if (existing && existing.version >= DAILY_SNAPSHOT_VERSION) continue;

      const events = this.queryEventsForDate(dateKey);
      const firstSeenMap = this.getFirstSeenMapForDate(dateKey);
      const snapshot = aggregateDayEvents(dateKey, events, firstSeenMap);
      byDate.set(dateKey, snapshot);
      if (dateKey < this.currentDateKey) {
        try {
          this.saveDailySnapshotToDb(snapshot);
        } catch {
          // Non-fatal: still return freshly aggregated snapshot
        }
      }
    }

    return Array.from(byDate.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }

  private resolveQueryContext(params: AnalyticsQueryParams): {
    nowMs: number;
    target: ReturnType<typeof shiftShanghaiPeriod>;
  } {
    const nowMs =
      typeof params.nowMs === 'number' && Number.isFinite(params.nowMs)
        ? params.nowMs
        : this.nowFn();
    const queryDateKey = getShanghaiDateKey(nowMs);
    if (queryDateKey > this.currentDateKey) {
      this.runMaintenance(nowMs);
    }
    const target = shiftShanghaiPeriod(params.period, params.offset, nowMs);
    return { nowMs, target };
  }

  public getOverview(params: AnalyticsQueryParams): AnalyticsOverviewResponse {
    const { nowMs, target } = this.resolveQueryContext(params);
    const trendCount = params.period === 'daily' ? 14 : params.period === 'weekly' ? 8 : 12;
    const oldestTrend = shiftShanghaiPeriod(
      params.period,
      params.offset - (trendCount - 1),
      nowMs,
    );
    const oldestTrendBounds = getPeriodDateBounds(params.period, oldestTrend.parts);
    const targetBounds = getPeriodDateBounds(params.period, target.parts);

    const todayDateKey = getShanghaiDateParts(nowMs).dateKey;
    const cutoffDateKey =
      targetBounds.endDateKey < todayDateKey ? targetBounds.endDateKey : todayDateKey;
    const mauStartDateKey = addDaysToDateKey(cutoffDateKey, -29);
    const startDateKey =
      oldestTrendBounds.startDateKey < mauStartDateKey
        ? oldestTrendBounds.startDateKey
        : mauStartDateKey;

    const snapshots = this.loadSnapshotsInRange(startDateKey, targetBounds.endDateKey);
    return buildOverviewAnalytics({
      snapshots,
      period: params.period,
      offset: params.offset,
      role: params.role,
      trackingEnabled: this.trackingEnabled,
      nowMs,
    });
  }

  public getPages(params: AnalyticsQueryParams): AnalyticsPagesResponse {
    const { nowMs, target } = this.resolveQueryContext(params);
    const bounds = getPeriodDateBounds(params.period, target.parts);
    const snapshots = this.loadSnapshotsInRange(bounds.startDateKey, bounds.endDateKey);
    return buildPagesAnalytics({
      snapshots,
      period: params.period,
      offset: params.offset,
      role: params.role,
      trackingEnabled: this.trackingEnabled,
      nowMs,
    });
  }

  public getFeatures(params: AnalyticsQueryParams): AnalyticsFeaturesResponse {
    const { nowMs, target } = this.resolveQueryContext(params);
    const bounds = getPeriodDateBounds(params.period, target.parts);
    const snapshots = this.loadSnapshotsInRange(bounds.startDateKey, bounds.endDateKey);
    return buildFeaturesAnalytics({
      snapshots,
      period: params.period,
      offset: params.offset,
      role: params.role,
      trackingEnabled: this.trackingEnabled,
      nowMs,
      memberProfiles: params.memberProfiles,
    });
  }

  public getMembers(params: AnalyticsQueryParams): AnalyticsMembersResponse {
    const { nowMs, target } = this.resolveQueryContext(params);
    const bounds = getPeriodDateBounds(params.period, target.parts);
    const snapshots = this.loadSnapshotsInRange(bounds.startDateKey, bounds.endDateKey);
    return buildMembersAnalytics({
      snapshots,
      period: params.period,
      offset: params.offset,
      role: params.role,
      trackingEnabled: this.trackingEnabled,
      nowMs,
      memberProfiles: params.memberProfiles,
    });
  }

  public getRetention(params: AnalyticsQueryParams): AnalyticsRetentionResponse {
    const { nowMs, target } = this.resolveQueryContext(params);
    const bounds = getPeriodDateBounds(params.period, target.parts);
    const lookForwardEnd = addDaysToDateKey(bounds.endDateKey, 30);
    const snapshots = this.loadSnapshotsInRange(bounds.startDateKey, lookForwardEnd);
    return buildRetentionAnalytics({
      snapshots,
      period: params.period,
      offset: params.offset,
      role: params.role,
      trackingEnabled: this.trackingEnabled,
      nowMs,
    });
  }

  public getEnv(params: AnalyticsQueryParams): AnalyticsEnvResponse {
    const { nowMs, target } = this.resolveQueryContext(params);
    const bounds = getPeriodDateBounds(params.period, target.parts);
    const snapshots = this.loadSnapshotsInRange(bounds.startDateKey, bounds.endDateKey);
    return buildEnvAnalytics({
      snapshots,
      period: params.period,
      offset: params.offset,
      role: params.role,
      trackingEnabled: this.trackingEnabled,
      nowMs,
    });
  }
}

export const analyticsStore = new AnalyticsStore();
