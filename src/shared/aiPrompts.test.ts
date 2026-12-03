import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCjkMarkdown,
  prepareMarkdownForRender,
  sanitizeMarkdownHref,
  stabilizeStreamingMarkdown,
} from './markdown';
import {
  MAX_AI_SUGGESTIONS,
  buildFollowUpSuggestionPool,
  buildFollowUpSuggestions,
  buildOpeningSuggestionPool,
  buildOpeningSuggestions,
  detectConversationTopic,
  mergeDeferredSuggestions,
  mergeSuggestionPools,
  sliceSuggestionPage,
  type AiPromptSuggestion,
  type AiSuggestionContext,
} from './aiPrompts';
import type { MatchRoom, PlayerSummary, PublicPlayer } from './types';

function makePlayer(overrides: Partial<PlayerSummary>): PlayerSummary {
  return {
    id: 'p1',
    account: 'YY01',
    nickname: '老詹',
    jerseyNumber: '23',
    role: 'player',
    createdAt: '2026-01-01T00:00:00.000Z',
    averageScore: 9.2,
    ratingCount: 6,
    commentCount: 4,
    totalLikes: 12,
    heatScore: 88,
    myStars: null,
    starDistribution: [],
    topComment: null,
    ...overrides,
  };
}

function makeRoom(overrides: Partial<MatchRoom>): MatchRoom {
  return {
    id: 'r1',
    title: '下班半场3v3血战局',
    courtNote: '西区1号场',
    courtType: 'half',
    mode: 'half_3v3',
    teamSize: 3,
    benchLimit: 3,
    status: 'recruiting',
    creatorId: 'p1',
    creatorNickname: '老詹',
    redTeam: [null, null, null],
    blueTeam: [null, null, null],
    bench: [],
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

const sampleUser: PublicPlayer = {
  id: 'p3',
  account: 'YY03',
  nickname: '蜘蛛侠',
  jerseyNumber: '14',
  role: 'player',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const sampleCtx: AiSuggestionContext = {
  currentUser: sampleUser,
  players: [
    makePlayer({ id: 'p1', nickname: '老詹', heatScore: 95, averageScore: 9.4 }),
    makePlayer({ id: 'p2', nickname: '科比', heatScore: 89, averageScore: 9.1 }),
    makePlayer({ id: 'p3', nickname: '蜘蛛侠', heatScore: 72, averageScore: 8.5 }),
  ],
  rooms: [makeRoom({ id: 'r1', title: '下班半场3v3血战局', status: 'recruiting' })],
};

describe('markdown helpers', () => {
  it('allows only http and https hrefs in sanitizeMarkdownHref', () => {
    assert.equal(sanitizeMarkdownHref('https://bbs.hupu.com/nba'), 'https://bbs.hupu.com/nba');
    assert.equal(sanitizeMarkdownHref('http://localhost:3000/test'), 'http://localhost:3000/test');
    assert.equal(sanitizeMarkdownHref('javascript:alert(1)'), null);
    assert.equal(sanitizeMarkdownHref('data:text/html,<script>alert(1)</script>'), null);
    assert.equal(sanitizeMarkdownHref('   '), null);
    assert.equal(sanitizeMarkdownHref(null), null);
  });

  it('normalizes CJK punctuation adjacent to **bold** without mutating code blocks or jersey numbers', () => {
    const input = [
      '###园区战况',
      '这是一套**“单打+篮板+快攻”**的豪华配置，#09 号表现稳健。',
      '行内代码 `是**“不该改”**的` 保持原样。',
      '```ts',
      'const sample = "是**“代码里不改”**的";',
      '```',
    ].join('\n');

    const normalized = normalizeCjkMarkdown(input);
    assert.ok(normalized.includes('### 园区战况'), 'should insert space after heading hashes');
    assert.ok(normalized.includes('#09 号'), 'should not split jersey number #09');
    assert.ok(
      normalized.includes('一套 **“单打+篮板+快攻”** 的'),
      'should add boundary spaces around CJK-quoted bold span',
    );
    assert.ok(
      normalized.includes('`是**“不该改”**的`'),
      'should leave inline code span untouched',
    );
    assert.ok(
      normalized.includes('const sample = "是**“代码里不改”**的";'),
      'should leave fenced code block untouched',
    );
  });

  it('stabilizes unclosed code fences and dangling bold/backtick markers during streaming', () => {
    const openFence = '### 示例\n```json\n{"a": 1';
    assert.equal(stabilizeStreamingMarkdown(openFence), '### 示例\n```json\n{"a": 1\n```');

    const danglingBold = '核心优势在于**';
    assert.equal(stabilizeStreamingMarkdown(danglingBold), '核心优势在于');

    const danglingCode = '推荐查看 `';
    assert.equal(stabilizeStreamingMarkdown(danglingCode), '推荐查看 ');

    const hrLine = '段落结束\n---';
    assert.equal(stabilizeStreamingMarkdown(hrLine), '段落结束\n---');

    assert.equal(
      prepareMarkdownForRender('###标题\n准备输出**', true),
      '### 标题\n准备输出',
    );
  });
});

describe('aiPrompts Guess-You-Want suggestion engine', () => {
  it('builds live data-aware opening suggestions and rotates batches', () => {
    const batch0 = buildOpeningSuggestions(sampleCtx, 0, 4);
    const batch1 = buildOpeningSuggestions(sampleCtx, 1, 4);

    assert.equal(batch0.length, 4);
    assert.equal(batch1.length, 4);
    assert.ok(
      batch0.some((s) => s.label.includes('生成本周周报')),
      'should include weekly report suggestion on the first page',
    );
    assert.ok(
      batch0.some((s) => s.label.includes('蜘蛛侠')),
      'should personalize opening suggestion with current player nickname',
    );
    assert.ok(
      batch0.some((s) => s.label.includes('下班半场3v3血战局')),
      'should reference active recruiting room title',
    );
    assert.ok(
      batch0.some((s) => s.label.includes('老詹') && s.label.includes('科比')),
      'should include head-to-head comparison of top 2 live players',
    );

    const ids0 = new Set(batch0.map((s) => s.id));
    const hasDifferentItems = batch1.some((s) => !ids0.has(s.id));
    assert.equal(hasDifferentItems, true, 'batch 1 should rotate to fresh suggestions');
  });

  it('tailors opening suggestions for super_admin accounts', () => {
    const adminCtx: AiSuggestionContext = {
      ...sampleCtx,
      currentUser: {
        ...sampleUser,
        id: 'super_admin',
        nickname: '园区超管',
        role: 'super_admin',
        hiddenFromRoster: true,
      },
    };
    const batch = buildOpeningSuggestions(adminCtx, 0, 4);
    assert.ok(
      batch.some((s) => s.id === 'open_admin_overview'),
      'should offer operational overview prompt for super_admin',
    );
    assert.ok(
      !batch.some((s) => s.id === 'open_my_scout'),
      'should not offer personal player scout report for hidden super_admin',
    );
  });

  it('tailors opening suggestions for spectator accounts with sideline watch perspective', () => {
    const spectatorCtx = {
      ...sampleCtx,
      currentUser: {
        id: 'spec1',
        account: 'SPEC1',
        nickname: '场边吃瓜',
        jerseyNumber: '--',
        role: 'spectator' as const,
        avatarPreset: 'melon',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    };
    const batch = buildOpeningSuggestions(spectatorCtx, 0, 4);
    assert.ok(
      batch.some((s) => s.id === 'open_spectator_watchguide'),
      'should offer sideline watchguide prompt for spectator',
    );
    assert.ok(
      !batch.some((s) => s.id === 'open_my_scout'),
      'should not offer personal player scout report for spectator',
    );
    assert.ok(
      batch.some((s) => s.id.startsWith('open_room_watch_')),
      'should offer match watch prediction instead of join recommendation for spectator',
    );
  });

  it('detects conversation topics accurately', () => {
    assert.equal(detectConversationTopic('给我推荐一个5v5分队阵容', ''), 'room_matchup');
    assert.equal(detectConversationTopic('帮我写几条虎扑神评', ''), 'hupu_comment');
    assert.equal(detectConversationTopic('生成我的个人球探报告', ''), 'personal_scout');
    assert.equal(detectConversationTopic('打完全场怎么拉伸护膝', ''), 'tactics_recovery');
    assert.equal(detectConversationTopic('对比老詹和科比谁更强', ''), 'player_compare');
    assert.equal(detectConversationTopic('看看本周热度榜单MVP', ''), 'leaderboard');
  });

  it('builds deduplicated contextual follow-ups and supports shuffle rotation', () => {
    const firstTurn = buildFollowUpSuggestions({
      lastUserText: '看看本周热度前5球手',
      lastAssistantText: '目前老詹和科比领跑本周热度榜。',
      askedPrompts: ['看看本周热度前5球手'],
      ctx: sampleCtx,
      batchIndex: 0,
      count: 3,
    });

    assert.equal(firstTurn.length, 3);
    assert.ok(firstTurn.some((s) => s.id.startsWith('fu_lb_')));

    const secondBatch = buildFollowUpSuggestions({
      lastUserText: '看看本周热度前5球手',
      lastAssistantText: '目前老詹和科比领跑本周热度榜。',
      askedPrompts: ['看看本周热度前5球手', firstTurn[0].prompt],
      ctx: sampleCtx,
      batchIndex: 1,
      count: 3,
    });

    assert.equal(secondBatch.length, 3);
    assert.ok(
      !secondBatch.some((s) => s.prompt === firstTurn[0].prompt),
      'should exclude already-asked follow-up prompt',
    );
  });

  it('guarantees up to 30 unique opening suggestions across rich and empty park data, including dining rooms', () => {
    const diningCtx: AiSuggestionContext = {
      ...sampleCtx,
      rooms: [
        ...sampleCtx.rooms,
        makeRoom({
          id: 'd1',
          roomKind: 'dining',
          title: '球后烧烤夜宵局',
          courtNote: '园区东门老王烧烤',
          diningCapacity: 8,
          diningCostMode: 'aa',
          diningMembers: [],
        }),
      ],
    };

    const fullPool = buildOpeningSuggestionPool(diningCtx);
    assert.equal(fullPool.length, MAX_AI_SUGGESTIONS);
    assert.ok(
      fullPool.some((s) => s.label.includes('球后烧烤夜宵局')),
      'should generate dining-specific opening suggestion when dining room is active',
    );
    assert.equal(
      new Set(fullPool.map((s) => s.prompt)).size,
      MAX_AI_SUGGESTIONS,
      'all 30 opening prompts must be unique',
    );

    const emptyPool = buildOpeningSuggestionPool({
      currentUser: sampleUser,
      players: [],
      rooms: [],
    });
    assert.equal(emptyPool.length, MAX_AI_SUGGESTIONS);
  });

  it('detects dining follow-up topic and enforces hard cap of 30 items in mergeSuggestionPools', () => {
    assert.equal(detectConversationTopic('球后约饭点菜怎么选', ''), 'dining');

    const followUpPool = buildFollowUpSuggestionPool({
      lastUserText: '球后约饭点菜怎么选',
      lastAssistantText: '建议高蛋白搭配电解质补水。',
      askedPrompts: ['球后约饭点菜怎么选'],
      ctx: sampleCtx,
    });
    assert.equal(followUpPool.length, MAX_AI_SUGGESTIONS);
    assert.ok(followUpPool[0].id.startsWith('fu_din_'));

    const makeItem = (idx: number, overrides?: Partial<AiPromptSuggestion>): AiPromptSuggestion => ({
      id: `item_${idx}`,
      category: '测试',
      tag: '测试',
      label: `测试问题标题编号_${idx}`,
      prompt: `测试问题完整提问内容编号_${idx}`,
      ...overrides,
    });

    const batchA = Array.from({ length: 20 }, (_, i) => makeItem(i + 1));
    const batchB = [
      makeItem(100, { label: '测试问题标题编号_1', prompt: '不同正文但同标题应去重' }),
      makeItem(101, { label: '不同标题但同正文应去重', prompt: '测试问题完整提问内容编号_2' }),
      ...Array.from({ length: 25 }, (_, i) => makeItem(200 + i)),
    ];

    const merged = mergeSuggestionPools([batchA, batchB], {
      excludePrompts: ['测试问题完整提问内容编号_3'],
      maxCount: 50, // even if caller asks >30, hard cap MUST clamp to 30
    });

    assert.equal(merged.length, MAX_AI_SUGGESTIONS);
    assert.equal(
      merged.some((m) => m.id === 'item_3'),
      false,
      'should exclude asked prompt',
    );
    assert.equal(
      merged.some((m) => m.id === 'item_100' || m.id === 'item_101'),
      false,
      'should deduplicate by normalized label and normalized prompt',
    );
  });

  it('slices 30 items cleanly without duplicates on tail page and wraps around cleanly', () => {
    const pool = buildOpeningSuggestionPool(sampleCtx);
    assert.equal(pool.length, 30);

    // 30 / 4 -> 8 pages: 7 pages of 4 + 1 tail page of 2, then wraps cleanly to page 1
    const seenIds = new Set<string>();
    for (let b = 0; b < 8; b += 1) {
      const res = sliceSuggestionPage(pool, b, 4);
      assert.equal(res.page, b + 1);
      assert.equal(res.totalPages, 8);
      assert.equal(res.totalItems, 30);
      assert.equal(res.items.length, b < 7 ? 4 : 2);
      for (const item of res.items) {
        assert.equal(seenIds.has(item.id), false, `page ${b + 1} must not repeat item ${item.id}`);
        seenIds.add(item.id);
      }
    }
    assert.equal(seenIds.size, 30);

    const wrapped = sliceSuggestionPage(pool, 8, 4);
    assert.equal(wrapped.page, 1);
    assert.deepEqual(
      wrapped.items.map((i) => i.id),
      sliceSuggestionPage(pool, 0, 4).items.map((i) => i.id),
    );

    // 30 / 3 -> exact 10 pages of 3
    const fuPage10 = sliceSuggestionPage(pool, 9, 3);
    assert.equal(fuPage10.page, 10);
    assert.equal(fuPage10.totalPages, 10);
    assert.equal(fuPage10.items.length, 3);
  });

  it('mergeDeferredSuggestions keeps active page stable and queues new AI items on the very next page', () => {
    const localPool: AiPromptSuggestion[] = Array.from({ length: 30 }, (_, i) => ({
      id: `local_${i + 1}`,
      category: '本地',
      tag: '本地',
      label: `本地问题_${i + 1}`,
      prompt: `本地完整提问_${i + 1}`,
    }));
    const llmItems: AiPromptSuggestion[] = Array.from({ length: 9 }, (_, i) => ({
      id: `llm_${i + 1}`,
      category: '追问',
      tag: 'AI灵感',
      label: `AI定制追问_${i + 1}`,
      prompt: `AI定制完整追问_${i + 1}`,
      source: 'llm',
    }));

    // Case 1: user clicked "换一换" once (viewing page index 1 -> items 4,5,6)
    const beforePage1 = sliceSuggestionPage(localPool, 1, 3);
    const mergedNormal = mergeDeferredSuggestions({
      currentPool: localPool,
      incomingItems: llmItems,
      currentBatchIndex: 1,
      pageSize: 3,
      maxCount: MAX_AI_SUGGESTIONS,
    });
    assert.equal(mergedNormal.pool.length, MAX_AI_SUGGESTIONS);
    assert.equal(mergedNormal.insertedCount, 9);
    assert.equal(mergedNormal.nextBatchIndex, 1);

    const afterPage1 = sliceSuggestionPage(mergedNormal.pool, mergedNormal.nextBatchIndex, 3);
    assert.deepEqual(
      afterPage1.items.map((x) => x.id),
      beforePage1.items.map((x) => x.id),
      'active page must remain 100% identical after async AI merge',
    );

    const nextPage = sliceSuggestionPage(mergedNormal.pool, mergedNormal.nextBatchIndex + 1, 3);
    assert.deepEqual(
      nextPage.items.map((x) => x.id),
      ['llm_1', 'llm_2', 'llm_3'],
      'next page after shuffle must immediately serve freshly merged AI items',
    );

    // Case 2: user rapidly clicked to the last page (page index 9 -> items 28,29,30)
    const beforeLastPage = sliceSuggestionPage(localPool, 9, 3);
    const mergedNearEnd = mergeDeferredSuggestions({
      currentPool: localPool,
      incomingItems: llmItems,
      currentBatchIndex: 9,
      pageSize: 3,
      maxCount: MAX_AI_SUGGESTIONS,
    });
    assert.equal(mergedNearEnd.pool.length, MAX_AI_SUGGESTIONS);
    assert.equal(mergedNearEnd.nextBatchIndex, 0);
    assert.equal(mergedNearEnd.insertedCount, 9);
    assert.deepEqual(
      sliceSuggestionPage(mergedNearEnd.pool, mergedNearEnd.nextBatchIndex, 3).items.map((x) => x.id),
      beforeLastPage.items.map((x) => x.id),
      'active tail page must remain identical even when rebasing to index 0',
    );
    assert.deepEqual(
      sliceSuggestionPage(mergedNearEnd.pool, mergedNearEnd.nextBatchIndex + 1, 3).items.map((x) => x.id),
      ['llm_1', 'llm_2', 'llm_3'],
      'next shuffle from rebased tail page must immediately show new AI items',
    );

    // Case 3: duplicate-only incoming items must report insertedCount = 0
    const mergedDup = mergeDeferredSuggestions({
      currentPool: localPool,
      incomingItems: [localPool[0], localPool[1]],
      currentBatchIndex: 1,
      pageSize: 3,
      maxCount: MAX_AI_SUGGESTIONS,
    });
    assert.equal(mergedDup.insertedCount, 0);
  });
});
