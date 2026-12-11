import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AiStore } from './aiStore';
import { AiBannedPhrasesStore, DEFAULT_BANNED_PHRASES } from './aiBannedPhrases';
import {
  DAILY_LLM_INCREMENTAL_MAX,
  DailyCommentPromptService,
  classifyRealCommentBucket,
  computeLevenshteinDistance,
  isNearDuplicateTag,
  mineRealCorpusTags,
  parseStructuredDailyAiOutput,
  validateTagBucketConsistency,
} from './dailyCommentPrompts';
import type { BootstrapResponse, CommentRecord, PlayerSummary } from '../src/shared/types';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-daily-tags-test-'));
}

function makePlayer(id: string, nickname: string, averageScore: number): PlayerSummary {
  return {
    id,
    account: `ACC_${id}`,
    nickname,
    jerseyNumber: '08',
    role: 'player',
    createdAt: '2026-01-01T00:00:00.000Z',
    averageScore,
    ratingCount: 5,
    commentCount: 3,
    totalLikes: 9,
    heatScore: 200,
    myStars: null,
    starDistribution: [],
    topComment: null,
  };
}

function makeBootstrap(commentsByPlayer: Record<string, CommentRecord[]> = {}): BootstrapResponse {
  return {
    currentDate: '2026-12-09',
    resetAt: '2026-12-14T00:00:00+08:00',
    onlineCount: 8,
    currentUser: null,
    players: [makePlayer('p1', '老詹', 9.2), makePlayer('p2', '铁匠哥', 5.6)],
    commentsByPlayer,
    rooms: [],
    roomHistory: [],
    aiStatus: {
      configured: true,
      bubbleEnabled: true,
      userDisabled: false,
      model: 'qwen3.8-flash',
    },
  };
}

test('validateTagBucketConsistency blocks roast words from praise bucket and praise words from roast bucket', () => {
  assert.equal(validateTagBucketConsistency('铁王附体', 'praise'), false);
  assert.equal(validateTagBucketConsistency('关键时刻断电', 'praise'), false);
  assert.equal(validateTagBucketConsistency('全场梦游', 'praise'), false);
  assert.equal(validateTagBucketConsistency('底角三分真准', 'praise'), true);

  assert.equal(validateTagBucketConsistency('真大腿稳如泰山', 'roast'), false);
  assert.equal(validateTagBucketConsistency('今天手感冰凉打铁', 'roast'), true);
});

test('computeLevenshteinDistance and isNearDuplicateTag catch near-duplicate short tags', () => {
  assert.equal(computeLevenshteinDistance('底角三分准', '底角三分稳'), 1);
  assert.equal(isNearDuplicateTag('底角三分稳', ['底角三分准']), true);
  assert.equal(isNearDuplicateTag('篮下护筐拼劲足', ['底角三分准']), false);
});

test('mineRealCorpusTags extracts liked real comments, filters banned/privacy/cross-bucket, and enforces length', () => {
  const comments: CommentRecord[] = [
    {
      id: 'c1',
      playerId: 'p1',
      authorId: 'u1',
      authorNickname: '球友A',
      anonymous: false,
      authorStars: 5,
      content: '底角三分真准',
      likedBy: ['u2', 'u3'],
      replies: [],
      createdAt: '2026-12-09T10:00:00+08:00',
    },
    {
      id: 'c2',
      playerId: 'p1',
      authorId: 'u2',
      authorNickname: '球友B',
      anonymous: false,
      authorStars: 5,
      content: '这哥们简直是铁王附体', // 5 stars but roast lexical -> must NOT go into praise!
      likedBy: ['u1', 'u3'],
      replies: [],
      createdAt: '2026-12-09T10:05:00+08:00',
    },
    {
      id: 'c3',
      playerId: 'p2',
      authorId: 'u1',
      authorNickname: '球友A',
      anonymous: false,
      authorStars: 2,
      content: '手感冰凉篮筐加盖',
      likedBy: ['u3'],
      replies: [],
      createdAt: '2026-12-09T10:10:00+08:00',
    },
    {
      id: 'c4',
      playerId: 'p1',
      authorId: 'u3',
      authorNickname: '球友C',
      anonymous: false,
      authorStars: 5,
      content: '状态属实拉满直接带飞', // banned -> dropped
      likedBy: ['u1', 'u2'],
      replies: [],
      createdAt: '2026-12-09T10:15:00+08:00',
    },
    {
      id: 'c5',
      playerId: 'p1',
      authorId: 'u4',
      authorNickname: '球友D',
      anonymous: false,
      authorStars: 3.5,
      content: '中规中矩', // 0 likes -> skipped
      likedBy: [],
      replies: [],
      createdAt: '2026-12-09T10:20:00+08:00',
    },
  ];

  // High stars + roast wording is conflicting/ironic -> classifyRealCommentBucket safely returns null (never praise!)
  assert.equal(classifyRealCommentBucket(comments[1]), null);

  const mined = mineRealCorpusTags({
    comments,
    bannedPhrases: DEFAULT_BANNED_PHRASES,
    minLikes: 1,
  });

  const praiseTags = mined.items.filter((i) => i.bucket === 'praise').map((i) => i.tag);
  const roastTags = mined.items.filter((i) => i.bucket === 'roast').map((i) => i.tag);
  const allTags = mined.items.map((i) => i.tag);

  assert.ok(praiseTags.includes('底角三分真准'));
  assert.equal(praiseTags.some((t) => t.includes('铁王')), false);
  assert.ok(roastTags.includes('手感冰凉篮筐加盖'));
  assert.equal(
    allTags.some((t) => t.includes('属实') || t.includes('拉满')),
    false,
  );
});

