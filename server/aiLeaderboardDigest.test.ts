import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AiStore } from './aiStore';
import { ParkHupuStore } from './store';
import {
  AiLeaderboardDigestService,
  DIGEST_CACHE_TTL_MS,
  DIGEST_MIN_REFRESH_INTERVAL_MS,
  buildFallbackLeaderboardDigest,
  computeLeaderboardDigestFingerprint,
  parseLeaderboardDigestJson,
} from './aiLeaderboardDigest';
import type { BootstrapResponse, PlayerSummary } from '../src/shared/types';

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
      content: '今天打铁声响彻整个西区球场',
      likeCount: 4,
    },
  });
  return {
    currentDate: '2026-12-09',
    resetAt: '2026-12-14T00:00:00+08:00',
    onlineCount: 8,
    currentUser: null,
    players: [p1, p2],
    commentsByPlayer: {},
    rooms: [],
    roomHistory: [],
    aiStatus: {
      configured: true,
      bubbleEnabled: true,
      userDisabled: false,
      model: 'qwen3.7-flash',
    },
    ...overrides,
  };
}

test('buildFallbackLeaderboardDigest works without API key for active and empty weeks', () => {
  const nowMs = Date.parse('2026-12-09T12:00:00+08:00');
  const active = buildFallbackLeaderboardDigest(makeBootstrap(), nowMs);
  assert.equal(active.source, 'fallback');
  assert.equal(active.weekKey, '2026-12-07');
  assert.ok(active.headline.includes('老詹'));
  assert.ok(active.highlights.length >= 2);
  assert.equal(active.highlights.some((h) => h.playerId === 'p1'), true);

  const empty = buildFallbackLeaderboardDigest(
    makeBootstrap({
      players: [
        makePlayer({
          id: 'p0',
          nickname: '新人',
          averageScore: null,
          ratingCount: 0,
          commentCount: 0,
          heatScore: 0,
        }),
      ],
    }),
    nowMs,
  );
  assert.equal(empty.source, 'fallback');
  assert.ok(empty.headline.length > 4);
  assert.equal(empty.highlights.length, 1);
});

test('parseLeaderboardDigestJson resolves real playerIds and blocks privacy leaks', () => {
  const bootstrap = makeBootstrap();
  const parsed = parseLeaderboardDigestJson(
    JSON.stringify({
      headline: '老詹统治热度榜，铁匠哥承包本周笑点',
      summary: '本周园区一共收到11次评分和8条神评，老詹以9.4分继续霸榜。',
      highlights: [
        {
          badge: '🔥',
          label: '热度王',
          playerNickname: '老詹',
          text: '推土机突破无人能挡，稳居本周话题中心。',
        },
        {
          badge: '🧱',
          label: '寒冰射手',
          playerNickname: '铁匠哥',
          text: '今天打铁声响彻球场，下场记得带投篮包。',
        },
        {
          badge: '🚫',
          label: '违规',
          playerNickname: '老詹',
          text: '老詹的登录账号密码其实是秘密',
        },
      ],
    }),
    bootstrap.players,
    {
      weekKey: '2026-12-07',
      updatedAt: '2026-12-09T12:00:00.000Z',
      model: 'qwen3.7-flash',
    },
  );
  assert.ok(parsed);
  assert.equal(parsed!.source, 'ai');
  assert.equal(parsed!.highlights.length, 2);
  assert.equal(parsed!.highlights[0].playerId, 'p1');
  assert.equal(parsed!.highlights[1].playerId, 'p2');
});

