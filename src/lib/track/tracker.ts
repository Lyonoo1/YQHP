import { MAX_STAY_DURATION_MS } from '../../shared/trackAnalytics';
import {
  getPageType,
  isAdminPage,
  isRegisteredEvent,
  type TrackEvent,
  type TrackPageType,
} from '../../shared/trackEvents';
import { collectTrackEnv, type CollectTrackEnvOptions } from './env';
import {
  ensureSession,
  getOrCreateDeviceId,
  peekSessionId,
  resetIdentityForTest,
  touchSessionActivity,
  type TrackStorageLike,
} from './identity';
import {
  TrackQueue,
  type FlushOptions,
  type FlushResult,
  type TrackBeaconTransport,
  type TrackQueueTimers,
  type TrackTransport,
  type TrackWindowEventsLike,
} from './queue';

export const TRACK_DEBUG_STORAGE_KEY = 'yqhp_track_debug';

export interface TrackElementLike {
  getAttribute(name: string): string | null;
  closest?: (selector: string) => TrackElementLike | null;
  parentElement?: TrackElementLike | null;
}

export interface TrackDocumentLike {
  visibilityState?: string;
  addEventListener(
    type: string,
    listener: (...args: unknown[]) => void,
    options?: boolean | { capture?: boolean },
  ): void;
  removeEventListener(
    type: string,
    listener: (...args: unknown[]) => void,
    options?: boolean | { capture?: boolean },
  ): void;
}

export interface TrackWindowLike extends TrackWindowEventsLike {
  location?: { search?: string };
  innerWidth?: number;
  innerHeight?: number;
  localStorage?: TrackStorageLike;
}

export interface TrackerInitOptions {
  enabled?: boolean;
  debug?: boolean;
  storage?: TrackStorageLike | null;
  transport?: TrackTransport;
  beaconTransport?: TrackBeaconTransport | null;
  now?: () => number;
  isOnline?: () => boolean;
  basePath?: string;
  documentRef?: TrackDocumentLike | null;
  windowRef?: TrackWindowLike | null;
  getExtraHeaders?: () => Record<string, string>;
  envOptions?: CollectTrackEnvOptions;
  batchTriggerSize?: number;
  flushIntervalMs?: number;
  maxBatchSize?: number;
  maxQueueSize?: number;
  timers?: TrackQueueTimers;
}

interface PageStackEntry {
  page: string;
  pageType: TrackPageType;
  referrerPage?: string;
  enteredAt: number;
  accumulatedMs: number;
  activeSince: number | null;
  settledWhileHidden: boolean;
}

let initialized = false;
let trackingEnabled = true;
let configOptions: TrackerInitOptions = {};
let queueInstance: TrackQueue | null = null;
let pageStack: PageStackEntry[] = [];
let lastLeftPage: string | null = null;

let attachedDocument: TrackDocumentLike | null = null;
let attachedWindow: TrackWindowLike | null = null;
let clickListener: ((event: unknown) => void) | null = null;
let visibilityListener: (() => void) | null = null;
let pagehideListener: (() => void) | null = null;
let pageshowListener: (() => void) | null = null;

function getNow(): number {
  return configOptions.now ? configOptions.now() : Date.now();
}

function getDefaultStorage(): TrackStorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function resolveStorage(): TrackStorageLike | null {
  if (configOptions.storage === null) return null;
  if (configOptions.storage !== undefined) return configOptions.storage;
  return getDefaultStorage();
}

function resolveDocument(): TrackDocumentLike | null {
  if (configOptions.documentRef === null) return null;
  if (configOptions.documentRef !== undefined) return configOptions.documentRef;
  return typeof document !== 'undefined' ? (document as unknown as TrackDocumentLike) : null;
}

function resolveWindow(): TrackWindowLike | null {
  if (configOptions.windowRef === null) return null;
  if (configOptions.windowRef !== undefined) return configOptions.windowRef;
  return typeof window !== 'undefined' ? (window as unknown as TrackWindowLike) : null;
}

