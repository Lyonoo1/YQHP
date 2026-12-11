import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EVENT_DICT,
  PAGE_DICT,
  TRACK_MODULE_LABELS,
  TRACK_ROLE_FILTER_OPTIONS,
  getAiSourcePageLabel,
  getEventDef,
  getPageLabel,
  getPageType,
  isAdminPage,
  isRegisteredEvent,
  matchesRoleFilter,
  resolveAiSourcePage,
  type TrackEnv,
  type TrackEvent,
  type TrackEventModule,
} from './trackEvents';
import {
  MAX_STAY_DURATION_MS,
  aggregateDayEvents,
  buildEnvAnalytics,
  buildFeaturesAnalytics,
  buildMembersAnalytics,
  buildOverviewAnalytics,
  buildPagesAnalytics,
  buildRetentionAnalytics,
  getShanghaiDateKey,
  type DailyAnalyticsSnapshot,
} from './trackAnalytics';

const DEFAULT_ENV: TrackEnv = {
  standalone: false,
  os: 'ios',
  browser: 'safari',
  in_wechat: false,
  viewport: '390x844',
};

function makeEvent(overrides: Partial<TrackEvent> & { event: string }): TrackEvent {
  return {
    ts: Date.parse('2026-12-10T04:00:00.000Z'), // 2026-12-10 12:00 CST
    device_id: 'dev_default',
    role: 'player',
    session_id: 'sess_default',
    env: DEFAULT_ENV,
    source: 'client',
    ...overrides,
  };
}

test('PAGE_DICT and EVENT_DICT dictionaries and helper functions are complete and accurate', () => {
  const pageEntries = Object.entries(PAGE_DICT);
  assert.ok(pageEntries.length >= 33);
  for (const [key, def] of pageEntries) {
    assert.equal(def.key, key);
    assert.ok(def.label.length > 0);
    assert.ok(['tab', 'sheet', 'admin'].includes(def.pageType));
  }

  assert.equal(getPageLabel('tab_ratings'), '评分');
  assert.equal(getPageType('tab_ratings'), 'tab');
  assert.equal(getPageLabel('sheet_player_detail'), '球员详情');
  assert.equal(getPageType('sheet_player_detail'), 'sheet');
  assert.equal(getPageLabel('admin_analytics_overview'), '数据概览');
  assert.equal(getPageType('admin_analytics_overview'), 'admin');
  assert.equal(getPageLabel('custom_page'), 'custom_page');
  assert.equal(getPageType('admin_custom'), 'admin');
  assert.equal(getPageType('sheet_custom'), 'sheet');
  assert.equal(getPageType('other_custom'), 'tab');

  const eventEntries = Object.entries(EVENT_DICT);
  assert.ok(eventEntries.length >= 58);
  for (const [key, def] of eventEntries) {
    assert.equal(def.name, key);
    assert.ok(def.label.length > 0);
    assert.ok(['page', 'click', 'feature'].includes(def.category));
    assert.ok(def.module in TRACK_MODULE_LABELS);
  }

  assert.equal(isRegisteredEvent('page_view'), true);
  assert.equal(isRegisteredEvent('click_player_card'), true);
  assert.equal(isRegisteredEvent('rating_star_submit'), true);
  assert.equal(isRegisteredEvent('unknown_event'), false);
  assert.equal(isRegisteredEvent('toString'), false);
  assert.equal(isRegisteredEvent('constructor'), false);

  assert.equal(getEventDef('room_create')?.module, 'room');
  assert.equal(getEventDef('non_existent'), undefined);

  const modules: TrackEventModule[] = [
    'page',
    'click',
    'rating',
    'room',
    'dining',
    'ai',
    'poster',
    'auth',
    'other',
  ];
  for (const mod of modules) {
    assert.ok(TRACK_MODULE_LABELS[mod].length > 0);
  }

  assert.deepEqual(
    TRACK_ROLE_FILTER_OPTIONS.map((o) => o.value),
    ['all', 'player', 'spectator', 'admin', 'anonymous'],
  );

  assert.equal(matchesRoleFilter('super_admin', 'all'), true);
  assert.equal(matchesRoleFilter('anonymous', 'all'), true);
  assert.equal(matchesRoleFilter('super_admin', 'admin'), true);
  assert.equal(matchesRoleFilter('admin', 'admin'), true);
  assert.equal(matchesRoleFilter('player', 'admin'), false);
  assert.equal(matchesRoleFilter('spectator', 'spectator'), true);
  assert.equal(matchesRoleFilter('anonymous', 'anonymous'), true);
  assert.equal(matchesRoleFilter('player', 'anonymous'), false);
});

test('aggregateDayEvents splits days strictly by Asia/Shanghai calendar boundary', () => {
  // 2026-12-01T15:59:59Z -> 2026-12-01 23:59:59 CST
  // 2026-12-01T16:00:00Z -> 2026-12-02 00:00:00 CST
  const tsBeforeMidnight = Date.parse('2026-12-01T15:59:59.000Z');
  const tsAfterMidnight = Date.parse('2026-12-01T16:00:00.000Z');

  assert.equal(getShanghaiDateKey(tsBeforeMidnight), '2026-12-01');
  assert.equal(getShanghaiDateKey(tsAfterMidnight), '2026-12-02');

  const events: TrackEvent[] = [
    makeEvent({
      event: 'page_view',
      ts: tsBeforeMidnight,
      device_id: 'd1',
      user_id: 'u1',
      session_id: 's1',
      page: 'tab_ratings',
    }),
    makeEvent({
      event: 'page_view',
      ts: tsAfterMidnight,
      device_id: 'd2',
      user_id: 'u2',
      session_id: 's2',
      page: 'tab_leaderboard',
    }),
  ];

  const firstSeen = { d1: '2026-12-01', d2: '2026-12-02' };
  const snap1 = aggregateDayEvents('2026-12-01', events, firstSeen);
  const snap2 = aggregateDayEvents('2026-12-02', events, firstSeen);

  assert.equal(snap1.byRole.player?.pv, 1);
  assert.deepEqual(snap1.byRole.player?.newDeviceIds, ['d1']);
  assert.ok(snap1.byRole.player?.pages.tab_ratings);
  assert.equal(snap1.byRole.player?.pages.tab_leaderboard, undefined);

  assert.equal(snap2.byRole.player?.pv, 1);
  assert.deepEqual(snap2.byRole.player?.newDeviceIds, ['d2']);
  assert.ok(snap2.byRole.player?.pages.tab_leaderboard);
  assert.equal(snap2.byRole.player?.pages.tab_ratings, undefined);
});

