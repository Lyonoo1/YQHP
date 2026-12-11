import assert from 'node:assert/strict';
import test from 'node:test';
import { computeWeeklyAwards } from './leaderboardAwards';
import type { CommentRecord, MatchRoom, PlayerSummary } from './types';

function makePlayer(overrides: Partial<PlayerSummary> & { id: string; nickname: string }): PlayerSummary {
  return {
    account: overrides.id,
    jerseyNumber: '23',
    role: 'player',
    createdAt: '2026-12-01T00:00:00.000Z',
    averageScore: null,
    ratingCount: 0,
    commentCount: 0,
    totalLikes: 0,
    heatScore: 0,
    myStars: null,
    starDistribution: [5, 4, 3, 2, 1].map((stars) => ({ stars, count: 0, percent: 0 })),
    topComment: null,
    ...overrides,
  };
}

function makeComment(overrides: Partial<CommentRecord> & { id: string; playerId: string }): CommentRecord {
  return {
    authorId: 'u_author',
    authorNickname: '球友A',
    authorStars: 5,
    content: '今天表现太炸裂了',
    likedBy: [],
    replies: [],
    createdAt: '2026-12-10T12:00:00.000Z',
    ...overrides,
  };
}

function makeBasketballRoom(
  overrides: Partial<MatchRoom> & { id: string; endedAt: string; memberIds: string[] },
): MatchRoom {
  const { memberIds, ...rest } = overrides;
  return {
    roomKind: 'basketball',
    title: '园区 3v3',
    courtNote: '东区半场',
    courtType: 'half',
    mode: 'half_3v3',
    teamSize: 3,
    benchLimit: 4,
    status: 'ended',
    creatorId: memberIds[0] ?? 'u1',
    creatorNickname: '房主',
    redTeam: memberIds.slice(0, 3).map((userId) => ({
      userId,
      nickname: userId,
      jerseyNumber: '1',
      joinedAt: rest.endedAt,
    })),
    blueTeam: memberIds.slice(3, 6).map((userId) => ({
      userId,
      nickname: userId,
      jerseyNumber: '2',
      joinedAt: rest.endedAt,
    })),
    bench: memberIds.slice(6).map((userId) => ({
      userId,
      nickname: userId,
      jerseyNumber: '3',
      joinedAt: rest.endedAt,
    })),
    createdAt: rest.endedAt,
    ...rest,
  };
}

test('computeWeeklyAwards returns empty array when no data exists', () => {
  const players = [
    makePlayer({ id: 'p1', nickname: '科比' }),
    makePlayer({ id: 'p2', nickname: '库里' }),
  ];

  const awards = computeWeeklyAwards({
    players,
    commentsByPlayer: {},
    roomHistory: [],
    currentDate: '2026-12-11',
  });

  assert.deepEqual(awards, []);
});

test('computeWeeklyAwards excludes spectators and hidden super_admin from all awards', () => {
  const players = [
    makePlayer({
      id: 'admin',
      nickname: '超管',
      role: 'super_admin',
      hiddenFromRoster: true,
      commentCount: 10,
      ratingCount: 5,
      averageScore: 6.0,
      starDistribution: [
        { stars: 5, count: 3, percent: 60 },
        { stars: 4, count: 0, percent: 0 },
        { stars: 3, count: 0, percent: 0 },
        { stars: 2, count: 0, percent: 0 },
        { stars: 1, count: 2, percent: 40 },
      ],
    }),
    makePlayer({
      id: 'spec',
      nickname: '观众甲',
      role: 'spectator',
      commentCount: 8,
    }),
  ];

  const awards = computeWeeklyAwards({
    players,
    commentsByPlayer: {
      admin: [makeComment({ id: 'c1', playerId: 'admin', likedBy: ['a', 'b', 'c'] })],
    },
    roomHistory: [
      makeBasketballRoom({ id: 'r1', endedAt: '2026-12-10T12:00:00.000Z', memberIds: ['admin', 'spec'] }),
    ],
    currentDate: '2026-12-11',
  });

  assert.deepEqual(awards, []);
});

