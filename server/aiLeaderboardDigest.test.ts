import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AiStore } from './aiStore';
import { AiBannedPhrasesStore, DEFAULT_BANNED_PHRASES } from './aiBannedPhrases';
import { ParkHupuStore } from './store';
import {
  AiLeaderboardDigestService,
  DIGEST_CACHE_TTL_MS,
  buildDigestFactIndex,
  hasGrammarOrNicknameSpliceIssue,
  parseLeaderboardDigestJson,
  verifyDigestFacts,
} from './aiLeaderboardDigest';
import type { BootstrapResponse, CommentRecord, PlayerSummary } from '../src/shared/types';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-digest-test-'));
}

function makePlayer(overrides: Partial<PlayerSummary> & { id: string; nickname: string }): PlayerSummary {
  return {
    account: `ACC_${overrides.id.toUpperCase()}`,
    jerseyNumber: '08',
    role: 'player',
    createdAt: '2026-01-01T00:00:00.000Z',
    averageScore: 8.8,
    ratingCount: 4,
    commentCount: 2,
    totalLikes: 6,
    heatScore: 180,
    myStars: null,
    starDistribution: [],
    topComment: null,
    ...overrides,
  };
}

function makeBootstrap(overrides?: Partial<BootstrapResponse>): BootstrapResponse {
  const p1 = makePlayer({
    id: 'p1',
    account: 'SECRET_ACCT_01',
    nickname: '老詹',
    jerseyNumber: '23',
    averageScore: 9.4,
    ratingCount: 6,
    commentCount: 5,
    totalLikes: 14,
    heatScore: 260,
    topComment: {
      id: 'c1',
      authorNickname: '匿名球友',
      anonymous: true,
      content: '推土机突破完全挡不住',
      likeCount: 9,
    },
  });
  const p2 = makePlayer({
    id: 'p2',
    account: 'SECRET_ACCT_02',
    nickname: '铁匠哥',
    jerseyNumber: '11',
    averageScore: 5.8,
    ratingCount: 5,
    commentCount: 3,
    totalLikes: 4,
    heatScore: 165,
    topComment: {
      id: 'c2',
      authorNickname: '老詹',
      anonymous: false,
      content: '今天打铁声响彻西区球场',
      likeCount: 4,
    },
  });
  const p3 = makePlayer({
    id: 'p3',
    account: 'SECRET_ACCT_03',
    nickname: '小杰',
    jerseyNumber: '09',
    averageScore: 8.2,
    ratingCount: 4,
    commentCount: 2,
    totalLikes: 5,
    heatScore: 150,
  });

  const cSelf: CommentRecord = {
    id: 'c_self_roast',
    playerId: 'p2',
    authorId: 'p2', // self-deprecating comment by player himself!
    authorNickname: '铁匠哥',
    anonymous: false,
    authorStars: 1,
    content: '我自己今天打得像垃圾一样',
    likedBy: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'],
    replies: [],
    createdAt: '2026-12-09T09:00:00+08:00',
  };
  const cExternal: CommentRecord = {
    id: 'c2',
    playerId: 'p2',
    authorId: 'p1',
    authorNickname: '老詹',
    anonymous: false,
    authorStars: 3,
    content: '今天打铁声响彻西区球场',
    likedBy: ['u1', 'u2', 'u3', 'u4'],
    replies: [],
    createdAt: '2026-12-09T10:00:00+08:00',
  };

  return {
    currentDate: '2026-12-09',
    resetAt: '2026-12-14T00:00:00+08:00',
    onlineCount: 8,
    currentUser: null,
    players: [p1, p2, p3],
    commentsByPlayer: {
      p1: [],
      p2: [cSelf, cExternal],
      p3: [],
    },
    rooms: [],
    roomHistory: [],
    aiStatus: {
      configured: true,
      bubbleEnabled: true,
      userDisabled: false,
      model: 'qwen3.8-flash',
    },
    ...overrides,
  };
}

test('buildDigestFactIndex excludes self-deprecating comments and exposes external comments only', () => {
  const boot = makeBootstrap();
  const factIndex = buildDigestFactIndex(boot, '2026-12-07');

  assert.equal(factIndex.contextText.includes('我自己今天打得像垃圾一样'), false);
  assert.ok(factIndex.contextText.includes('今天打铁声响彻西区球场'));
  assert.ok(factIndex.selfCommentContents.includes('我自己今天打得像垃圾一样'));
  assert.equal(factIndex.contextText.includes('SECRET_ACCT_01'), false);
});

