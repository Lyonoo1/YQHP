import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { estimateTokenCount } from '../src/shared/aiAnalytics';
import type { BootstrapResponse } from '../src/shared/types';
import { AiStore } from './aiStore';
import {
  DAILY_COMMENT_PROMPTS_MAX_TOKENS,
  DailyCommentPromptService,
  buildCompactParkVibeSnippets,
  buildDailyCommentPromptRequest,
  parseDailyCommentPackOutput,
} from './dailyCommentPrompts';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-daily-prompts-'));
}

function makeValidCompactOutput(tagPrefix = '新词'): string {
  const p = Array.from({ length: 15 }, (_, i) => `${tagPrefix}夸${i + 1}`).join('|');
  const r = Array.from({ length: 15 }, (_, i) => `${tagPrefix}梗${i + 1}`).join('|');
  const n = Array.from({ length: 15 }, (_, i) => `${tagPrefix}稳${i + 1}`).join('|');
  const g = Array.from(
    { length: 20 },
    (_, i) => `${tagPrefix}今天这场表现值几分？点这里开评${i + 1}`,
  ).join('|');
  return `P:${p}\nR:${r}\nN:${n}\nG:${g}`;
}

function makeMockBootstrap(): BootstrapResponse {
  return {
    currentDate: '2026-12-04',
    resetAt: '2026-12-07T00:00:00+08:00',
    onlineCount: 5,
    currentUser: null,
    players: [
      {
        id: 'p1',
        account: 'YY08',
        nickname: '科比老哥',
        jerseyNumber: '08',
        createdAt: '2026-01-01T00:00:00.000Z',
        averageScore: 9.2,
        ratingCount: 4,
        commentCount: 2,
        totalLikes: 8,
        heatScore: 200,
        myStars: null,
        starDistribution: [],
        topComment: {
          id: 'c1',
          authorNickname: '小明',
          content: '科比老哥今天底角三分太神准了',
          likeCount: 6,
        },
      },
    ],
    commentsByPlayer: {
      p1: [
        {
          id: 'c1',
          playerId: 'p1',
          authorId: 'p2',
          authorNickname: '小明',
          authorStars: 5,
          content: '科比老哥今天底角三分太神准了 #08',
          likedBy: ['u1', 'u2', 'u3'],
          replies: [],
          createdAt: '2026-12-04T10:00:00+08:00',
        },
        {
          id: 'c2',
          playerId: 'p1',
          authorId: 'p3',
          authorNickname: '大壮',
          authorStars: 3,
          content: '@科比老哥 别光单打多传底角',
          likedBy: ['u1'],
          replies: [],
          createdAt: '2026-12-04T11:00:00+08:00',
        },
      ],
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

test('parseDailyCommentPackOutput parses compact 4-line output, strips think tags, deduplicates, and filters privacy', () => {
  const raw = [
    '<think>先想一下怎么写最省token</think>',
    '```text',
    'P:无解干拔|底角炮台|无解干拔|登录账号密码|护框神兽',
    'R:底角炮台|手感冻成冰|谁匿名评的|空气防守|打铁厂长',
    'N:慢热稳健|蓝领拼图|出汗第一|手感冻成冰',
    'G:今天手感滚烫还是打铁？点我开评|匿名评论是谁写的别藏了|今晚赛后会议第一发言权归你|球风像哪位名宿？点击锐评两句|快给老铁打出今日真实分数',
    '```',
  ].join('\n');

  const parsed = parseDailyCommentPackOutput(raw);
  assert.deepEqual(parsed.praise, ['无解干拔', '底角炮台', '护框神兽']);
  // "底角炮台" already in praise so removed from roast; "谁匿名评的" stripped by privacy filter
  assert.deepEqual(parsed.roast, ['手感冻成冰', '空气防守', '打铁厂长']);
  // "手感冻成冰" already in roast so removed from neutral
  assert.deepEqual(parsed.neutral, ['慢热稳健', '蓝领拼图', '出汗第一']);
  assert.equal(parsed.unratedPrompts.length, 4);
  assert.ok(parsed.unratedPrompts.every((p) => !p.includes('匿名评论')));
});

test('parseDailyCommentPackOutput falls back to JSON payload and never throws on invalid input', () => {
  const jsonRaw = JSON.stringify({
    p: ['三分雨', '攻防一体', '大心脏'],
    r: ['打铁匠', '眼神防守', '早退买水'],
    n: ['中规中矩', '稳扎稳打'],
    g: [
      '今天这场打得咋样？点击开评',
      '是园区MVP还是卧底？来打分',
      '首评席位空着呢，留句锐评',
      '刚下场趁热评！打出你的分',
    ],
  });
  const parsed = parseDailyCommentPackOutput(jsonRaw);
  assert.equal(parsed.praise.length, 3);
  assert.equal(parsed.roast.length, 3);
  assert.equal(parsed.neutral.length, 2);
  assert.equal(parsed.unratedPrompts.length, 4);

  const markdownRaw = [
    '**夸赞**：三分雨、攻防一体、大心脏',
    '**吐槽**：打铁匠、眼神防守、早退买水',
    '**中立**：中规中矩、稳扎稳打',
    '**引导语**：',
    '今天这场打得咋样？点击开评|是园区MVP还是卧底？来打分|首评席位空着呢，留句锐评|刚下场趁热评！打出你的分',
  ].join('\n');
  const mdParsed = parseDailyCommentPackOutput(markdownRaw);
  assert.equal(mdParsed.praise.length, 3);
  assert.equal(mdParsed.roast.length, 3);
  assert.equal(mdParsed.neutral.length, 2);
  assert.equal(mdParsed.unratedPrompts.length, 4);

  const bare4Lines = [
    '神准射手、护框神兽、关键先生',
    '手感冰凉、眼神防守、空气球大师',
    '慢热稳健、团队拼图',
    '今天手感滚烫还是打铁？点我开评|是园区MVP还是卧底？来打首分|球风像哪位名宿？留句锐评|刚下场汗还没干，快来点评',
  ].join('\n');
  const bareParsed = parseDailyCommentPackOutput(bare4Lines);
  assert.equal(bareParsed.praise.length, 3);
  assert.equal(bareParsed.roast.length, 3);
  assert.equal(bareParsed.neutral.length, 2);
  assert.equal(bareParsed.unratedPrompts.length, 4);

  const empty = parseDailyCommentPackOutput('completely invalid non-structured text');
  assert.deepEqual(empty, { praise: [], roast: [], neutral: [], unratedPrompts: [] });
});

test('buildCompactParkVibeSnippets redacts player nicknames and stays tightly bounded for low input tokens', () => {
  const bootstrap = makeMockBootstrap();
  const vibe = buildCompactParkVibeSnippets(bootstrap);
  assert.ok(vibe.length > 0 && vibe.length <= 80);
  assert.equal(vibe.includes('科比老哥'), false, 'Player nickname must be redacted');
  assert.equal(vibe.includes('#08'), false, 'Jersey number must be stripped');

  const req = buildDailyCommentPromptRequest({
    dateKey: '2026-12-04',
    month: 12,
    dayOfWeek: 5,
    vibeSnippets: vibe,
  });
  const estInput = estimateTokenCount(req.systemPrompt) + estimateTokenCount(req.userPrompt);
  assert.ok(estInput < 350, `Expected ultra-low input tokens (<350), got ${estInput}`);
});

test('DailyCommentPromptService runs strictly once per Shanghai day, persists across restart, and triggers cleanly at next 00:00', async () => {
  const dir = createTempDir();
  try {
    const aiStore = new AiStore({ dataDir: dir, seedMockLogs: false });
    aiStore.updateAdminConfig({
      apiKey: 'sk-test-daily-prompts-key-123456',
      bubbleEnabled: false, // Even when chat bubble is disabled, daily prompts run independently
      dailyCommentPromptsEnabled: true,
    });

    let nowMs = Date.parse('2026-12-04T00:00:05+08:00');
    let upstreamCalls = 0;

    const executor = async (input: { maxTokens: number }) => {
      upstreamCalls += 1;
      assert.ok(input.maxTokens <= DAILY_COMMENT_PROMPTS_MAX_TOKENS);
      await new Promise((r) => setTimeout(r, 15));
      return {
        content: makeValidCompactOutput(`D${upstreamCalls}`),
        promptTokens: 185,
        completionTokens: 460,
        totalTokens: 645,
      };
    };

    const service = new DailyCommentPromptService({
      aiStore,
      executor,
      nowFn: () => nowMs,
      dataDir: dir,
    });

    // 5 concurrent checks at 00:00:05 -> ONLY 1 upstream call (single-flight)
    const bootstrap = makeMockBootstrap();
    await Promise.all([
      service.checkAndRefreshIfDue(() => bootstrap),
      service.checkAndRefreshIfDue(() => bootstrap),
      service.checkAndRefreshIfDue(() => bootstrap),
      service.checkAndRefreshIfDue(() => bootstrap),
      service.checkAndRefreshIfDue(() => bootstrap),
    ]);
    assert.equal(upstreamCalls, 1);

    const packDay1 = service.getPublicPack();
    assert.equal(packDay1.source, 'ai');
    assert.equal(packDay1.dateKey, '2026-12-04');
    assert.equal(packDay1.praise.length, 15);
    assert.equal(packDay1.roast.length, 15);
    assert.equal(packDay1.neutral.length, 15);
    assert.equal(packDay1.unratedPrompts.length, 20);

    // Simulate server restart at 23:59:50 same day -> reloads from disk, 0 upstream calls
    nowMs = Date.parse('2026-12-04T23:59:50+08:00');
    const restarted = new DailyCommentPromptService({
      aiStore,
      executor,
      nowFn: () => nowMs,
      dataDir: dir,
    });
    const sameDayRes = await restarted.checkAndRefreshIfDue(() => bootstrap);
    assert.equal(sameDayRes.triggered, false);
    assert.equal(upstreamCalls, 1);
    assert.equal(restarted.getPublicPack().praise[0], 'D1夸1');

    // Cross Shanghai midnight -> 2026-12-05T00:00:02+08:00 -> triggers exactly 1 new call
    nowMs = Date.parse('2026-12-05T00:00:02+08:00');
    const nextDayRes = await restarted.checkAndRefreshIfDue(() => bootstrap);
    assert.equal(nextDayRes.triggered, true);
    assert.equal(upstreamCalls, 2);
    assert.equal(restarted.getPublicPack().dateKey, '2026-12-05');
    assert.equal(restarted.getPublicPack().praise[0], 'D2夸1');

    // Recorded in AI usage logs under system task with thinking disabled
    const logs = aiStore.getLogs({ includeMock: false });
    assert.equal(logs.total, 2);
    assert.equal(logs.logs[0].userId, 'system_daily_prompts');
    assert.equal(logs.logs[0].presetTag, '每日评论词库');
    assert.equal(logs.logs[0].enableThinking, false);
    assert.equal(logs.logs[0].totalTokens, 645);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DailyCommentPromptService never retries automatically on failure, preserves previous valid pack, and supports manual refresh & toggle', async () => {
  const dir = createTempDir();
  try {
    const aiStore = new AiStore({ dataDir: dir, seedMockLogs: false });
    aiStore.updateAdminConfig({
      apiKey: 'sk-test-daily-prompts-key-654321',
      dailyCommentPromptsEnabled: true,
    });

    let nowMs = Date.parse('2026-12-04T00:01:00+08:00');
    let shouldFail = false;
    let calls = 0;

    const service = new DailyCommentPromptService({
      aiStore,
      nowFn: () => nowMs,
      dataDir: dir,
      executor: async () => {
        calls += 1;
        if (shouldFail) {
          throw new Error('Upstream 503 timeout');
        }
        return {
          content: makeValidCompactOutput(`OK${calls}`),
          promptTokens: 170,
          completionTokens: 430,
          totalTokens: 600,
        };
      },
    });

    // Day 1 succeeds
    await service.checkAndRefreshIfDue();
    assert.equal(calls, 1);
    assert.equal(service.getPublicPack().praise[0], 'OK1夸1');

    // Day 2 fails -> keeps Day 1 valid AI pack, NEVER retries automatically on subsequent ticks
    nowMs = Date.parse('2026-12-05T00:00:10+08:00');
    shouldFail = true;
    const failRun = await service.checkAndRefreshIfDue();
    assert.equal(failRun.triggered, true);
    assert.equal(failRun.status.lastStatus, 'error');
    assert.equal(calls, 2);
    // Yesterday's valid pack is preserved
    assert.equal(service.getPublicPack().source, 'ai');
    assert.equal(service.getPublicPack().dateKey, '2026-12-04');
    assert.equal(service.getPublicPack().praise[0], 'OK1夸1');

    // Subsequent ticks same day do NOT retry
    nowMs = Date.parse('2026-12-05T08:30:00+08:00');
    const noRetry = await service.checkAndRefreshIfDue();
    assert.equal(noRetry.triggered, false);
    assert.equal(calls, 2);

    // Super admin manual refresh works once upstream recovers
    shouldFail = false;
    const manual = await service.forceRefreshNow();
    assert.equal(manual.ok, true);
    if (manual.ok) {
      assert.equal(manual.status.lastStatus, 'completed');
      assert.equal(manual.status.generatedDateKey, '2026-12-05');
    }
    assert.equal(calls, 3);
    assert.equal(service.getPublicPack().praise[0], 'OK3夸1');

    // Disabling toggle immediately returns fallback pack
    aiStore.updateAdminConfig({ dailyCommentPromptsEnabled: false });
    assert.equal(service.getPublicPack().source, 'fallback');
    assert.deepEqual(service.getPublicPack().praise, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
