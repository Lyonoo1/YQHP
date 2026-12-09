import test from 'node:test';
import assert from 'node:assert/strict';
import type { MatchRoom, PlayerSummary } from '../shared/types';
import {
  filterRatingFeedPlayers,
  getRatingQuickFilterLabel,
  getTodayBasketballPlayerIds,
} from './ratingFeedFilter';

function makePlayer(overrides: Partial<PlayerSummary> & { id: string; nickname: string }): PlayerSummary {
  return {
    account: overrides.id.toUpperCase(),
    jerseyNumber: '10',
    avatarBg: '#C60100',
    role: 'player',
    createdAt: '2026-12-09T00:00:00+08:00',
    ratingCount: 0,
    averageScore: null,
    heatScore: 0,
    commentCount: 0,
    totalLikes: 0,
    myStars: null,
    myWeeklyRatingCount: 0,
    starDistribution: [
      { stars: 5, count: 0, percent: 0 },
      { stars: 4, count: 0, percent: 0 },
      { stars: 3, count: 0, percent: 0 },
      { stars: 2, count: 0, percent: 0 },
      { stars: 1, count: 0, percent: 0 },
    ],
    topComment: null,
    ...overrides,
  };
}

function makeSlot(userId: string, nickname: string) {
  return {
    userId,
    nickname,
    jerseyNumber: '1',
    avatarBg: '#C60100',
    joinedAt: '2026-12-09T10:00:00+08:00',
  };
}

function makeRoom(overrides: Partial<MatchRoom> & { id: string }): MatchRoom {
  return {
    title: '晚场3v3',
    roomKind: 'basketball',
    courtType: 'half',
    mode: 'half_3v3',
    teamSize: 3,
    benchLimit: 4,
    status: 'recruiting',
    creatorId: 'p1',
    creatorNickname: '一号',
    courtNote: 'A场',
    scheduledAt: '2026-12-09T19:00:00+08:00',
    redTeam: [makeSlot('p1', '一号'), null, null],
    blueTeam: [makeSlot('p2', '二号'), null, null],
    bench: [],
    invites: [],
    createdAt: '2026-12-09T10:00:00+08:00',
    ...overrides,
  };
}

test('getTodayBasketballPlayerIds includes active and ended today basketball players and excludes dining rooms', () => {
  const today = '2026-12-09';
  const rooms: MatchRoom[] = [
    makeRoom({
      id: 'bball-active',
      roomKind: 'basketball',
      scheduledAt: '2026-12-09T19:00:00+08:00',
      redTeam: [makeSlot('p1', '一号'), null, null],
      blueTeam: [null, null, null],
    }),
    makeRoom({
      id: 'dining-today',
      roomKind: 'dining',
      mode: 'dining',
      scheduledAt: '2026-12-09T20:00:00+08:00',
      redTeam: [makeSlot('p4', '四号')],
      blueTeam: [],
    }),
    makeRoom({
      id: 'bball-tomorrow',
      roomKind: 'basketball',
      scheduledAt: '2026-12-10T19:00:00+08:00',
      redTeam: [makeSlot('p5', '五号'), null, null],
      blueTeam: [null, null, null],
    }),
  ];
  const history: MatchRoom[] = [
    makeRoom({
      id: 'bball-ended-today',
      roomKind: 'basketball',
      status: 'ended',
      scheduledAt: '2026-12-09T12:00:00+08:00',
      endedAt: '2026-12-09T14:00:00+08:00',
      redTeam: [makeSlot('p3', '三号'), null, null],
      blueTeam: [null, null, null],
    }),
  ];

  const ids = getTodayBasketballPlayerIds(rooms, history, today);
  assert.deepEqual(Array.from(ids).sort(), ['p1', 'p3']);
});

test('filterRatingFeedPlayers filters by quickFilter, excludes self on unrated_today, and retains pinnedPlayerIds', () => {
  const players: PlayerSummary[] = [
    makePlayer({ id: 'me', nickname: '我自己', jerseyNumber: '0', myStars: null, commentCount: 0, heatScore: 1 }),
    makePlayer({ id: 'p1', nickname: '科比', jerseyNumber: '24', myStars: null, commentCount: 2, heatScore: 3 }),
    makePlayer({ id: 'p2', nickname: '库里', jerseyNumber: '30', myStars: 5, commentCount: 0, heatScore: 2 }),
    makePlayer({ id: 'p3', nickname: '杜兰特', jerseyNumber: '35', myStars: 4, commentCount: 1, heatScore: 4 }),
  ];

  // unrated_today excludes self and already-rated players
  const unrated = filterRatingFeedPlayers({
    players,
    query: '',
    quickFilter: 'unrated_today',
    currentUserId: 'me',
    todayBasketballPlayerIds: new Set(['p2']),
  });
  assert.deepEqual(
    unrated.map((p) => p.id),
    ['p1'],
  );

  // pinnedPlayerIds keeps p2 in place after rating under unrated_today
  const unratedPinned = filterRatingFeedPlayers({
    players,
    query: '',
    quickFilter: 'unrated_today',
    currentUserId: 'me',
    todayBasketballPlayerIds: new Set(['p2']),
    pinnedPlayerIds: new Set(['p2']),
  });
  assert.deepEqual(
    unratedPinned.map((p) => p.id),
    ['p1', 'p2'],
  );

  // playing_today matches today basketball participants
  const matchToday = filterRatingFeedPlayers({
    players,
    query: '',
    quickFilter: 'playing_today',
    currentUserId: 'me',
    todayBasketballPlayerIds: new Set(['p2', 'p3']),
  });
  assert.deepEqual(
    matchToday.map((p) => p.id),
    ['p3', 'p2'],
  );

  // no_comments matches commentCount === 0 plus pinned players
  const noComments = filterRatingFeedPlayers({
    players,
    query: '',
    quickFilter: 'no_comments',
    currentUserId: 'me',
    todayBasketballPlayerIds: new Set(),
    pinnedPlayerIds: new Set(['p3']),
  });
  assert.deepEqual(
    noComments.map((p) => p.id),
    ['p3', 'p2', 'me'],
  );

  // Combines with text query
  const combined = filterRatingFeedPlayers({
    players,
    query: '30',
    quickFilter: 'no_comments',
    currentUserId: 'me',
    todayBasketballPlayerIds: new Set(),
  });
  assert.deepEqual(
    combined.map((p) => p.id),
    ['p2'],
  );

  assert.equal(getRatingQuickFilterLabel('unrated_today'), '今日未评');
  assert.equal(getRatingQuickFilterLabel('playing_today'), '今日有球');
  assert.equal(getRatingQuickFilterLabel('no_comments'), '暂无热评');
});
