import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_STAY_DURATION_MS } from '../../shared/trackAnalytics';
import type { TrackEvent } from '../../shared/trackEvents';
import {
  DEVICE_ID_STORAGE_KEY,
  FLUSH_BATCH_TRIGGER_SIZE,
  FLUSH_INTERVAL_MS,
  MAX_BATCH_SIZE,
  MAX_QUEUE_SIZE,
  QUEUE_STORAGE_KEY,
  SESSION_STORAGE_KEY,
  SESSION_TIMEOUT_MS,
  TRACK_DEBUG_STORAGE_KEY,
  TrackQueue,
  collectTrackEnv,
  ensureSession,
  enterPage,
  flushTrackQueue,
  getOrCreateDeviceId,
  getTrackingHeaders,
  handleTrackClickElement,
  initTracker,
  isTrackingEnabled,
  leavePage,
  peekSessionId,
  resetIdentityForTest,
  resetTrackerForTest,
  setTrackingEnabled,
  touchSessionActivity,
  track,
  usePageView,
  type TrackDocumentLike,
  type TrackElementLike,
  type TrackStorageLike,
  type TrackTransportRequest,
  type TrackTransportResponse,
  type TrackWindowLike,
} from './index';

class MemoryStorage implements TrackStorageLike {
  private readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  has(key: string): boolean {
    return this.store.has(key);
  }
}

class MockEventTarget {
  private readonly listeners = new Map<
    string,
    Array<{ fn: (...args: unknown[]) => void; capture: boolean }>
  >();

  addEventListener(
    type: string,
    fn: (...args: unknown[]) => void,
    options?: boolean | { capture?: boolean },
  ): void {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const list = this.listeners.get(type) ?? [];
    list.push({ fn, capture });
    this.listeners.set(type, list);
  }

  removeEventListener(
    type: string,
    fn: (...args: unknown[]) => void,
    options?: boolean | { capture?: boolean },
  ): void {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((entry) => entry.fn !== fn || entry.capture !== capture),
    );
  }

  dispatch(type: string, event?: unknown): void {
    const list = this.listeners.get(type) ?? [];
    for (const entry of list.slice()) {
      entry.fn(event);
    }
  }

  listenerCount(type: string): number {
    return (this.listeners.get(type) ?? []).length;
  }
}

class MockDocument extends MockEventTarget implements TrackDocumentLike {
  visibilityState = 'visible';
}

class MockWindow extends MockEventTarget implements TrackWindowLike {
  location: { search?: string };
  innerWidth?: number;
  innerHeight?: number;

  constructor(search = '') {
    super();
    this.location = { search };
  }
}

class FakeTimerController {
  private nextId = 1;
  readonly tasks = new Map<
    number,
    { fn: () => void; ms: number; unrefCalled: boolean }
  >();

  readonly timers = {
    setTimeout: (fn: () => void, ms: number) => {
      const id = this.nextId++;
      const entry = { fn, ms, unrefCalled: false };
      this.tasks.set(id, entry);
      return {
        id,
        unref: () => {
          entry.unrefCalled = true;
        },
      };
    },
    clearTimeout: (handle: unknown) => {
      if (handle && typeof handle === 'object' && 'id' in handle) {
        this.tasks.delete((handle as { id: number }).id);
      }
    },
  };

  runAll(): void {
    for (const [id, task] of Array.from(this.tasks.entries())) {
      this.tasks.delete(id);
      task.fn();
    }
  }
}

function createClock(initialMs = 1_765_000_000_000) {
  let current = initialMs;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
      return current;
    },
    set: (ms: number) => {
      current = ms;
      return current;
    },
  };
}

function makeFakeElement(
  attrs: Record<string, string | null>,
  parent: TrackElementLike | null = null,
): TrackElementLike {
  const el: TrackElementLike = {
    getAttribute: (name: string) => (name in attrs ? attrs[name] : null),
    parentElement: parent,
    closest: (selector: string) => {
      if (selector !== '[data-track]') return null;
      let cursor: TrackElementLike | null = el;
      while (cursor) {
        const val = cursor.getAttribute('data-track');
        if (val !== null) return cursor;
        cursor = cursor.parentElement ?? null;
      }
      return null;
    },
  };
  return el;
}

