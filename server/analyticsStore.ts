import crypto from 'node:crypto';
import fs from 'node:fs';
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

export const ANALYTICS_RETENTION_DAYS = 90;
export const MAX_ANALYTICS_BATCH_SIZE = 50;
export const MAX_ANALYTICS_EVENT_BYTES = 2048;
export const ANALYTICS_DEVICE_RATE_LIMIT_PER_MINUTE = 300;
export const ANALYTICS_RATE_WINDOW_MS = 60_000;
export const ANALYTICS_MAINTENANCE_INTERVAL_MS = 10 * 60 * 1000;

const TRACK_ID_RE = /^[A-Za-z0-9_.:-]{4,128}$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const EVENTS_JSONL_FILE_RE = /^events-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const DAILY_SNAPSHOT_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;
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

interface AnalyticsConfigFile {
  trackingEnabled: boolean;
  updatedAt: string | null;
}

interface DeviceFirstSeenFile {
  version: 1;
  devices: Record<string, string>;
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

function atomicWriteJson(filePath: string, data: unknown, pretty = true): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const payload = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
  fs.writeFileSync(tmpFile, payload, 'utf8');
  fs.renameSync(tmpFile, filePath);
}

function readJsonlEvents(filePath: string): TrackEvent[] {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8');
  const events: TrackEvent[] = [];

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.event !== 'string' || !isRegisteredEvent(obj.event)) continue;
      if (typeof obj.ts !== 'number' || !Number.isFinite(obj.ts)) continue;
      if (typeof obj.device_id !== 'string' || !TRACK_ID_RE.test(obj.device_id)) continue;
      if (typeof obj.session_id !== 'string' || !TRACK_ID_RE.test(obj.session_id)) continue;

      const userId =
        typeof obj.user_id === 'string' && obj.user_id.trim() ? obj.user_id.trim() : undefined;
      const page = sanitizeOptionalShortText(obj.page, MAX_PAGE_LEN);
      const referrerPage = sanitizeOptionalShortText(obj.referrer_page, MAX_PAGE_LEN);
      const props = sanitizeProps(obj.props);

      const evt: TrackEvent = {
        event: obj.event,
        ts: obj.ts,
        device_id: obj.device_id,
        ...(userId ? { user_id: userId } : {}),
        role: normalizeTrackRole(obj.role),
        session_id: obj.session_id,
        ...(page ? { page } : {}),
        ...(referrerPage ? { referrer_page: referrerPage } : {}),
        ...(props ? { props } : {}),
        env: sanitizeEnv(obj.env),
        source: obj.source === 'server' ? 'server' : 'client',
      };
      events.push(evt);
    } catch {
      // Skip corrupted JSONL line
    }
  }

  return events;
}

function isValidDailySnapshot(data: unknown, expectedDateKey?: string): data is DailyAnalyticsSnapshot {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  if (obj.version !== 1 && obj.version !== DAILY_SNAPSHOT_VERSION) return false;
  if (typeof obj.dateKey !== 'string' || !DATE_KEY_RE.test(obj.dateKey)) return false;
  if (expectedDateKey && obj.dateKey !== expectedDateKey) return false;
  if (!obj.byRole || typeof obj.byRole !== 'object' || Array.isArray(obj.byRole)) return false;
  return true;
}

export class AnalyticsStore {
  private readonly dataDir: string;
  private readonly dailyDir: string;
  private readonly configFile: string;
  private readonly deviceFirstSeenFile: string;
  private readonly nowFn: () => number;

  private config: AnalyticsConfigFile;
  private deviceFirstSeen: Record<string, string>;
  private currentDateKey: string;
  private todayEvents: TrackEvent[] = [];
  private todaySnapshotDirty = true;
  private todaySnapshotCache: { dateKey: string; snapshot: DailyAnalyticsSnapshot } | null = null;
  private dailySnapshotCache = new Map<string, DailyAnalyticsSnapshot>();
  private rateBuckets = new Map<string, number[]>();
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private configDirty = false;
  private deviceFirstSeenDirty = false;