test('caps single page stay duration at 30 minutes and ignores negative or NaN values', () => {
  const dateKey = '2026-12-10';
  const events: TrackEvent[] = [
    makeEvent({
      event: 'page_view',
      ts: Date.parse('2026-12-10T01:00:00.000Z'),
      device_id: 'd1',
      user_id: 'u1',
      session_id: 's1',
      page: 'tab_ratings',
    }),
    // Exceeds 30 minutes -> capped at 1_800_000
    makeEvent({
      event: 'page_leave',
      ts: Date.parse('2026-12-10T02:00:00.000Z'),
      device_id: 'd1',
      user_id: 'u1',
      session_id: 's1',
      page: 'tab_ratings',
      props: { duration_ms: 4_500_000 },
    }),
    // Normal valid duration
    makeEvent({
      event: 'page_leave',
      ts: Date.parse('2026-12-10T02:05:00.000Z'),
      device_id: 'd2',
      user_id: 'u2',
      session_id: 's2',
      page: 'tab_ratings',
      props: { duration_ms: 60_000 },
    }),
    // Negative and NaN durations -> ignored
    makeEvent({
      event: 'page_leave',
      ts: Date.parse('2026-12-10T02:06:00.000Z'),
      device_id: 'd2',
      user_id: 'u2',
      session_id: 's2',
      page: 'tab_ratings',
      props: { duration_ms: -500 },
    }),
    makeEvent({
      event: 'page_leave',
      ts: Date.parse('2026-12-10T02:07:00.000Z'),
      device_id: 'd2',
      user_id: 'u2',
      session_id: 's2',
      page: 'tab_ratings',
      props: { duration_ms: Number.NaN },
    }),
  ];

  const snap = aggregateDayEvents(dateKey, events, {});
  assert.equal(MAX_STAY_DURATION_MS, 1_800_000);
  assert.equal(snap.byRole.player?.totalDurationMs, 1_860_000);
  assert.equal(snap.byRole.player?.durationCount, 2);

  const nowMs = Date.parse('2026-12-10T06:00:00.000Z');
  const overview = buildOverviewAnalytics({
    snapshots: [snap],
    period: 'daily',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });
  // avgDurationMs in overview is per active user: 1_860_000 / 2 = 930_000
  assert.equal(overview.summary.activeUsers, 2);
  assert.equal(overview.summary.avgDurationMs, 930_000);

  const pages = buildPagesAnalytics({
    snapshots: [snap],
    period: 'daily',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });
  // Page avgDurationMs is per valid stay event: 1_860_000 / 2 = 930_000
  assert.equal(pages.pages[0].avgDurationMs, 930_000);
});

test('computes session bounce rate, entry page bounce rate, and top referrers accurately', () => {
  const dateKey = '2026-12-10';
  const events: TrackEvent[] = [
    // s1: single page_view on tab_ratings -> bounce
    makeEvent({
      event: 'session_start',
      ts: Date.parse('2026-12-10T01:00:00.000Z'),
      device_id: 'd1',
      user_id: 'u1',
      session_id: 's1',
    }),
    makeEvent({
      event: 'page_view',
      ts: Date.parse('2026-12-10T01:00:01.000Z'),
      device_id: 'd1',
      user_id: 'u1',
      session_id: 's1',
      page: 'tab_ratings',
    }),
    makeEvent({
      event: 'click_player_card',
      ts: Date.parse('2026-12-10T01:00:10.000Z'),
      device_id: 'd1',
      user_id: 'u1',
      session_id: 's1',
      page: 'tab_ratings',
    }),

    // s2: visits tab_ratings -> sheet_player_detail -> sheet_rate_comment -> non-bounce
    makeEvent({
      event: 'page_view',
      ts: Date.parse('2026-12-10T02:00:00.000Z'),
      device_id: 'd2',
      user_id: 'u2',
      session_id: 's2',
      page: 'tab_ratings',
    }),
    makeEvent({
      event: 'page_view',
      ts: Date.parse('2026-12-10T02:01:00.000Z'),
      device_id: 'd2',
      user_id: 'u2',
      session_id: 's2',
      page: 'sheet_player_detail',
      referrer_page: 'tab_ratings',
    }),
    makeEvent({
      event: 'page_view',
      ts: Date.parse('2026-12-10T02:02:00.000Z'),
      device_id: 'd2',
      user_id: 'u2',
      session_id: 's2',
      page: 'sheet_rate_comment',
      referrer_page: 'sheet_player_detail',
    }),

    // s3: single page_view on tab_rooms -> bounce
    makeEvent({
      event: 'page_view',
      ts: Date.parse('2026-12-10T03:00:00.000Z'),
      device_id: 'd3',
      user_id: 'u3',
      session_id: 's3',
      page: 'tab_rooms',
    }),
  ];

  const snap = aggregateDayEvents(dateKey, events, {});
  const nowMs = Date.parse('2026-12-10T06:00:00.000Z');

  const overview = buildOverviewAnalytics({
    snapshots: [snap],
    period: 'daily',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });
  assert.equal(overview.summary.pv, 5);
  assert.equal(overview.summary.uv, 3);
  assert.equal(overview.summary.sessionCount, 3);
  assert.equal(overview.summary.bounceRate, 0.6667);
  assert.equal(overview.summary.avgSessionsPerUser, 1);

  const pages = buildPagesAnalytics({
    snapshots: [snap],
    period: 'daily',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });
  const ratingsPage = pages.pages.find((p) => p.page === 'tab_ratings')!;
  const detailPage = pages.pages.find((p) => p.page === 'sheet_player_detail')!;
  const roomsPage = pages.pages.find((p) => p.page === 'tab_rooms')!;

  assert.equal(ratingsPage.pv, 2);
  assert.equal(ratingsPage.uv, 2);
  assert.equal(ratingsPage.bounceRate, 0.5); // 1 bounce out of 2 entry sessions
  assert.equal(roomsPage.bounceRate, 1);
  assert.equal(detailPage.bounceRate, 0);
  assert.deepEqual(detailPage.topReferrers, [
    { page: 'tab_ratings', label: '评分', count: 1 },
  ]);
});