test('AiLeaderboardDigestService serves 0ms cache, coalesces single-flight refreshes, persists to disk, and respects TTL/delta throttling', async () => {
  const dir = createTempDir();
  try {
    const aiStore = new AiStore({ dataDir: dir, seedMockLogs: false });
    let nowMs = Date.parse('2026-12-09T10:00:00+08:00');
    let llmCalls = 0;
    let capturedPrompt = '';

    const serviceNoKey = new AiLeaderboardDigestService({
      aiStore,
      nowFn: () => nowMs,
      dataDir: dir,
      executor: async () => {
        llmCalls += 1;
        return { content: '{}' };
      },
    });
    const noKeyRes = serviceNoKey.getDigest(makeBootstrap());
    assert.equal(noKeyRes.source, 'fallback');
    assert.equal(llmCalls, 0);

    // Configure key
    aiStore.updateAdminConfig({ apiKey: 'sk-test-digest-key-123456' });

    const service = new AiLeaderboardDigestService({
      aiStore,
      nowFn: () => nowMs,
      dataDir: dir,
      executor: async (input) => {
        llmCalls += 1;
        capturedPrompt = `${input.systemPrompt}\n${input.userPrompt}`;
        assert.equal(input.jsonMode, true);
        await new Promise((r) => setTimeout(r, 20));
        return {
          content: JSON.stringify({
            headline: `第${llmCalls}版：老詹9.4分稳坐王座`,
            summary: '本周园区竞争激烈，老詹领跑热度与高分双榜。',
            highlights: [
              {
                badge: '🔥',
                label: '双榜霸主',
                playerNickname: '老詹',
                text: '老詹突破无解，9.4分实至名归。',
              },
              {
                badge: '🧱',
                label: '手感偏凉',
                playerNickname: '铁匠哥',
                text: '铁匠哥5.8分暂居铁匠榜，下场必回暖。',
              },
            ],
          }),
          promptTokens: 210,
          completionTokens: 160,
          totalTokens: 370,
        };
      },
    });

    const boot1 = makeBootstrap();
    // 4 concurrent cold requests -> all return fallback immediately (0ms), only 1 background LLM call launched
    const r1 = service.getDigest(boot1);
    const r2 = service.getDigest(boot1);
    const r3 = service.getDigest(boot1);
    const r4 = service.getDigest(boot1);
    assert.equal(r1.source, 'fallback');
    assert.equal(r2.source, 'fallback');
    assert.equal(r3.source, 'fallback');
    assert.equal(r4.source, 'fallback');

    await service.waitForInFlight();
    assert.equal(llmCalls, 1, 'single-flight must coalesce concurrent background refreshes');
    // Privacy check: login accounts never enter LLM prompts
    assert.equal(capturedPrompt.includes('SECRET_ACCT_01'), false);
    assert.equal(capturedPrompt.includes('SECRET_ACCT_02'), false);

    // Subsequent call hits AI cache immediately with stale=false and 0 LLM calls
    const cachedHit = service.getDigest(boot1);
    assert.equal(cachedHit.source, 'ai');
    assert.equal(cachedHit.stale, false);
    assert.equal(cachedHit.headline, '第1版：老詹9.4分稳坐王座');
    assert.equal(cachedHit.highlights[0].playerId, 'p1');
    assert.equal(llmCalls, 1);

    // Verify atomic persistence to disk and reload across restart
    const diskFile = path.join(dir, 'ai-leaderboard-digest.json');
    assert.equal(fs.existsSync(diskFile), true);
    const restarted = new AiLeaderboardDigestService({
      aiStore,
      nowFn: () => nowMs + 60_000,
      dataDir: dir,
      executor: async () => {
        llmCalls += 1;
        return { content: '{}' };
      },
    });
    const reloaded = restarted.getDigest(boot1);
    assert.equal(reloaded.source, 'ai');
    assert.equal(reloaded.headline, '第1版：老詹9.4分稳坐王座');
    assert.equal(llmCalls, 1);

    // Small delta (+2) after 40min -> does NOT trigger refresh
    nowMs += DIGEST_MIN_REFRESH_INTERVAL_MS + 10 * 60 * 1000;
    const bootSmallDelta = makeBootstrap();
    bootSmallDelta.players[0].ratingCount += 2;
    assert.notEqual(
      computeLeaderboardDigestFingerprint(boot1, nowMs).fingerprint,
      computeLeaderboardDigestFingerprint(bootSmallDelta, nowMs).fingerprint,
    );
    const afterSmall = service.getDigest(bootSmallDelta);
    assert.equal(afterSmall.stale, false);
    assert.equal(service.waitForInFlight(), null);
    assert.equal(llmCalls, 1);

    // Material delta (+6) after >= 30min -> immediately returns old cache with stale=true and refreshes in background
    const bootBigDelta = makeBootstrap();
    bootBigDelta.players[0].ratingCount += 4;
    bootBigDelta.players[0].commentCount += 2;
    const staleRes = service.getDigest(bootBigDelta);
    assert.equal(staleRes.source, 'ai');
    assert.equal(staleRes.stale, true);
    assert.equal(staleRes.headline, '第1版：老詹9.4分稳坐王座');
    await service.waitForInFlight();
    assert.equal(llmCalls, 2);

    const freshAfterDelta = service.getDigest(bootBigDelta);
    assert.equal(freshAfterDelta.stale, false);
    assert.equal(freshAfterDelta.headline, '第2版：老詹9.4分稳坐王座');

    // Advance past 6h TTL with unchanged data -> triggers background refresh
    nowMs += DIGEST_CACHE_TTL_MS + 1000;
    const expiredRes = service.getDigest(bootBigDelta);
    assert.equal(expiredRes.stale, true);
    await service.waitForInFlight();
    assert.equal(llmCalls, 3);

    // Manual forceRefresh bypasses TTL and returns fresh digest directly
    const manual = await service.forceRefresh(bootBigDelta);
    assert.equal(manual.ok, true);
    if (manual.ok) {
      assert.equal(manual.digest.headline, '第4版：老詹9.4分稳坐王座');
    }
    assert.equal(llmCalls, 4);

    // Usage logged under system user with presetTag '榜单锐评'
    const logs = aiStore.getLogs({ includeMock: false });
    assert.equal(logs.total, 4);
    assert.equal(logs.logs[0].userId, 'system_leaderboard_digest');
    assert.equal(logs.logs[0].presetTag, '榜单锐评');
    assert.equal(logs.logs[0].enableThinking, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ParkHupuStore injects accurate topComment.myLiked in getBootstrap and getPlayerPatch', () => {
  const dir = createTempDir();
  try {
    const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    const u1 = store.register({ nickname: '球友甲', account: 'ML01', password: 'password123' });
    const u2 = store.register({ nickname: '球友乙', account: 'ML02', password: 'password123' });
    assert.equal(u1.ok && u2.ok, true);
    if (!u1.ok || !u2.ok) return;

    const added = store.addComment(u1.user, u2.user.id, '今天手感爆炸太猛了', false);
    assert.equal(added.ok, true);
    if (!added.ok) return;

    // Before like: myLiked is false for both u1 and anonymous viewer
    const bootBefore = store.getBootstrap(u1.user);
    const pBefore = bootBefore.players.find((p) => p.id === u2.user.id)!;
    assert.equal(pBefore.topComment?.id, added.comment.id);
    assert.equal(pBefore.topComment?.myLiked, false);

    // Like comment as u1 -> myLiked is true in both getPlayerPatch and getBootstrap for u1, false for u2
    const liked = store.toggleCommentLike(u1.user, added.comment.id);
    assert.equal(liked.ok && liked.liked, true);

    const patchU1 = store.getPlayerPatch(u1.user, u2.user.id);
    assert.equal(patchU1?.player.topComment?.myLiked, true);
    assert.equal(patchU1?.player.topComment?.likeCount, 1);

    const bootU1 = store.getBootstrap(u1.user);
    assert.equal(bootU1.players.find((p) => p.id === u2.user.id)?.topComment?.myLiked, true);

    const bootU2 = store.getBootstrap(u2.user);
    assert.equal(bootU2.players.find((p) => p.id === u2.user.id)?.topComment?.myLiked, false);

    const bootAnon = store.getBootstrap(null);
    assert.equal(bootAnon.players.find((p) => p.id === u2.user.id)?.topComment?.myLiked, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AiLeaderboardDigestService respects global bubbleEnabled kill-switch on both cold and expired getDigest()', async () => {
  const dir = createTempDir();
  try {
    const aiStore = new AiStore({ dataDir: dir, seedMockLogs: false });
    aiStore.updateAdminConfig({
      apiKey: 'sk-test-killswitch-key-123456',
      bubbleEnabled: false,
    });

    let nowMs = Date.parse('2026-12-09T10:00:00+08:00');
    let llmCalls = 0;

    const service = new AiLeaderboardDigestService({
      aiStore,
      nowFn: () => nowMs,
      dataDir: dir,
      executor: async () => {
        llmCalls += 1;
        return {
          content: JSON.stringify({
            headline: '老詹9.4分稳坐王座',
            summary: '本周园区竞争激烈，老詹领跑热度与高分双榜。',
            highlights: [
              { badge: '🔥', label: '热度王', playerNickname: '老詹', text: '突破无解稳居榜首。' },
            ],
          }),
          promptTokens: 180,
          completionTokens: 120,
          totalTokens: 300,
        };
      },
    });

    const boot = makeBootstrap();
    // 1. Cold cache with bubbleEnabled=false -> returns fallback, triggers 0 background LLM calls
    const coldDisabled = service.getDigest(boot);
    assert.equal(coldDisabled.source, 'fallback');
    assert.equal(service.waitForInFlight(), null);
    assert.equal(llmCalls, 0);

    // 2. Enable bubbleEnabled briefly to populate AI cache, then disable and advance past TTL
    aiStore.updateAdminConfig({ bubbleEnabled: true });
    const populated = await service.forceRefresh(boot);
    assert.equal(populated.ok, true);
    assert.equal(llmCalls, 1);

    aiStore.updateAdminConfig({ bubbleEnabled: false });
    nowMs += DIGEST_CACHE_TTL_MS + 60_000;
    const expiredDisabled = service.getDigest(boot);
    assert.equal(expiredDisabled.source, 'ai');
    assert.equal(expiredDisabled.stale, true);
    assert.equal(service.waitForInFlight(), null);
    assert.equal(llmCalls, 1, 'expired cache must not trigger background LLM spend when bubbleEnabled is false');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