test('collectTrackEnv falls back to 0x0 in SSR and extracts installEnv + viewport when provided', () => {
  const ssrEnv = collectTrackEnv();
  assert.equal(ssrEnv.viewport, '0x0');
  assert.equal(ssrEnv.standalone, false);
  assert.equal(ssrEnv.os, 'desktop');
  assert.equal(ssrEnv.browser, 'other');
  assert.equal(ssrEnv.in_wechat, false);

  const wechatEnv = collectTrackEnv({
    viewport: '390x844',
    installEnv: {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 MicroMessenger/8.0.50',
      isStandalone: true, // WeChat WebView is never considered standalone
    },
  });
  assert.deepEqual(wechatEnv, {
    standalone: false,
    os: 'ios',
    browser: 'wechat',
    in_wechat: true,
    viewport: '390x844',
  });

  const pwaEnv = collectTrackEnv({
    viewport: '412x915',
    installEnv: {
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36',
      isStandalone: true,
    },
  });
  assert.deepEqual(pwaEnv, {
    standalone: true,
    os: 'android',
    browser: 'chrome',
    in_wechat: false,
    viewport: '412x915',
  });
});

test('identity manages device ID persistence, privacy-mode fallback, and 30-min session timeout', () => {
  resetIdentityForTest();
  const storage = new MemoryStorage();

  const devId1 = getOrCreateDeviceId(storage, 1_000_000);
  const devId2 = getOrCreateDeviceId(storage, 2_000_000);
  assert.match(devId1, /^dev_[a-z0-9]+_[a-z0-9]+$/);
  assert.equal(devId1, devId2);
  assert.equal(storage.getItem(DEVICE_ID_STORAGE_KEY), devId1);

  // Privacy mode storage throwing on setItem/getItem degrades cleanly to memory cache
  const throwingStorage: TrackStorageLike = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  const privDev1 = getOrCreateDeviceId(throwingStorage, 1_000_000);
  const privDev2 = getOrCreateDeviceId(throwingStorage, 2_000_000);
  assert.equal(privDev1, privDev2);
  assert.match(privDev1, /^dev_/);

  // Session creation, refresh, peek, touch, and 30-min expiry
  assert.equal(peekSessionId(storage), null);
  const s1 = ensureSession(1_000_000, storage);
  assert.equal(s1.isNewSession, true);
  assert.match(s1.sessionId, /^sess_/);
  assert.equal(peekSessionId(storage), s1.sessionId);

  // Within 30 minutes (inclusive boundary)
  const s1Refresh = ensureSession(1_000_000 + SESSION_TIMEOUT_MS, storage);
  assert.equal(s1Refresh.isNewSession, false);
  assert.equal(s1Refresh.sessionId, s1.sessionId);

  // Touch activity extends the 30-minute window
  const touched = touchSessionActivity(1_000_000 + SESSION_TIMEOUT_MS + 10_000, storage);
  assert.equal(touched, s1.sessionId);
  const storedRaw = JSON.parse(storage.getItem(SESSION_STORAGE_KEY)!);
  assert.equal(storedRaw.lastActivityAt, 1_000_000 + SESSION_TIMEOUT_MS + 10_000);

  // Strictly > 30 minutes after last activity creates a new session
  const expiredAt = 1_000_000 + SESSION_TIMEOUT_MS + 10_000 + SESSION_TIMEOUT_MS + 1;
  assert.equal(peekSessionId(storage, expiredAt), null);
  assert.equal(touchSessionActivity(expiredAt, storage), null);
  const s2 = ensureSession(expiredAt, storage);
  assert.equal(s2.isNewSession, true);
  assert.notEqual(s2.sessionId, s1.sessionId);
});