test('computes DAU/WAU/MAU deduplication across days and devices and trend lengths', () => {
  const nowMs = Date.parse('2026-12-10T06:00:00.000Z'); // 2026-12-10 14:00 CST (Thu)

  const snapDec10 = aggregateDayEvents(
    '2026-12-10',
    [
      makeEvent({
        event: 'page_view',
        ts: Date.parse('2026-12-10T02:00:00.000Z'),
        device_id: 'd1',
        user_id: 'u1',
        session_id: 's1',
        page: 'tab_ratings',
      }),
    ],
    { d1: '2026-11-20' },
  );

  // Same user u1 on a different device d2 on 2026-12-06 (within 7d window [12-04..12-10])
  const snapDec06 = aggregateDayEvents(
    '2026-12-06',
    [
      makeEvent({
        event: 'page_view',
        ts: Date.parse('2026-12-06T02:00:00.000Z'),
        device_id: 'd2',
        user_id: 'u1',
        session_id: 's2',
        page: 'tab_ratings',
      }),
      makeEvent({
        event: 'page_view',
        ts: Date.parse('2026-12-06T03:00:00.000Z'),
        device_id: 'd3',
        user_id: 'u2',
        session_id: 's3',
        page: 'tab_leaderboard',
      }),
    ],
    { d2: '2026-12-06', d3: '2026-12-06' },
  );

  // Anonymous device d4 on 2026-11-20 (within 30d window [11-11..12-10])
  const snapNov20 = aggregateDayEvents(
    '2026-11-20',
    [
      makeEvent({
        event: 'page_view',
        ts: Date.parse('2026-11-20T02:00:00.000Z'),
        device_id: 'd4',
        role: 'anonymous',
        session_id: 's4',
        page: 'tab_ratings',
      }),
    ],
    { d4: '2026-11-20' },
  );

  // Outside 30d window (2026-11-01)
  const snapNov01 = aggregateDayEvents(
    '2026-11-01',
    [
      makeEvent({
        event: 'page_view',
        ts: Date.parse('2026-11-01T02:00:00.000Z'),
        device_id: 'd5',
        user_id: 'u5',
        session_id: 's5',
        page: 'tab_ratings',
      }),
    ],
    { d5: '2026-11-01' },
  );

  const snapshots = [snapNov01, snapNov20, snapDec06, snapDec10];

  const daily = buildOverviewAnalytics({
    snapshots,
    period: 'daily',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });
  assert.equal(daily.summary.dau, 1); // u:u1
  assert.equal(daily.summary.wau, 2); // u:u1 (dedup d1+d2) + u:u2
  assert.equal(daily.summary.mau, 3); // u:u1 + u:u2 + d:d4
  assert.equal(daily.trend.length, 14);

  const weekly = buildOverviewAnalytics({
    snapshots,
    period: 'weekly',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });
  assert.equal(weekly.trend.length, 8);
  assert.equal(weekly.summary.activeUsers, 1);

  const prevWeekly = buildOverviewAnalytics({
    snapshots,
    period: 'weekly',
    offset: -1, // 2026-11-30 ~ 2026-12-06 (cutoff 2026-12-06)
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });
  assert.equal(prevWeekly.summary.dau, 2); // u1 + u2 on 2026-12-06
  assert.equal(prevWeekly.summary.wau, 2);
  assert.equal(prevWeekly.summary.mau, 3); // u1 + u2 + d4 (11-20 is within 30d of 12-06)

  const monthly = buildOverviewAnalytics({
    snapshots,
    period: 'monthly',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });
  assert.equal(monthly.trend.length, 12);
  assert.equal(monthly.summary.pv, 3);
  assert.equal(monthly.summary.uv, 3); // d1, d2, d3
  assert.equal(monthly.summary.activeUsers, 2); // u:u1, u:u2
  assert.equal(monthly.summary.newDevices, 2); // d2, d3
});

test('computes feature penetration rates, module grouping, and clamps rates to [0, 1]', () => {
  const dateKey = '2026-12-10';
  const nowMs = Date.parse('2026-12-10T06:00:00.000Z');
  const events: TrackEvent[] = [
    // 4 distinct active actors: u1, u2, u3, d4
    makeEvent({ event: 'page_view', device_id: 'd1', user_id: 'u1', session_id: 's1', page: 'tab_ratings' }),
    makeEvent({ event: 'page_view', device_id: 'd2', user_id: 'u2', session_id: 's2', page: 'tab_ratings' }),
    makeEvent({ event: 'page_view', device_id: 'd3', user_id: 'u3', session_id: 's3', page: 'tab_rooms' }),
    makeEvent({ event: 'page_view', device_id: 'd4', role: 'anonymous', session_id: 's4', page: 'tab_ratings' }),

    // Clicks
    makeEvent({ event: 'click_player_card', device_id: 'd1', user_id: 'u1', session_id: 's1' }),
    makeEvent({ event: 'click_player_card', device_id: 'd1', user_id: 'u1', session_id: 's1' }),
    makeEvent({ event: 'click_player_card', device_id: 'd3', user_id: 'u3', session_id: 's3' }),

    // Rating features (2 distinct users out of 4)
    makeEvent({ event: 'rating_star_submit', device_id: 'd1', user_id: 'u1', session_id: 's1' }),
    makeEvent({ event: 'rating_star_submit', device_id: 'd1', user_id: 'u1', session_id: 's1' }),
    makeEvent({ event: 'rating_star_submit', device_id: 'd2', user_id: 'u2', session_id: 's2' }),
    makeEvent({ event: 'rating_comment_submit', device_id: 'd1', user_id: 'u1', session_id: 's1' }),
  ];

  const snap = aggregateDayEvents(dateKey, events, {});
  const res = buildFeaturesAnalytics({
    snapshots: [snap],
    period: 'daily',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });

  assert.equal(res.activeDenominator, 4);
  assert.equal(res.clicks.length, 1);
  assert.equal(res.clicks[0].event, 'click_player_card');
  assert.equal(res.clicks[0].count, 3);
  assert.equal(res.clicks[0].users, 2);
  assert.equal(res.clicks[0].penetrationRate, 0.5);

  const starItem = res.features.find((f) => f.event === 'rating_star_submit')!;
  assert.equal(starItem.count, 3);
  assert.equal(starItem.users, 2);
  assert.equal(starItem.penetrationRate, 0.5);

  const ratingGroup = res.modules.find((m) => m.module === 'rating')!;
  assert.equal(ratingGroup.totalCount, 4);
  assert.equal(ratingGroup.users, 2); // u1 + u2 deduplicated across rating events
  assert.equal(ratingGroup.penetrationRate, 0.5);

  // Synthetic snapshot where feature actor count exceeds bucket actorIds -> clamped to 1
  const syntheticSnap: DailyAnalyticsSnapshot = {
    version: 1,
    dateKey,
    updatedAt: new Date().toISOString(),
    byRole: {
      player: {
        pv: 1,
        deviceIds: ['d1'],
        userIds: ['u1'],
        actorIds: ['u:u1'],
        newDeviceIds: [],
        sessionCount: 1,
        bounceSessionCount: 0,
        totalDurationMs: 0,
        durationCount: 0,
        pages: {},
        clicks: {},
        features: {
          room_create: { count: 3, actorIds: ['u:u1', 'u:u2', 'u:u3'] },
        },
        deviceEnvs: {},
      },
    },
  };
  const clampedRes = buildFeaturesAnalytics({
    snapshots: [syntheticSnap],
    period: 'daily',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });
  assert.equal(clampedRes.features[0].penetrationRate, 1);
});

