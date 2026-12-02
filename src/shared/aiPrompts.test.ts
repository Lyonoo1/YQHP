import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCjkMarkdown,
  prepareMarkdownForRender,
  sanitizeMarkdownHref,
  stabilizeStreamingMarkdown,
} from './markdown';
import {
  buildFollowUpSuggestions,
  buildOpeningSuggestions,
  detectConversationTopic,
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
});
