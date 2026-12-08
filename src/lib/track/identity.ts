export const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
export const DEVICE_ID_STORAGE_KEY = 'yqhp_track_device_id_v1';
export const SESSION_STORAGE_KEY = 'yqhp_track_session_v1';

const VALID_ID_RE = /^[A-Za-z0-9_.:-]{4,128}$/;

export interface TrackStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?: (key: string) => void;
}

export interface EnsureSessionResult {
  sessionId: string;
  isNewSession: boolean;
}

interface StoredSession {
  id: string;
  lastActivityAt: number;
}

let idCounter = 0;
let memoryDeviceId: string | null = null;
let memorySession: StoredSession | null = null;
let failedDeviceStorages = new WeakMap<object, string>();
let failedSessionStorageSet = new WeakSet<object>();
let failedSessionRecords = new WeakMap<object, StoredSession>();

function getDefaultStorage(): TrackStorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function resolveStorage(storage?: TrackStorageLike | null): TrackStorageLike | null {
  if (storage === null) return null;
  if (storage !== undefined) return storage;
  return getDefaultStorage();
}

function randomToken(): string {
  idCounter = (idCounter + 1) % 1679616;
  const rand = Math.random().toString(36).slice(2, 10).padEnd(6, '0');
  return `${rand}${idCounter.toString(36)}`;
}

function generateDeviceId(nowMs = Date.now()): string {
  const safeTs = Number.isFinite(nowMs) ? Math.max(0, Math.floor(nowMs)) : Date.now();
  return `dev_${safeTs.toString(36)}_${randomToken()}`;
}

function generateSessionId(nowMs = Date.now()): string {
  const safeTs = Number.isFinite(nowMs) ? Math.max(0, Math.floor(nowMs)) : Date.now();
  return `sess_${safeTs.toString(36)}_${randomToken()}`;
}

function isValidId(value: unknown): value is string {
  return typeof value === 'string' && VALID_ID_RE.test(value);
}

function parseStoredSession(raw: string | null): StoredSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as { id?: unknown; lastActivityAt?: unknown };
    if (!isValidId(obj.id)) return null;
    if (typeof obj.lastActivityAt !== 'number' || !Number.isFinite(obj.lastActivityAt)) {
      return null;
    }
    return {
      id: obj.id,
      lastActivityAt: obj.lastActivityAt,
    };
  } catch {
    return null;
  }
}

function readSessionRecord(resolved: TrackStorageLike | null): StoredSession | null {
  if (!resolved) {
    return memorySession;
  }
  if (failedSessionStorageSet.has(resolved)) {
    return failedSessionRecords.get(resolved) ?? null;
  }
  try {
    const parsed = parseStoredSession(resolved.getItem(SESSION_STORAGE_KEY));
    if (parsed) return parsed;
    return failedSessionRecords.get(resolved) ?? null;
  } catch {
    failedSessionStorageSet.add(resolved);
    return failedSessionRecords.get(resolved) ?? null;
  }
}

function writeSessionRecord(resolved: TrackStorageLike | null, record: StoredSession): void {
  if (!resolved) {
    memorySession = record;
    return;
  }
  if (failedSessionStorageSet.has(resolved)) {
    failedSessionRecords.set(resolved, record);
    return;
  }
  try {
    resolved.setItem(SESSION_STORAGE_KEY, JSON.stringify(record));
  } catch {
    failedSessionStorageSet.add(resolved);
    failedSessionRecords.set(resolved, record);
  }
}

export function getOrCreateDeviceId(
  storage?: TrackStorageLike | null,
  nowMs = Date.now(),
): string {
  const resolved = resolveStorage(storage);
  if (!resolved) {
    if (!memoryDeviceId) {
      memoryDeviceId = generateDeviceId(nowMs);
    }
    return memoryDeviceId;
  }

  const cachedFailed = failedDeviceStorages.get(resolved);
  if (cachedFailed) {
    return cachedFailed;
  }

  try {
    const existing = resolved.getItem(DEVICE_ID_STORAGE_KEY);
    if (isValidId(existing)) {
      return existing;
    }
  } catch {
    const fallback = generateDeviceId(nowMs);
    failedDeviceStorages.set(resolved, fallback);
    return fallback;
  }

  const nextId = generateDeviceId(nowMs);
  try {
    resolved.setItem(DEVICE_ID_STORAGE_KEY, nextId);
    return nextId;
  } catch {
    failedDeviceStorages.set(resolved, nextId);
    return nextId;
  }
}

export function ensureSession(
  nowMs = Date.now(),
  storage?: TrackStorageLike | null,
): EnsureSessionResult {
  const resolved = resolveStorage(storage);
  const current = readSessionRecord(resolved);

  if (!current || nowMs - current.lastActivityAt > SESSION_TIMEOUT_MS) {
    const sessionId = generateSessionId(nowMs);
    writeSessionRecord(resolved, { id: sessionId, lastActivityAt: nowMs });
    return { sessionId, isNewSession: true };
  }

  writeSessionRecord(resolved, { id: current.id, lastActivityAt: nowMs });
  return { sessionId: current.id, isNewSession: false };
}

export function peekSessionId(
  storage?: TrackStorageLike | null,
  nowMs?: number,
): string | null {
  const resolved = resolveStorage(storage);
  const current = readSessionRecord(resolved);
  if (!current) return null;
  if (nowMs !== undefined && nowMs - current.lastActivityAt > SESSION_TIMEOUT_MS) {
    return null;
  }
  return current.id;
}

export function touchSessionActivity(
  nowMs = Date.now(),
  storage?: TrackStorageLike | null,
): string | null {
  const resolved = resolveStorage(storage);
  const current = readSessionRecord(resolved);
  if (!current) return null;
  if (nowMs - current.lastActivityAt > SESSION_TIMEOUT_MS) {
    return null;
  }
  writeSessionRecord(resolved, { id: current.id, lastActivityAt: nowMs });
  return current.id;
}

export function resetIdentityForTest(): void {
  memoryDeviceId = null;
  memorySession = null;
  failedDeviceStorages = new WeakMap<object, string>();
  failedSessionStorageSet = new WeakSet<object>();
  failedSessionRecords = new WeakMap<object, StoredSession>();
}