test('computes D1/D7/D30 retention matrix with strict null for immature horizons', () => {
  const nowMs = Date.parse('2026-12-10T06:00:00.000Z'); // today = 2026-12-10

  const makeSnap = (
    dateKey: string,
    activeDeviceIds: string[],
    newDeviceIds: string[],
  ): DailyAnalyticsSnapshot => ({
    version: 1,
    dateKey,
    updatedAt: `${dateKey}T12:00:00.000Z`,
    byRole: {
      player: {
        pv: activeDeviceIds.length,
        deviceIds: activeDeviceIds,
        userIds: [],
        actorIds: activeDeviceIds.map((d) => `d:${d}`),
        newDeviceIds,
        sessionCount: activeDeviceIds.length,
        bounceSessionCount: 0,
        totalDurationMs: 0,
        durationCount: 0,
        pages: {},
        clicks: {},
        features: {},
        deviceEnvs: {},
      },
    },
  });

  const snapshots: DailyAnalyticsSnapshot[] = [
    // Cohort 2026-11-05 (4 new devices): D1=11-06, D7=11-12, D30=12-05 (all matured)
    makeSnap('2026-11-05', ['n1', 'n2', 'n3', 'n4'], ['n1', 'n2', 'n3', 'n4']),
    makeSnap('2026-11-06', ['n1', 'n2', 'n3'], []),
    makeSnap('2026-11-12', ['n1', 'n2'], []),
    makeSnap('2026-12-05', ['n1'], []),

    // Cohort 2026-12-02 (2 new devices): D1=12-03 (matured), D7=12-09 (matured), D30=2027-01-01 (immature -> null)
    makeSnap('2026-12-02', ['m1', 'm2'], ['m1', 'm2']),
    makeSnap('2026-12-03', ['m1'], []),
    makeSnap('2026-12-09', ['old_device'], []),

    // Cohort 2026-12-10 (today, 2 new devices): D1/D7/D30 all immature -> null
    makeSnap('2026-12-10', ['t1', 't2'], ['t1', 't2']),
  ];

  const novRetention = buildRetentionAnalytics({
    snapshots,
    period: 'monthly',
    offset: -1, // 2026-11
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });
  assert.equal(novRetention.cohorts.length, 1);
  assert.deepEqual(novRetention.cohorts[0], {
    dateKey: '2026-11-05',
    cohortSize: 4,
    d1: { retained: 3, rate: 0.75 },
    d7: { retained: 2, rate: 0.5 },
    d30: { retained: 1, rate: 0.25 },
  });
  assert.equal(novRetention.summary.avgD1Rate, 0.75);
  assert.equal(novRetention.summary.avgD7Rate, 0.5);
  assert.equal(novRetention.summary.avgD30Rate, 0.25);

  const decRetention = buildRetentionAnalytics({
    snapshots,
    period: 'monthly',
    offset: 0, // 2026-12
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });
  assert.equal(decRetention.cohorts.length, 2);
  assert.deepEqual(decRetention.cohorts[0], {
    dateKey: '2026-12-02',
    cohortSize: 2,
    d1: { retained: 1, rate: 0.5 },
    d7: { retained: 0, rate: 0 },
    d30: null,
  });
  assert.deepEqual(decRetention.cohorts[1], {
    dateKey: '2026-12-10',
    cohortSize: 2,
    d1: null,
    d7: null,
    d30: null,
  });
  assert.equal(decRetention.summary.totalCohorts, 2);
  assert.equal(decRetention.summary.totalNewDevices, 4);
  assert.equal(decRetention.summary.avgD1Rate, 0.5);
  assert.equal(decRetention.summary.avgD7Rate, 0);
  assert.equal(decRetention.summary.avgD30Rate, null);
});