function isDocumentVisible(): boolean {
  const doc = resolveDocument();
  if (!doc || typeof doc.visibilityState !== 'string') return true;
  return doc.visibilityState !== 'hidden';
}

function isDebugEnabled(): boolean {
  if (typeof configOptions.debug === 'boolean') {
    return configOptions.debug;
  }

  const metaEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as { env?: { DEV?: boolean; PROD?: boolean } }).env
      : undefined;
  const isDev = Boolean(metaEnv?.DEV);
  const isProd = Boolean(metaEnv?.PROD) && !isDev;
  if (isProd) {
    return false;
  }

  const win = resolveWindow();
  try {
    const search = win?.location?.search;
    if (typeof search === 'string' && search) {
      const params = new URLSearchParams(search);
      if (params.get('track_debug') === '1') {
        return true;
      }
    }
  } catch {
    // Ignore URL parse errors
  }

  const storage = resolveStorage();
  if (storage) {
    try {
      if (storage.getItem(TRACK_DEBUG_STORAGE_KEY) === '1') {
        return true;
      }
    } catch {
      // Ignore storage read errors
    }
  }

  return false;
}

function debugLog(message: string, payload?: unknown): void {
  if (!isDebugEnabled()) return;
  if (payload !== undefined) {
    console.log(`[track] ${message}`, payload);
  } else {
    console.log(`[track] ${message}`);
  }
}

function sanitizeProps(
  props?: Record<string, string | number | boolean>,
): Record<string, string | number | boolean> | undefined {
  if (!props || typeof props !== 'object') return undefined;
  const clean: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [key, value] of Object.entries(props)) {
    if (count >= 20) break;
    if (
      typeof value === 'string' ||
      (typeof value === 'number' && Number.isFinite(value)) ||
      typeof value === 'boolean'
    ) {
      clean[key] = value;
      count += 1;
    }
  }
  return count > 0 ? clean : undefined;
}

function ensureQueue(): TrackQueue {
  if (queueInstance) {
    return queueInstance;
  }
  queueInstance = new TrackQueue({
    storage: configOptions.storage,
    transport: configOptions.transport,
    beaconTransport: configOptions.beaconTransport,
    now: configOptions.now,
    isOnline: configOptions.isOnline,
    basePath: configOptions.basePath,
    windowRef: resolveWindow(),
    getExtraHeaders: configOptions.getExtraHeaders,
    batchTriggerSize: configOptions.batchTriggerSize,
    flushIntervalMs: configOptions.flushIntervalMs,
    maxBatchSize: configOptions.maxBatchSize,
    maxQueueSize: configOptions.maxQueueSize,
    timers: configOptions.timers,
    enabled: trackingEnabled,
    onDisabledByServer: () => {
      trackingEnabled = false;
      debugLog('tracking disabled by server (403)');
    },
  });
  return queueInstance;
}

function buildTrackEvent(params: {
  event: string;
  ts: number;
  deviceId: string;
  sessionId: string;
  page?: string;
  referrerPage?: string;
  props?: Record<string, string | number | boolean>;
}): TrackEvent {
  const evt: TrackEvent = {
    event: params.event,
    ts: params.ts,
    device_id: params.deviceId,
    role: 'anonymous',
    session_id: params.sessionId,
    env: collectTrackEnv(configOptions.envOptions),
    source: 'client',
  };
  if (params.page) {
    evt.page = params.page;
  }
  if (params.referrerPage) {
    evt.referrer_page = params.referrerPage;
  }
  const cleanProps = sanitizeProps(params.props);
  if (cleanProps) {
    evt.props = cleanProps;
  }
  return evt;
}