test('computeWeeklyAwards computes all 4 awards accurately and respects anonymity', () => {
  const p1 = makePlayer({
    id: 'p1',
    nickname: '张大帅',
    jerseyNumber: '11',
    averageScore: 8.6,
    ratingCount: 4,
    commentCount: 4,
    heatScore: 220,
    starDistribution: [
      { stars: 5, count: 3, percent: 75 },
      { stars: 4, count: 1, percent: 25 },
      { stars: 3, count: 0, percent: 0 },
      { stars: 2, count: 0, percent: 0 },
      { stars: 1, count: 0, percent: 0 },
    ],
  });

  const p2 = makePlayer({
    id: 'p2',
    nickname: '李神射',
    jerseyNumber: '30',
    averageScore: 6.2,
    ratingCount: 4,
    commentCount: 1,
    heatScore: 180,
    starDistribution: [
      { stars: 5, count: 2, percent: 50 },
      { stars: 4, count: 0, percent: 0 },
      { stars: 3, count: 0, percent: 0 },
      { stars: 2, count: 0, percent: 0 },
      { stars: 1, count: 2, percent: 50 },
    ],
  });

  const p3 = makePlayer({
    id: 'p3',
    nickname: '王铁人',
    jerseyNumber: '7',
    averageScore: 9.0,
    ratingCount: 2, // < 3 ratings: must NOT win most_controversial
    commentCount: 0,
    heatScore: 150,
    starDistribution: [
      { stars: 5, count: 1, percent: 50 },
      { stars: 4, count: 0, percent: 0 },
      { stars: 3, count: 0, percent: 0 },
      { stars: 2, count: 0, percent: 0 },
      { stars: 1, count: 1, percent: 50 },
    ],
  });

  const commentsByPlayer: Record<string, CommentRecord[]> = {
    p1: [
      makeComment({
        id: 'c_bright',
        playerId: 'p1',
        authorId: 'p2',
        authorNickname: '李神射',
        anonymous: true,
        content: '今天三分线外一步抬手就有，篮筐像大海',
        likedBy: ['u1', 'u2', 'u3'],
        replies: [
          {
            id: 'rep1',
            commentId: 'c_bright',
            playerId: 'p1',
            authorId: 'p3',
            authorNickname: '王铁人',
            content: '确实无解',
            likedBy: [],
            createdAt: '2026-12-10T13:00:00.000Z',
          },
          {
            id: 'rep2',
            commentId: 'c_bright',
            playerId: 'p1',
            authorId: 'p1',
            authorNickname: '张大帅',
            content: '全靠队友喂饼',
            likedBy: [],
            createdAt: '2026-12-10T13:05:00.000Z',
          },
        ],
      }),
      makeComment({
        id: 'c_other',
        playerId: 'p1',
        authorId: 'p3',
        authorNickname: '王铁人',
        content: '稳健大腿',
        likedBy: ['u1'],
      }),
    ],
    p2: [
      makeComment({
        id: 'c_p2',
        playerId: 'p2',
        authorId: 'p1',
        authorNickname: '张大帅',
        content: '神一场鬼一场',
        likedBy: [],
      }),
    ],
  };

  const roomHistory: MatchRoom[] = [
    // Within 7 days (2026-12-05 ~ 2026-12-11)
    makeBasketballRoom({ id: 'r1', endedAt: '2026-12-10T12:00:00.000Z', memberIds: ['p3', 'p1'] }),
    makeBasketballRoom({ id: 'r2', endedAt: '2026-12-08T12:00:00.000Z', memberIds: ['p3', 'p2'] }),
    // Older than 7 days (should be ignored)
    makeBasketballRoom({ id: 'r_old', endedAt: '2026-12-01T12:00:00.000Z', memberIds: ['p1', 'p2'] }),
    // Dining room (should be ignored)
    {
      ...makeBasketballRoom({ id: 'r_dining', endedAt: '2026-12-10T15:00:00.000Z', memberIds: ['p1'] }),
      roomKind: 'dining',
      mode: 'dining',
      courtType: 'dining',
    },
  ];

  const awards = computeWeeklyAwards({
    players: [p1, p2, p3],
    commentsByPlayer,
    roomHistory,
    currentDate: '2026-12-11',
  });

  assert.equal(awards.length, 4);

  const discussed = awards.find((a) => a.kind === 'most_discussed');
  assert.ok(discussed);
  assert.equal(discussed.playerId, 'p1');
  assert.match(discussed.headline, /4/);

  const brightest = awards.find((a) => a.kind === 'brightest_comment');
  assert.ok(brightest);
  assert.equal(brightest.commentId, 'c_bright');
  assert.equal(brightest.playerId, 'p1');
  assert.equal(brightest.commentAuthor, '匿名球友');
  assert.equal(brightest.likeCount, 3);

  const controversial = awards.find((a) => a.kind === 'most_controversial');
  assert.ok(controversial);
  assert.equal(controversial.playerId, 'p2');
  assert.match(controversial.headline, /5★ ~ 1★/);

  const ironman = awards.find((a) => a.kind === 'park_ironman');
  assert.ok(ironman);
  assert.equal(ironman.playerId, 'p3');
  assert.match(ironman.headline, /2 局/);
});

test('computeWeeklyAwards hides most_controversial when all ratings are identical and picks fallback comment when 0 likes', () => {
  const p1 = makePlayer({
    id: 'p1',
    nickname: '满分哥',
    averageScore: 10.0,
    ratingCount: 5,
    commentCount: 2,
    starDistribution: [
      { stars: 5, count: 5, percent: 100 },
      { stars: 4, count: 0, percent: 0 },
      { stars: 3, count: 0, percent: 0 },
      { stars: 2, count: 0, percent: 0 },
      { stars: 1, count: 0, percent: 0 },
    ],
  });

  const awards = computeWeeklyAwards({
    players: [p1],
    commentsByPlayer: {
      p1: [
        makeComment({
          id: 'c_short_new',
          playerId: 'p1',
          authorId: 'p1',
          authorNickname: '满分哥',
          content: '很强',
          likedBy: [],
          createdAt: '2026-12-11T09:00:00.000Z',
        }),
        makeComment({
          id: 'c_long_prev',
          playerId: 'p1',
          authorId: 'p1',
          authorNickname: '满分哥',
          content: '今天攻防一体，关键球直接接管比赛',
          likedBy: [],
          createdAt: '2026-12-10T09:00:00.000Z',
        }),
      ],
    },
    roomHistory: [],
    currentDate: '2026-12-11',
  });

  assert.equal(
    awards.find((a) => a.kind === 'most_controversial'),
    undefined,
  );
  const brightest = awards.find((a) => a.kind === 'brightest_comment');
  assert.ok(brightest);
  assert.equal(brightest.commentId, 'c_long_prev');
  assert.equal(brightest.likeCount, 0);
});