  constructor(options?: { dataDir?: string; nowFn?: () => number }) {
    this.dataDir = options?.dataDir ? path.resolve(options.dataDir) : DEFAULT_ANALYTICS_DIR;
    this.dailyDir = path.join(this.dataDir, 'daily');
    this.configFile = path.join(this.dataDir, 'config.json');
    this.deviceFirstSeenFile = path.join(this.dataDir, 'device-first-seen.json');
    this.nowFn = options?.nowFn ?? (() => Date.now());

    fs.mkdirSync(this.dailyDir, { recursive: true });
    this.config = this.loadConfigFromDisk();
    this.deviceFirstSeen = this.loadDeviceFirstSeenFromDisk();
    this.currentDateKey = getShanghaiDateKey(this.nowFn());
    this.replayTodayFromDisk();
  }

  public getDataDir(): string {
    return this.dataDir;
  }

  private loadConfigFromDisk(): AnalyticsConfigFile {
    try {
      if (fs.existsSync(this.configFile)) {
        const raw = fs.readFileSync(this.configFile, 'utf8');
        const parsed = JSON.parse(raw) as Partial<AnalyticsConfigFile>;
        if (parsed && typeof parsed === 'object') {
          return {
            trackingEnabled:
              typeof parsed.trackingEnabled === 'boolean' ? parsed.trackingEnabled : true,
            updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
          };
        }
      }
    } catch (err) {
      console.error('Failed to load analytics config, recreating clean config:', err);
    }

    const fresh: AnalyticsConfigFile = {
      trackingEnabled: true,
      updatedAt: null,
    };
    atomicWriteJson(this.configFile, fresh);
    return fresh;
  }

  private loadDeviceFirstSeenFromDisk(): Record<string, string> {
    const cleanDevices: Record<string, string> = {};
    try {
      if (fs.existsSync(this.deviceFirstSeenFile)) {
        const raw = fs.readFileSync(this.deviceFirstSeenFile, 'utf8');
        const parsed = JSON.parse(raw) as Partial<DeviceFirstSeenFile>;
        if (parsed && typeof parsed === 'object' && parsed.devices && typeof parsed.devices === 'object') {
          for (const [deviceId, firstDate] of Object.entries(parsed.devices)) {
            if (!deviceId || UNSAFE_OBJECT_KEYS.has(deviceId)) continue;
            if (typeof firstDate === 'string' && DATE_KEY_RE.test(firstDate)) {
              cleanDevices[deviceId] = firstDate;
            }
          }
          return cleanDevices;
        }
      }
    } catch (err) {
      console.error('Failed to load device-first-seen, recreating clean index:', err);
    }

    const initial: DeviceFirstSeenFile = { version: 1, devices: {} };
    atomicWriteJson(this.deviceFirstSeenFile, initial);
    return cleanDevices;
  }

  private saveConfig(): void {
    atomicWriteJson(this.configFile, this.config);
    this.configDirty = false;
  }

  private saveDeviceFirstSeen(): void {
    const payload: DeviceFirstSeenFile = {
      version: 1,
      devices: this.deviceFirstSeen,
    };
    atomicWriteJson(this.deviceFirstSeenFile, payload);
    this.deviceFirstSeenDirty = false;
  }

  private getEventsFilePath(dateKey: string): string {
    return path.join(this.dataDir, `events-${dateKey}.jsonl`);
  }

  private getDailyFilePath(dateKey: string): string {
    return path.join(this.dailyDir, `${dateKey}.json`);
  }

  private recordDeviceFirstSeen(deviceId: string, dateKey: string): boolean {
    if (!deviceId || UNSAFE_OBJECT_KEYS.has(deviceId)) return false;
    const existing = this.deviceFirstSeen[deviceId];
    if (!existing || dateKey < existing) {
      this.deviceFirstSeen[deviceId] = dateKey;
      this.deviceFirstSeenDirty = true;
      return true;
    }
    return false;
  }