function emitEventWithSession(params: {
  event: string;
  page?: string;
  referrerPage?: string;
  props?: Record<string, string | number | boolean>;
  sessionIdOverride?: string;
  skipSessionStartCheck?: boolean;
}): boolean {
  if (!trackingEnabled) return false;
  if (!isRegisteredEvent(params.event)) return false;

  const nowMs = getNow();
  const storage = resolveStorage();
  const deviceId = getOrCreateDeviceId(storage, nowMs);
  const q = ensureQueue();

  let sessionId = params.sessionIdOverride;
  if (!sessionId) {
    const ensured = ensureSession(nowMs, storage);
    sessionId = ensured.sessionId;
    if (ensured.isNewSession && !params.skipSessionStartCheck && params.event !== 'session_start') {
      const startEvt = buildTrackEvent({
        event: 'session_start',
        ts: nowMs,
        deviceId,
        sessionId,
        page: params.page,
        referrerPage: params.referrerPage,
      });
      q.enqueue(startEvt);
      debugLog('session_start', startEvt);
    }
  }

  const evt = buildTrackEvent({
    event: params.event,
    ts: nowMs,
    deviceId,
    sessionId,
    page: params.page,
    referrerPage: params.referrerPage,
    props: params.props,
  });

  const enqueued = q.enqueue(evt);
  if (enqueued) {
    debugLog(params.event, evt);
  }
  return enqueued;
}

function getTopPageEntry(): PageStackEntry | undefined {
  return pageStack.length > 0 ? pageStack[pageStack.length - 1] : undefined;
}

function pauseEntry(entry: PageStackEntry, nowMs: number): void {
  if (entry.activeSince === null) return;
  const delta = Math.max(0, nowMs - entry.activeSince);
  entry.accumulatedMs = Math.min(MAX_STAY_DURATION_MS, entry.accumulatedMs + delta);
  entry.activeSince = null;
}

function resumeEntry(entry: PageStackEntry, nowMs: number): void {
  if (!isDocumentVisible()) return;
  if (entry.activeSince === null) {
    entry.activeSince = nowMs;
  }
}

function computeEntryDurationMs(entry: PageStackEntry, nowMs: number): number {
  const activeDelta = entry.activeSince !== null ? Math.max(0, nowMs - entry.activeSince) : 0;
  return Math.min(MAX_STAY_DURATION_MS, Math.max(0, Math.round(entry.accumulatedMs + activeDelta)));
}

function emitPageLeaveForEntry(entry: PageStackEntry, nowMs: number): void {
  const durationMs = computeEntryDurationMs(entry, nowMs);
  entry.accumulatedMs = 0;
  entry.activeSince = null;

  if (!trackingEnabled) return;

  const storage = resolveStorage();
  const existingSessionId = peekSessionId(storage);
  if (existingSessionId) {
    touchSessionActivity(nowMs, storage);
  }

  emitEventWithSession({
    event: 'page_leave',
    page: entry.page,
    referrerPage: entry.referrerPage,
    props: {
      duration_ms: durationMs,
      page_type: entry.pageType,
    },
    sessionIdOverride: existingSessionId ?? undefined,
  });
}

function resolveTrackElement(target: unknown): TrackElementLike | null {
  if (!target || typeof target !== 'object') return null;

  if (typeof Element !== 'undefined') {
    if (target instanceof Element) {
      return target.closest('[data-track]') as unknown as TrackElementLike | null;
    }
    const maybeParent = (target as { parentElement?: unknown }).parentElement;
    if (maybeParent instanceof Element) {
      return maybeParent.closest('[data-track]') as unknown as TrackElementLike | null;
    }
    return null;
  }

  const candidate = target as TrackElementLike;
  if (typeof candidate.closest === 'function') {
    return candidate.closest('[data-track]');
  }
  if (candidate.parentElement && typeof candidate.parentElement.closest === 'function') {
    return candidate.parentElement.closest('[data-track]');
  }
  if (typeof candidate.getAttribute === 'function') {
    return candidate;
  }
  return null;
}

function parseTrackProps(raw: string | null): Record<string, string | number | boolean> | undefined {
  if (!raw || !raw.trim()) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined;
    }
    return sanitizeProps(parsed as Record<string, string | number | boolean>);
  } catch {
    return undefined;
  }
}