test('30-minute inactivity timeout generates new session_id and emits session_start on track and visibility restore', async () => {
  resetTrackerForTest();
  const storage = new MemoryStorage();
  const doc = new MockDocument();
  const win = new MockWindow();
  const clock = createClock(10_000_000);
  const sentBatches: TrackEvent[][] = [];

  initTracker({
    storage,
    documentRef: doc,
    windowRef: win,
    now: clock.now,
    transport: async (req) => {
      sentBatches.push(req.events);
      return { ok: true, status: 200 };
    },
  });

  assert.equal(track('rating_star_submit', { stars: 5 }), true);
  await flushTrackQueue();

  assert.equal(sentBatches.length, 1);
  assert.equal(sentBatches[0].length, 2);
  assert.equal(sentBatches[0][0].event, 'session_start');
  assert.equal(sentBatches[0][1].event, 'rating_star_submit');
  const firstSessionId = sentBatches[0][0].session_id;
  assert.equal(sentBatches[0][1].session_id, firstSessionId);

  // Advance 31 minutes -> track() triggers new session_start first
  clock.advance(SESSION_TIMEOUT_MS + 60_000);
  assert.equal(track('room_create'), true);
  await flushTrackQueue();

  assert.equal(sentBatches.length, 2);
  assert.equal(sentBatches[1].length, 2);
  assert.equal(sentBatches[1][0].event, 'session_start');
  assert.equal(sentBatches[1][1].event, 'room_create');
  const secondSessionId = sentBatches[1][0].session_id;
  assert.notEqual(secondSessionId, firstSessionId);
  assert.equal(sentBatches[1][1].session_id, secondSessionId);

  // Hide document, advance 31 minutes, restore visible -> emits session_start
  doc.visibilityState = 'hidden';
  doc.dispatch('visibilitychange');
  clock.advance(SESSION_TIMEOUT_MS + 1_000);
  doc.visibilityState = 'visible';
  doc.dispatch('visibilitychange');
  await flushTrackQueue();

  assert.equal(sentBatches.length, 3);
  assert.equal(sentBatches[2].length, 1);
  assert.equal(sentBatches[2][0].event, 'session_start');
  assert.notEqual(sentBatches[2][0].session_id, secondSessionId);

  resetTrackerForTest();
});

