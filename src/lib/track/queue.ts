import type { TrackEvent } from '../../shared/trackEvents';
import type { TrackStorageLike } from './identity';

export const QUEUE_STORAGE_KEY = 'yqhp_track_queue_v1';
export const MAX_QUEUE_SIZE = 500;
export const FLUSH_BATCH_TRIGGER_SIZE = 20;
export const FLUSH_INTERVAL_MS = 5000;
export const MAX_BATCH_SIZE = 50;

export interface TrackTransportRequest {
  url: string;
  events: TrackEvent[];
  keepalive?: boolean;
  headers: Record<string, string>;
}

export interface TrackTransportResponse {
  ok: boolean;
  status: number;
  disabled?: boolean;
}

export type TrackTransport = (req: TrackTransportRequest) => Promise<TrackTransportResponse>;

export type TrackBeaconTransport = (
  url: string,
  body: Blob | string,
  events: TrackEvent[],
) => boolean;

export interface TrackWindowEventsLike {
  addEventListener(type: string, listener: (...args: unknown[]) => void): void;
  removeEventListener(type: string, listener: (...args: unknown[]) => void): void;
}

export interface TrackQueueTimers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface TrackQueueOptions {
  storage?: TrackStorageLike | null;
  transport?: TrackTransport;
  beaconTransport?: TrackBeaconTransport | null;
  now?: () => number;
  isOnline?: () => boolean;
  basePath?: string;
  windowRef?: TrackWindowEventsLike | null;
  onDisabledByServer?: () => void;
  getExtraHeaders?: () => Record<string, string>;
  batchTriggerSize?: number;
  flushIntervalMs?: number;
  maxBatchSize?: number;
  maxQueueSize?: number;
  timers?: TrackQueueTimers;
  enabled?: boolean;
}

export interface FlushOptions {
  beacon?: boolean;
}

export interface FlushResult {
  sent: number;
  remaining: number;
  disabled?: boolean;
  skippedOffline?: boolean;
  failed?: boolean;
}

function getDefaultStorage(): TrackStorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function resolveBasePath(overrideBasePath?: string): string {
  if (typeof overrideBasePath === 'string') {
    return overrideBasePath.replace(/\/$/, '');
  }
  const metaEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as { env?: { BASE_URL?: string } }).env
      : undefined;
  const rawBase = typeof metaEnv?.BASE_URL === 'string' ? metaEnv.BASE_URL : '';
  return rawBase.replace(/\/$/, '');
}

function unrefTimer(handle: unknown): void {
  if (typeof handle === 'object' && handle !== null && 'unref' in handle) {
    const maybeTimer = handle as { unref?: unknown };
    if (typeof maybeTimer.unref === 'function') {
      (maybeTimer.unref as () => void)();
    }
  }
}

function defaultIsOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

async function defaultFetchTransport(req: TrackTransportRequest): Promise<TrackTransportResponse> {
  if (typeof fetch !== 'function') {
    throw new Error('fetch is unavailable');
  }
  const res = await fetch(req.url, {
    method: 'POST',
    headers: req.headers,
    credentials: 'same-origin',
    body: JSON.stringify({ events: req.events }),
    ...(req.keepalive ? { keepalive: true } : {}),
  });

  let disabled = false;
  if (res.status === 403) {
    try {
      const data = (await res.json()) as { disabled?: unknown };
      disabled = data?.disabled === true;
    } catch {
      disabled = false;
    }
  }

  return {
    ok: res.ok,
    status: res.status,
    disabled,
  };
}

function createBeaconBody(events: TrackEvent[]): Blob | string {
  const payload = JSON.stringify({ events });
  if (typeof Blob === 'function') {
    return new Blob([payload], { type: 'text/plain;charset=UTF-8' });
  }
  return payload;
}

function defaultBeaconSender(): TrackBeaconTransport | null {
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    return (url: string, body: Blob | string) => navigator.sendBeacon(url, body);
  }
  return null;
}

export class TrackQueue {
  private readonly storage: TrackStorageLike | null;
  private readonly transport: TrackTransport;
  private readonly customBeaconTransport: TrackBeaconTransport | null | undefined;
  private readonly now: () => number;
  private readonly isOnlineFn: () => boolean;
  private readonly trackUrl: string;
  private readonly windowRef: TrackWindowEventsLike | null;
  private readonly onDisabledByServer?: () => void;
  private readonly getExtraHeaders?: () => Record<string, string>;
  private readonly batchTriggerSize: number;
  private readonly flushIntervalMs: number;
  private readonly maxBatchSize: number;
  private readonly maxQueueSize: number;
  private readonly timers?: TrackQueueTimers;

  private queue: TrackEvent[] = [];
  private enabled: boolean;
  private timerHandle: unknown = null;
  private inFlightFlush: Promise<FlushResult> | null = null;
  private lastFailureAt: number | null = null;
  private destroyed = false;
  private readonly handleOnline = () => {
    this.lastFailureAt = null;
    if (this.enabled && this.queue.length > 0) {
      void this.flush();
    }
  };