export function handleTrackClickElement(target: unknown): boolean {
  if (!trackingEnabled) return false;
  const el = resolveTrackElement(target);
  if (!el || typeof el.getAttribute !== 'function') return false;

  const rawName = el.getAttribute('data-track');
  const eventName = typeof rawName === 'string' ? rawName.trim() : '';
  if (!eventName || !isRegisteredEvent(eventName)) {
    return false;
  }

  const props = parseTrackProps(el.getAttribute('data-track-props'));
  return track(eventName, props);
}

function handleVisibilityChange(): void {
  const nowMs = getNow();
  const top = getTopPageEntry();

  if (!isDocumentVisible()) {
    if (top) {
      pauseEntry(top, nowMs);
    }
    if (trackingEnabled) {
      touchSessionActivity(nowMs, resolveStorage());
      void flushTrackQueue({ beacon: true });
    }
    return;
  }

  if (trackingEnabled) {
    const storage = resolveStorage();
    const ensured = ensureSession(nowMs, storage);
    if (ensured.isNewSession) {
      emitEventWithSession({
        event: 'session_start',
        page: top?.page,
        referrerPage: top?.referrerPage,
        sessionIdOverride: ensured.sessionId,
        skipSessionStartCheck: true,
      });
    }
  }

  if (top) {
    top.settledWhileHidden = false;
    resumeEntry(top, nowMs);
  }
}

function handlePageHide(): void {
  const nowMs = getNow();
  const top = getTopPageEntry();

  if (top && !top.settledWhileHidden) {
    pauseEntry(top, nowMs);
    emitPageLeaveForEntry(top, nowMs);
    top.settledWhileHidden = true;
  }

  if (trackingEnabled) {
    void flushTrackQueue({ beacon: true });
  }
}

function handlePageShow(): void {
  const nowMs = getNow();
  const top = getTopPageEntry();
  if (!top) return;

  if (trackingEnabled) {
    const ensured = ensureSession(nowMs, resolveStorage());
    if (ensured.isNewSession) {
      emitEventWithSession({
        event: 'session_start',
        page: top.page,
        referrerPage: top.referrerPage,
        sessionIdOverride: ensured.sessionId,
        skipSessionStartCheck: true,
      });
    }
  }

  if (top.settledWhileHidden) {
    top.settledWhileHidden = false;
    resumeEntry(top, nowMs);
  }
}

function attachGlobalListeners(): void {
  const doc = resolveDocument();
  if (doc && typeof doc.addEventListener === 'function' && !attachedDocument) {
    clickListener = (event: unknown) => {
      const target =
        event && typeof event === 'object' && 'target' in event
          ? (event as { target?: unknown }).target
          : undefined;
      handleTrackClickElement(target);
    };
    visibilityListener = () => {
      handleVisibilityChange();
    };
    doc.addEventListener('click', clickListener, { capture: true });
    doc.addEventListener('visibilitychange', visibilityListener);
    attachedDocument = doc;
  }

  const win = resolveWindow();
  if (win && typeof win.addEventListener === 'function' && !attachedWindow) {
    pagehideListener = () => {
      handlePageHide();
    };
    pageshowListener = () => {
      handlePageShow();
    };
    win.addEventListener('pagehide', pagehideListener);
    win.addEventListener('pageshow', pageshowListener);
    attachedWindow = win;
  }
}

function detachGlobalListeners(): void {
  if (attachedDocument && typeof attachedDocument.removeEventListener === 'function') {
    if (clickListener) {
      attachedDocument.removeEventListener('click', clickListener, { capture: true });
    }
    if (visibilityListener) {
      attachedDocument.removeEventListener('visibilitychange', visibilityListener);
    }
  }
  attachedDocument = null;
  clickListener = null;
  visibilityListener = null;

  if (attachedWindow && typeof attachedWindow.removeEventListener === 'function') {
    if (pagehideListener) {
      attachedWindow.removeEventListener('pagehide', pagehideListener);
    }
    if (pageshowListener) {
      attachedWindow.removeEventListener('pageshow', pageshowListener);
    }
  }
  attachedWindow = null;
  pagehideListener = null;
  pageshowListener = null;
}