test('computes deduplicated environment distributions across days', () => {
  const nowMs = Date.parse('2026-12-10T06:00:00.000Z');

  // devA visits on Dec 09 in Safari (browser) and on Dec 10 in PWA standalone mode -> counted once as standalone
  const snap09 = aggregateDayEvents(
    '2026-12-09',
    [
      makeEvent({
        event: 'page_view',
        ts: Date.parse('2026-12-09T04:00:00.000Z'),
        device_id: 'devA',
        env: { standalone: false, os: 'ios', browser: 'safari', in_wechat: false, viewport: '390x844' },
      }),
    ],
    {},
  );

  const snap10 = aggregateDayEvents(
    '2026-12-10',
    [
      makeEvent({
        event: 'page_view',
        ts: Date.parse('2026-12-10T04:00:00.000Z'),
        device_id: 'devA',
        env: { standalone: true, os: 'ios', browser: 'safari', in_wechat: false, viewport: '390x844' },
      }),
      makeEvent({
        event: 'page_view',
        ts: Date.parse('2026-12-10T04:01:00.000Z'),
        device_id: 'devB',
        env: { standalone: false, os: 'android', browser: 'wechat', in_wechat: true, viewport: '360x780' },
      }),
      makeEvent({
        event: 'page_view',
        ts: Date.parse('2026-12-10T04:02:00.000Z'),
        device_id: 'devC',
        env: { standalone: false, os: 'desktop', browser: 'chrome', in_wechat: false, viewport: '1440x900' },
      }),
      makeEvent({
        event: 'page_view',
        ts: Date.parse('2026-12-10T04:03:00.000Z'),
        device_id: 'devD',
        env: { standalone: false, os: 'android', browser: 'edge', in_wechat: false, viewport: '420x900' },
      }),
    ],
    {},
  );

  const envRes = buildEnvAnalytics({
    snapshots: [snap09, snap10],
    period: 'weekly',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });

  assert.equal(envRes.totalDevices, 4);
  assert.equal(envRes.standalone.find((x) => x.key === 'standalone')?.count, 1);
  assert.equal(envRes.standalone.find((x) => x.key === 'standalone')?.percent, 25);
  assert.equal(envRes.standalone.find((x) => x.key === 'browser')?.count, 3);
  assert.equal(envRes.standalone.find((x) => x.key === 'browser')?.percent, 75);

  assert.equal(envRes.os.find((x) => x.key === 'ios')?.count, 1);
  assert.equal(envRes.os.find((x) => x.key === 'android')?.count, 2);
  assert.equal(envRes.os.find((x) => x.key === 'desktop')?.count, 1);

  assert.equal(envRes.wechat.find((x) => x.key === 'wechat')?.count, 1);
  assert.equal(envRes.wechat.find((x) => x.key === 'non_wechat')?.count, 3);

  assert.equal(envRes.viewports.find((x) => x.key === '<=375')?.count, 1);
  assert.equal(envRes.viewports.find((x) => x.key === '376-414')?.count, 1);
  assert.equal(envRes.viewports.find((x) => x.key === '415-480')?.count, 1);
  assert.equal(envRes.viewports.find((x) => x.key === '>480')?.count, 1);
  assert.equal(envRes.browsers.length, 4);
});

test('role filter merges super_admin with admin, isolates anonymous, and never leaks raw IDs', () => {
  const dateKey = '2026-12-10';
  const nowMs = Date.parse('2026-12-10T06:00:00.000Z');
  const events: TrackEvent[] = [
    makeEvent({
      event: 'page_view',
      device_id: 'dev_super_secret_1',
      user_id: 'usr_super_secret_1',
      role: 'super_admin',
      session_id: 'sess_secret_1',
      page: 'tab_ratings',
    }),
    makeEvent({
      event: 'page_view',
      device_id: 'dev_admin_secret_2',
      user_id: 'usr_admin_secret_2',
      role: 'admin',
      session_id: 'sess_secret_2',
      page: 'tab_rooms',
    }),
    makeEvent({
      event: 'rating_star_submit',
      device_id: 'dev_player_secret_3',
      user_id: 'usr_player_secret_3',
      role: 'player',
      session_id: 'sess_secret_3',
    }),
    makeEvent({
      event: 'page_view',
      device_id: 'dev_anon_secret_4',
      role: 'anonymous',
      session_id: 'sess_secret_4',
      page: 'tab_ratings',
    }),
  ];

  const snap = aggregateDayEvents(dateKey, events, {
    dev_super_secret_1: dateKey,
    dev_anon_secret_4: dateKey,
  });

  const adminOverview = buildOverviewAnalytics({
    snapshots: [snap],
    period: 'daily',
    offset: 0,
    role: 'admin',
    trackingEnabled: true,
    nowMs,
  });
  assert.equal(adminOverview.summary.pv, 2);
  assert.equal(adminOverview.summary.activeUsers, 2);

  const anonOverview = buildOverviewAnalytics({
    snapshots: [snap],
    period: 'daily',
    offset: 0,
    role: 'anonymous',
    trackingEnabled: true,
    nowMs,
  });
  assert.equal(anonOverview.summary.pv, 1);
  assert.equal(anonOverview.summary.activeUsers, 1);

  const allInputs = {
    snapshots: [snap],
    period: 'daily' as const,
    offset: 0,
    role: 'all' as const,
    trackingEnabled: true,
    nowMs,
  };
  const payloads = [
    buildOverviewAnalytics(allInputs),
    buildPagesAnalytics(allInputs),
    buildFeaturesAnalytics(allInputs),
    buildRetentionAnalytics(allInputs),
    buildEnvAnalytics(allInputs),
  ];

  const forbiddenStrings = [
    'dev_super_secret_1',
    'dev_admin_secret_2',
    'dev_player_secret_3',
    'dev_anon_secret_4',
    'usr_super_secret_1',
    'usr_admin_secret_2',
    'usr_player_secret_3',
    'sess_secret_1',
    'deviceIds',
    'userIds',
    'actorIds',
    'newDeviceIds',
    'deviceEnvs',
  ];

  for (const payload of payloads) {
    const serialized = JSON.stringify(payload);
    for (const secret of forbiddenStrings) {
      assert.equal(
        serialized.includes(secret),
        false,
        `Response leaked forbidden field/id "${secret}"`,
      );
    }
  }
});

test('excludes admin_* pages and admin_* referrers from aggregation and page analytics', () => {
  const dateKey = '2026-12-10';
  const nowMs = Date.parse('2026-12-10T06:00:00.000Z');
  assert.equal(isAdminPage('admin_analytics_overview'), true);
  assert.equal(isAdminPage('admin_users'), true);
  assert.equal(isAdminPage('tab_ratings'), false);

  const events: TrackEvent[] = [
    makeEvent({
      event: 'session_start',
      device_id: 'dev_sa',
      user_id: 'usr_sa',
      role: 'super_admin',
      session_id: 'sess_sa',
      page: 'admin_home',
    }),
    makeEvent({
      event: 'page_view',
      device_id: 'dev_sa',
      user_id: 'usr_sa',
      role: 'super_admin',
      session_id: 'sess_sa',
      page: 'admin_analytics_overview',
      referrer_page: 'admin_home',
    }),
    makeEvent({
      event: 'page_leave',
      device_id: 'dev_sa',
      user_id: 'usr_sa',
      role: 'super_admin',
      session_id: 'sess_sa',
      page: 'admin_analytics_overview',
      props: { duration_ms: 15_000 },
    }),
    makeEvent({
      event: 'page_view',
      device_id: 'dev_sa',
      user_id: 'usr_sa',
      role: 'super_admin',
      session_id: 'sess_sa',
      page: 'tab_profile',
      referrer_page: 'admin_home',
    }),
  ];

  const snap = aggregateDayEvents(dateKey, events, {});
  const pagesRes = buildPagesAnalytics({
    snapshots: [snap],
    period: 'daily',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });

  assert.equal(pagesRes.totalPv, 1);
  assert.equal(pagesRes.pages.length, 1);
  assert.equal(pagesRes.pages[0].page, 'tab_profile');
  assert.deepEqual(pagesRes.pages[0].topReferrers, []);
});