test('verifyDigestFacts enforces fact lock (numbers, quotes, anchors), teasing boundaries, banned phrases, and grammar', () => {
  const boot = makeBootstrap();
  const factIndex = buildDigestFactIndex(boot, '2026-12-07');

  // Valid digest with real numbers and anchors
  const goodDigest = parseLeaderboardDigestJson(
    JSON.stringify({
      headline: '老詹9.4分领跑双榜，铁匠哥5.8分盼回暖',
      summary: '本周老詹以9.4分稳坐高分榜头名，铁匠哥5.8分暂居铁匠榜。',
      highlights: [
        {
          badge: '🔥',
          label: '高分领跑',
          playerNickname: '老詹',
          text: '老詹本周9.4分，球友热评「推土机突破完全挡不住」。',
        },
        {
          badge: '🧱',
          label: '铁匠榜观察',
          playerNickname: '铁匠哥',
          text: '铁匠哥5.8分被吐槽「今天打铁声响彻西区球场」，下场等你找回准星。',
        },
      ],
    }),
    boot,
  )!;

  const okRes = verifyDigestFacts({
    digest: goodDigest,
    factIndex,
    bannedPhrases: DEFAULT_BANNED_PHRASES,
  });
  assert.equal(okRes.ok, true, `expected valid digest, got reasons: ${okRes.reasons.join('; ')}`);

  // Fabricated number (e.g. 9.9分) -> rejected
  const badNumDigest = {
    ...goodDigest,
    headline: '老詹9.9分创历史新高',
  };
  const badNumRes = verifyDigestFacts({
    digest: badNumDigest,
    factIndex,
    bannedPhrases: DEFAULT_BANNED_PHRASES,
  });
  assert.equal(badNumRes.ok, false);

  // Highlight missing factual anchor (no number & no real comment snippet) -> rejected
  const noAnchorDigest = {
    ...goodDigest,
    highlights: [
      {
        badge: '🔥',
        label: '热度王',
        playerId: 'p1',
        playerNickname: '老詹',
        text: '老詹本周表现很好，大家都挺认可他的球风。',
      },
    ],
  };
  const noAnchorRes = verifyDigestFacts({
    digest: noAnchorDigest,
    factIndex,
    bannedPhrases: DEFAULT_BANNED_PHRASES,
  });
  assert.equal(noAnchorRes.ok, false);

  // Banned phrase -> rejected
  const bannedDigest = {
    ...goodDigest,
    summary: '本周老詹9.4分属实拉满直接带飞。',
  };
  assert.equal(
    verifyDigestFacts({ digest: bannedDigest, factIndex, bannedPhrases: DEFAULT_BANNED_PHRASES }).ok,
    false,
  );

  // Nickname splice grammar error (like 樊振东小杰 -> 老詹小杰)
  assert.ok(hasGrammarOrNicknameSpliceIssue('老詹小杰本周表现突出', ['老詹', '小杰', '铁匠哥']));
  assert.equal(hasGrammarOrNicknameSpliceIssue('老詹和小杰本周表现突出', ['老詹', '小杰', '铁匠哥']), null);
});