export function initTracker(options?: TrackerInitOptions): void {
  if (initialized) {
    return;
  }
  if (options) {
    configOptions = { ...options };
    if (typeof options.enabled === 'boolean') {
      trackingEnabled = options.enabled;
    }
  }
  ensureQueue();
  attachGlobalListeners();
  initialized = true;
}

export function setTrackingEnabled(enabled: boolean): void {
  const wasDisabled = !trackingEnabled;
  trackingEnabled = Boolean(enabled);
  const q = ensureQueue();
  q.setEnabled(trackingEnabled);

  if (!trackingEnabled) {
    const nowMs = getNow();
    const top = getTopPageEntry();
    if (top) {
      pauseEntry(top, nowMs);
      top.accumulatedMs = 0;
    }
  } else if (wasDisabled) {
    const nowMs = getNow();
    const top = getTopPageEntry();
    if (top) {
      top.accumulatedMs = 0;
      top.activeSince = null;
      top.settledWhileHidden = false;
      resumeEntry(top, nowMs);
    }
  }
}

export function isTrackingEnabled(): boolean {
  return trackingEnabled;
}

export function track(
  event: string,
  props?: Record<string, string | number | boolean>,
): boolean {
  if (!trackingEnabled) return false;
  if (!isRegisteredEvent(event)) return false;
  const top = getTopPageEntry();
  return emitEventWithSession({
    event,
    page: top?.page,
    referrerPage: top?.referrerPage,
    props,
  });
}

export function enterPage(
  page: string,
  pageType?: TrackPageType,
  props?: Record<string, string | number | boolean>,
): void {
  const trimmedPage = page?.trim();
  if (!trimmedPage) return;

  const resolvedType = pageType ?? getPageType(trimmedPage);
  if (resolvedType === 'admin' || isAdminPage(trimmedPage)) {
    return;
  }
  const nowMs = getNow();

  if (resolvedType === 'sheet') {
    if (pageStack.some((item) => item.page === trimmedPage)) {
      return;
    }
    const prevTop = getTopPageEntry();
    if (prevTop) {
      pauseEntry(prevTop, nowMs);
    }
    const referrerPage = prevTop ? prevTop.page : (lastLeftPage ?? undefined);
    const entry: PageStackEntry = {
      page: trimmedPage,
      pageType: 'sheet',
      referrerPage,
      enteredAt: nowMs,
      accumulatedMs: 0,
      activeSince: isDocumentVisible() ? nowMs : null,
      settledWhileHidden: false,
    };
    pageStack.push(entry);
    lastLeftPage = null;

    if (trackingEnabled) {
      emitEventWithSession({
        event: 'page_view',
        page: trimmedPage,
        referrerPage,
        props: {
          ...sanitizeProps(props),
          page_type: resolvedType,
        },
      });
    }
    return;
  }

  // Base page ('tab' | 'admin')
  if (pageStack.length === 1 && pageStack[0].page === trimmedPage) {
    return;
  }

  const hasExistingBase = pageStack.some((item) => item.pageType !== 'sheet');
  if (!hasExistingBase && pageStack.length > 0) {
    // Initial render where child sheet (e.g. sheet_invite_link) mounts before parent base tab:
    // insert base tab at stack bottom in paused state, keeping active sheet on top without 0ms leave.
    const baseEntry: PageStackEntry = {
      page: trimmedPage,
      pageType: resolvedType,
      referrerPage: lastLeftPage ?? undefined,
      enteredAt: nowMs,
      accumulatedMs: 0,
      activeSince: null,
      settledWhileHidden: false,
    };
    pageStack.unshift(baseEntry);
    if (!pageStack[1].referrerPage) {
      pageStack[1].referrerPage = trimmedPage;
    }
    lastLeftPage = null;

    if (trackingEnabled) {
      emitEventWithSession({
        event: 'page_view',
        page: trimmedPage,
        referrerPage: baseEntry.referrerPage,
        props: {
          ...sanitizeProps(props),
          page_type: resolvedType,
        },
      });
    }
    return;
  }

  let closedBaseOrPrevPage: string | null = null;
  while (pageStack.length > 0) {
    const popped = pageStack.pop()!;
    pauseEntry(popped, nowMs);
    if (!popped.settledWhileHidden || popped.accumulatedMs > 0) {
      emitPageLeaveForEntry(popped, nowMs);
    }
    closedBaseOrPrevPage = popped.page;
  }

  const referrerPage = closedBaseOrPrevPage ?? lastLeftPage ?? undefined;
  const nextEntry: PageStackEntry = {
    page: trimmedPage,
    pageType: resolvedType,
    referrerPage,
    enteredAt: nowMs,
    accumulatedMs: 0,
    activeSince: isDocumentVisible() ? nowMs : null,
    settledWhileHidden: false,
  };
  pageStack.push(nextEntry);
  lastLeftPage = null;

  if (trackingEnabled) {
    emitEventWithSession({
      event: 'page_view',
      page: trimmedPage,
      referrerPage,
      props: {
        ...sanitizeProps(props),
        page_type: resolvedType,
      },
    });
  }
}

