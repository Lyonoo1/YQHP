import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ANALYTICS_DEVICE_RATE_LIMIT_PER_MINUTE,
  ANALYTICS_RATE_WINDOW_MS,
  ANALYTICS_RETENTION_DAYS,
  AnalyticsStore,
  MAX_ANALYTICS_BATCH_SIZE,
} from './analyticsStore';
import { addDaysToDateKey, getShanghaiDateKey } from '../src/shared/trackAnalytics';
import type { PublicPlayer, TrackEnv, TrackEvent } from '../src/shared/types';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-analytics-test-'));
}

const DEFAULT_ENV: TrackEnv = {
  standalone: false,
  os: 'ios',
  browser: 'safari',
  in_wechat: false,
  viewport: '390x844',
};

const samplePlayer: PublicPlayer = {
  id: 'player_yy01',
  account: 'YY01',
  nickname: '假多夫',
  jerseyNumber: '01',
  role: 'player',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const sampleSpectator: PublicPlayer = {
  id: 'spec_01',
  account: 'SPEC01',
  nickname: '吃瓜群众',
  jerseyNumber: '00',
  role: 'spectator',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const sampleAdmin: PublicPlayer = {
  id: 'admin_yy02',
  account: 'YY02',
  nickname: '强哥',
  jerseyNumber: '02',
  role: 'admin',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const sampleSuperAdmin: PublicPlayer = {
  id: 'system_super_admin',
  account: 'YADMIN',
  nickname: '超级管理员',
  jerseyNumber: '00',
  role: 'super_admin',
  hiddenFromRoster: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

function makeRawClientEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    event: 'page_view',
    device_id: 'dev_client_0001',
    session_id: 'sess_client_0001',
    page: 'tab_ratings',
    env: DEFAULT_ENV,
    ...overrides,
  };
}

test('AnalyticsStore validates batch size, drops unregistered/oversized/invalid events, sanitizes props, and enforces server fields', () => {
  const dir = createTempDir();
  try {
    const fixedNow = Date.parse('2026-12-10T04:00:00.000Z'); // 2026-12-10 12:00 CST
    const store = new AnalyticsStore({ dataDir: dir, nowFn: () => fixedNow });

    assert.equal(store.isTrackingEnabled(), true);
    assert.deepEqual(store.getConfig(), {
      trackingEnabled: true,
      updatedAt: null,
      retentionDays: ANALYTICS_RETENTION_DAYS,
    });

    // Reject non-array
    const nonArrayRes = store.ingestClientBatch({ bad: true }, { user: samplePlayer }, fixedNow);
    assert.equal(nonArrayRes.ok, false);
    if (!nonArrayRes.ok) assert.equal(nonArrayRes.status, 400);

    // Reject > 50 events
    const overLimit = Array.from({ length: MAX_ANALYTICS_BATCH_SIZE + 1 }, () =>
      makeRawClientEvent(),
    );
    const tooManyRes = store.ingestClientBatch(overLimit, { user: samplePlayer }, fixedNow);
    assert.equal(tooManyRes.ok, false);
    if (!tooManyRes.ok) {
      assert.equal(tooManyRes.status, 400);
      assert.equal(tooManyRes.error, '单批最多上报 50 条事件');
    }

    // Build 25 props keys to test max-20 truncation & invalid value filtering
    const bloatedProps: Record<string, unknown> = {
      invalidObj: { nested: true },
      invalidArr: [1, 2, 3],
      invalidNull: null,
      invalidNan: Number.NaN,
      longStr: 'A'.repeat(200),
    };
    for (let i = 1; i <= 25; i += 1) {
      bloatedProps[`k_${i}`] = i;
    }

    // Oversized event (> 2048 UTF-8 bytes) with 20 keys of 120 Chinese chars each
    const oversizedProps: Record<string, string> = {};
    for (let i = 1; i <= 20; i += 1) {
      oversizedProps[`big_${i}`] = '球'.repeat(120);
    }

    const mixedBatch = [
      // Unregistered / prototype pollution attempt -> dropped
      makeRawClientEvent({ event: 'unregistered_evt' }),
      makeRawClientEvent({ event: 'toString' }),
      // Invalid device_id / session_id -> dropped
      makeRawClientEvent({ device_id: 'ab' }),
      makeRawClientEvent({ device_id: 'bad id with space' }),
      makeRawClientEvent({ session_id: 'x'.repeat(129) }),
      // > 2KB serialized UTF-8 -> dropped
      makeRawClientEvent({ props: oversizedProps }),
      // Valid event attempting to spoof ts, source, user_id, role
      makeRawClientEvent({
        event: 'rating_star_submit',
        ts: 123456789,
        source: 'server',
        user_id: 'spoofed_super_admin',
        role: 'super_admin',
        page: `  ${'p'.repeat(150)}  `,
        referrer_page: 'r'.repeat(130),
        props: bloatedProps,
        env: {
          standalone: 'truthy' as unknown as boolean,
          os: 'ios',
          browser: 'safari',
          in_wechat: 0 as unknown as boolean,
          viewport: '390x844',
        },
      }),
    ];

    const res = store.ingestClientBatch(mixedBatch, { user: samplePlayer }, fixedNow);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.accepted, 1);
    assert.equal(res.dropped, 6);
    assert.equal(res.rateLimited, 0);

    // Inspect persisted SQLite track_events row
    const anaDb = new DatabaseSync(path.join(dir, 'analytics.db'), { readOnly: true });
    let saved: TrackEvent;
    let firstSeenDate: string | undefined;
    try {
      const rows = anaDb
        .prepare('SELECT * FROM track_events WHERE date_key = ? ORDER BY id ASC')
        .all('2026-12-10') as Array<{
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
      }>;
      assert.equal(rows.length, 1);
      const r = rows[0];
      saved = {
        event: r.event,
        ts: Number(r.ts),
        device_id: r.device_id,
        ...(r.user_id ? { user_id: r.user_id } : {}),
        role: r.role as TrackEvent['role'],
        session_id: r.session_id,
        ...(r.page ? { page: r.page } : {}),
        ...(r.referrer_page ? { referrer_page: r.referrer_page } : {}),
        ...(r.props_json ? { props: JSON.parse(r.props_json) } : {}),
        env: JSON.parse(r.env_json),
        source: r.source === 'server' ? 'server' : 'client',
      };
      const fsRow = anaDb
        .prepare('SELECT first_date_key FROM device_first_seen WHERE device_id = ?')
        .get('dev_client_0001') as { first_date_key?: string } | undefined;
      firstSeenDate = fsRow?.first_date_key;
    } finally {
      anaDb.close();
    }

    assert.equal(saved.event, 'rating_star_submit');
    assert.equal(saved.ts, fixedNow);
    assert.equal(saved.source, 'client');
    assert.equal(saved.user_id, samplePlayer.id);
    assert.equal(saved.role, 'player');
    assert.equal(saved.page?.length, 100);
    assert.equal(saved.referrer_page?.length, 100);
    assert.ok(saved.props);
    assert.equal(Object.keys(saved.props!).length, 20);
    assert.equal((saved.props!.longStr as string).length, 120);
    assert.equal('invalidObj' in saved.props!, false);
    assert.equal('invalidNan' in saved.props!, false);
    assert.equal(saved.env.standalone, true);
    assert.equal(saved.env.in_wechat, false);

    // Verify device_first_seen table recorded earliest date
    assert.equal(firstSeenDate, '2026-12-10');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AnalyticsStore enforces 300/min per-device sliding window rate limit and returns 429 when all valid events are rate-limited', () => {
  const dir = createTempDir();
  try {
    const t0 = Date.parse('2026-12-10T04:00:00.000Z');
    const store = new AnalyticsStore({ dataDir: dir, nowFn: () => t0 });

    // Send 6 batches of 50 = 300 events for dev_rate_1
    for (let b = 0; b < 6; b += 1) {
      const batch = Array.from({ length: 50 }, () =>
        makeRawClientEvent({ device_id: 'dev_rate_1', session_id: 'sess_rate_1' }),
      );
      const res = store.ingestClientBatch(batch, { user: null }, t0 + b * 100);
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal(res.accepted, 50);
        assert.equal(res.rateLimited, 0);
      }
    }

    // 301st event within 60s window triggers 429
    const blockedRes = store.ingestClientBatch(
      [makeRawClientEvent({ device_id: 'dev_rate_1', session_id: 'sess_rate_1' })],
      { user: null },
      t0 + 10_000,
    );
    assert.equal(blockedRes.ok, false);
    if (!blockedRes.ok) {
      assert.equal(blockedRes.status, 429);
      assert.equal(blockedRes.error, '埋点上报频率过高');
      assert.equal(blockedRes.rateLimited, 1);
    }

    // Separate device is unaffected
    const otherDeviceRes = store.ingestClientBatch(
      [makeRawClientEvent({ device_id: 'dev_rate_2', session_id: 'sess_rate_2' })],
      { user: null },
      t0 + 10_000,
    );
    assert.equal(otherDeviceRes.ok, true);
    if (otherDeviceRes.ok) {
      assert.equal(otherDeviceRes.accepted, 1);
    }

    // Partial batch near limit for dev_rate_3 (280 + 50 => 20 accepted, 30 rateLimited)
    for (let b = 0; b < 5; b += 1) {
      store.ingestClientBatch(
        Array.from({ length: 50 }, () =>
          makeRawClientEvent({ device_id: 'dev_rate_3', session_id: 'sess_rate_3' }),
        ),
        { user: null },
        t0,
      );
    }
    store.ingestClientBatch(
      Array.from({ length: 30 }, () =>
        makeRawClientEvent({ device_id: 'dev_rate_3', session_id: 'sess_rate_3' }),
      ),
      { user: null },
      t0,
    );
    const partialRes = store.ingestClientBatch(
      Array.from({ length: 50 }, () =>
        makeRawClientEvent({ device_id: 'dev_rate_3', session_id: 'sess_rate_3' }),
      ),
      { user: null },
      t0 + 1000,
    );
    assert.equal(partialRes.ok, true);
    if (partialRes.ok) {
      assert.equal(partialRes.accepted, 20);
      assert.equal(partialRes.rateLimited, 30);
    }

    // After sliding window expires (t0 + 60_001), dev_rate_1 can report again
    assert.equal(ANALYTICS_DEVICE_RATE_LIMIT_PER_MINUTE, 300);
    const recoveredRes = store.ingestClientBatch(
      [makeRawClientEvent({ device_id: 'dev_rate_1', session_id: 'sess_rate_1' })],
      { user: null },
      t0 + ANALYTICS_RATE_WINDOW_MS + 1,
    );
    assert.equal(recoveredRes.ok, true);
    if (recoveredRes.ok) assert.equal(recoveredRes.accepted, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Disabling trackingEnabled rejects client batches with 403, silences recordServerEvent without disk writes, and persists across reload', () => {
  const dir = createTempDir();
  try {
    const t0 = Date.parse('2026-12-10T04:00:00.000Z');
    const store1 = new AnalyticsStore({ dataDir: dir, nowFn: () => t0 });

    // Record one initial event while enabled
    assert.equal(
      store1.recordServerEvent({
        event: 'room_create',
        user: samplePlayer,
        page: 'tab_rooms',
        nowMs: t0,
      }),
      true,
    );

    const offCfg = store1.setTrackingEnabled(false);
    assert.equal(offCfg.trackingEnabled, false);
    assert.ok(offCfg.updatedAt);
    assert.equal(store1.isTrackingEnabled(), false);

    // Client batch -> 403 disabled
    const rejected = store1.ingestClientBatch(
      [makeRawClientEvent()],
      { user: samplePlayer },
      t0 + 1000,
    );
    assert.equal(rejected.ok, false);
    if (!rejected.ok) {
      assert.equal(rejected.status, 403);
      assert.equal(rejected.disabled, true);
      assert.equal(rejected.error, '埋点采集已关闭');
    }

    // Server event -> silent false, no write to disk
    const srvSkipped = store1.recordServerEvent({
      event: 'rating_star_submit',
      user: samplePlayer,
      nowMs: t0 + 2000,
    });
    assert.equal(srvSkipped, false);

    // Reload from SQLite -> config remains disabled, only original 1 event stored
    const store2 = new AnalyticsStore({ dataDir: dir, nowFn: () => t0 + 3000 });
    assert.equal(store2.isTrackingEnabled(), false);

    const anaDb = new DatabaseSync(path.join(dir, 'analytics.db'), { readOnly: true });
    let storedCount = 0;
    try {
      const cntRow = anaDb
        .prepare('SELECT COUNT(*) AS cnt FROM track_events WHERE date_key = ?')
        .get('2026-12-10') as { cnt?: number } | undefined;
      storedCount = Number(cntRow?.cnt ?? 0);
    } finally {
      anaDb.close();
    }
    assert.equal(storedCount, 1);

    // Historical metrics still queryable while disabled
    const features = store2.getFeatures({ period: 'daily', offset: 0, role: 'all', nowMs: t0 });
    assert.equal(features.trackingEnabled, false);
    assert.equal(features.features.find((f) => f.event === 'room_create')?.count, 1);

    // Re-enable -> works again
    const onCfg = store2.setTrackingEnabled(true);
    assert.equal(onCfg.trackingEnabled, true);
    assert.equal(
      store2.recordServerEvent({ event: 'auth_login', user: null, nowMs: t0 + 4000 }),
      true,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AnalyticsStore replays today JSONL on restart while skipping blank and corrupted lines', () => {
  const dir = createTempDir();
  try {
    const t0 = Date.parse('2026-12-10T04:00:00.000Z');
    const store1 = new AnalyticsStore({ dataDir: dir, nowFn: () => t0 });

    store1.ingestClientBatch(
      [
        makeRawClientEvent({
          event: 'page_view',
          device_id: 'dev_replay_1',
          session_id: 'sess_replay_1',
          page: 'tab_ratings',
        }),
        makeRawClientEvent({
          event: 'click_player_card',
          device_id: 'dev_replay_1',
          session_id: 'sess_replay_1',
          page: 'tab_ratings',
        }),
      ],
      { user: samplePlayer },
      t0,
    );
    store1.recordServerEvent({
      event: 'rating_star_submit',
      user: samplePlayer,
      deviceId: 'dev_replay_1',
      sessionId: 'sess_replay_1',
      nowMs: t0 + 5000,
    });

    // Inject blank lines and corrupted JSON into today's JSONL
    const jsonlPath = path.join(dir, 'events-2026-12-10.jsonl');
    fs.appendFileSync(jsonlPath, '\n   \n{"broken": \n"just a string"\n{"event":"unknown_x","ts":123}\n', 'utf8');

    const store2 = new AnalyticsStore({ dataDir: dir, nowFn: () => t0 + 10_000 });
    const overview = store2.getOverview({ period: 'daily', offset: 0, role: 'all', nowMs: t0 + 10_000 });
    assert.equal(overview.summary.pv, 1);
    assert.equal(overview.summary.uv, 1);
    assert.equal(overview.summary.activeUsers, 1);
    assert.equal(overview.summary.newDevices, 1);

    const features = store2.getFeatures({ period: 'daily', offset: 0, role: 'all', nowMs: t0 + 10_000 });
    assert.equal(features.clicks.find((c) => c.event === 'click_player_card')?.count, 1);
    assert.equal(features.features.find((f) => f.event === 'rating_star_submit')?.count, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runMaintenance archives historical track_events into daily_snapshots, deletes raw events strictly > 365 days while keeping <= 365 days and preserving daily_snapshots forever', () => {
  const dir = createTempDir();
  try {
    assert.equal(ANALYTICS_RETENTION_DAYS, 365);
    const todayMs = Date.parse('2026-12-10T04:00:00.000Z'); // 2026-12-10 CST
    const todayKey = getShanghaiDateKey(todayMs);
    const dayExpired = addDaysToDateKey(todayKey, -(ANALYTICS_RETENTION_DAYS + 1)); // strictly > 365 days -> prune
    const dayBoundary = addDaysToDateKey(todayKey, -ANALYTICS_RETENTION_DAYS); // <= 365 days -> keep
    const day1Ago = addDaysToDateKey(todayKey, -1); // 2026-12-09 -> archive to daily & keep

    const store = new AnalyticsStore({ dataDir: dir, nowFn: () => todayMs });

    const tsForDate = (dateKey: string) => Date.parse(`${dateKey}T04:00:00.000Z`);

    // Ingest events across 366d ago, 365d ago, 1d ago, and today
    store.ingestClientBatch(
      [makeRawClientEvent({ device_id: 'dev_366d', session_id: 'sess_366d', page: 'tab_ratings' })],
      { user: samplePlayer },
      tsForDate(dayExpired),
    );
    store.ingestClientBatch(
      [makeRawClientEvent({ device_id: 'dev_365d', session_id: 'sess_365d', page: 'tab_rooms' })],
      { user: samplePlayer },
      tsForDate(dayBoundary),
    );
    store.ingestClientBatch(
      [makeRawClientEvent({ device_id: 'dev_1d', session_id: 'sess_1d', page: 'tab_leaderboard' })],
      { user: samplePlayer },
      tsForDate(day1Ago),
    );
    store.ingestClientBatch(
      [makeRawClientEvent({ device_id: 'dev_today', session_id: 'sess_today', page: 'tab_profile' })],
      { user: samplePlayer },
      todayMs,
    );

    const maintenance = store.runMaintenance(todayMs);
    assert.equal(maintenance.dateKey, todayKey);
    assert.deepEqual(maintenance.aggregatedDates, [dayExpired, dayBoundary, day1Ago]);
    assert.deepEqual(maintenance.prunedJsonlDates, [dayExpired]);

    const queryDb = () => {
      const db = new DatabaseSync(path.join(dir, 'analytics.db'), { readOnly: true });
      const countEvents = (dk: string): number => {
        const row = db
          .prepare('SELECT COUNT(*) AS cnt FROM track_events WHERE date_key = ?')
          .get(dk) as { cnt?: number } | undefined;
        return Number(row?.cnt ?? 0);
      };
      const hasSnapshot = (dk: string): boolean => {
        return Boolean(
          db.prepare('SELECT 1 FROM daily_snapshots WHERE date_key = ? LIMIT 1').get(dk),
        );
      };
      return { db, countEvents, hasSnapshot };
    };

    // >365d raw events deleted, <=365d and today raw events preserved
    const q1 = queryDb();
    try {
      assert.equal(q1.countEvents(dayExpired), 0);
      assert.equal(q1.countEvents(dayBoundary), 1);
      assert.equal(q1.countEvents(day1Ago), 1);
      assert.equal(q1.countEvents(todayKey), 1);

      // All historical daily_snapshots exist (forever retained); today is NOT frozen into daily_snapshots
      assert.equal(q1.hasSnapshot(dayExpired), true);
      assert.equal(q1.hasSnapshot(dayBoundary), true);
      assert.equal(q1.hasSnapshot(day1Ago), true);
      assert.equal(q1.hasSnapshot(todayKey), false);
    } finally {
      q1.db.close();
    }

    // Verify historical overview still works from permanent daily_snapshots after >365d raw events pruning
    // (shiftShanghaiPeriod clamps daily offset to -120, so query via monthly offset=-12 covering 2025-12: both dayExpired & dayBoundary)
    const oldMonthOverview = store.getOverview({
      period: 'monthly',
      offset: -12,
      role: 'all',
      nowMs: todayMs,
    });
    assert.equal(oldMonthOverview.summary.pv, 2);
    assert.equal(oldMonthOverview.summary.uv, 2);
    assert.equal(oldMonthOverview.summary.newDevices, 2);

    // Cross-day rollover during ingestion automatically archives todayKey into daily_snapshots
    const tomorrowMs = Date.parse('2026-12-11T04:00:00.000Z');
    const rolloverRes = store.ingestClientBatch(
      [makeRawClientEvent({ device_id: 'dev_tomorrow', session_id: 'sess_tomorrow', page: 'tab_ratings' })],
      { user: samplePlayer },
      tomorrowMs,
    );
    assert.equal(rolloverRes.ok, true);

    // Server event fallback IDs & unregistered event silence
    assert.equal(
      store.recordServerEvent({ event: 'not_registered_server_event', user: samplePlayer }),
      false,
    );
    assert.equal(
      store.recordServerEvent({ event: 'auth_logout', user: null, nowMs: tomorrowMs }),
      true,
    );
    assert.equal(
      store.recordServerEvent({ event: 'room_join', user: samplePlayer, nowMs: tomorrowMs }),
      true,
    );

    const q2 = queryDb();
    try {
      assert.equal(q2.hasSnapshot(todayKey), true);
      assert.equal(q2.hasSnapshot('2026-12-11'), false);

      const tomorrowRows = q2.db
        .prepare('SELECT event, device_id, user_id, role, session_id, source FROM track_events WHERE date_key = ?')
        .all('2026-12-11') as Array<{
        event: string;
        device_id: string;
        user_id: string | null;
        role: string;
        session_id: string;
        source: string;
      }>;
      const anonSrv = tomorrowRows.find((e) => e.event === 'auth_logout')!;
      assert.equal(anonSrv.device_id, 'srv_anonymous');
      assert.equal(anonSrv.session_id, 'srv_sess_2026-12-11');
      assert.equal(anonSrv.role, 'anonymous');
      assert.equal(anonSrv.source, 'server');
      const playerSrv = tomorrowRows.find((e) => e.event === 'room_join')!;
      assert.equal(playerSrv.device_id, `srv_u_${samplePlayer.id}`);
      assert.equal(playerSrv.session_id, 'srv_sess_2026-12-11');
      assert.equal(playerSrv.user_id, samplePlayer.id);
      assert.equal(playerSrv.role, 'player');
    } finally {
      q2.db.close();
    }

    // Scheduler & flushSync smoke check
    store.startScheduler({ intervalMs: 60_000, runOnStart: true });
    store.stopScheduler();
    store.flushSync();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Includes admin & super_admin events, filters roles accurately, computes all 5 query dimensions, and never leaks personal trajectories', () => {
  const dir = createTempDir();
  try {
    const day1Ms = Date.parse('2026-12-09T04:00:00.000Z'); // 2026-12-09 CST
    const day2Ms = Date.parse('2026-12-10T04:00:00.000Z'); // 2026-12-10 CST
    let currentNow = day1Ms;
    const store = new AnalyticsStore({ dataDir: dir, nowFn: () => currentNow });

    // Day 1: player (dev_p1), spectator (dev_s1), admin (dev_a1), super_admin (dev_sa1), anonymous (dev_anon1)
    store.ingestClientBatch(
      [
        makeRawClientEvent({
          event: 'page_view',
          device_id: 'dev_p1',
          session_id: 'sess_p1_d1',
          page: 'tab_ratings',
          env: { standalone: true, os: 'ios', browser: 'safari', in_wechat: false, viewport: '390x844' },
        }),
        makeRawClientEvent({
          event: 'page_view',
          device_id: 'dev_p1',
          session_id: 'sess_p1_d1',
          page: 'sheet_player_detail',
          referrer_page: 'tab_ratings',
          env: { standalone: true, os: 'ios', browser: 'safari', in_wechat: false, viewport: '390x844' },
        }),
        makeRawClientEvent({
          event: 'page_leave',
          device_id: 'dev_p1',
          session_id: 'sess_p1_d1',
          page: 'tab_ratings',
          props: { duration_ms: 45_000 },
        }),
        makeRawClientEvent({
          event: 'click_player_card',
          device_id: 'dev_p1',
          session_id: 'sess_p1_d1',
          page: 'tab_ratings',
        }),
      ],
      { user: samplePlayer },
      day1Ms,
    );

    store.recordServerEvent({
      event: 'rating_star_submit',
      user: samplePlayer,
      deviceId: 'dev_p1',
      sessionId: 'sess_p1_d1',
      nowMs: day1Ms + 1000,
    });

    store.ingestClientBatch(
      [
        makeRawClientEvent({
          event: 'page_view',
          device_id: 'dev_s1',
          session_id: 'sess_s1_d1',
          page: 'tab_leaderboard',
          env: { standalone: false, os: 'android', browser: 'wechat', in_wechat: true, viewport: '360x780' },
        }),
      ],
      { user: sampleSpectator },
      day1Ms,
    );

    store.ingestClientBatch(
      [
        makeRawClientEvent({
          event: 'page_view',
          device_id: 'dev_a1',
          session_id: 'sess_a1_d1',
          page: 'tab_rooms',
          env: { standalone: false, os: 'desktop', browser: 'chrome', in_wechat: false, viewport: '1440x900' },
        }),
      ],
      { user: sampleAdmin },
      day1Ms,
    );

    store.ingestClientBatch(
      [
        makeRawClientEvent({
          event: 'page_view',
          device_id: 'dev_sa1',
          session_id: 'sess_sa1_d1',
          page: 'tab_profile',
          env: { standalone: false, os: 'desktop', browser: 'edge', in_wechat: false, viewport: '1280x800' },
        }),
      ],
      { user: sampleSuperAdmin },
      day1Ms,
    );

    store.ingestClientBatch(
      [
        makeRawClientEvent({
          event: 'page_view',
          device_id: 'dev_anon1',
          session_id: 'sess_anon_d1',
          page: 'tab_ratings',
          env: { standalone: false, os: 'ios', browser: 'safari', in_wechat: false, viewport: '420x900' },
        }),
      ],
      { user: null },
      day1Ms,
    );

    // Day 2: dev_p1 and dev_sa1 return (for D1 retention + cross-day rollover)
    currentNow = day2Ms;
    store.ingestClientBatch(
      [
        makeRawClientEvent({
          event: 'page_view',
          device_id: 'dev_p1',
          session_id: 'sess_p1_d2',
          page: 'tab_rooms',
          env: { standalone: true, os: 'ios', browser: 'safari', in_wechat: false, viewport: '390x844' },
        }),
      ],
      { user: samplePlayer },
      day2Ms,
    );
    store.ingestClientBatch(
      [
        makeRawClientEvent({
          event: 'page_view',
          device_id: 'dev_sa1',
          session_id: 'sess_sa1_d2',
          page: 'tab_ratings',
          env: { standalone: false, os: 'desktop', browser: 'edge', in_wechat: false, viewport: '1280x800' },
        }),
      ],
      { user: sampleSuperAdmin },
      day2Ms,
    );

    // Admin role filter merges admin + super_admin
    const adminOverview = store.getOverview({
      period: 'daily',
      offset: -1, // 2026-12-09
      role: 'admin',
      nowMs: day2Ms,
    });
    assert.equal(adminOverview.summary.pv, 2);
    assert.equal(adminOverview.summary.uv, 2);
    assert.equal(adminOverview.summary.activeUsers, 2);

    const spectatorOverview = store.getOverview({
      period: 'daily',
      offset: -1,
      role: 'spectator',
      nowMs: day2Ms,
    });
    assert.equal(spectatorOverview.summary.pv, 1);
    assert.equal(spectatorOverview.summary.activeUsers, 1);

    const anonOverview = store.getOverview({
      period: 'daily',
      offset: -1,
      role: 'anonymous',
      nowMs: day2Ms,
    });
    assert.equal(anonOverview.summary.pv, 1);
    assert.equal(anonOverview.summary.activeUsers, 1);

    // All 5 dimensions on weekly period
    const overview = store.getOverview({ period: 'weekly', offset: 0, role: 'all', nowMs: day2Ms });
    assert.equal(overview.summary.pv, 8);
    assert.equal(overview.summary.uv, 5);
    assert.equal(overview.summary.activeUsers, 5);
    assert.equal(overview.summary.newDevices, 5);

    const pages = store.getPages({ period: 'weekly', offset: 0, role: 'all', nowMs: day2Ms });
    assert.equal(pages.totalPv, 8);
    const detailPage = pages.pages.find((p) => p.page === 'sheet_player_detail');
    assert.ok(detailPage);
    assert.deepEqual(detailPage!.topReferrers, [
      { page: 'tab_ratings', label: '评分', count: 1 },
    ]);

    const features = store.getFeatures({ period: 'weekly', offset: 0, role: 'all', nowMs: day2Ms });
    assert.equal(features.activeDenominator, 5);
    assert.equal(features.clicks.find((c) => c.event === 'click_player_card')?.count, 1);
    assert.equal(features.features.find((f) => f.event === 'rating_star_submit')?.count, 1);

    const retention = store.getRetention({ period: 'weekly', offset: 0, role: 'all', nowMs: day2Ms });
    const dec09Cohort = retention.cohorts.find((c) => c.dateKey === '2026-12-09');
    assert.ok(dec09Cohort);
    assert.equal(dec09Cohort!.cohortSize, 5);
    assert.deepEqual(dec09Cohort!.d1, { retained: 2, rate: 0.4 }); // dev_p1 + dev_sa1
    assert.equal(dec09Cohort!.d7, null);
    assert.equal(dec09Cohort!.d30, null);

    const env = store.getEnv({ period: 'weekly', offset: 0, role: 'all', nowMs: day2Ms });
    assert.equal(env.totalDevices, 5);
    assert.equal(env.standalone.find((s) => s.key === 'standalone')?.count, 1);
    assert.equal(env.wechat.find((w) => w.key === 'wechat')?.count, 1);

    // Zero personal trajectory / raw ID leakage across all 5 responses
    const combinedJson = JSON.stringify([overview, pages, features, retention, env]);
    for (const forbidden of [
      'dev_p1',
      'dev_s1',
      'dev_a1',
      'dev_sa1',
      'dev_anon1',
      'sess_p1_d1',
      'player_yy01',
      'system_super_admin',
      'actorIds',
      'deviceIds',
      'userIds',
      'deviceEnvs',
    ]) {
      assert.equal(combinedJson.includes(forbidden), false, `must not leak ${forbidden}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ingestClientBatch drops admin_* page events, strips admin_* referrers, and upgrades v1 snapshots when JSONL exists', () => {
  const dir = createTempDir();
  try {
    const histMs = Date.parse('2026-12-08T04:00:00.000Z'); // 2026-12-08 CST
    const todayMs = Date.parse('2026-12-09T04:00:00.000Z'); // 2026-12-09 CST
    const store = new AnalyticsStore({ dataDir: dir, nowFn: () => todayMs });

    // 1. admin_* page_view / page_leave / session_start are dropped at ingestion; referrer_page is stripped
    const ingestRes = store.ingestClientBatch(
      [
        makeRawClientEvent({
          event: 'page_view',
          device_id: 'dev_sa',
          session_id: 'sess_sa',
          page: 'admin_analytics_overview',
        }),
        makeRawClientEvent({
          event: 'page_leave',
          device_id: 'dev_sa',
          session_id: 'sess_sa',
          page: 'admin_users',
          props: { duration_ms: 5000 },
        }),
        makeRawClientEvent({
          event: 'page_view',
          device_id: 'dev_sa',
          session_id: 'sess_sa',
          page: 'tab_profile',
          referrer_page: 'admin_home',
        }),
        makeRawClientEvent({
          event: 'ai_bubble_click',
          device_id: 'dev_p1',
          session_id: 'sess_p1',
          page: 'tab_rooms',
          props: { source_page: 'tab_rooms' },
        }),
      ],
      { user: samplePlayer },
      todayMs,
    );
    assert.equal(ingestRes.ok, true);
    if (ingestRes.ok) {
      assert.equal(ingestRes.accepted, 2);
      assert.equal(ingestRes.dropped, 2);
    }

    const pagesToday = store.getPages({ period: 'daily', offset: 0, role: 'all', nowMs: todayMs });
    assert.equal(pagesToday.totalPv, 1);
    assert.equal(pagesToday.pages[0].page, 'tab_profile');
    assert.deepEqual(pagesToday.pages[0].topReferrers, []);

    const membersToday = store.getMembers({
      period: 'daily',
      offset: 0,
      role: 'all',
      nowMs: todayMs,
      memberProfiles: {
        [samplePlayer.id]: {
          userId: samplePlayer.id,
          nickname: samplePlayer.nickname,
          account: samplePlayer.account,
          jerseyNumber: samplePlayer.jerseyNumber ?? '',
          role: samplePlayer.role ?? 'player',
        },
      },
    });
    assert.equal(membersToday.summary.loggedInUsers, 1);
    assert.equal(membersToday.members[0].aiClicks, 1);
    assert.equal(membersToday.members[0].aiByPage[0].page, 'tab_rooms');

    // 2. Seed a legacy v1 snapshot alongside a historical 2026-12-08 JSONL in a fresh dir & verify automatic migration + v2 upgrade
    const legacyDir = createTempDir();
    try {
      const rawEvent = {
        ts: histMs,
        event: 'ai_bubble_click',
        device_id: 'dev_hist_1',
        user_id: samplePlayer.id,
        role: 'player',
        session_id: 'sess_hist_1',
        page: 'tab_ratings',
        props: { source_page: 'tab_ratings' },
        env: { standalone: false, os: 'ios', browser: 'safari', in_wechat: false, viewport: '390x844' },
        source: 'client',
      };
      fs.writeFileSync(path.join(legacyDir, 'events-2026-12-08.jsonl'), `${JSON.stringify(rawEvent)}\n`, 'utf8');
      fs.mkdirSync(path.join(legacyDir, 'daily'), { recursive: true });
      fs.writeFileSync(
        path.join(legacyDir, 'daily', '2026-12-08.json'),
        JSON.stringify({
          dateKey: '2026-12-08',
          version: 1,
          updatedAt: new Date(histMs).toISOString(),
          byRole: {},
        }),
        'utf8',
      );

      const migratedStore = new AnalyticsStore({ dataDir: legacyDir, nowFn: () => todayMs });
      const histFeatures = migratedStore.getFeatures({
        period: 'daily',
        offset: -1,
        role: 'all',
        nowMs: todayMs,
        memberProfiles: {
          [samplePlayer.id]: {
            userId: samplePlayer.id,
            nickname: samplePlayer.nickname,
            account: samplePlayer.account,
            jerseyNumber: samplePlayer.jerseyNumber ?? '',
            role: samplePlayer.role ?? 'player',
          },
        },
      });
      assert.equal(histFeatures.aiScout.summary.clicks, 1);
      assert.equal(histFeatures.aiScout.bySourcePage[0].page, 'tab_ratings');
      assert.equal(histFeatures.aiScout.members[0].userId, samplePlayer.id);

      const anaDb = new DatabaseSync(path.join(legacyDir, 'analytics.db'), { readOnly: true });
      let upgradedVersion = 0;
      try {
        const snapRow = anaDb
          .prepare('SELECT version FROM daily_snapshots WHERE date_key = ?')
          .get('2026-12-08') as { version?: number } | undefined;
        upgradedVersion = Number(snapRow?.version ?? 0);
      } finally {
        anaDb.close();
      }
      assert.equal(upgradedVersion, 2);
      migratedStore.close();
    } finally {
      fs.rmSync(legacyDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