test('page stack tracks tab switches, nested sheets pause/resume, visibility pause, 30-min cap, and pagehide beacon', async () => {
  resetTrackerForTest();
  const storage = new MemoryStorage();
  const doc = new MockDocument();
  const win = new MockWindow();
  const clock = createClock(50_000_000);
  const sentEvents: TrackEvent[] = [];
  const beaconPayloads: Array<{ url: string; events: TrackEvent[]; isBlob: boolean }> = [];

  initTracker({
    storage,
    documentRef: doc,
    windowRef: win,
    now: clock.now,
    transport: async (req) => {
      sentEvents.push(...req.events);
      return { ok: true, status: 200 };
    },
    beaconTransport: (url, body, events) => {
      beaconPayloads.push({
        url,
        events,
        isBlob: typeof Blob === 'function' ? body instanceof Blob : typeof body === 'string',
      });
      return true;
    },
  });

  // 1. Enter tab_ratings at t = 0, stay 10s
  enterPage('tab_ratings', 'tab');
  clock.advance(10_000);

  // 2. Open sheet_player_detail at t = 10s (pauses tab_ratings), stay 5s
  enterPage('sheet_player_detail', 'sheet', { player_id: 'p1' });
  clock.advance(5_000);

  // 3. Open sheet_player_poster at t = 15s (pauses sheet_player_detail), stay 3s
  enterPage('sheet_player_poster', 'sheet');
  clock.advance(3_000);

  // 4. Close sheet_player_poster -> reports 3s, resumes sheet_player_detail
  leavePage('sheet_player_poster');
  clock.advance(4_000);

  // 5. Hide tab for 20 minutes -> pauses sheet_player_detail & beacon flushes
  doc.visibilityState = 'hidden';
  doc.dispatch('visibilitychange');
  assert.equal(beaconPayloads.length, 1);
  assert.equal(beaconPayloads[0].isBlob, true);

  clock.advance(20 * 60 * 1000); // hidden duration must NOT count
  doc.visibilityState = 'visible';
  doc.dispatch('visibilitychange');

  // Active for 2s more, then close sheet_player_detail -> 5s + 4s + 2s = 11s
  clock.advance(2_000);
  leavePage('sheet_player_detail');

  // 6. Back on tab_ratings for 6s more -> 10s + 6s = 16s; switch to tab_rooms
  clock.advance(6_000);
  enterPage('tab_rooms', 'tab');

  // 7. Stay on tab_rooms for 45 minutes -> pagehide caps duration at MAX_STAY_DURATION_MS (30m)
  clock.advance(45 * 60 * 1000);
  win.dispatch('pagehide');

  await flushTrackQueue();
  const allEvents = [...beaconPayloads.flatMap((b) => b.events), ...sentEvents];

  const leaves = allEvents.filter((e) => e.event === 'page_leave');
  const views = allEvents.filter((e) => e.event === 'page_view');

  assert.equal(views.length, 4);
  assert.equal(views[0].page, 'tab_ratings');
  assert.equal(views[0].referrer_page, undefined);
  assert.equal(views[1].page, 'sheet_player_detail');
  assert.equal(views[1].referrer_page, 'tab_ratings');
  assert.equal(views[2].page, 'sheet_player_poster');
  assert.equal(views[2].referrer_page, 'sheet_player_detail');
  assert.equal(views[3].page, 'tab_rooms');
  assert.equal(views[3].referrer_page, 'tab_ratings');

  assert.equal(leaves.length, 4);
  assert.deepEqual(
    leaves.map((e) => ({
      page: e.page,
      duration_ms: e.props?.duration_ms,
      page_type: e.props?.page_type,
    })),
    [
      { page: 'sheet_player_poster', duration_ms: 3_000, page_type: 'sheet' },
      { page: 'sheet_player_detail', duration_ms: 11_000, page_type: 'sheet' },
      { page: 'tab_ratings', duration_ms: 16_000, page_type: 'tab' },
      { page: 'tab_rooms', duration_ms: MAX_STAY_DURATION_MS, page_type: 'tab' },
    ],
  );

  // Calling leavePage after pagehide must not double-count the settled duration
  const countBefore = allEvents.length;
  leavePage('tab_rooms');
  await flushTrackQueue();
  const totalAfter =
    beaconPayloads.flatMap((b) => b.events).length + sentEvents.length;
  assert.equal(totalAfter, countBefore);

  resetTrackerForTest();
});

test('batch queue triggers immediately at 20, flushes at 5s timer with unref, splits by 50, and evicts FIFO at 500 offline', async () => {
  resetTrackerForTest();
  const storage = new MemoryStorage();
  const win = new MockWindow();
  const timerCtrl = new FakeTimerController();
  const requests: TrackTransportRequest[] = [];
  let online = true;
  let serverStatus = 200;

  initTracker({
    storage,
    windowRef: win,
    isOnline: () => online,
    timers: timerCtrl.timers,
    transport: async (req) => {
      requests.push(req);
      return { ok: serverStatus >= 200 && serverStatus < 300, status: serverStatus };
    },
  });

  // 1. Under 20 -> schedules 5000ms timer with .unref()
  track('rating_star_submit', { idx: 1 });
  assert.equal(requests.length, 0);
  assert.equal(timerCtrl.tasks.size, 1);
  const [scheduled] = Array.from(timerCtrl.tasks.values());
  assert.equal(scheduled.ms, FLUSH_INTERVAL_MS);
  assert.equal(scheduled.unrefCalled, true);

  timerCtrl.runAll();
  await Promise.resolve();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers['X-Requested-With'], 'XMLHttpRequest');
  assert.equal(requests[0].events.length, 2); // session_start + rating_star_submit

  // 2. Reaching 20 items triggers immediate flush
  requests.length = 0;
  for (let i = 0; i < FLUSH_BATCH_TRIGGER_SIZE; i += 1) {
    track('rating_comment_like', { i });
  }
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].events.length, FLUSH_BATCH_TRIGGER_SIZE);

  // 3. Offline caching caps at 500 FIFO and recovers on window online event in batches of <= 50
  requests.length = 0;
  online = false;
  for (let i = 0; i < 520; i += 1) {
    track('player_search', { seq: i });
  }
  const persisted = JSON.parse(storage.getItem(QUEUE_STORAGE_KEY)!) as TrackEvent[];
  assert.equal(persisted.length, MAX_QUEUE_SIZE);
  assert.equal(persisted[0].props?.seq, 20);
  assert.equal(persisted[499].props?.seq, 519);
  assert.equal(requests.length, 0);

  // Restore online -> window online event flushes 500 events in 10 batches of 50
  online = true;
  win.dispatch('online');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(requests.length, 10);
  assert.ok(requests.every((r) => r.events.length <= MAX_BATCH_SIZE));
  assert.equal(storage.getItem(QUEUE_STORAGE_KEY), null);

  // 4. 5xx keeps items in queue & localStorage
  requests.length = 0;
  serverStatus = 502;
  track('room_join');
  const failRes = await flushTrackQueue();
  assert.equal(failRes.failed, true);
  assert.equal(failRes.remaining, 1);
  assert.equal((JSON.parse(storage.getItem(QUEUE_STORAGE_KEY)!) as TrackEvent[]).length, 1);

  resetTrackerForTest();
});