test('AiLeaderboardDigestService retries once on fact-lock failure, hides when unconfigured/taken-down, and supports admin takedown & forceRefresh', async () => {
  const dir = createTempDir();
  try {
    const aiStore = new AiStore({ dataDir: dir, seedMockLogs: false });
    const bannedStore = new AiBannedPhrasesStore({ dataDir: dir });
    let nowMs = Date.parse('2026-12-09T10:00:00+08:00');
    let llmCalls = 0;

    // Unconfigured -> returns hidden: true (no fabricated fallback card)
    const serviceNoKey = new AiLeaderboardDigestService({
      aiStore,
      bannedPhrasesStore: bannedStore,
      nowFn: () => nowMs,
      dataDir: dir,
    });
    const hiddenNoKey = serviceNoKey.getDigest(makeBootstrap());
    assert.equal(hiddenNoKey.hidden, true);

    aiStore.updateAdminConfig({ apiKey: 'sk-test-digest-key-123456' });

    let failFirstFactCheck = true;
    const service = new AiLeaderboardDigestService({
      aiStore,
      bannedPhrasesStore: bannedStore,
      nowFn: () => nowMs,
      dataDir: dir,
      executor: async () => {
        llmCalls += 1;
        if (failFirstFactCheck && llmCalls === 1) {
          // Fabricated number + banned phrase -> should trigger automatic retry #2!
          return {
            content: JSON.stringify({
              headline: '老詹9.9分属实拉满',
              summary: '本周老詹9.9分直接带飞全场。',
              highlights: [
                { badge: '🔥', label: '热度王', playerNickname: '老詹', text: '9.9分太硬了。' },
              ],
            }),
          };
        }
        return {
          content: JSON.stringify({
            headline: `第${llmCalls}版：老詹9.4分稳坐高分榜`,
            summary: '本周老詹9.4分领跑，铁匠哥5.8分盼下场回暖。',
            highlights: [
              {
                badge: '🔥',
                label: '双榜领跑',
                playerNickname: '老詹',
                text: '老詹9.4分领衔，热评直言「推土机突破完全挡不住」。',
              },
              {
                badge: '🧱',
                label: '铁匠榜',
                playerNickname: '铁匠哥',
                text: '铁匠哥5.8分暂居铁匠榜，被吐槽「今天打铁声响彻西区球场」。',
              },
            ],
          }),
          promptTokens: 210,
          completionTokens: 160,
          totalTokens: 370,
        };
      },
    });

    const boot = makeBootstrap();
    // forceRefresh triggers attempt 1 (fact-lock fail) -> retry attempt 2 (pass)
    const refreshed = await service.forceRefresh(boot);
    assert.equal(refreshed.ok, true);
    assert.equal(llmCalls, 2, 'must retry once when first output fails fact lock');
    if (refreshed.ok) {
      assert.equal(Boolean(refreshed.digest.hidden), false);
      assert.equal(refreshed.digest.source, 'ai');
      assert.equal(refreshed.digest.highlights[0].playerId, 'p1');
    }

    // Normal read returns valid cached digest
    const visible = service.getDigest(boot);
    assert.equal(Boolean(visible.hidden), false);
    assert.equal(visible.source, 'ai');

    // Admin takedown immediately hides digest and blocks background regeneration for the week
    const afterTakedown = service.takedownDigest(boot);
    assert.equal(afterTakedown.takenDown, true);
    const publicAfterTakedown = service.getDigest(boot);
    assert.equal(publicAfterTakedown.hidden, true);
    assert.equal(publicAfterTakedown.takenDown, true);
    await service.waitForInFlight();
    assert.equal(llmCalls, 2);

    // Advance past TTL -> still stays taken down until admin explicitly regenerates
    nowMs += DIGEST_CACHE_TTL_MS + 10_000;
    const stillHidden = service.getDigest(boot);
    assert.equal(stillHidden.hidden, true);
    assert.equal(llmCalls, 2);

    // Admin explicit forceRefresh clears takedown and restores valid digest
    failFirstFactCheck = false;
    const restored = await service.forceRefresh(boot);
    assert.equal(restored.ok, true);
    assert.equal(service.getAdminStatus(boot).takenDown, false);
    assert.equal(Boolean(service.getDigest(boot).hidden), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ParkHupuStore injects accurate topComment.myLiked and supports getRecentComments', () => {
  const dir = createTempDir();
  try {
    const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    const u1 = store.register({ nickname: '球友甲', account: 'ML01', password: 'password123' });
    const u2 = store.register({ nickname: '球友乙', account: 'ML02', password: 'password123' });
    assert.equal(u1.ok && u2.ok, true);
    if (!u1.ok || !u2.ok) return;

    const added = store.addComment(u1.user, u2.user.id, '今天底角三分真准', true);
    assert.equal(added.ok, true);
    if (!added.ok) return;

    const liked = store.toggleCommentLike(u1.user, added.comment.id);
    assert.equal(liked.ok && liked.liked, true);

    const patchU1 = store.getPlayerPatch(u1.user, u2.user.id);
    assert.equal(patchU1?.player.topComment?.myLiked, true);
    assert.equal(patchU1?.player.topComment?.likeCount, 1);

    // Verify getRecentComments redacts anonymous author
    const recent = store.getRecentComments({ days: 7, playerId: u2.user.id, limit: 10 });
    assert.equal(recent.length, 1);
    assert.equal(recent[0].authorId, 'anonymous');
    assert.equal(recent[0].authorNickname, '匿名球友');
    assert.equal(recent[0].likedBy.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