  private replayTodayFromDisk(): void {
    const filePath = this.getEventsFilePath(this.currentDateKey);
    const replayed = readJsonlEvents(filePath).filter(
      (evt) => getShanghaiDateKey(evt.ts) === this.currentDateKey,
    );
    this.todayEvents = replayed;
    this.todaySnapshotDirty = true;
    this.todaySnapshotCache = null;

    let updatedFirstSeen = false;
    for (const evt of replayed) {
      if (this.recordDeviceFirstSeen(evt.device_id, this.currentDateKey)) {
        updatedFirstSeen = true;
      }
    }
    if (updatedFirstSeen) {
      this.saveDeviceFirstSeen();
    }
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

  private readDailySnapshotFromDisk(dateKey: string): DailyAnalyticsSnapshot | null {
    const cached = this.dailySnapshotCache.get(dateKey);
    if (cached) return cached;

    const dailyPath = this.getDailyFilePath(dateKey);
    if (!fs.existsSync(dailyPath)) return null;

    try {
      const raw = fs.readFileSync(dailyPath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (isValidDailySnapshot(parsed, dateKey)) {
        this.cacheDailySnapshot(parsed);
        return parsed;
      }
    } catch {
      // Ignore corrupted snapshot and allow fallback to raw JSONL if present
    }
    return null;
  }

  private getTodaySnapshot(): DailyAnalyticsSnapshot {
    if (
      !this.todaySnapshotDirty &&
      this.todaySnapshotCache &&
      this.todaySnapshotCache.dateKey === this.currentDateKey
    ) {
      return this.todaySnapshotCache.snapshot;
    }
    const snapshot = aggregateDayEvents(
      this.currentDateKey,
      this.todayEvents,
      this.deviceFirstSeen,
    );
    this.todaySnapshotCache = {
      dateKey: this.currentDateKey,
      snapshot,
    };
    this.todaySnapshotDirty = false;
    return snapshot;
  }

  private appendEventsToDiskAndMemory(events: TrackEvent[], targetDateKey: string): void {
    if (events.length === 0) return;

    fs.mkdirSync(this.dataDir, { recursive: true });
    const serializedLines = events.map((evt) => JSON.stringify(evt));
    const chunk = `${serializedLines.join('\n')}\n`;
    fs.appendFileSync(this.getEventsFilePath(targetDateKey), chunk, 'utf8');

    let firstSeenChanged = false;
    for (const evt of events) {
      if (this.recordDeviceFirstSeen(evt.device_id, targetDateKey)) {
        firstSeenChanged = true;
      }
    }
    if (firstSeenChanged) {
      this.saveDeviceFirstSeen();
    }

    if (targetDateKey === this.currentDateKey) {
      this.todayEvents.push(...events);
      this.todaySnapshotDirty = true;
    } else {
      this.dailySnapshotCache.delete(targetDateKey);
    }
  }

  public isTrackingEnabled(): boolean {
    return this.config.trackingEnabled;
  }

  public getConfig(): AnalyticsConfigResponse {
    return {
      trackingEnabled: this.config.trackingEnabled,
      updatedAt: this.config.updatedAt,
      retentionDays: ANALYTICS_RETENTION_DAYS,
    };
  }

  public setTrackingEnabled(enabled: boolean): AnalyticsConfigResponse {
    this.config.trackingEnabled = Boolean(enabled);
    this.config.updatedAt = new Date(this.nowFn()).toISOString();
    this.configDirty = true;
    this.saveConfig();
    return this.getConfig();
  }

  public ingestClientBatch(
    rawEvents: unknown,
    authContext: { user: PublicPlayer | null },
    nowMs: number = this.nowFn(),
  ): IngestClientBatchResult {
    if (!this.config.trackingEnabled) {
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

    this.appendEventsToDiskAndMemory(acceptedEvents, targetDateKey);

    return {
      ok: true,
      status: 200,
      accepted: acceptedEvents.length,
      dropped,
      rateLimited,
    };
  }

  public recordServerEvent(params: RecordServerEventParams): boolean {
    if (!this.config.trackingEnabled) {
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

    this.appendEventsToDiskAndMemory([cleanEvent], targetDateKey);
    return true;
  }

  public runMaintenance(nowMs: number = this.nowFn()): AnalyticsMaintenanceResult {
    const safeNowMs = Number.isFinite(nowMs) ? nowMs : this.nowFn();
    const todayKey = getShanghaiDateKey(safeNowMs);

    fs.mkdirSync(this.dailyDir, { recursive: true });

    let entries: string[] = [];
    try {
      entries = fs.readdirSync(this.dataDir);
    } catch {
      entries = [];
    }

    const jsonlFiles = entries
      .map((filename) => {
        const match = EVENTS_JSONL_FILE_RE.exec(filename);
        return match ? { dateKey: match[1], filename } : null;
      })
      .filter((item): item is { dateKey: string; filename: string } => item !== null)
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

    const aggregatedDates: string[] = [];
    const prunedJsonlDates: string[] = [];
    let firstSeenUpdated = false;

    for (const file of jsonlFiles) {
      if (file.dateKey >= todayKey) continue;

      const existingSnap = this.readDailySnapshotFromDisk(file.dateKey);
      if (existingSnap && existingSnap.version >= DAILY_SNAPSHOT_VERSION) continue;

      const dailyPath = this.getDailyFilePath(file.dateKey);
      const events = readJsonlEvents(path.join(this.dataDir, file.filename));
      for (const evt of events) {
        if (this.recordDeviceFirstSeen(evt.device_id, file.dateKey)) {
          firstSeenUpdated = true;
        }
      }

      const snapshot = aggregateDayEvents(file.dateKey, events, this.deviceFirstSeen);
      atomicWriteJson(dailyPath, snapshot, false);
      this.cacheDailySnapshot(snapshot);
      aggregatedDates.push(file.dateKey);
    }

    if (firstSeenUpdated || this.deviceFirstSeenDirty) {
      this.saveDeviceFirstSeen();
    }

    const retentionCutoffKey = addDaysToDateKey(todayKey, -ANALYTICS_RETENTION_DAYS);
    for (const file of jsonlFiles) {
      if (file.dateKey >= retentionCutoffKey) continue;

      const dailyPath = this.getDailyFilePath(file.dateKey);
      if (!fs.existsSync(dailyPath) || !this.readDailySnapshotFromDisk(file.dateKey)) {
        continue;
      }

      try {
        fs.unlinkSync(path.join(this.dataDir, file.filename));
        prunedJsonlDates.push(file.dateKey);
      } catch (err) {
        console.error(`Failed to prune expired analytics JSONL (${file.filename}):`, err);
      }
    }

    if (todayKey !== this.currentDateKey) {
      this.currentDateKey = todayKey;
      this.replayTodayFromDisk();
    }

    this.pruneRateBuckets(safeNowMs);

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
    if (this.configDirty) {
      this.saveConfig();
    }
    if (this.deviceFirstSeenDirty) {
      this.saveDeviceFirstSeen();
    }
    this.runMaintenance(this.nowFn());
  }

  private loadSnapshotsInRange(startDateKey: string, endDateKey: string): DailyAnalyticsSnapshot[] {
    const byDate = new Map<string, DailyAnalyticsSnapshot>();

    let dailyFiles: string[] = [];
    try {
      dailyFiles = fs.readdirSync(this.dailyDir);
    } catch {
      dailyFiles = [];
    }

    for (const filename of dailyFiles) {
      const match = DAILY_SNAPSHOT_FILE_RE.exec(filename);
      if (!match) continue;
      const dateKey = match[1];
      if (dateKey < startDateKey || dateKey > endDateKey) continue;
      if (dateKey === this.currentDateKey) continue;

      const snap = this.readDailySnapshotFromDisk(dateKey);
      if (snap) {
        byDate.set(dateKey, snap);
      }
    }

    if (this.currentDateKey >= startDateKey && this.currentDateKey <= endDateKey) {
      byDate.set(this.currentDateKey, this.getTodaySnapshot());
    }

    // Fallback & v1->v2 upgrade for any historical JSONL in range that is missing or outdated
    let rootEntries: string[] = [];
    try {
      rootEntries = fs.readdirSync(this.dataDir);
    } catch {
      rootEntries = [];
    }

    for (const filename of rootEntries) {
      const match = EVENTS_JSONL_FILE_RE.exec(filename);
      if (!match) continue;
      const dateKey = match[1];
      if (dateKey < startDateKey || dateKey > endDateKey) continue;
      if (dateKey === this.currentDateKey) continue;
      const existing = byDate.get(dateKey);
      if (existing && existing.version >= DAILY_SNAPSHOT_VERSION) continue;

      const events = readJsonlEvents(path.join(this.dataDir, filename));
      const snapshot = aggregateDayEvents(dateKey, events, this.deviceFirstSeen);
      byDate.set(dateKey, snapshot);
      if (dateKey < this.currentDateKey) {
        try {
          atomicWriteJson(this.getDailyFilePath(dateKey), snapshot, false);
          this.cacheDailySnapshot(snapshot);
        } catch {
          // Non-fatal: still return freshly aggregated snapshot in memory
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
      trackingEnabled: this.config.trackingEnabled,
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
      trackingEnabled: this.config.trackingEnabled,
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
      trackingEnabled: this.config.trackingEnabled,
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
      trackingEnabled: this.config.trackingEnabled,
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
      trackingEnabled: this.config.trackingEnabled,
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
      trackingEnabled: this.config.trackingEnabled,
      nowMs,
    });
  }
}

export const analyticsStore = new AnalyticsStore();