  constructor(options: TrackQueueOptions = {}) {
    this.storage = options.storage === null ? null : (options.storage ?? getDefaultStorage());
    this.transport = options.transport ?? defaultFetchTransport;
    this.customBeaconTransport = options.beaconTransport;
    this.now = options.now ?? (() => Date.now());
    this.isOnlineFn = options.isOnline ?? defaultIsOnline;
    const basePath = resolveBasePath(options.basePath);
    this.trackUrl = `${basePath}/api/track`;
    this.windowRef =
      options.windowRef === null
        ? null
        : (options.windowRef ?? (typeof window !== 'undefined' ? window : null));
    this.onDisabledByServer = options.onDisabledByServer;
    this.getExtraHeaders = options.getExtraHeaders;
    this.batchTriggerSize = options.batchTriggerSize ?? FLUSH_BATCH_TRIGGER_SIZE;
    this.flushIntervalMs = options.flushIntervalMs ?? FLUSH_INTERVAL_MS;
    this.maxBatchSize = options.maxBatchSize ?? MAX_BATCH_SIZE;
    this.maxQueueSize = options.maxQueueSize ?? MAX_QUEUE_SIZE;
    this.timers = options.timers;
    this.enabled = options.enabled !== false;

    this.hydrate();
    this.attachListeners();

    if (this.enabled && this.queue.length > 0) {
      if (this.queue.length >= this.batchTriggerSize && this.isOnlineFn()) {
        void this.flush();
      } else {
        this.ensureTimer();
      }
    }
  }

  private attachListeners(): void {
    if (this.windowRef && typeof this.windowRef.addEventListener === 'function') {
      this.windowRef.addEventListener('online', this.handleOnline);
    }
  }

  private detachListeners(): void {
    if (this.windowRef && typeof this.windowRef.removeEventListener === 'function') {
      this.windowRef.removeEventListener('online', this.handleOnline);
    }
  }

