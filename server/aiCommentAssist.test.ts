import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AiStore } from './aiStore';
import {
  AiCommentAssistService,
  COMMENT_ASSIST_CACHE_TTL_MS,
  COMMENT_ASSIST_MAX_TOKENS,
  buildFallbackCommentAssistOptions,
  parseCommentAssistJson,
} from './aiCommentAssist';
import { buildParkScoutSystemPrompt } from './aiContext';
import type { BootstrapResponse, CommentRecord, PlayerSummary, PublicPlayer } from '../src/shared/types';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-assist-test-'));
}

const viewerUser: PublicPlayer = {
  id: 'u_viewer',
  account: 'VIEWER_ACCT',
  nickname: '阿强',
  jerseyNumber: '07',
  role: 'player',
  createdAt: '2026-01-01T00:00:00.000Z',
};

function makePlayer(id: string, nickname: string, averageScore: number | null = 9.2): PlayerSummary {
  return {
    id,
    account: `PRIVATE_ACCOUNT_${id.toUpperCase()}`,
    nickname,
    jerseyNumber: '24',
    role: 'player',
    createdAt: '2026-01-01T00:00:00.000Z',
    averageScore,
    ratingCount: averageScore !== null ? 5 : 0,
    commentCount: 2,
    totalLikes: 8,
    heatScore: 190,
    myStars: null,
    starDistribution: [],
    topComment: null,
  };
}

function makeBootstrap(comments: CommentRecord[] = []): BootstrapResponse {
  const target = makePlayer('p_kobe', '科比', 9.2);
  const p2 = makePlayer('p_curry', '库里', 8.5);
  const p3 = makePlayer('p_shaq', '奥尼尔', 6.0);
  return {
    currentDate: '2026-12-09',
    resetAt: '2026-12-14T00:00:00+08:00',
    onlineCount: 6,
    currentUser: viewerUser,
    players: [target, p2, p3],
    commentsByPlayer: {
      p_kobe: comments,
      p_curry: [],
      p_shaq: [],
    },
    rooms: [],
    roomHistory: [],
    aiStatus: {
      configured: true,
      bubbleEnabled: true,
      userDisabled: false,
      model: 'qwen3.7-flash',
    },
  };
}

test('parseCommentAssistJson extracts 3 styled short comments, filters privacy, and pads missing styles cleanly', () => {
  const player = makePlayer('p_kobe', '科比', 9.2);
  const fallback = buildFallbackCommentAssistOptions(player, 5);

  const parsed = parseCommentAssistJson(
    JSON.stringify({
      options: [
        { style: '夸夸', text: '今天后仰跳投稳得像开了挂' },
        { style: '整活', text: '快把登录账号密码交出来吧' }, // privacy violation -> dropped
        { style: '锐评', text: '单打硬解无敌，多传底角更炸' },
      ],
    }),
    fallback,
  );
  assert.ok(parsed);
  assert.equal(parsed!.length, 3);
  assert.deepEqual(
    parsed!.map((o) => o.style),
    ['夸夸', '整活', '锐评'],
  );
  assert.equal(parsed![0].text, '今天后仰跳投稳得像开了挂');
  assert.equal(parsed![1].text, fallback[1].text); // padded from fallback
  assert.equal(parsed![2].text, '单打硬解无敌，多传底角更炸');
});

