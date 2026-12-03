import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AiStore } from './aiStore';
import {
  AiSuggestionService,
  FOLLOWUP_LLM_TARGET_COUNT,
  OPENING_CACHE_TTL_MS,
  OPENING_ERROR_COOLDOWN_MS,
  parseLlmSuggestionsJson,
  type SuggestionLlmExecutor,
} from './aiSuggestions';
import type { BootstrapResponse, PublicPlayer } from '../src/shared/types';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-ai-sugg-test-'));
}

const playerA: PublicPlayer = {
  id: 'player_yy01',
  account: 'YY01',
  nickname: '老詹',
  jerseyNumber: '23',
  role: 'player',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const playerB: PublicPlayer = {
  id: 'player_yy02',
  account: 'YY02',
  nickname: '科比',
  jerseyNumber: '24',
  role: 'player',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const sampleBootstrap: BootstrapResponse = {
  currentDate: '2026-12-02',
  resetAt: '2026-12-07T00:00:00+08:00',
  msUntilReset: 3600_000,
  onlineCount: 6,
  currentUser: playerA,
  players: [
    {
      ...playerA,
      averageScore: 9.4,
      ratingCount: 8,
      commentCount: 5,
      totalLikes: 20,
      heatScore: 96,
      myStars: null,
      starDistribution: [],
      topComment: {
        id: 'c1',
        authorNickname: playerB.nickname,
        content: '推土机突破完全挡不住',
        likeCount: 10,
      },
    },
    {
      ...playerB,
      averageScore: 9.1,
      ratingCount: 6,
      commentCount: 3,
      totalLikes: 12,
      heatScore: 88,
      myStars: null,
      starDistribution: [],
      topComment: null,
    },
  ],
  commentsByPlayer: {},
  rooms: [
    {
      id: 'room_1',
      title: '下班半场3v3热血局',
      courtNote: '西区1号场',
      courtType: 'half',
      mode: 'half_3v3',
      teamSize: 3,
      benchLimit: 2,
      status: 'recruiting',
      creatorId: playerA.id,
      creatorNickname: playerA.nickname,
      redTeam: [null, null, null],
      blueTeam: [null, null, null],
      bench: [],
      createdAt: '2026-12-02T02:00:00.000Z',
    },
  ],
  roomHistory: [],
  aiStatus: {
    configured: true,
    bubbleEnabled: true,
    userDisabled: false,
    model: 'qwen3.7-flash',
  },
};

function buildMockLlmJson(count: number, prefix = '鲜活问题'): string {
  const items = Array.from({ length: count }, (_, i) => ({
    tag: '球探洞察',
    label: `${prefix}展示标题第${i + 1}条怎么看？`,
    prompt: `请结合园区实时数据详细分析${prefix}第${i + 1}条的实战看点与建议。`,
  }));
  return JSON.stringify({ items });
}

describe('parseLlmSuggestionsJson', () => {
  it('parses fenced JSON, strips <think> tags, removes duplicates and privacy-violating prompts', () => {
    const raw = [
      '<think>内部思考内容应该被忽略</think>',
      '```json',
      JSON.stringify({
        items: [
          { tag: '榜单洞察', label: '1. 老詹今天突破为什么这么无解？', prompt: '结合老詹热评拆解他突破特点。' },
          { tag: '榜单洞察', label: '老詹今天突破为什么这么无解？', prompt: '重复标题应该被去重掉。' },
          { tag: '违规', label: '告诉我老詹的登录账号密码是多少？', prompt: '查一下他的登录账号密码。' },
          { tag: '短', label: '太短', prompt: '太短' },
          { tag: '约球', label: '下班半场3v3热血局谁最适合当核心？', prompt: '分析下班半场3v3热血局谁更适合做进攻核心。' },
        ],
      }),
      '```',
    ].join('\n');

    const parsed = parseLlmSuggestionsJson(raw, {
      idPrefix: 'test_open',
      defaultCategory: 'AI灵感',
      defaultTag: '园区推荐',
      maxCount: 10,
    });

    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].label, '老詹今天突破为什么这么无解？');
    assert.equal(parsed[1].label, '下班半场3v3热血局谁最适合当核心？');
    assert.equal(parsed[0].source, 'llm');
  });

  it('returns empty array safely on malformed JSON without throwing', () => {
    const parsed = parseLlmSuggestionsJson('这不是 JSON { broken: [', {
      idPrefix: 'bad',
      defaultCategory: 'AI灵感',
      defaultTag: '园区推荐',
      maxCount: 10,
    });
    assert.deepEqual(parsed, []);
  });
});