test('builds AI Scout source-page and per-member breakdown with chronological fallback and merged anonymous visitors', () => {
  const dateKey = '2026-12-10';
  const baseTs = Date.parse('2026-12-10T04:00:00.000Z');
  const nowMs = Date.parse('2026-12-10T06:00:00.000Z');

  assert.equal(
    resolveAiSourcePage({ props: { source_page: 'tab_rooms' }, page: 'sheet_ai_chat' }),
    'tab_rooms',
  );
  assert.equal(resolveAiSourcePage({ props: { entry: 'rooms_header' } }), 'tab_rooms');
  assert.equal(getAiSourcePageLabel('tab_rooms'), '约球房页');

  const events: TrackEvent[] = [
    // Player 1 clicks AI from tab_ratings (click_header_ai should NOT double count clicks)
    makeEvent({
      ts: baseTs + 1000,
      event: 'click_header_ai',
      device_id: 'dev_p1',
      user_id: 'player_1',
      role: 'player',
      session_id: 'sess_p1',
      page: 'tab_ratings',
      props: { source_page: 'tab_ratings' },
    }),
    makeEvent({
      ts: baseTs + 1010,
      event: 'ai_bubble_click',
      device_id: 'dev_p1',
      user_id: 'player_1',
      role: 'player',
      session_id: 'sess_p1',
      page: 'tab_ratings',
      props: { source_page: 'tab_ratings', entry: 'header_ai_btn' },
    }),
    // Open & send without explicit source_page -> inferred chronologically from sess_p1 ('tab_ratings')
    makeEvent({
      ts: baseTs + 1200,
      event: 'ai_chat_open',
      device_id: 'dev_p1',
      user_id: 'player_1',
      role: 'player',
      session_id: 'sess_p1',
      page: 'sheet_ai_chat',
    }),
    makeEvent({
      ts: baseTs + 1500,
      event: 'ai_suggestion_use',
      device_id: 'dev_p1',
      user_id: 'player_1',
      role: 'player',
      session_id: 'sess_p1',
      page: 'sheet_ai_chat',
    }),
    makeEvent({
      ts: baseTs + 2000,
      event: 'ai_message_send',
      device_id: 'dev_p1',
      user_id: 'player_1',
      role: 'player',
      session_id: 'sess_p1',
      source: 'server',
    }),
    // Player 1 also clicks AI from tab_rooms
    makeEvent({
      ts: baseTs + 5000,
      event: 'ai_bubble_click',
      device_id: 'dev_p1',
      user_id: 'player_1',
      role: 'player',
      session_id: 'sess_p1',
      page: 'tab_rooms',
      props: { source_page: 'tab_rooms', entry: 'rooms_fab' },
    }),
    // Two distinct anonymous devices click AI from tab_profile
    makeEvent({
      ts: baseTs + 6000,
      event: 'ai_bubble_click',
      device_id: 'dev_anon_a',
      role: 'anonymous',
      session_id: 'sess_anon_a',
      page: 'tab_profile',
      props: { source_page: 'tab_profile' },
    }),
    makeEvent({
      ts: baseTs + 7000,
      event: 'ai_bubble_click',
      device_id: 'dev_anon_b',
      role: 'anonymous',
      session_id: 'sess_anon_b',
      page: 'tab_profile',
      props: { source_page: 'tab_profile' },
    }),
  ];

  const snap = aggregateDayEvents(dateKey, events, {});
  const features = buildFeaturesAnalytics({
    snapshots: [snap],
    period: 'daily',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
    memberProfiles: {
      player_1: {
        userId: 'player_1',
        nickname: '库里一号',
        account: 'YY01',
        jerseyNumber: '30',
        role: 'player',
      },
    },
  });

  assert.equal(features.aiScout.summary.clicks, 4);
  assert.equal(features.aiScout.summary.opens, 1);
  assert.equal(features.aiScout.summary.suggestions, 1);
  assert.equal(features.aiScout.summary.messages, 1);
  assert.equal(features.aiScout.summary.users, 3);
  assert.equal(features.aiScout.summary.anonymousDevices, 2);

  const profileSource = features.aiScout.bySourcePage.find((p) => p.page === 'tab_profile');
  const ratingsSource = features.aiScout.bySourcePage.find((p) => p.page === 'tab_ratings');
  const roomsSource = features.aiScout.bySourcePage.find((p) => p.page === 'tab_rooms');
  assert.ok(profileSource && ratingsSource && roomsSource);
  assert.equal(profileSource.clicks, 2);
  assert.equal(profileSource.shareRate, 0.5);
  assert.equal(ratingsSource.clicks, 1);
  assert.equal(ratingsSource.opens, 1);
  assert.equal(ratingsSource.suggestions, 1);
  assert.equal(ratingsSource.messages, 1);
  assert.equal(roomsSource.clicks, 1);

  assert.equal(features.aiScout.members.length, 2);
  const p1Member = features.aiScout.members.find((m) => m.userId === 'player_1');
  const anonMember = features.aiScout.members.find((m) => m.isAnonymous);
  assert.ok(p1Member && anonMember);
  assert.equal(p1Member.nickname, '库里一号');
  assert.equal(p1Member.clicks, 2);
  assert.equal(p1Member.messages, 1);
  assert.equal(p1Member.byPage.length, 2);
  assert.equal(anonMember.nickname, '未登录访客');
  assert.equal(anonMember.anonymousDevices, 2);
  assert.equal(anonMember.clicks, 2);

  const serialized = JSON.stringify(features.aiScout);
  assert.equal(serialized.includes('dev_anon_a'), false);
  assert.equal(serialized.includes('dev_anon_b'), false);
  assert.equal(serialized.includes('sess_p1'), false);
});