test('AiCommentAssistService supports 10m LRU cache, bounded eviction, refresh bypass, privacy redaction, and quota/fallback', async () => {
  const dir = createTempDir();
  try {
    const aiStore = new AiStore({ dataDir: dir, seedMockLogs: false });
    let nowMs = Date.parse('2026-12-09T12:00:00+08:00');
    let llmCalls = 0;
    let lastUserPrompt = '';

    const comments: CommentRecord[] = [
      {
        id: 'c_anon',
        playerId: 'p_kobe',
        authorId: 'u_secret_author',
        authorNickname: '真实姓名老王',
        anonymous: true,
        authorStars: 4.5,
        content: '后仰跳投太丝滑了根本封不到',
        likedBy: ['u1', 'u2'],
        replies: [],
        createdAt: '2026-12-09T10:00:00+08:00',
      },
    ];
    const bootstrap = makeBootstrap(comments);

    // 1. Unconfigured AI -> graceful local fallback with 3 options
    const unconfiguredSvc = new AiCommentAssistService({
      aiStore,
      nowFn: () => nowMs,
      maxCacheEntries: 2,
      executor: async () => {
        llmCalls += 1;
        return { content: '{}' };
      },
    });
    const noKeyRes = await unconfiguredSvc.generateForPlayer({
      user: viewerUser,
      bootstrap,
      playerId: 'p_kobe',
      stars: 5,
    });
    assert.equal(noKeyRes.ok, true);
    if (noKeyRes.ok) {
      assert.equal(noKeyRes.data.source, 'fallback');
      assert.equal(noKeyRes.data.options.length, 3);
    }
    assert.equal(llmCalls, 0);

    // 2. Configure key & daily limit = 4
    aiStore.updateAdminConfig({
      apiKey: 'sk-test-assist-key-123456',
      dailyRequestLimitPerUser: 4,
    });

    let failNext = false;
    const service = new AiCommentAssistService({
      aiStore,
      nowFn: () => nowMs,
      maxCacheEntries: 2,
      executor: async (input) => {
        llmCalls += 1;
        lastUserPrompt = input.userPrompt;
        assert.equal(input.jsonMode, true);
        assert.equal(input.maxTokens, COMMENT_ASSIST_MAX_TOKENS);
        if (failNext) {
          throw new Error('Upstream timeout');
        }
        return {
          content: JSON.stringify({
            options: [
              { style: '夸夸', text: `第${llmCalls}批后仰跳投太无解` },
              { style: '整活', text: `第${llmCalls}批今天篮筐加宽了吧` },
              { style: '锐评', text: `第${llmCalls}批中投节奏稳得一批` },
            ],
          }),
          promptTokens: 150,
          completionTokens: 90,
          totalTokens: 240,
        };
      },
    });

    // First call -> hits LLM
    const first = await service.generateForPlayer({
      user: viewerUser,
      bootstrap,
      playerId: 'p_kobe',
      stars: 5,
    });
    assert.equal(first.ok, true);
    if (first.ok) {
      assert.equal(first.data.source, 'ai');
      assert.equal(first.data.options[0].text, '第1批后仰跳投太无解');
    }
    assert.equal(llmCalls, 1);
    // Privacy check: no login account, no anonymous real author
    assert.equal(lastUserPrompt.includes('PRIVATE_ACCOUNT_P_KOBE'), false);
    assert.equal(lastUserPrompt.includes('真实姓名老王'), false);
    assert.equal(lastUserPrompt.includes('匿名球友'), true);

    // Second call within 10min -> hits cache (0 LLM calls, 0 quota charge)
    nowMs += 3 * 60 * 1000;
    const second = await service.generateForPlayer({
      user: viewerUser,
      bootstrap,
      playerId: 'p_kobe',
      stars: 4.5, // same 'high' bucket!
    });
    assert.equal(second.ok, true);
    if (second.ok) {
      assert.equal(second.data.source, 'cache');
      assert.equal(second.data.options[0].text, '第1批后仰跳投太无解');
    }
    assert.equal(llmCalls, 1);

    // Explicit refresh -> bypasses cache and calls LLM
    const refreshed = await service.generateForPlayer({
      user: viewerUser,
      bootstrap,
      playerId: 'p_kobe',
      stars: 5,
      refresh: true,
    });
    assert.equal(refreshed.ok, true);
    if (refreshed.ok) {
      assert.equal(refreshed.data.source, 'ai');
      assert.equal(refreshed.data.options[0].text, '第2批后仰跳投太无解');
    }
    assert.equal(llmCalls, 2);

    // Bounded LRU eviction (maxCacheEntries = 2): add p_curry and p_shaq -> p_kobe evicted
    await service.generateForPlayer({ user: viewerUser, bootstrap, playerId: 'p_curry', stars: 4 });
    await service.generateForPlayer({ user: viewerUser, bootstrap, playerId: 'p_shaq', stars: 2 });
    assert.equal(service.getCacheSize(), 2);
    assert.equal(llmCalls, 4);

    // Daily quota now reached (4/4 completed) -> cache miss returns 429 cleanly
    const quotaHit = await service.generateForPlayer({
      user: viewerUser,
      bootstrap,
      playerId: 'p_kobe',
      stars: 5,
    });
    assert.equal(quotaHit.ok, false);
    if (!quotaHit.ok) {
      assert.equal(quotaHit.status, 429);
    }

    // Raise quota, advance past 10min TTL, simulate upstream error -> graceful fallback
    aiStore.updateAdminConfig({ dailyRequestLimitPerUser: 20 });
    nowMs += COMMENT_ASSIST_CACHE_TTL_MS + 1000;
    failNext = true;
    const degraded = await service.generateForPlayer({
      user: viewerUser,
      bootstrap,
      playerId: 'p_kobe',
      stars: 5,
    });
    assert.equal(degraded.ok, true);
    if (degraded.ok) {
      assert.equal(degraded.data.source, 'fallback');
      assert.equal(degraded.data.options.length, 3);
    }

    // Disabled user -> 403 even for cached items
    aiStore.setUserAiDisabled(viewerUser.id, viewerUser.role, true);
    const blocked = await service.generateForPlayer({
      user: viewerUser,
      bootstrap,
      playerId: 'p_curry',
      stars: 4,
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.equal(blocked.status, 403);
    }

    // Usage logs carry presetTag 'AI帮写'
    const logs = aiStore.getLogs({ includeMock: false });
    assert.equal(logs.logs.every((l) => l.presetTag === 'AI帮写' && !l.enableThinking), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildParkScoutSystemPrompt injects redacted focus player profile when focusPlayerId is provided', () => {
  const comments: CommentRecord[] = [
    {
      id: 'c_anon_1',
      playerId: 'p_kobe',
      authorId: 'u_secret',
      authorNickname: '绝密真名张三',
      anonymous: true,
      authorStars: 5,
      content: '后仰跳投丝滑得离谱',
      likedBy: ['u1', 'u2', 'u3'],
      replies: [],
      createdAt: '2026-12-09T11:00:00+08:00',
    },
    {
      id: 'c_pub_2',
      playerId: 'p_kobe',
      authorId: 'u_viewer',
      authorNickname: '阿强',
      anonymous: false,
      authorStars: 4,
      content: '突破急停很有威胁',
      likedBy: ['u1'],
      replies: [],
      createdAt: '2026-12-09T11:30:00+08:00',
    },
  ];
  const bootstrap = makeBootstrap(comments);
  const prompt = buildParkScoutSystemPrompt(bootstrap, viewerUser, {
    focusPlayerId: 'p_kobe',
    focusPlayerComments: comments,
  });
  assert.ok(prompt.includes('【当前聚焦球手详细档案'));
  assert.ok(prompt.includes('科比（#24）'));
  assert.ok(prompt.includes('后仰跳投丝滑得离谱'));
  assert.ok(prompt.includes('匿名球友'));
  assert.equal(prompt.includes('绝密真名张三'), false);
  assert.equal(prompt.includes('10.0分'), false, 'anonymous comment authorStars must be redacted');
  assert.ok(prompt.includes('[阿强 8.0分 · 1亮]'));
  assert.equal(prompt.includes('PRIVATE_ACCOUNT_P_KOBE'), false);
});

test('AiCommentAssistService guards concurrent refresh:true calls per user to prevent parallel fan-out and quota bypass', async () => {
  const dir = createTempDir();
  try {
    const aiStore = new AiStore({ dataDir: dir, seedMockLogs: false });
    aiStore.updateAdminConfig({
      apiKey: 'sk-test-concurrent-assist-key-123456',
      dailyRequestLimitPerUser: 10,
    });

    let calls = 0;
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const service = new AiCommentAssistService({
      aiStore,
      nowFn: () => Date.parse('2026-12-09T14:00:00+08:00'),
      executor: async () => {
        calls += 1;
        if (calls === 1) {
          await gate;
        }
        return {
          content: JSON.stringify({
            options: [
              { style: '夸夸', text: `第${calls}次手感爆棚太猛` },
              { style: '整活', text: `第${calls}次篮筐今天加宽了` },
              { style: '锐评', text: `第${calls}次节奏掌控很稳健` },
            ],
          }),
          promptTokens: 120,
          completionTokens: 80,
          totalTokens: 200,
        };
      },
    });

    const bootstrap = makeBootstrap();
    const firstPromise = service.generateForPlayer({
      user: viewerUser,
      bootstrap,
      playerId: 'p_kobe',
      stars: 5,
      refresh: true,
    });

    // Concurrent refresh:true from same user -> immediately rejected with 429, 0 extra LLM calls
    const concurrentDup = await service.generateForPlayer({
      user: viewerUser,
      bootstrap,
      playerId: 'p_kobe',
      stars: 5,
      refresh: true,
    });
    assert.equal(concurrentDup.ok, false);
    if (!concurrentDup.ok) {
      assert.equal(concurrentDup.status, 429);
    }
    assert.equal(calls, 1);

    releaseFirst();
    const firstRes = await firstPromise;
    assert.equal(firstRes.ok, true);
    if (firstRes.ok) {
      assert.equal(firstRes.data.source, 'ai');
    }

    // After first finishes, inFlightUsers is cleaned up so a sequential refresh:true succeeds
    const sequential = await service.generateForPlayer({
      user: viewerUser,
      bootstrap,
      playerId: 'p_kobe',
      stars: 5,
      refresh: true,
    });
    assert.equal(sequential.ok, true);
    assert.equal(calls, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