test('queue handles 403 disabled:true, fetch keepalive fallback, and setTrackingEnabled(false)', async () => {
  resetTrackerForTest();
  const storage = new MemoryStorage();
  const requests: TrackTransportRequest[] = [];

  // Fallback to fetch keepalive when beaconTransport is null (no sendBeacon)
  initTracker({
    storage,
    beaconTransport: null,
    transport: async (req) => {
      requests.push(req);
      return { ok: true, status: 200 };
    },
  });

  track('ai_chat_open');
  const beaconRes = await flushTrackQueue({ beacon: true });
  assert.equal(beaconRes.sent, 2);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].keepalive, true);

  // Server 403 disabled: true automatically disables tracker and clears queue
  resetTrackerForTest();
  const storage2 = new MemoryStorage();
  initTracker({
    storage: storage2,
    transport: async () => ({ ok: false, status: 403, disabled: true }),
  });

  track('ai_message_send');
  const disabledRes = await flushTrackQueue();
  assert.equal(disabledRes.disabled, true);
  assert.equal(isTrackingEnabled(), false);
  assert.equal(storage2.getItem(QUEUE_STORAGE_KEY), null);
  assert.equal(track('room_create'), false);

  // Re-enable, queue items, then setTrackingEnabled(false) clears queue and stops tracking
  setTrackingEnabled(true);
  assert.equal(isTrackingEnabled(), true);
  assert.equal(track('room_create'), true);
  assert.ok(storage2.getItem(QUEUE_STORAGE_KEY) !== null);

  setTrackingEnabled(false);
  assert.equal(isTrackingEnabled(), false);
  assert.equal(storage2.getItem(QUEUE_STORAGE_KEY), null);
  assert.equal(track('room_join'), false);

  resetTrackerForTest();
});

test('declarative click delegation extracts data-track and data-track-props, ignores unregistered events, and initTracker is idempotent', async () => {
  resetTrackerForTest();
  const storage = new MemoryStorage();
  const doc = new MockDocument();
  const win = new MockWindow();
  const sent: TrackEvent[] = [];

  initTracker({
    storage,
    documentRef: doc,
    windowRef: win,
    transport: async (req) => {
      sent.push(...req.events);
      return { ok: true, status: 200 };
    },
  });
  // Idempotent second call
  initTracker({
    storage,
    documentRef: doc,
    windowRef: win,
  });
  assert.equal(doc.listenerCount('click'), 1);

  const validBtn = makeFakeElement({
    'data-track': 'click_player_card',
    'data-track-props': '{"player_id":"p1","rank":3,"featured":true}',
  });
  const nestedSpan = makeFakeElement({}, validBtn);
  doc.dispatch('click', { target: nestedSpan });

  // Invalid JSON props safely ignored while registered event still tracks
  const badPropsBtn = makeFakeElement({
    'data-track': 'click_header_ai',
    'data-track-props': '{not-valid-json',
  });
  assert.equal(handleTrackClickElement(badPropsBtn), true);

  // Unregistered event is ignored
  const unregisteredBtn = makeFakeElement({
    'data-track': 'unregistered_custom_click',
  });
  assert.equal(handleTrackClickElement(unregisteredBtn), false);

  await flushTrackQueue();
  const clickEvents = sent.filter((e) => e.event !== 'session_start');
  assert.equal(clickEvents.length, 2);
  assert.equal(clickEvents[0].event, 'click_player_card');
  assert.deepEqual(clickEvents[0].props, { player_id: 'p1', rank: 3, featured: true });
  assert.equal(clickEvents[1].event, 'click_header_ai');
  assert.equal(clickEvents[1].props, undefined);

  resetTrackerForTest();
});

