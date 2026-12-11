import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { estimateTokenCount } from '../src/shared/aiAnalytics';
import type { BootstrapResponse } from '../src/shared/types';
import { AiStore } from './aiStore';
import {
  DAILY_AUTO_RETRY_COOLDOWN_MS,
  DAILY_COMMENT_PROMPTS_MAX_TOKENS,
  DAILY_MAX_AUTO_ATTEMPTS,
  DAILY_NEUTRAL_TAG_TARGET,
  DAILY_PRAISE_TAG_TARGET,
  DAILY_ROAST_TAG_TARGET,
  DAILY_TITLE_ELITE_TARGET,
  DAILY_TITLE_HYPE_TARGET,
  DAILY_TITLE_ROAST_TARGET,
  DAILY_TITLE_TOTAL_TARGET,
  DailyCommentPromptService,
  buildCompactParkVibeSnippets,
  buildDailyCommentPromptRequest,
  parseDailyCommentPackOutput,
  topUpDailyPackToTargets,
} from './dailyCommentPrompts';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-daily-prompts-'));
}

function makeValidCompactOutput(tagPrefix = '新词'): string {
  const p = Array.from({ length: DAILY_PRAISE_TAG_TARGET }, (_, i) => `${tagPrefix}夸${i + 1}`).join('|');
  const r = Array.from({ length: DAILY_ROAST_TAG_TARGET }, (_, i) => `${tagPrefix}梗${i + 1}`).join('|');
  const n = Array.from({ length: DAILY_NEUTRAL_TAG_TARGET }, (_, i) => `${tagPrefix}稳${i + 1}`).join('|');
  const g = Array.from(
    { length: 20 },
    (_, i) => `${tagPrefix}今天这场表现值几分？点这里开评${i + 1}`,
  ).join('|');
  const te = Array.from({ length: DAILY_TITLE_ELITE_TARGET }, (_, i) => `${tagPrefix}神${i + 1}`).join('|');
  const tr = Array.from({ length: DAILY_TITLE_ROAST_TARGET }, (_, i) => `${tagPrefix}铁${i + 1}`).join('|');
  const th = Array.from({ length: DAILY_TITLE_HYPE_TARGET }, (_, i) => `${tagPrefix}热${i + 1}`).join('|');
  return `P:${p}\nR:${r}\nN:${n}\nG:${g}\nTE:${te}\nTR:${tr}\nTH:${th}`;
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
  assert.deepEqual(empty, {
    praise: [],
    roast: [],
    neutral: [],
    unratedPrompts: [],
    styleTitles: { elite: [], roast: [], hype: [] },
  });
});