  private hydrate(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(QUEUE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return;
      const valid = parsed.filter(
        (item): item is TrackEvent =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as { event?: unknown }).event === 'string' &&
          typeof (item as { device_id?: unknown }).device_id === 'string' &&
          typeof (item as { session_id?: unknown }).session_id === 'string',
      );
      this.queue =
        valid.length > this.maxQueueSize
          ? valid.slice(valid.length - this.maxQueueSize)
          : valid;
      if (valid.length > this.maxQueueSize) {
        this.persist();
      }
    } catch {
      this.queue = [];
    }
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      if (this.queue.length === 0) {
        if (typeof this.storage.removeItem === 'function') {
          this.storage.removeItem(QUEUE_STORAGE_KEY);
        } else {
          this.storage.setItem(QUEUE_STORAGE_KEY, '[]');
        }
      } else {
        this.storage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(this.queue));
      }
    } catch {
      // Ignore storage write errors in private mode / quota limits
    }
  }

  private clearTimer(): void {
    if (this.timerHandle === null) return;
    const clearFn = this.timers?.clearTimeout ?? ((h: unknown) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
    clearFn(this.timerHandle);
    this.timerHandle = null;
  }

  private ensureTimer(): void {
    if (this.destroyed || !this.enabled || this.queue.length === 0) return;
    if (this.timerHandle !== null) return;
    const setFn =
      this.timers?.setTimeout ??
      ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
    const handle = setFn(() => {
      this.timerHandle = null;
      if (!this.destroyed && this.enabled && this.queue.length > 0) {
        void this.flush();
      }
    }, this.flushIntervalMs);
    unrefTimer(handle);
    this.timerHandle = handle;
  }

  private buildHeaders(): Record<string, string> {
    const extra = this.getExtraHeaders ? this.getExtraHeaders() : {};
    return {
      ...extra,
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    };
  }

  private handleServerDisabled(): void {
    this.enabled = false;
    this.queue = [];
    this.lastFailureAt = null;
    this.clearTimer();
    this.persist();
    this.onDisabledByServer?.();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clear();
    } else {
      this.lastFailureAt = null;
    }
  }

  getSize(): number {
    return this.queue.length;
  }

  getSnapshot(): TrackEvent[] {
    return this.queue.slice();
  }

  clear(): void {
    this.queue = [];
    this.lastFailureAt = null;
    this.clearTimer();
    this.persist();
  }

  enqueue(event: TrackEvent): boolean {
    if (this.destroyed || !this.enabled) {
      return false;
    }
    this.queue.push(event);
    if (this.queue.length > this.maxQueueSize) {
      this.queue.splice(0, this.queue.length - this.maxQueueSize);
    }
    this.persist();

    const nowMs = this.now();
    const inBackoff =
      this.lastFailureAt !== null && nowMs - this.lastFailureAt < this.flushIntervalMs;

    if (this.queue.length >= this.batchTriggerSize && this.isOnlineFn() && !inBackoff) {
      this.clearTimer();
      void this.flush();
    } else {
      this.ensureTimer();
    }
    return true;
  }

  private removeSentBatch(batch: TrackEvent[]): void {
    const sentSet = new Set(batch);
    this.queue = this.queue.filter((item) => !sentSet.has(item));
    this.persist();
  }

  private async flushBeacon(): Promise<FlushResult> {
    if (this.destroyed || !this.enabled || this.queue.length === 0) {
      return { sent: 0, remaining: this.queue.length };
    }
    if (!this.isOnlineFn()) {
      this.persist();
      return { sent: 0, remaining: this.queue.length, skippedOffline: true };
    }

    this.clearTimer();
    const snapshot = this.queue.slice();
    const chunks: TrackEvent[][] = [];
    for (let i = 0; i < snapshot.length; i += this.maxBatchSize) {
      chunks.push(snapshot.slice(i, i + this.maxBatchSize));
    }

    const beaconSender =
      this.customBeaconTransport === undefined
        ? defaultBeaconSender()
        : this.customBeaconTransport;

    if (beaconSender) {
      let sent = 0;
      for (const chunk of chunks) {
        let accepted = false;
        try {
          accepted = beaconSender(this.trackUrl, createBeaconBody(chunk), chunk);
        } catch {
          accepted = false;
        }
        if (accepted) {
          this.removeSentBatch(chunk);
          sent += chunk.length;
        } else {
          this.persist();
          if (this.queue.length > 0) {
            this.ensureTimer();
          }
          return { sent, remaining: this.queue.length, failed: true };
        }
      }
      this.lastFailureAt = null;
      return { sent, remaining: this.queue.length };
    }

    // Fallback to fetch(..., { keepalive: true }) when sendBeacon is unavailable
    const headers = this.buildHeaders();
    const results = await Promise.all(
      chunks.map(async (chunk) => {
        try {
          const res = await this.transport({
            url: this.trackUrl,
            events: chunk,
            keepalive: true,
            headers,
          });
          return { chunk, res, error: false };
        } catch {
          return { chunk, res: null, error: true };
        }
      }),
    );

    let sent = 0;
    let failed = false;
    for (const item of results) {
      if (item.res?.status === 403 && item.res.disabled) {
        this.handleServerDisabled();
        return { sent, remaining: 0, disabled: true };
      }
      if (!item.error && item.res && (item.res.ok || item.res.status === 400)) {
        this.removeSentBatch(item.chunk);
        sent += item.res.ok ? item.chunk.length : 0;
      } else {
        failed = true;
      }
    }

    if (failed) {
      this.lastFailureAt = this.now();
      this.persist();
      if (this.queue.length > 0) {
        this.ensureTimer();
      }
      return { sent, remaining: this.queue.length, failed: true };
    }

    this.lastFailureAt = null;
    return { sent, remaining: this.queue.length };
  }

  async flush(options?: FlushOptions): Promise<FlushResult> {
    if (options?.beacon) {
      return this.flushBeacon();
    }

    if (this.inFlightFlush) {
      return this.inFlightFlush;
    }

    if (this.destroyed || !this.enabled || this.queue.length === 0) {
      return { sent: 0, remaining: this.queue.length };
    }
    if (!this.isOnlineFn()) {
      this.persist();
      return { sent: 0, remaining: this.queue.length, skippedOffline: true };
    }

    const run = async (): Promise<FlushResult> => {
      try {
        this.clearTimer();
        let sent = 0;

        while (!this.destroyed && this.enabled && this.queue.length > 0) {
          if (!this.isOnlineFn()) {
            this.persist();
            return { sent, remaining: this.queue.length, skippedOffline: true };
          }

          const batch = this.queue.slice(0, this.maxBatchSize);
          let res: TrackTransportResponse;
          try {
            res = await this.transport({
              url: this.trackUrl,
              events: batch,
              headers: this.buildHeaders(),
            });
          } catch {
            this.lastFailureAt = this.now();
            this.persist();
            this.ensureTimer();
            return { sent, remaining: this.queue.length, failed: true };
          }

          if (!this.enabled || this.destroyed) {
            return { sent, remaining: this.queue.length };
          }

          if (res.status === 403 && res.disabled) {
            this.handleServerDisabled();
            return { sent, remaining: 0, disabled: true };
          }

          if (res.ok) {
            this.removeSentBatch(batch);
            sent += batch.length;
            this.lastFailureAt = null;
            continue;
          }

          if (res.status === 400) {
            // Drop malformed batch that cannot ever pass server validation
            this.removeSentBatch(batch);
            continue;
          }

          // 5xx / 429 / other transient failures: preserve queue and persist
          this.lastFailureAt = this.now();
          this.persist();
          this.ensureTimer();
          return { sent, remaining: this.queue.length, failed: true };
        }

        return { sent, remaining: this.queue.length };
      } finally {
        this.inFlightFlush = null;
      }
    };

    const promise = run();
    this.inFlightFlush = promise;
    return promise;
  }

  destroy(): void {
    this.destroyed = true;
    this.clearTimer();
    this.detachListeners();
    this.queue = [];
  }
}
