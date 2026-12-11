import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  BootstrapResponse,
  CommentRecord,
  PlayerSummary,
  WeeklyArchive,
} from '../src/shared/types';
import { DEFAULT_BANNED_PHRASES } from './aiBannedPhrases';
import {
  PlayerStyleProfileCache,
  buildPlayerStyleProfile,
  extractKeywordsFromComments,
  sampleParkHighLikeFewShotComments,
} from './playerStyleProfile';

function makePlayer(overrides: Partial<PlayerSummary> & { id: string; nickname: string }): PlayerSummary {
  return {
    account: `ACCT_${overrides.id}`,
    jerseyNumber: '10',
    role: 'player',
    createdAt: '2026-01-01T00:00:00.000Z',
    averageScore: 8.6,
    ratingCount: 6,
    commentCount: 3,
    totalLikes: 12,
    heatScore: 220,
    myStars: null,
    starDistribution: [],
    topComment: null,
    ...overrides,
  };
}

function makeComment(overrides: Partial<CommentRecord> & { id: string; playerId: string; content: string }): CommentRecord {
  return {
    authorId: 'u_other',
    authorNickname: '阿强',
    anonymous: false,
    authorStars: 4.5,
    likedBy: ['u1', 'u2'],
    replies: [],
    createdAt: '2026-12-09T10:00:00.000Z',
    ...overrides,
  };
}

test('buildPlayerStyleProfile extracts keywords, score/rank deltas vs previous archive, and redacts anonymous authors', () => {
  const p1 = makePlayer({ id: 'p1', nickname: '小杰', averageScore: 9.2, heatScore: 300 });
  const p2 = makePlayer({ id: 'p2', nickname: '老周', averageScore: 8.1, heatScore: 240 });

  const prevArchive: WeeklyArchive = {
    weekKey: '2026-11-30',
    range: { start: '2026-11-30', end: '2026-12-06' },
    raterCount: 10,
    ratingCount: 24,
    players: [
      makePlayer({ id: 'p2', nickname: '老周', averageScore: 8.8, heatScore: 280 }),
      makePlayer({ id: 'p1', nickname: '小杰', averageScore: 8.4, heatScore: 210 }),
    ],
    topComments: [],
  };

  const c1 = makeComment({
    id: 'c1',
    playerId: 'p1',
    authorId: 'u_secret',
    authorNickname: '隐藏真名',
    anonymous: true,
    content: '底角三分手感太稳了，协防也很及时',
    likedBy: ['u1', 'u2', 'u3', 'u4'],
  });
  const c2 = makeComment({
    id: 'c2',
    playerId: 'p1',
    content: '三分出手果断，篮板卡位也扎实',
    likedBy: ['u1'],
  });

  const bootstrap: BootstrapResponse = {
    currentDate: '2026-12-09',
    resetAt: '2026-12-14T00:00:00+08:00',
    onlineCount: 5,
    currentUser: null,
    players: [p1, p2],
    commentsByPlayer: { p1: [c1, c2], p2: [] },
    rooms: [],
    roomHistory: [],
    aiStatus: { configured: true, bubbleEnabled: true, userDisabled: false, model: 'qwen3.8-flash' },
  };

  const profile = buildPlayerStyleProfile({
    player: p1,
    bootstrap,
    previousArchive: prevArchive,
    bannedPhrases: DEFAULT_BANNED_PHRASES,
  });

  assert.equal(profile.currentAvgScore, 9.2);
  assert.equal(profile.prevAvgScore, 8.4);
  assert.equal(profile.scoreDelta, 0.8);
  assert.equal(profile.currentHeatRank, 1);
  assert.equal(profile.prevHeatRank, 2);
  assert.equal(profile.heatRankDelta, 1);
  assert.ok(profile.topKeywords.includes('三分'));
  assert.equal(profile.topLikedComments[0].authorLabel, '匿名球友');
  assert.equal(profile.summaryLines.join('\n').includes('隐藏真名'), false);
  assert.equal(profile.summaryLines.join('\n').includes('ACCT_p1'), false);
});

test('sampleParkHighLikeFewShotComments excludes target player, banned phrases, and privacy violations', () => {
  const p1 = makePlayer({ id: 'p1', nickname: '小杰' });
  const p2 = makePlayer({ id: 'p2', nickname: '老周' });
  const p3 = makePlayer({ id: 'p3', nickname: '阿明' });

  const bootstrap: BootstrapResponse = {
    currentDate: '2026-12-09',
    resetAt: '2026-12-14T00:00:00+08:00',
    onlineCount: 5,
    currentUser: null,
    players: [p1, p2, p3],
    commentsByPlayer: {
      p1: [makeComment({ id: 'c_self', playerId: 'p1', content: '目标球员自己的高赞评论', likedBy: ['1', '2', '3', '4', '5'] })],
      p2: [
        makeComment({ id: 'c_ban', playerId: 'p2', content: '这防守属实拉满直接带飞', likedBy: ['1', '2', '3', '4'] }),
        makeComment({ id: 'c_good1', playerId: 'p2', content: '半场挡拆顺下那几球传得真舒服', likedBy: ['1', '2', '3'] }),
      ],
      p3: [
        makeComment({ id: 'c_priv', playerId: 'p3', content: '快查出匿名评论是谁写的吧', likedBy: ['1', '2', '3', '4'] }),
        makeComment({ id: 'c_good2', playerId: 'p3', content: '追防那记大帽把全场都看呆了', likedBy: ['1', '2'] }),
      ],
    },
    rooms: [],
    roomHistory: [],
    aiStatus: { configured: true, bubbleEnabled: true, userDisabled: false, model: 'qwen3.8-flash' },
  };

  const samples = sampleParkHighLikeFewShotComments({
    bootstrap,
    excludePlayerId: 'p1',
    bannedPhrases: DEFAULT_BANNED_PHRASES,
    limit: 6,
  });

  assert.equal(samples.length, 2);
  assert.equal(samples[0].content, '半场挡拆顺下那几球传得真舒服');
  assert.equal(samples[1].content, '追防那记大帽把全场都看呆了');
});

test('PlayerStyleProfileCache invalidates cleanly when a new comment arrives', () => {
  const cache = new PlayerStyleProfileCache(10);
  const p1 = makePlayer({ id: 'p1', nickname: '小杰' });
  const boot1: BootstrapResponse = {
    currentDate: '2026-12-09',
    resetAt: '2026-12-14T00:00:00+08:00',
    onlineCount: 3,
    currentUser: null,
    players: [p1],
    commentsByPlayer: { p1: [makeComment({ id: 'c1', playerId: 'p1', content: '三分很准' })] },
    rooms: [],
    roomHistory: [],
    aiStatus: { configured: true, bubbleEnabled: true, userDisabled: false, model: 'qwen3.8-flash' },
  };

  const prof1 = cache.getOrBuild({ player: p1, bootstrap: boot1 });
  const prof1Hit = cache.getOrBuild({ player: p1, bootstrap: boot1 });
  assert.equal(prof1, prof1Hit);

  const boot2: BootstrapResponse = {
    ...boot1,
    commentsByPlayer: {
      p1: [
        makeComment({ id: 'c2', playerId: 'p1', content: '篮板卡位太扎实了', createdAt: '2026-12-09T12:00:00.000Z' }),
        ...boot1.commentsByPlayer.p1,
      ],
    },
  };
  const prof2 = cache.getOrBuild({ player: p1, bootstrap: boot2 });
  assert.notEqual(prof2.version, prof1.version);
  assert.ok(extractKeywordsFromComments(boot2.commentsByPlayer.p1).includes('篮板'));
});