test('parseStructuredDailyAiOutput parses <=10 structured tags, drops cross-bucket & banned & near-dups without template padding', () => {
  const raw = JSON.stringify({
    items: [
      { bucket: 'praise', tag: '弧顶三分稳', sentence: '弧顶三分出手稳得让人放心' },
      { bucket: 'praise', tag: '铁王断电了', sentence: '铁王断电了' }, // cross-bucket -> dropped
      { bucket: 'praise', tag: '手感属实拉满', sentence: '手感属实拉满' }, // banned -> dropped
      { bucket: 'roast', tag: '篮筐加盖了', sentence: '今天篮筐加盖了，怎么投都不进' },
      { bucket: 'neutral', tag: '防守脚步扎实', sentence: '防守脚步扎实，协防很到位' },
    ],
    styleTitles: {
      elite: ['园区狙击手', '关键先生'],
      roast: ['寒冰炮台'],
      hype: ['热议焦点'],
    },
  });

  const parsed = parseStructuredDailyAiOutput(raw, {
    bannedPhrases: DEFAULT_BANNED_PHRASES,
    existingNormalizedTags: [],
  });

  assert.ok(parsed.items.length <= DAILY_LLM_INCREMENTAL_MAX);
  assert.equal(parsed.items.length, 3);
  assert.equal(parsed.droppedCount, 2);
  assert.equal(
    parsed.items.some((t) => t.tag.includes('教科书示范') || t.tag.includes('让队友打得特轻松')),
    false,
  );
});

test('DailyCommentPromptService combines real corpus + small AI incremental batch, supports removeTag/recordTagHit, and preserves old pack on failure', async () => {
  const dir = createTempDir();
  try {
    const aiStore = new AiStore({ dataDir: dir, seedMockLogs: false });
    const bannedStore = new AiBannedPhrasesStore({ dataDir: dir });
    aiStore.updateAdminConfig({
      apiKey: 'sk-test-daily-key-123456',
      dailyCommentPromptsEnabled: true,
    });

    const recentComments: CommentRecord[] = [
      {
        id: 'rc1',
        playerId: 'p1',
        authorId: 'u1',
        authorNickname: '阿强',
        anonymous: false,
        authorStars: 5,
        content: '底角三分真准',
        likedBy: ['u2', 'u3'],
        replies: [],
        createdAt: '2026-12-09T10:00:00+08:00',
      },
      {
        id: 'rc2',
        playerId: 'p2',
        authorId: 'u2',
        authorNickname: '老周',
        anonymous: false,
        authorStars: 2,
        content: '今天打铁声真响',
        likedBy: ['u1'],
        replies: [],
        createdAt: '2026-12-09T10:05:00+08:00',
      },
    ];

    let shouldFail = false;
    const service = new DailyCommentPromptService({
      aiStore,
      bannedPhrasesStore: bannedStore,
      dataDir: dir,
      retryDelayMs: 0,
      nowFn: () => Date.parse('2026-12-09T00:05:00+08:00'),
      getRecentComments: () => recentComments,
      executor: async () => {
        if (shouldFail) throw new Error('Upstream 504');
        return {
          content: JSON.stringify({
            items: [
              { bucket: 'praise', tag: '挡拆顺下舒服', sentence: '挡拆顺下配合打得真舒服' },
              { bucket: 'roast', tag: '折返跑大队长', sentence: '半场基本在折返跑找球权' },
              { bucket: 'neutral', tag: '卡位抢板积极', sentence: '篮下卡位抢板一直很积极' },
            ],
            styleTitles: {
              elite: ['园区狙击手'],
              roast: ['寒冰炮台'],
              hype: ['热议中心'],
            },
          }),
          promptTokens: 180,
          completionTokens: 120,
          totalTokens: 300,
        };
      },
    });

    const res = await service.forceRefreshNow(() => makeBootstrap());
    assert.equal(res.ok, true);
    if (!res.ok) return;

    assert.equal(res.status.pack.source, 'ai');
    assert.ok(res.status.pack.praise.includes('底角三分真准'));
    assert.ok(res.status.pack.praise.includes('挡拆顺下舒服'));
    assert.ok(res.status.pack.roast.includes('今天打铁声真响'));
    assert.ok(res.status.pack.roast.includes('折返跑大队长'));
    assert.ok(res.status.stats);
    assert.equal(res.status.stats!.realMinedCount, 2);
    assert.equal(res.status.stats!.aiAddedCount, 3);

    // Record hit count
    assert.equal(service.recordTagHit('底角三分真准'), true);
    const metaAfterHit = service.getAdminStatus().pack.tagMeta?.find((m) => m.tag === '底角三分真准');
    assert.equal(metaAfterHit?.source, 'real');
    assert.equal(metaAfterHit?.hits, 1);

    // Admin one-click takedown
    const removed = service.removeTag('roast', '折返跑大队长');
    assert.equal(removed.ok, true);
    assert.equal(service.getPublicPack().roast.includes('折返跑大队长'), false);

    // Subsequent failure preserves existing pack and records lastStatus='error' + lastError
    shouldFail = true;
    const failed = await service.forceRefreshNow(() => makeBootstrap());
    assert.equal(failed.ok, true);
    const afterFail = service.getAdminStatus();
    assert.equal(afterFail.lastStatus, 'error');
    assert.ok(afterFail.lastError);
    assert.ok(afterFail.pack.praise.includes('底角三分真准'), 'old pack must be preserved on error');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