test('getTrackingHeaders returns X-Device-Id, X-Session-Id, and optional X-Track-Page; debug mode logs when enabled', () => {
  resetTrackerForTest();
  const storage = new MemoryStorage();
  storage.setItem(TRACK_DEBUG_STORAGE_KEY, '1');
  const win = new MockWindow('?track_debug=1');
  const logs: unknown[][] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => {
    logs.push(args);
  };

  try {
    initTracker({ storage, windowRef: win });

    const headersWithoutPage = getTrackingHeaders();
    assert.match(headersWithoutPage['X-Device-Id'], /^dev_/);
    assert.match(headersWithoutPage['X-Session-Id'], /^sess_/);
    assert.equal('X-Track-Page' in headersWithoutPage, false);

    enterPage('tab_leaderboard', 'tab');
    const headersWithPage = getTrackingHeaders();
    assert.equal(headersWithPage['X-Device-Id'], headersWithoutPage['X-Device-Id']);
    assert.equal(headersWithPage['X-Session-Id'], headersWithoutPage['X-Session-Id']);
    assert.equal(headersWithPage['X-Track-Page'], 'tab_leaderboard');

    assert.ok(logs.some((args) => typeof args[0] === 'string' && args[0].startsWith('[track]')));

    setTrackingEnabled(false);
    assert.deepEqual(getTrackingHeaders(), {});
  } finally {
    console.log = origLog;
    resetTrackerForTest();
  }

  // Verify hook and TrackQueue exports are intact
  assert.equal(typeof usePageView, 'function');
  assert.equal(typeof TrackQueue, 'function');
});