test('parseDailyCommentPackOutput parses styleTitles from JSON and labeled fallback, enforcing 2-6 chars, privacy, and cross-bucket dedup', () => {
  const jsonRaw = JSON.stringify({
    p: ['三分雨', '攻防一体'],
    r: ['打铁匠', '眼神防守'],
    n: ['中规中矩', '稳扎稳打'],
    g: ['今天打得咋样？点我首评'],
    te: ['冷血库里', '园区约老师', '太长了超过六个字的称号', '登录账号', '末节死神', '冷血库里'],
    tr: ['末节死神', '打铁大帝', '喜剧人本色', '谁匿名', '单'],
    th: ['打铁大帝', '步行街顶流', '热评主角'],
  });
  const parsedJson = parseDailyCommentPackOutput(jsonRaw);
  assert.deepEqual(parsedJson.styleTitles.elite, ['冷血库里', '园区约老师', '末节死神']);
  // "末节死神" already in elite -> removed from roast; "谁匿名" stripped; "单" too short
  assert.deepEqual(parsedJson.styleTitles.roast, ['打铁大帝', '喜剧人本色']);
  // "打铁大帝" already in roast -> removed from hype
  assert.deepEqual(parsedJson.styleTitles.hype, ['步行街顶流', '热评主角']);

  const labeledRaw = [
    'P:三分雨|攻防一体',
    'R:打铁匠|眼神防守',
    'N:中规中矩|稳扎稳打',
    'G:今天手感滚烫还是打铁？点我开评',
    '高分称号:冷血死神|园区华子|大心脏',
    '低分称号:寒冰大帝|呼吸权警告',
    '热议称号:流量密码|赛后焦点',
  ].join('\n');
  const parsedLabeled = parseDailyCommentPackOutput(labeledRaw);
  assert.deepEqual(parsedLabeled.styleTitles.elite, ['冷血死神', '园区华子', '大心脏']);
  assert.deepEqual(parsedLabeled.styleTitles.roast, ['寒冰大帝', '呼吸权警告']);
  assert.deepEqual(parsedLabeled.styleTitles.hype, ['流量密码', '赛后焦点']);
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
    const capturedInputs: Array<{
      maxTokens: number;
      enableSearch?: boolean;
      forcedSearch?: boolean;
      searchStrategy?: string;
    }> = [];

    const executor = async (input: {
      maxTokens: number;
      enableSearch?: boolean;
      forcedSearch?: boolean;
      searchStrategy?: 'turbo' | 'standard' | 'pro';
    }) => {
      upstreamCalls += 1;
      capturedInputs.push({
        maxTokens: input.maxTokens,
        enableSearch: input.enableSearch,
        forcedSearch: input.forcedSearch,
        searchStrategy: input.searchStrategy,
      });
      assert.ok(input.maxTokens <= DAILY_COMMENT_PROMPTS_MAX_TOKENS);
      await new Promise((r) => setTimeout(r, 15));
      return {
        content: makeValidCompactOutput(`D${upstreamCalls}`),
        promptTokens: 210,
        completionTokens: 540,
        totalTokens: 750,
        webSearchUsed: true,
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
    assert.equal(capturedInputs[0].enableSearch, false);
    assert.equal(capturedInputs[0].forcedSearch, false);
    assert.equal(capturedInputs[0].searchStrategy, undefined);

    const packDay1 = service.getPublicPack();
    assert.equal(packDay1.source, 'ai');
    assert.equal(packDay1.dateKey, '2026-12-04');
    assert.equal(packDay1.praise.length, 100);
    assert.equal(packDay1.roast.length, 100);
    assert.equal(packDay1.neutral.length, 15);
    assert.equal(packDay1.unratedPrompts.length, 20);
    assert.equal(packDay1.styleTitles.elite.length, 80);
    assert.equal(packDay1.styleTitles.roast.length, 12);
    assert.equal(packDay1.styleTitles.hype.length, 8);
    assert.equal(
      packDay1.styleTitles.elite.length +
        packDay1.styleTitles.roast.length +
        packDay1.styleTitles.hype.length,
      DAILY_TITLE_TOTAL_TARGET,
    );
    assert.equal(packDay1.webSearchUsed, false);
    assert.equal(service.getAdminStatus().webSearchUsed, false);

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
    assert.equal(restarted.getPublicPack().styleTitles.elite[0], 'D1神1');
    assert.equal(restarted.getPublicPack().webSearchUsed, false);

    // Cross Shanghai midnight -> 2026-12-05T00:00:02+08:00 -> triggers exactly 1 new call
    nowMs = Date.parse('2026-12-05T00:00:02+08:00');
    const nextDayRes = await restarted.checkAndRefreshIfDue(() => bootstrap);
    assert.equal(nextDayRes.triggered, true);
    assert.equal(upstreamCalls, 2);
    assert.equal(restarted.getPublicPack().dateKey, '2026-12-05');
    assert.equal(restarted.getPublicPack().praise[0], 'D2夸1');
    assert.equal(restarted.getPublicPack().styleTitles.elite[0], 'D2神1');

    // Recorded in AI usage logs under system task with thinking disabled
    const logs = aiStore.getLogs({ includeMock: false });
    assert.equal(logs.total, 2);
    assert.equal(logs.logs[0].userId, 'system_daily_prompts');
    assert.equal(logs.logs[0].presetTag, '每日词库与称号');
    assert.equal(logs.logs[0].enableThinking, false);
    assert.equal(logs.logs[0].totalTokens, 750);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DailyCommentPromptService preserves previous pack on error, enforces 30m cooldown and max 3 auto attempts/day, and supports manual refresh & toggle', async () => {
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
      retryDelayMs: 0,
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

    // Day 2 attempt #1 fails (1 initial + 1 transient retry = 2 executor calls) -> keeps Day 1 valid AI pack
    nowMs = Date.parse('2026-12-05T00:00:10+08:00');
    shouldFail = true;
    const failRun1 = await service.checkAndRefreshIfDue();
    assert.equal(failRun1.triggered, true);
    assert.equal(failRun1.status.lastStatus, 'error');
    assert.equal(calls, 3);
    assert.equal(service.getPublicPack().source, 'ai');
    assert.equal(service.getPublicPack().dateKey, '2026-12-04');
    assert.equal(service.getPublicPack().praise[0], 'OK1夸1');

    // Within 30-minute cooldown -> MUST NOT re-trigger
    nowMs += DAILY_AUTO_RETRY_COOLDOWN_MS - 60_000;
    const blockedByCooldown = await service.checkAndRefreshIfDue();
    assert.equal(blockedByCooldown.triggered, false);
    assert.equal(calls, 3);

    // After 30-minute cooldown -> auto attempt #2 triggers
    nowMs += 60_000;
    const failRun2 = await service.checkAndRefreshIfDue();
    assert.equal(failRun2.triggered, true);
    assert.equal(failRun2.status.lastStatus, 'error');
    assert.equal(calls, 5);

    // After another 30-minute cooldown -> auto attempt #3 triggers (reaches DAILY_MAX_AUTO_ATTEMPTS)
    nowMs += DAILY_AUTO_RETRY_COOLDOWN_MS;
    const failRun3 = await service.checkAndRefreshIfDue();
    assert.equal(failRun3.triggered, true);
    assert.equal(failRun3.status.lastStatus, 'error');
    assert.equal(calls, 7);

    // Further ticks same day even hours later MUST NOT exceed DAILY_MAX_AUTO_ATTEMPTS (3)
    assert.equal(DAILY_MAX_AUTO_ATTEMPTS, 3);
    nowMs += 3 * 60 * 60 * 1000;
    const capped = await service.checkAndRefreshIfDue();
    assert.equal(capped.triggered, false);
    assert.equal(calls, 7);

    // Super admin manual refresh still bypasses daily auto cap once upstream recovers
    shouldFail = false;
    const manual = await service.forceRefreshNow();
    assert.equal(manual.ok, true);
    if (manual.ok) {
      assert.equal(manual.status.lastStatus, 'completed');
      assert.equal(manual.status.generatedDateKey, '2026-12-05');
    }
    assert.equal(calls, 8);
    assert.equal(service.getPublicPack().praise[0], 'OK8夸1');

    // Disabling toggle immediately returns fallback pack
    aiStore.updateAdminConfig({ dailyCommentPromptsEnabled: false });
    assert.equal(service.getPublicPack().source, 'fallback');
    assert.deepEqual(service.getPublicPack().praise, []);
    assert.deepEqual(service.getPublicPack().styleTitles, { elite: [], roast: [], hype: [] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DailyCommentPromptService automatically performs a single one-time v2 backfill for legacy v1 same-day cache', async () => {
  const dir = createTempDir();
  try {
    const aiStore = new AiStore({ dataDir: dir, seedMockLogs: false });
    aiStore.updateAdminConfig({
      apiKey: 'sk-test-v1-migration-key-999999',
      dailyCommentPromptsEnabled: true,
    });

    // Seed a legacy v1 cache already attempted today (missing styleTitles)
    const legacyV1File = path.join(dir, 'ai-comment-prompts.json');
    fs.writeFileSync(
      legacyV1File,
      JSON.stringify({
        version: 1,
        generatedDateKey: '2026-12-04',
        generatedAt: '2026-12-04T00:00:05+08:00',
        lastAttemptDateKey: '2026-12-04',
        lastAttemptAt: '2026-12-04T00:00:01+08:00',
        lastStatus: 'completed',
        lastError: null,
        model: 'qwen3.7-flash',
        tokenUsage: {
          promptTokens: 150,
          completionTokens: 400,
          totalTokens: 550,
          usageSource: 'exact',
        },
        praise: ['旧夸1', '旧夸2', '旧夸3'],
        roast: ['旧梗1', '旧梗2', '旧梗3'],
        neutral: ['旧稳1', '旧稳2'],
        unratedPrompts: [
          '旧引导语1：今天打得怎么样？点我评',
          '旧引导语2：手感如何？快来打首分',
          '旧引导语3：首评沙发等你来抢占',
          '旧引导语4：球风像哪位名宿？锐评两句',
        ],
      }),
      'utf8',
    );

    const nowMs = Date.parse('2026-12-04T09:00:00+08:00');
    let calls = 0;

    const service = new DailyCommentPromptService({
      aiStore,
      nowFn: () => nowMs,
      dataDir: dir,
      executor: async () => {
        calls += 1;
        return {
          content: makeValidCompactOutput('V2'),
          promptTokens: 200,
          completionTokens: 500,
          totalTokens: 700,
          webSearchUsed: true,
        };
      },
    });

    // First check detects legacy v1 without styleTitles -> triggers exactly 1 backfill
    const backfill = await service.checkAndRefreshIfDue();
    assert.equal(backfill.triggered, true);
    assert.equal(calls, 1);
    assert.equal(service.getPublicPack().styleTitles.elite[0], 'V2神1');
    assert.equal(service.getPublicPack().webSearchUsed, false);

    // Persisted SQLite state is now version 4 (legacy JSON stays untouched cold backup)
    const db = new DatabaseSync(path.join(dir, 'yqhp.db'), { readOnly: true });
    let persistedVersion = 0;
    try {
      const row = db
        .prepare('SELECT state_json FROM daily_comment_prompts WHERE id = 1')
        .get() as { state_json?: string } | undefined;
      persistedVersion = row?.state_json ? (JSON.parse(row.state_json) as { version: number }).version : 0;
    } finally {
      db.close();
    }
    assert.equal(persistedVersion, 4);

    // Subsequent check (even after restart) same day MUST NOT trigger again
    const restarted = new DailyCommentPromptService({
      aiStore,
      nowFn: () => nowMs + 60_000,
      dataDir: dir,
      executor: async () => {
        calls += 1;
        return { content: makeValidCompactOutput('BAD'), webSearchUsed: false };
      },
    });
    const second = await restarted.checkAndRefreshIfDue();
    assert.equal(second.triggered, false);
    assert.equal(calls, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DailyCommentPromptService purges legacy web-search dirty prompts on load and refreshes v3 webSearchUsed cache once to v4', async () => {
  const dir = createTempDir();
  try {
    const aiStore = new AiStore({ dataDir: dir, seedMockLogs: false });
    aiStore.updateAdminConfig({
      apiKey: 'sk-test-v3-purge-key-123456',
      dailyCommentPromptsEnabled: true,
    });

    const storeFile = path.join(dir, 'ai-comment-prompts.json');
    fs.writeFileSync(
      storeFile,
      JSON.stringify({
        version: 3,
        generatedDateKey: '2026-12-07',
        generatedAt: '2026-12-07T00:00:05+08:00',
        lastAttemptDateKey: '2026-12-07',
        lastAttemptAt: '2026-12-07T00:00:01+08:00',
        lastStatus: 'completed',
        lastError: null,
        model: 'qwen3.7-flash',
        webSearchUsed: true,
        praise: ['无解干拔', '神准三分', '大心脏', '铁血防守', '郭导战术'],
        roast: ['打铁匠', '眼神防守', '北控篮板', '艾伦琼斯'],
        neutral: ['中规中矩', '养生局'],
        unratedPrompts: [
          '你觉得郭导该下课吗?',
          '北控篮板怎么补?',
          '艾伦琼斯这赛季行不行?',
        ],
        styleTitles: {
          elite: ['园区库里'],
          roast: ['打铁匠'],
          hype: ['话题王'],
        },
        tagSentences: {},
      }),
      'utf8',
    );

    const nowMs = Date.parse('2026-12-07T10:00:00+08:00');
    let calls = 0;
    const service = new DailyCommentPromptService({
      aiStore,
      nowFn: () => nowMs,
      dataDir: dir,
      executor: async () => {
        calls += 1;
        return {
          content: JSON.stringify({
            p: ['底角冷箭=>底角一给空位就进，今天篮筐真像大海！', '铁血大锁', '攻防一体', '大心脏'],
            r: ['投篮包欠费', '礼貌防守', '失误大王'],
            n: ['养生局', '团队拼图'],
            te: ['园区战神', '末节死神', '冷血杀手'],
            tr: ['打铁匠', '喜剧人'],
            th: ['话题王', '热评焦点'],
          }),
          promptTokens: 180,
          completionTokens: 320,
          totalTokens: 500,
          webSearchUsed: false,
        };
      },
    });

    // Even BEFORE refresh runs, disk load already purged dirty prompts & off-topic CBA tags
    const beforeRefresh = service.getPublicPack();
    assert.equal(beforeRefresh.praise.includes('郭导战术'), false);
    assert.equal(beforeRefresh.roast.includes('北控篮板'), false);
    assert.equal(beforeRefresh.roast.includes('艾伦琼斯'), false);
    assert.equal(
      beforeRefresh.unratedPrompts.some((p) => /郭导|北控|艾伦|琼斯/.test(p)),
      false,
    );
    assert.equal(beforeRefresh.unratedPrompts.length, 20);

    // One-time v4 refresh triggers for v3 webSearchUsed cache (succeeds without LLM outputting g)
    const refresh = await service.checkAndRefreshIfDue();
    assert.equal(refresh.triggered, true);
    assert.equal(calls, 1);
    assert.equal(service.getPublicPack().webSearchUsed, false);
    assert.equal(service.getPublicPack().unratedPrompts.length, 20);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('topUpDailyPackToTargets keeps AI items first, uses curated local unratedPrompts, and fills shortfall cleanly to 100 praise, 100 roast, and 100 titles (80/12/8)', () => {
  const partialRaw = JSON.stringify({
    p: ['AI专属夸1', 'AI专属夸2', '神准'],
    r: ['AI专属梗1', 'AI专属梗2', '打铁匠'],
    n: ['AI中立1', 'AI中立2'],
    g: [
      'AI引导语1：今天打得怎么样？点我评',
      'AI引导语2：手感如何？快来打首分',
      'AI引导语3：首评沙发等你来抢占',
      'AI引导语4：球风像哪位名宿？锐评两句',
    ],
    te: ['AI冷血库里', '园区MVP', 'AI末节死神'],
    tr: ['AI打铁大帝', '呼吸权警告'],
    th: ['AI流量密码', '话题焦点'],
  });
  const parsed = parseDailyCommentPackOutput(partialRaw);
  const completed = topUpDailyPackToTargets(parsed, '2026-12-04');

  assert.equal(completed.praise.length, 100);
  assert.equal(completed.roast.length, 100);
  assert.equal(completed.neutral.length, 15);
  assert.equal(completed.unratedPrompts.length, 20);
  assert.equal(
    completed.unratedPrompts.some((p) => p.startsWith('AI引导语')),
    false,
    'unratedPrompts must come purely from curated local bank, ignoring AI g items',
  );
  assert.equal(completed.styleTitles.elite.length, 80);
  assert.equal(completed.styleTitles.roast.length, 12);
  assert.equal(completed.styleTitles.hype.length, 8);

  // AI-generated items remain at the very front
  assert.deepEqual(completed.praise.slice(0, 3), ['AI专属夸1', 'AI专属夸2', '神准']);
  assert.deepEqual(completed.roast.slice(0, 3), ['AI专属梗1', 'AI专属梗2', '打铁匠']);
  assert.deepEqual(completed.styleTitles.elite.slice(0, 3), ['AI冷血库里', '园区MVP', 'AI末节死神']);
  assert.deepEqual(completed.styleTitles.roast.slice(0, 2), ['AI打铁大帝', '呼吸权警告']);
  assert.deepEqual(completed.styleTitles.hype.slice(0, 2), ['AI流量密码', '话题焦点']);

  // Strictly unique across all tag buckets and all title buckets
  const allTags = [...completed.praise, ...completed.roast, ...completed.neutral];
  assert.equal(new Set(allTags.map((t) => t.toLowerCase())).size, allTags.length);
  const allTitles = [
    ...completed.styleTitles.elite,
    ...completed.styleTitles.roast,
    ...completed.styleTitles.hype,
  ];
  assert.equal(allTitles.length, 100);
  assert.equal(new Set(allTitles.map((t) => t.toLowerCase())).size, 100);
});

test('parseDailyCommentPackOutput parses paired tag=>sentence entries and filters off-topic gossip tags', () => {
  const pairedJson = JSON.stringify({
    p: [
      '底角冷箭=>底角放一步直接制裁，今天篮筐在你眼里跟大海似的吧！',
      { tag: '铁血大锁', sentence: '贴得太紧了哥，对面核心运球过半场都费劲！' },
      '园区姜伟泽=>生僻球星名字不该出现在园区评论词库里！',
    ],
    r: [
      '投篮包欠费=>上个月的投篮包是不是忘续费了，今天怎么扔都短一截！',
      '私生活复杂=>这条场外八卦词应该被直接过滤掉',
      '网络暴力的靶子=>这条网暴词也不该进园区篮球词库',
      '今天致敬杜润旺=>冷门球员吐槽词也应直接过滤掉！',
      '郭导该下课=>教练新闻词条应被过滤掉！',
      '北控篮板不行=>CBA球队名新闻词条应被过滤掉！',
      '艾伦琼斯附体=>CBA外援/球员新闻词条应被过滤掉！',
    ],
    n: ['养生局=>不蛮干不较劲，出透汗正好约夜宵，球品真好！'],
    g: ['今天手感热不热？点击抢先锐评', '今天打得像姜伟泽吗？点我评价', '你觉得郭导该下课吗?'],
    te: ['园区战神', '园区姜伟泽'],
    tr: ['打铁匠', 'CBA名宿'],
    th: ['话题王'],
  });

  const parsed = parseDailyCommentPackOutput(pairedJson);
  assert.deepEqual(parsed.praise, ['底角冷箭', '铁血大锁']);
  assert.deepEqual(parsed.roast, ['投篮包欠费']);
  assert.deepEqual(parsed.neutral, ['养生局']);
  assert.deepEqual(parsed.unratedPrompts, ['今天手感热不热？点击抢先锐评']);
  assert.deepEqual(parsed.styleTitles.elite, ['园区战神']);
  assert.deepEqual(parsed.styleTitles.roast, ['打铁匠']);
  assert.equal(
    parsed.tagSentences?.['底角冷箭'],
    '底角放一步直接制裁，今天篮筐在你眼里跟大海似的吧！',
  );
  assert.equal(
    parsed.tagSentences?.['铁血大锁'],
    '贴得太紧了哥，对面核心运球过半场都费劲！',
  );
  assert.equal(
    parsed.tagSentences?.['投篮包欠费'],
    '上个月的投篮包是不是忘续费了，今天怎么扔都短一截！',
  );
  assert.equal(parsed.tagSentences?.['私生活复杂'], undefined);
  assert.equal(parsed.tagSentences?.['园区姜伟泽'], undefined);

  const toppedUp = topUpDailyPackToTargets(parsed, '2026-12-05');
  assert.equal(
    toppedUp.tagSentences?.['底角冷箭'],
    '底角放一步直接制裁，今天篮筐在你眼里跟大海似的吧！',
  );
});

test('parseDailyCommentPackOutput salvages completed items from truncated JSON payloads', () => {
  const truncatedJson =
    '{"p":["底角冷箭=>底角放一步直接制裁，今天篮筐像大海似的！","无解干拔=>手都封到眉毛上了还能拔进，服了！","护框神兽=>禁区拉闸了，进来一个帽一个！"],"r":["投篮包欠费=>上个月的投篮包是不是忘续费了，今天怎么扔都短！","眼神防守=>防得挺认真，主要靠目光给对手施压！","打铁厂长=>物业刚刚打电话问篮筐是不是快焊不住了！"],"n":["养生局=>不蛮干不较劲，出透汗约夜宵刚刚好！"],"g":["今天手感滚烫还是打铁？点我开评","是园区MVP还是卧底？来打首分","刚下场汗还没干，快来留句锐评","球风像哪位名宿？点击锐评两句"],"te":["园区库里","末节死神","冷血杀手","底角炮台"],"tr":["寒冰大帝","打铁匠"],"th":["步行街顶流","半截被截断的词条';

  const parsed = parseDailyCommentPackOutput(truncatedJson);
  assert.deepEqual(parsed.praise, ['底角冷箭', '无解干拔', '护框神兽']);
  assert.deepEqual(parsed.roast, ['投篮包欠费', '眼神防守', '打铁厂长']);
  assert.deepEqual(parsed.neutral, ['养生局']);
  assert.equal(parsed.unratedPrompts.length, 4);
  assert.deepEqual(parsed.styleTitles.elite, ['园区库里', '末节死神', '冷血杀手', '底角炮台']);
  assert.deepEqual(parsed.styleTitles.roast, ['寒冰大帝', '打铁匠']);
  assert.deepEqual(parsed.styleTitles.hype, ['步行街顶流']);
  assert.equal(
    parsed.tagSentences?.['底角冷箭'],
    '底角放一步直接制裁，今天篮筐像大海似的！',
  );
});

test('DailyCommentPromptService.startForceRefreshNow returns immediately with inFlight=true and finishes asynchronously without duplicate calls', async () => {
  const dir = createTempDir();
  try {
    const aiStore = new AiStore({ dataDir: dir, seedMockLogs: false });
    aiStore.updateAdminConfig({
      apiKey: 'sk-test-async-refresh-key-123456',
      dailyCommentPromptsEnabled: true,
    });

    let calls = 0;
    let streamFlagObserved: boolean | undefined;
    let releaseExecutor!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseExecutor = resolve;
    });

    const service = new DailyCommentPromptService({
      aiStore,
      nowFn: () => Date.parse('2026-12-04T12:00:00+08:00'),
      dataDir: dir,
      executor: async (input) => {
        calls += 1;
        streamFlagObserved = input.stream;
        await gate;
        return {
          content: makeValidCompactOutput('A1'),
          promptTokens: 200,
          completionTokens: 900,
          totalTokens: 1100,
          webSearchUsed: true,
        };
      },
    });

    const started = service.startForceRefreshNow();
    assert.equal(started.ok, true);
    if (started.ok) {
      assert.equal(started.status.inFlight, true);
    }

    // Second trigger while in-flight must coalesce cleanly without launching another LLM call
    const dup = service.startForceRefreshNow();
    assert.equal(dup.ok, true);
    if (dup.ok) {
      assert.equal(dup.status.inFlight, true);
    }
    assert.equal(calls, 1);
    assert.equal(streamFlagObserved, true);

    releaseExecutor();
    // Wait briefly for background promise to settle
    for (let i = 0; i < 20 && service.getAdminStatus().inFlight; i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }

    const done = service.getAdminStatus();
    assert.equal(done.inFlight, false);
    assert.equal(done.lastStatus, 'completed');
    assert.equal(done.pack.praise[0], 'A1夸1');
    assert.equal(done.pack.praise.length, 100);
    assert.equal(done.pack.roast.length, 100);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DailyCommentPromptService merges partial success (valid tags with 0 titles) and recovers on single transient retry', async () => {
  const dir = createTempDir();
  try {
    const aiStore = new AiStore({ dataDir: dir, seedMockLogs: false });
    aiStore.updateAdminConfig({
      apiKey: 'sk-test-partial-retry-key-123456',
      dailyCommentPromptsEnabled: true,
    });

    let nowMs = Date.parse('2026-12-08T00:05:00+08:00');
    let calls = 0;

    const service = new DailyCommentPromptService({
      aiStore,
      nowFn: () => nowMs,
      retryDelayMs: 0,
      dataDir: dir,
      executor: async () => {
        calls += 1;
        // First call throws transient timeout -> auto-retries once and succeeds with tags-only partial output
        if (calls === 1) {
          throw new Error('Request timed out after 90000ms');
        }
        return {
          content: JSON.stringify({
            p: ['底角三分如雨下', '突破一步过干净', '今天手感太滚烫', '末节关键球稳住'],
            r: ['今天篮筐加盖了', '打铁声震响园区', '眼神防守很礼貌'],
            n: ['出汗局节奏挺稳'],
            te: [],
            tr: [],
            th: [],
          }),
          promptTokens: 160,
          completionTokens: 210,
          totalTokens: 370,
        };
      },
    });

    const res = await service.checkAndRefreshIfDue();
    assert.equal(res.triggered, true);
    assert.equal(calls, 2, 'should perform 1 transient retry after timeout');
    assert.equal(res.status.lastStatus, 'completed');
    assert.equal(res.status.generatedDateKey, '2026-12-08');
    // Fresh AI tags preserved at front while styleTitles topped up cleanly from curated static bank
    assert.equal(res.status.pack.praise[0], '底角三分如雨下');
    assert.equal(res.status.pack.praise.length, 100);
    assert.equal(res.status.pack.roast[0], '今天篮筐加盖了');
    assert.equal(res.status.pack.styleTitles.elite.length, 80);
    assert.equal(res.status.pack.styleTitles.roast.length, 12);
    assert.equal(res.status.pack.styleTitles.hype.length, 8);
    // Only 1 usage log recorded for the overall refresh
    assert.equal(aiStore.getLogs({ includeMock: false }).total, 1);

    // Next day: backward-compatible load of legacy JSON lacking autoAttempts* fields still allows catch-up
    const legacyDir = createTempDir();
    try {
      const legacyAiStore = new AiStore({ dataDir: legacyDir, seedMockLogs: false });
      legacyAiStore.updateAdminConfig({
        apiKey: 'sk-test-partial-retry-legacy-123456',
        dailyCommentPromptsEnabled: true,
      });
      const legacyErrorFile = path.join(legacyDir, 'ai-comment-prompts.json');
      fs.writeFileSync(
        legacyErrorFile,
        JSON.stringify({
          version: 4,
          generatedDateKey: '2026-12-08',
          generatedAt: '2026-12-08T00:05:05+08:00',
          lastAttemptDateKey: '2026-12-09',
          lastAttemptAt: '2026-12-09T00:00:05+08:00',
          lastStatus: 'error',
          lastError: 'timeout',
          model: 'qwen3.7-flash',
          webSearchUsed: false,
          praise: res.status.pack.praise,
          roast: res.status.pack.roast,
          neutral: res.status.pack.neutral,
          unratedPrompts: res.status.pack.unratedPrompts,
          styleTitles: res.status.pack.styleTitles,
          tagSentences: {},
        }),
        'utf8',
      );

      nowMs = Date.parse('2026-12-09T00:45:00+08:00');
      const reloaded = new DailyCommentPromptService({
        aiStore: legacyAiStore,
        nowFn: () => nowMs,
        retryDelayMs: 0,
        dataDir: legacyDir,
        executor: async () => {
          calls += 1;
          return {
            content: JSON.stringify({
              p: [],
              r: [],
              n: [],
              te: ['园区冷血杀手', '末节战神', '底角神射', '组织大师'],
              tr: ['寒冰射手', '打铁匠'],
              th: ['话题焦点'],
            }),
            promptTokens: 150,
            completionTokens: 180,
            totalTokens: 330,
          };
        },
      });
      const catchUp = await reloaded.checkAndRefreshIfDue();
      assert.equal(catchUp.triggered, true);
      assert.equal(catchUp.status.lastStatus, 'completed');
      assert.equal(catchUp.status.generatedDateKey, '2026-12-09');
      // Titles updated while previous valid tags kept!
      assert.equal(catchUp.status.pack.styleTitles.elite[0], '园区冷血杀手');
      assert.equal(catchUp.status.pack.praise[0], '底角三分如雨下');
    } finally {
      fs.rmSync(legacyDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


