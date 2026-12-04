import test from 'node:test';
import assert from 'node:assert/strict';
import type { BootstrapResponse } from '../src/shared/types';
import { extractChunkWebSearchHit, shouldAllowChatWebSearch } from './aiWebSearch';

function makeBootstrap(): BootstrapResponse {
  return {
    currentDate: '2026-12-04',
    resetAt: '2026-12-07T00:00:00+08:00',
    onlineCount: 6,
    currentUser: null,
    players: [
      {
        id: 'p1',
        account: 'YY01',
        nickname: '强哥',
        jerseyNumber: '01',
        createdAt: '2026-01-01T00:00:00.000Z',
        averageScore: 9.1,
        ratingCount: 6,
        commentCount: 4,
        totalLikes: 10,
        heatScore: 210,
        myStars: null,
        starDistribution: [],
        topComment: null,
      },
      {
        id: 'p2',
        account: 'YY08',
        nickname: '科比老哥',
        jerseyNumber: '08',
        createdAt: '2026-01-01T00:00:00.000Z',
        averageScore: 8.8,
        ratingCount: 5,
        commentCount: 3,
        totalLikes: 7,
        heatScore: 180,
        myStars: null,
        starDistribution: [],
        topComment: null,
      },
      {
        id: 'p3',
        account: 'YY30',
        nickname: '园区库里',
        jerseyNumber: '30',
        createdAt: '2026-01-01T00:00:00.000Z',
        averageScore: 9.3,
        ratingCount: 7,
        commentCount: 5,
        totalLikes: 14,
        heatScore: 240,
        myStars: null,
        starDistribution: [],
        topComment: null,
      },
    ],
    commentsByPlayer: {},
    rooms: [
      {
        id: 'r1',
        roomKind: 'basketball',
        title: '周五下班半场3v3热血局',
        courtNote: '西区1号场',
        courtType: 'half',
        mode: 'half_3v3',
        teamSize: 3,
        benchLimit: 2,
        status: 'recruiting',
        creatorId: 'p1',
        creatorNickname: '强哥',
        redTeam: [null, null, null],
        blueTeam: [null, null, null],
        bench: [],
        createdAt: '2026-12-04T09:00:00+08:00',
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
}

test('shouldAllowChatWebSearch disables search for park-internal preset tags', () => {
  const bootstrap = makeBootstrap();
  for (const tag of ['榜单分析', '均衡分队', '约球推荐', '本周周报', '约饭推荐', '球手点评']) {
    const decision = shouldAllowChatWebSearch({
      userMessage: '帮我看看具体情况并给出建议',
      presetTag: tag,
      bootstrap,
    });
    assert.equal(decision.allowSearch, false, `Expected tag "${tag}" to disable web search`);
    assert.equal(decision.reason, 'internal_preset');
  }
});

test('shouldAllowChatWebSearch disables search when mentioning park players, rooms, or internal context without external signals', () => {
  const bootstrap = makeBootstrap();

  const playerAsk = shouldAllowChatWebSearch({
    userMessage: '帮我分析强哥最近的评分走势和球风特点',
    bootstrap,
  });
  assert.equal(playerAsk.allowSearch, false);
  assert.equal(playerAsk.reason, 'internal_context');

  const nicknameAsk = shouldAllowChatWebSearch({
    userMessage: '科比老哥打球什么水平？',
    bootstrap,
  });
  assert.equal(nicknameAsk.allowSearch, false);
  assert.equal(nicknameAsk.reason, 'internal_context');

  const roomAsk = shouldAllowChatWebSearch({
    userMessage: '周五下班半场3v3热血局还缺几个人，怎么分队最均衡？',
    bootstrap,
  });
  assert.equal(roomAsk.allowSearch, false);
  assert.equal(roomAsk.reason, 'internal_context');

  const internalWordAsk = shouldAllowChatWebSearch({
    userMessage: '给我写一条针对园区球友的高质量神评',
    bootstrap,
  });
  assert.equal(internalWordAsk.allowSearch, false);
  assert.equal(internalWordAsk.reason, 'internal_context');
});

test('shouldAllowChatWebSearch enables search for explicit external real-time intents and mixed queries', () => {
  const bootstrap = makeBootstrap();

  const cases = [
    '今天 NBA 有什么热门比赛或虎扑热梗？',
    '昨晚 CBA 季后赛战绩和比分是多少？',
    '明天晚上室外打球天气怎么样，会不会下雨？',
    '近期有哪些适合外场的实战球鞋发售和评测？',
    '科比老哥和今天 NBA 东契奇谁更像？',
    '园区库里和真库里最近数据对比怎么样？',
  ];

  for (const msg of cases) {
    const decision = shouldAllowChatWebSearch({
      userMessage: msg,
      presetTag: '球手点评', // Even with an internal presetTag, explicit external intent wins
      bootstrap,
    });
    assert.equal(decision.allowSearch, true, `Expected "${msg}" to allow web search`);
    assert.equal(decision.reason, 'external_intent');
  }
});

test('shouldAllowChatWebSearch allows open generic basketball questions so model can decide autonomously', () => {
  const bootstrap = makeBootstrap();
  const openAsk = shouldAllowChatWebSearch({
    userMessage: '半场 3v3 挡拆顺下后遇到无限换防应该怎么破解？',
    bootstrap,
  });
  assert.equal(openAsk.allowSearch, true);
  assert.equal(openAsk.reason, 'open_query');
});

test('extractChunkWebSearchHit detects DashScope search_info, web_search, annotations, and ignores empty chunks', () => {
  assert.deepEqual(
    extractChunkWebSearchHit({
      choices: [{ delta: { content: '普通回复片段' } }],
    }),
    { hit: false },
  );

  assert.deepEqual(
    extractChunkWebSearchHit({
      search_info: { search_results: [] },
    }),
    { hit: false },
  );

  assert.deepEqual(
    extractChunkWebSearchHit({
      search_info: {
        search_results: [
          { title: 'NBA今日战报', url: 'https://example.com/1' },
          { title: '虎扑步行街热梗', url: 'https://example.com/2' },
        ],
      },
    }),
    { hit: true, sourceCount: 2 },
  );

  assert.deepEqual(
    extractChunkWebSearchHit({
      web_search: [{ title: 'CBA赛程' }],
    }),
    { hit: true, sourceCount: 1 },
  );

  assert.deepEqual(
    extractChunkWebSearchHit({
      choices: [
        {
          delta: {
            annotations: [{ type: 'url_citation', url_citation: { url: 'https://example.com' } }],
          },
        },
      ],
    }),
    { hit: true, sourceCount: 1 },
  );

  assert.deepEqual(
    extractChunkWebSearchHit({
      usage: {
        prompt_tokens: 120,
        completion_tokens: 80,
        plugins: { web_search: { count: 3 } },
      },
    }),
    { hit: true, sourceCount: 3 },
  );

  assert.deepEqual(
    extractChunkWebSearchHit({
      usage: {
        search_count: 2,
      },
    }),
    { hit: true, sourceCount: 2 },
  );
});