test('buildMembersAnalytics computes full-site member ranking, merges anonymous visitors, and never leaks device/session IDs', () => {
  const dateKey = '2026-12-10';
  const baseTs = Date.parse('2026-12-10T04:00:00.000Z');
  const nowMs = Date.parse('2026-12-10T06:00:00.000Z');

  const events: TrackEvent[] = [
    makeEvent({
      ts: baseTs + 1000,
      event: 'page_view',
      device_id: 'dev_u1',
      user_id: 'u1',
      role: 'player',
      session_id: 'sess_u1',
      page: 'tab_ratings',
    }),
    makeEvent({
      ts: baseTs + 2000,
      event: 'page_leave',
      device_id: 'dev_u1',
      user_id: 'u1',
      role: 'player',
      session_id: 'sess_u1',
      page: 'tab_ratings',
      props: { duration_ms: 25_000 },
    }),
    makeEvent({
      ts: baseTs + 3000,
      event: 'rating_star_submit',
      device_id: 'dev_u1',
      user_id: 'u1',
      role: 'player',
      session_id: 'sess_u1',
      source: 'server',
    }),
    makeEvent({
      ts: baseTs + 4000,
      event: 'ai_bubble_click',
      device_id: 'dev_u1',
      user_id: 'u1',
      role: 'player',
      session_id: 'sess_u1',
      page: 'tab_ratings',
      props: { source_page: 'tab_ratings' },
    }),
    makeEvent({
      ts: baseTs + 5000,
      event: 'page_view',
      device_id: 'dev_anon_1',
      role: 'anonymous',
      session_id: 'sess_anon_1',
      page: 'tab_rooms',
    }),
    makeEvent({
      ts: baseTs + 6000,
      event: 'page_view',
      device_id: 'dev_anon_2',
      role: 'anonymous',
      session_id: 'sess_anon_2',
      page: 'tab_rooms',
    }),
  ];

  const snap = aggregateDayEvents(dateKey, events, {});
  const res = buildMembersAnalytics({
    snapshots: [snap],
    period: 'daily',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
    memberProfiles: {
      u1: { userId: 'u1', nickname: '阿强', account: 'YY09', jerseyNumber: '9', role: 'player' },
    },
  });

  assert.equal(res.summary.loggedInUsers, 1);
  assert.equal(res.summary.anonymousDevices, 2);
  assert.equal(res.summary.aiActiveUsers, 1);
  assert.equal(res.members.length, 2);

  const u1 = res.members.find((m) => m.userId === 'u1');
  const anon = res.members.find((m) => m.isAnonymous);
  assert.ok(u1 && anon);
  assert.equal(u1.nickname, '阿强');
  assert.equal(u1.pv, 1);
  assert.equal(u1.totalDurationMs, 25_000);
  assert.equal(u1.featureCount, 2);
  assert.equal(u1.aiClicks, 1);
  assert.equal(u1.aiByPage[0].page, 'tab_ratings');
  assert.equal(u1.topPages[0].page, 'tab_ratings');
  assert.deepEqual(
    u1.topFeatures.map((f) => f.event).sort(),
    ['ai_bubble_click', 'rating_star_submit'],
  );
  assert.equal(anon.anonymousDevices, 2);
  assert.equal(anon.pv, 2);

  const serialized = JSON.stringify(res);
  for (const forbidden of ['dev_u1', 'dev_anon_1', 'dev_anon_2', 'sess_u1', 'sess_anon_1']) {
    assert.equal(serialized.includes(forbidden), false, `must not leak ${forbidden}`);
  }
});

test('registers 5 new events and maps new AI source pages & entry labels accurately', () => {
  assert.deepEqual(getEventDef('ai_leaderboard_digest_click'), {
    name: 'ai_leaderboard_digest_click',
    label: '点击榜单AI锐评',
    category: 'feature',
    module: 'ai',
  });
  assert.deepEqual(getEventDef('ai_player_scout_open'), {
    name: 'ai_player_scout_open',
    label: '详情页唤起AI球探',
    category: 'feature',
    module: 'ai',
  });
  assert.deepEqual(getEventDef('ai_comment_assist_open'), {
    name: 'ai_comment_assist_open',
    label: '触发AI帮写短评',
    category: 'feature',
    module: 'ai',
  });
  assert.deepEqual(getEventDef('ai_comment_assist_pick'), {
    name: 'ai_comment_assist_pick',
    label: '采纳AI帮写短评',
    category: 'feature',
    module: 'ai',
  });
  assert.deepEqual(getEventDef('leaderboard_award_click'), {
    name: 'leaderboard_award_click',
    label: '点击荣誉看板卡片',
    category: 'feature',
    module: 'other',
  });

  assert.equal(resolveAiSourcePage({ props: { entry: 'leaderboard_digest' } }), 'leaderboard_digest');
  assert.equal(resolveAiSourcePage({ props: { entry: 'player_detail_scout' } }), 'player_detail_scout');
  assert.equal(resolveAiSourcePage({ props: { entry: 'player_detail_assist' } }), 'player_detail_assist');
  assert.equal(resolveAiSourcePage({ props: { entry: 'sheet_player_detail' } }), 'sheet_player_detail');
  assert.equal(resolveAiSourcePage({ props: { entry: 'leaderboard_header' } }), 'tab_leaderboard');

  assert.equal(getAiSourcePageLabel('sheet_player_detail'), '球员详情页');
  assert.equal(getAiSourcePageLabel('leaderboard_digest'), '榜单 AI 锐评');
  assert.equal(getAiSourcePageLabel('player_detail_scout'), '详情页 AI 球探');
  assert.equal(getAiSourcePageLabel('player_detail_assist'), '详情页 AI 帮写');
  assert.equal(getAiSourcePageLabel('tab_leaderboard'), '热度榜页');
});