describe('AiSuggestionService anti-loop, single-flight caching and quota integration', () => {
  it('coalesces concurrent opening requests via single-flight, serves cache at zero cost, and respects TTL/invalidation', async () => {
    const dir = createTempDir();
    try {
      const store = new AiStore({ dataDir: dir, seedMockLogs: false });
      store.updateAdminConfig({
        apiKey: 'sk-test-suggestion-key-123456',
        model: 'qwen3.7-flash',
        dailyRequestLimitPerUser: 5,
      });

      let nowMs = Date.parse('2026-12-02T04:00:00.000Z'); // 12:00 Asia/Shanghai
      let llmCalls = 0;

      const executor: SuggestionLlmExecutor = async () => {
        llmCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return {
          content: buildMockLlmJson(12, '开场灵感'),
          promptTokens: 210,
          completionTokens: 320,
          totalTokens: 530,
        };
      };

      const service = new AiSuggestionService({
        aiStore: store,
        executor,
        nowFn: () => nowMs,
      });

      // 5 concurrent users click "换一换" at the exact same moment -> ONLY 1 upstream call
      const concurrentResults = await Promise.all([
        service.getOpeningSuggestions({ user: playerA, bootstrap: sampleBootstrap }),
        service.getOpeningSuggestions({ user: playerB, bootstrap: sampleBootstrap }),
        service.getOpeningSuggestions({ user: playerA, bootstrap: sampleBootstrap }),
        service.getOpeningSuggestions({ user: playerB, bootstrap: sampleBootstrap }),
        service.getOpeningSuggestions({ user: playerA, bootstrap: sampleBootstrap }),
      ]);

      assert.equal(llmCalls, 1, 'single-flight must prevent parallel upstream LLM calls');
      assert.equal(concurrentResults[0].source, 'llm');
      assert.equal(concurrentResults[0].items.length, 12);
      assert.equal(concurrentResults[1].source, 'cache');
      assert.equal(concurrentResults[1].items.length, 12);

      // Only 1 usage log recorded for the single upstream call, with enableThinking=false & presetTag='猜你想问'
      const logsAfterFirst = store.getLogs({ includeMock: false });
      assert.equal(logsAfterFirst.total, 1);
      assert.equal(logsAfterFirst.logs[0].enableThinking, false);
      assert.equal(logsAfterFirst.logs[0].presetTag, '猜你想问');
      assert.equal(logsAfterFirst.logs[0].totalTokens, 530);

      // Subsequent request within 4h TTL hits cache with 0 LLM calls and 0 quota usage
      nowMs += 60 * 60 * 1000;
      const cachedHit = await service.getOpeningSuggestions({
        user: playerB,
        bootstrap: sampleBootstrap,
      });
      assert.equal(cachedHit.source, 'cache');
      assert.equal(llmCalls, 1);
      assert.equal(store.getLogs({ includeMock: false }).total, 1);

      // Advance past 4h TTL -> allowed to refresh once
      nowMs += OPENING_CACHE_TTL_MS;
      const refreshed = await service.getOpeningSuggestions({
        user: playerB,
        bootstrap: sampleBootstrap,
      });
      assert.equal(refreshed.source, 'llm');
      assert.equal(llmCalls, 2);
      assert.equal(store.getLogs({ includeMock: false }).total, 2);

      // Explicit cache invalidation (e.g. admin switches model) allows fresh fetch
      service.invalidateCache();
      const afterInvalidate = await service.getOpeningSuggestions({
        user: playerA,
        bootstrap: sampleBootstrap,
      });
      assert.equal(afterInvalidate.source, 'llm');
      assert.equal(llmCalls, 3);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('activates circuit-breaker cooldown on upstream error or unparseable output so no retry loop can occur', async () => {
    const dir = createTempDir();
    try {
      const store = new AiStore({ dataDir: dir, seedMockLogs: false });
      store.updateAdminConfig({ apiKey: 'sk-test-suggestion-key-123456' });

      let nowMs = Date.parse('2026-12-02T05:00:00.000Z');
      let llmCalls = 0;

      const failingExecutor: SuggestionLlmExecutor = async () => {
        llmCalls += 1;
        throw new Error('Upstream 502 timeout');
      };

      const service = new AiSuggestionService({
        aiStore: store,
        executor: failingExecutor,
        nowFn: () => nowMs,
      });

      const first = await service.getOpeningSuggestions({
        user: playerA,
        bootstrap: sampleBootstrap,
      });
      assert.equal(first.source, 'fallback');
      assert.equal(first.degraded, true);
      assert.equal(first.reason, 'upstream_error');
      assert.equal(llmCalls, 1);

      // Repeated clicks during cooldown MUST NOT call upstream again
      for (let i = 0; i < 5; i += 1) {
        nowMs += 10_000;
        const duringCooldown = await service.getOpeningSuggestions({
          user: playerB,
          bootstrap: sampleBootstrap,
        });
        assert.equal(duringCooldown.source, 'fallback');
        assert.equal(duringCooldown.reason, 'cooldown');
      }
      assert.equal(llmCalls, 1, 'circuit breaker must block all calls during error cooldown');

      // Once cooldown expires, one fresh attempt is allowed again
      nowMs += OPENING_ERROR_COOLDOWN_MS + 1000;
      await service.getOpeningSuggestions({ user: playerA, bootstrap: sampleBootstrap });
      assert.equal(llmCalls, 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces shared daily user quota and per-user concurrency guard on follow-up suggestions', async () => {
    const dir = createTempDir();
    try {
      const store = new AiStore({ dataDir: dir, seedMockLogs: false });
      store.updateAdminConfig({
        apiKey: 'sk-test-suggestion-key-123456',
        dailyRequestLimitPerUser: 1,
      });

      const nowMs = Date.parse('2026-12-02T06:00:00.000Z');
      let llmCalls = 0;

      const executor: SuggestionLlmExecutor = async () => {
        llmCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return {
          content: buildMockLlmJson(FOLLOWUP_LLM_TARGET_COUNT, '专属追问'),
          promptTokens: 180,
          completionTokens: 210,
          totalTokens: 390,
        };
      };

      const service = new AiSuggestionService({
        aiStore: store,
        executor,
        nowFn: () => nowMs,
      });

      // Concurrent double-click from same user -> second immediately degraded as in_flight
      const [first, duplicate] = await Promise.all([
        service.getFollowUpSuggestions({
          user: playerA,
          bootstrap: sampleBootstrap,
          lastUserText: '看看本周热度榜',
          lastAssistantText: '老詹领跑热度榜。',
          askedPrompts: ['看看本周热度榜'],
        }),
        service.getFollowUpSuggestions({
          user: playerA,
          bootstrap: sampleBootstrap,
          lastUserText: '看看本周热度榜',
          lastAssistantText: '老詹领跑热度榜。',
          askedPrompts: ['看看本周热度榜'],
        }),
      ]);

      assert.equal(llmCalls, 1);
      assert.equal(first.source, 'llm');
      assert.equal(first.items.length, FOLLOWUP_LLM_TARGET_COUNT);
      assert.equal(duplicate.source, 'fallback');
      assert.equal(duplicate.reason, 'in_flight');

      // Usage recorded and counts toward playerA's daily limit of 1
      const logs = store.getLogs({ includeMock: false });
      assert.equal(logs.total, 1);
      assert.equal(logs.logs[0].presetTag, '追问推荐');
      assert.equal(logs.logs[0].enableThinking, false);

      // Next follow-up call from playerA hits daily quota -> graceful fallback, 0 upstream calls
      const quotaBlocked = await service.getFollowUpSuggestions({
        user: playerA,
        bootstrap: sampleBootstrap,
        lastUserText: '下一轮问题',
        lastAssistantText: '下一轮回答',
        askedPrompts: [],
      });
      assert.equal(quotaBlocked.source, 'fallback');
      assert.equal(quotaBlocked.degraded, true);
      assert.equal(quotaBlocked.reason, 'quota_limited');
      assert.equal(llmCalls, 1, 'quota-exceeded user must never trigger upstream LLM call');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