export function leavePage(page: string): void {
  const trimmedPage = page?.trim();
  if (!trimmedPage) return;

  let index = -1;
  for (let i = pageStack.length - 1; i >= 0; i -= 1) {
    if (pageStack[i].page === trimmedPage) {
      index = i;
      break;
    }
  }
  if (index === -1) return;

  const nowMs = getNow();
  const isTop = index === pageStack.length - 1;
  const [removed] = pageStack.splice(index, 1);

  const alreadySettledOnHide =
    removed.settledWhileHidden && removed.accumulatedMs === 0 && removed.activeSince === null;
  pauseEntry(removed, nowMs);

  if (!alreadySettledOnHide) {
    emitPageLeaveForEntry(removed, nowMs);
  }
  lastLeftPage = removed.page;

  if (isTop) {
    const newTop = getTopPageEntry();
    if (newTop) {
      newTop.settledWhileHidden = false;
      resumeEntry(newTop, nowMs);
    }
  }
}

export function flushTrackQueue(options?: FlushOptions): Promise<FlushResult> {
  const q = ensureQueue();
  return q.flush(options);
}

export function getTrackingHeaders(): Record<string, string> {
  if (!trackingEnabled) {
    return {};
  }

  const nowMs = getNow();
  const storage = resolveStorage();
  const deviceId = getOrCreateDeviceId(storage, nowMs);
  const currentPage = getTopPageEntry()?.page;

  let sessionId = peekSessionId(storage, nowMs);
  if (!sessionId) {
    const ensured = ensureSession(nowMs, storage);
    sessionId = ensured.sessionId;
    if (ensured.isNewSession) {
      emitEventWithSession({
        event: 'session_start',
        page: currentPage,
        referrerPage: getTopPageEntry()?.referrerPage,
        sessionIdOverride: sessionId,
        skipSessionStartCheck: true,
      });
    }
  }

  return {
    'X-Device-Id': deviceId,
    'X-Session-Id': sessionId,
    ...(currentPage ? { 'X-Track-Page': currentPage } : {}),
  };
}

export function getTrackQueueForTest(): TrackQueue | null {
  return queueInstance;
}

export function resetTrackerForTest(): void {
  detachGlobalListeners();
  if (queueInstance) {
    queueInstance.destroy();
    queueInstance = null;
  }
  pageStack = [];
  lastLeftPage = null;
  configOptions = {};
  trackingEnabled = true;
  initialized = false;
  resetIdentityForTest();
}