test('aggregates likeSurfaces and aiScenes with backward compatibility for legacy snapshots', () => {
  const dateKey = '2026-12-10';
  const baseTs = Date.parse('2026-12-10T04:00:00.000Z');
  const nowMs = Date.parse('2026-12-10T06:00:00.000Z');

  const events: TrackEvent[] = [
    // Likes across all surfaces
    makeEvent({
      ts: baseTs + 1000,
      event: 'rating_comment_like',
      device_id: 'd1',
      user_id: 'u1',
      session_id: 's1',
      source: 'server',
      props: { surface: 'feed' },
    }),
    makeEvent({
      ts: baseTs + 1100,
      event: 'rating_comment_like',
      device_id: 'd2',
      user_id: 'u2',
      session_id: 's2',
      source: 'server',
      props: { surface: 'feed' },
    }),
    makeEvent({
      ts: baseTs + 1200,
      event: 'rating_comment_like',
      device_id: 'd1',
      user_id: 'u1',
      session_id: 's1',
      source: 'server',
      props: { surface: 'detail' },
    }),
    makeEvent({
      ts: baseTs + 1300,
      event: 'rating_comment_like',
      device_id: 'd1',
      user_id: 'u1',
      session_id: 's1',
      source: 'server',
      props: { surface: 'detail_dbltap' },
    }),
    makeEvent({
      ts: baseTs + 1400,
      event: 'rating_comment_like',
      device_id: 'd3',
      user_id: 'u3',
      session_id: 's3',
      source: 'server',
    }),

    // New AI scene events + session attribution into aiScout
    makeEvent({
      ts: baseTs + 2000,
      event: 'ai_player_scout_open',
      device_id: 'd1',
      user_id: 'u1',
      session_id: 's1',
      page: 'sheet_player_detail',
    }),
    makeEvent({
      ts: baseTs + 2100,
      event: 'ai_chat_open',
      device_id: 'd1',
      user_id: 'u1',
      session_id: 's1',
      page: 'sheet_ai_chat',
    }),
    makeEvent({
      ts: baseTs + 2200,
      event: 'ai_message_send',
      device_id: 'd1',
      user_id: 'u1',
      session_id: 's1',
      source: 'server',
    }),
    makeEvent({
      ts: baseTs + 3000,
      event: 'ai_comment_assist_open',
      device_id: 'd2',
      user_id: 'u2',
      session_id: 's2',
      page: 'sheet_player_detail',
    }),
    makeEvent({
      ts: baseTs + 3100,
      event: 'ai_comment_assist_open',
      device_id: 'd2',
      user_id: 'u2',
      session_id: 's2',
      page: 'sheet_player_detail',
    }),
    makeEvent({
      ts: baseTs + 3200,
      event: 'ai_comment_assist_pick',
      device_id: 'd2',
      user_id: 'u2',
      session_id: 's2',
      page: 'sheet_player_detail',
      props: { style: '整活' },
    }),
    makeEvent({
      ts: baseTs + 4000,
      event: 'ai_leaderboard_digest_click',
      device_id: 'd3',
      user_id: 'u3',
      session_id: 's3',
      page: 'tab_leaderboard',
    }),
    makeEvent({
      ts: baseTs + 4500,
      event: 'leaderboard_award_click',
      device_id: 'd3',
      user_id: 'u3',
      session_id: 's3',
      page: 'tab_leaderboard',
      props: { award: 'hot_topic' },
    }),
    makeEvent({
      ts: baseTs + 4600,
      event: 'leaderboard_award_click',
      device_id: 'd4',
      role: 'anonymous',
      session_id: 's4',
      page: 'tab_leaderboard',
      props: { award: 'top_comment' },
    }),
  ];

  const todaySnap = aggregateDayEvents(dateKey, events, {});
  assert.equal(todaySnap.version, 2);

  // Legacy snapshot from earlier in the same week without likeSurfaces or aiBySourcePage
  const legacySnap: DailyAnalyticsSnapshot = {
    version: 1,
    dateKey: '2026-12-09',
    updatedAt: '2026-12-09T12:00:00.000Z',
    byRole: {
      player: {
        pv: 2,
        deviceIds: ['d1'],
        userIds: ['u1'],
        actorIds: ['u:u1'],
        newDeviceIds: [],
        sessionCount: 1,
        bounceSessionCount: 0,
        totalDurationMs: 10_000,
        durationCount: 1,
        pages: {},
        clicks: {},
        features: {
          rating_comment_like: { count: 3, actorIds: ['u:u1'] },
          ai_player_scout_open: { count: 1, actorIds: ['u:u1'] },
        },
        deviceEnvs: {},
      },
    },
  };

  const weeklyFeatures = buildFeaturesAnalytics({
    snapshots: [legacySnap, todaySnap],
    period: 'weekly',
    offset: 0,
    role: 'all',
    trackingEnabled: true,
    nowMs,
  });

  // likeSurfaces merges new breakdown + legacy likes attributed to 'other'
  assert.deepEqual(weeklyFeatures.likeSurfaces, {
    feed: 2,
    detail: 1,
    detail_dbltap: 1,
    other: 4, // 1 untagged on Dec 10 + 3 legacy on Dec 09
  });

  // aiScenes deduplicates users across days (u1 triggered playerScout on both Dec 09 & Dec 10 -> 1 user, 2 opens)
  assert.deepEqual(weeklyFeatures.aiScenes, {
    playerScoutOpens: 2,
    playerScoutUsers: 1,
    commentAssistOpens: 2,
    commentAssistUsers: 1,
    commentAssistPicks: 1,
    commentAssistPickUsers: 1,
    leaderboardDigestClicks: 1,
    leaderboardDigestUsers: 1,
    leaderboardAwardClicks: 2,
    leaderboardAwardUsers: 2, // u:u3 + d:d4
  });

  // aiScout bySourcePage captures all 3 new AI scenes and carries session attribution for ai_chat_open/ai_message_send
  const scoutSource = weeklyFeatures.aiScout.bySourcePage.find(
    (s) => s.page === 'player_detail_scout',
  );
  const assistSource = weeklyFeatures.aiScout.bySourcePage.find(
    (s) => s.page === 'player_detail_assist',
  );
  const digestSource = weeklyFeatures.aiScout.bySourcePage.find(
    (s) => s.page === 'leaderboard_digest',
  );
  assert.ok(scoutSource && assistSource && digestSource);
  assert.equal(scoutSource.label, '详情页 AI 球探');
  assert.equal(scoutSource.clicks, 1);
  assert.equal(scoutSource.opens, 1);
  assert.equal(scoutSource.messages, 1);
  assert.equal(assistSource.label, '详情页 AI 帮写');
  assert.equal(assistSource.clicks, 2);
  assert.equal(assistSource.suggestions, 1);
  assert.equal(digestSource.label, '榜单 AI 锐评');
  assert.equal(digestSource.clicks, 1);
  assert.equal(weeklyFeatures.aiScout.summary.users, 3); // u1, u2, u3
});