test('covers edge cases: basePath, multi-batch beacon >50, offline reload hydration, rejected transport, unregistered track, and partial window', async () => {
  // 1. Partial global window (innerWidth/innerHeight without navigator) does not throw
  const origWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { innerWidth: 375.4, innerHeight: 667.8 };
  try {
    const partialEnv = collectTrackEnv();
    assert.equal(partialEnv.viewport, '375x668');
    assert.equal(partialEnv.standalone, false);
  } finally {
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = origWindow;
    }
  }

  // 2. Unregistered event in track() returns false and creates no session/event
  resetTrackerForTest();
  const storage = new MemoryStorage();
  const requests: TrackTransportRequest[] = [];
  initTracker({
    storage,
    basePath: '/yqhp/',
    transport: async (req) => {
      requests.push(req);
      return { ok: true, status: 200 };
    },
  });
  assert.equal(track('not_a_real_event'), false);
  assert.equal(peekSessionId(storage), null);
  assert.equal(storage.getItem(QUEUE_STORAGE_KEY), null);

  // 3. Rejected transport preserves queue in localStorage, and reload hydrates & splits >50 via sendBeacon
  resetTrackerForTest();
  const reloadStorage = new MemoryStorage();
  initTracker({
    storage: reloadStorage,
    basePath: '/yqhp/',
    transport: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  for (let i = 0; i < 65; i += 1) {
    track('leaderboard_dimension_switch', { dim: i });
  }
  const failFlush = await flushTrackQueue();
  assert.equal(failFlush.failed, true);
  // 1 session_start + 65 events = 66 persisted events
  const persistedCount = (JSON.parse(reloadStorage.getItem(QUEUE_STORAGE_KEY)!) as TrackEvent[])
    .length;
  assert.equal(persistedCount, 66);

  // Simulate page reload with same storage and sendBeacon mock
  resetTrackerForTest();
  const beaconCalls: Array<{ url: string; type: string; count: number }> = [];
  initTracker({
    storage: reloadStorage,
    basePath: '/yqhp/',
    isOnline: () => true,
    beaconTransport: (url, body, events) => {
      const mimeType = typeof Blob === 'function' && body instanceof Blob ? body.type : 'text/plain';
      beaconCalls.push({ url, type: mimeType, count: events.length });
      return true;
    },
  });
  const beaconFlush = await flushTrackQueue({ beacon: true });
  assert.equal(beaconFlush.sent, 66);
  assert.equal(beaconFlush.remaining, 0);
  assert.equal(beaconCalls.length, 2);
  assert.equal(beaconCalls[0].url, '/yqhp/api/track');
  assert.equal(beaconCalls[0].count, 50);
  assert.match(beaconCalls[0].type, /text\/plain/i);
  assert.equal(beaconCalls[1].url, '/yqhp/api/track');
  assert.equal(beaconCalls[1].count, 16);
  assert.equal(reloadStorage.getItem(QUEUE_STORAGE_KEY), null);
  assert.equal(requests.length, 0);

  resetTrackerForTest();
});

test('enterPage ignores admin_* pages and admin pageType without emitting page_view or page_leave', async () => {
  resetTrackerForTest();
  const storage = new MemoryStorage();
  const doc = new MockDocument();
  const win = new MockWindow();
  const clock = createClock(1_765_000_000_000);
  const sentEvents: TrackEvent[] = [];

  initTracker({
    storage,
    documentRef: doc,
    windowRef: win,
    now: clock.now,
    transport: async (req) => {
      sentEvents.push(...req.events);
      return { ok: true, status: 200 };
    },
  });

  enterPage('tab_profile', 'tab');
  clock.advance(5_000);

  // Admin pages must not emit page_view / page_leave or alter referrer stack
  enterPage('admin_home', 'admin');
  enterPage('admin_analytics_overview');
  clock.advance(10_000);
  leavePage('admin_analytics_overview');
  leavePage('admin_home');

  enterPage('tab_ratings', 'tab');
  await flushTrackQueue();

  const views = sentEvents.filter((e) => e.event === 'page_view');
  assert.deepEqual(
    views.map((v) => ({ page: v.page, referrer: v.referrer_page })),
    [
      { page: 'tab_profile', referrer: undefined },
      { page: 'tab_ratings', referrer: 'tab_profile' },
    ],
  );
  assert.equal(
    sentEvents.some((e) => typeof e.page === 'string' && e.page.startsWith('admin_')),
    false,
  );

  resetTrackerForTest();
});

test('base tab entering after child sheet_invite_link inserts paused at stack bottom without 0ms page_leave', async () => {
  resetTrackerForTest();
  const storage = new MemoryStorage();
  const doc = new MockDocument();
  const win = new MockWindow();
  const clock = createClock(60_000_000);
  const sentEvents: TrackEvent[] = [];

  initTracker({
    storage,
    documentRef: doc,
    windowRef: win,
    now: clock.now,
    transport: async (req) => {
      sentEvents.push(...req.events);
      return { ok: true, status: 200 };
    },
  });

  // Simulate React initial render on ?room=xxx: child InviteLinkDialog effect fires before parent App tab effect
  enterPage('sheet_invite_link', 'sheet');
  enterPage('tab_rooms', 'tab');

  // Active page must remain sheet_invite_link and NO 0ms page_leave should be emitted
  assert.equal(getTrackingHeaders()['X-Track-Page'], 'sheet_invite_link');

  await flushTrackQueue();
  assert.equal(
    sentEvents.filter((e) => e.event === 'page_leave').length,
    0,
    'must not emit 0ms page_leave for sheet_invite_link when base tab enters after it',
  );

  // Events fired while sheet is open attach sheet page and backfilled tab_rooms referrer
  clock.advance(4_000);
  assert.equal(track('room_join', { room_id: 'r1' }), true);

  // Stay 8s more (total 12s) then close sheet_invite_link -> resumes tab_rooms below
  clock.advance(8_000);
  leavePage('sheet_invite_link');
  assert.equal(getTrackingHeaders()['X-Track-Page'], 'tab_rooms');

  // Stay on resumed tab_rooms for 7s, then switch to tab_ratings
  clock.advance(7_000);
  enterPage('tab_ratings', 'tab');

  await flushTrackQueue();

  const views = sentEvents.filter((e) => e.event === 'page_view');
  assert.deepEqual(
    views.map((v) => ({
      page: v.page,
      referrer: v.referrer_page,
      pageType: v.props?.page_type,
    })),
    [
      { page: 'sheet_invite_link', referrer: undefined, pageType: 'sheet' },
      { page: 'tab_rooms', referrer: undefined, pageType: 'tab' },
      { page: 'tab_ratings', referrer: 'tab_rooms', pageType: 'tab' },
    ],
  );

  const joinEvt = sentEvents.find((e) => e.event === 'room_join');
  assert.ok(joinEvt);
  assert.equal(joinEvt.page, 'sheet_invite_link');
  assert.equal(joinEvt.referrer_page, 'tab_rooms');

  const leaves = sentEvents.filter((e) => e.event === 'page_leave');
  assert.deepEqual(
    leaves.map((l) => ({
      page: l.page,
      referrer: l.referrer_page,
      duration_ms: l.props?.duration_ms,
      page_type: l.props?.page_type,
    })),
    [
      {
        page: 'sheet_invite_link',
        referrer: 'tab_rooms',
        duration_ms: 12_000,
        page_type: 'sheet',
      },
      {
        page: 'tab_rooms',
        referrer: undefined,
        duration_ms: 7_000,
        page_type: 'tab',
      },
    ],
  );

  resetTrackerForTest();
});

test('nested sheets mounted before base tab preserve dwell chain and later tab switches still close sheets', async () => {
  resetTrackerForTest();
  const storage = new MemoryStorage();
  const doc = new MockDocument();
  const win = new MockWindow();
  const clock = createClock(70_000_000);
  const sentEvents: TrackEvent[] = [];

  initTracker({
    storage,
    documentRef: doc,
    windowRef: win,
    now: clock.now,
    transport: async (req) => {
      sentEvents.push(...req.events);
      return { ok: true, status: 200 };
    },
  });

  // Two sheets enter before base tab mounts
  enterPage('sheet_invite_link', 'sheet');
  clock.advance(2_000);
  enterPage('sheet_auth', 'sheet');
  enterPage('tab_rooms', 'tab');

  // Hide document for 10s -> must NOT count toward sheet_auth
  clock.advance(3_000);
  doc.visibilityState = 'hidden';
  doc.dispatch('visibilitychange');
  clock.advance(10_000);
  doc.visibilityState = 'visible';
  doc.dispatch('visibilitychange');

  // Close sheet_auth after 1s more (3s + 1s = 4s) -> resumes sheet_invite_link
  clock.advance(1_000);
  leavePage('sheet_auth');

  // Stay 5s on sheet_invite_link (2s + 5s = 7s), then switch base tab directly to tab_ratings
  // Because base tab_rooms already exists in stack, switching to tab_ratings closes both sheet and old tab
  clock.advance(5_000);
  enterPage('tab_ratings', 'tab');

  await flushTrackQueue();

  const leaves = sentEvents.filter((e) => e.event === 'page_leave');
  assert.deepEqual(
    leaves.map((l) => ({
      page: l.page,
      referrer: l.referrer_page,
      duration_ms: l.props?.duration_ms,
    })),
    [
      { page: 'sheet_auth', referrer: 'sheet_invite_link', duration_ms: 4_000 },
      { page: 'sheet_invite_link', referrer: 'tab_rooms', duration_ms: 7_000 },
      { page: 'tab_rooms', referrer: undefined, duration_ms: 0 },
    ],
  );

  resetTrackerForTest();
});
