import test from 'node:test';
import assert from 'node:assert/strict';
import {
  derivePlayerCardMeta,
  derivePlayerRoomStatusMap,
  derivePlayerStyleTitle,
  getCommentInputPlaceholder,
  getHotCommentTagBank,
  getStaticStyleTitleBank,
  getUnratedCardPrompt,
  sampleHotCommentTags,
  setDynamicCommentPromptPack,
} from './hotCommentTags';

test('hot comment tag bank contains at least 1000 unique tags and rich unrated prompts', () => {
  const bank = getHotCommentTagBank();
  assert.ok(bank.all.length >= 1000, `Expected >= 1000 tags, got ${bank.all.length}`);
  const unique = new Set(bank.all);
  assert.equal(unique.size, bank.all.length, 'All hot comment tags must be unique');
  assert.ok(bank.praise.length >= 250);
  assert.ok(bank.roast.length >= 150);
  assert.ok(bank.neutral.length >= 150);
  assert.ok(bank.unratedPrompts.length >= 50);
});

test('static style title bank contains exactly 100 unique 2-6 char titles with 80 high-score titles', () => {
  const titles = getStaticStyleTitleBank();
  assert.equal(titles.elite.length, 80, `Expected 80 high-score titles, got ${titles.elite.length}`);
  assert.equal(titles.roast.length, 12, `Expected 12 roast titles, got ${titles.roast.length}`);
  assert.equal(titles.hype.length, 8, `Expected 8 hype titles, got ${titles.hype.length}`);
  assert.equal(titles.all.length, 100, `Expected 100 total titles, got ${titles.all.length}`);

  const unique = new Set(titles.all);
  assert.equal(unique.size, 100, 'All 100 static style titles must be unique across buckets');
  for (const label of titles.all) {
    assert.ok(
      label.length >= 2 && label.length <= 6,
      `Static style title "${label}" must be 2-6 chars`,
    );
  }
});

test('sampleHotCommentTags returns unique tags and respects score-based mood bias and exclusions', () => {
  const bank = getHotCommentTagBank();
  const praiseSet = new Set(bank.praise);
  const roastSet = new Set(bank.roast);

  const highTags = sampleHotCommentTags({ count: 8, stars: 5 });
  assert.equal(highTags.length, 8);
  assert.equal(new Set(highTags).size, 8);
  const highPraiseHits = highTags.filter((t) => praiseSet.has(t)).length;
  assert.ok(highPraiseHits >= 5, `Expected >=5 praise tags for 5 stars, got ${highPraiseHits}`);

  const lowTags = sampleHotCommentTags({ count: 8, stars: 1 });
  assert.equal(lowTags.length, 8);
  assert.equal(new Set(lowTags).size, 8);
  const lowRoastHits = lowTags.filter((t) => roastSet.has(t)).length;
  assert.ok(lowRoastHits >= 5, `Expected >=5 roast tags for 1 star, got ${lowRoastHits}`);

  const nextBatch = sampleHotCommentTags({ count: 8, stars: 5, exclude: highTags });
  assert.equal(nextBatch.length, 8);
  for (const tag of nextBatch) {
    assert.equal(highTags.includes(tag), false, `Expected fresh batch to avoid previous tag "${tag}"`);
  }
});

test('getUnratedCardPrompt returns varied deterministic prompts per player and salt', () => {
  const prompts = new Set<string>();
  for (let i = 0; i < 18; i++) {
    prompts.add(getUnratedCardPrompt(`player_${i}`, '2026-12-03'));
  }
  assert.ok(prompts.size >= 8, 'Expected diverse unrated prompts across players');
});

test('derivePlayerStyleTitle mirrors Hupu selective badge logic (not every player gets one)', () => {
  // Unrated or single-rating players get no title
  assert.equal(
    derivePlayerStyleTitle({
      id: 'p1',
      averageScore: null,
      ratingCount: 0,
      commentCount: 0,
      heatScore: 0,
      topComment: null,
    }),
    null,
  );
  assert.equal(
    derivePlayerStyleTitle({
      id: 'p2',
      averageScore: 9.8,
      ratingCount: 1,
      commentCount: 0,
      heatScore: 100,
      topComment: null,
    }),
    null,
  );

  // Middling 6.7 score without standout keywords or high comment count -> NO title (like Julius Randle in Hupu)
  assert.equal(
    derivePlayerStyleTitle({
      id: 'p3',
      averageScore: 6.7,
      ratingCount: 5,
      commentCount: 2,
      heatScore: 150,
      topComment: { id: 'c1', authorNickname: '老李', content: '今天正常发挥吧', likeCount: 1 },
    }),
    null,
  );

  // Elite 9.6 score -> gets elite title
  const elite = derivePlayerStyleTitle({
    id: 'p4',
    averageScore: 9.6,
    ratingCount: 4,
    commentCount: 3,
    heatScore: 220,
    topComment: { id: 'c2', authorNickname: '老李', content: '三分太神准了', likeCount: 5 },
  });
  assert.ok(elite);
  assert.equal(elite.tone, 'elite');
  assert.ok(['神射手', '园区库里', '外线炮台'].includes(elite.label));

  // Low 4.2 score -> gets roast title
  const roast = derivePlayerStyleTitle({
    id: 'p5',
    averageScore: 4.2,
    ratingCount: 3,
    commentCount: 2,
    heatScore: 80,
    topComment: null,
  });
  assert.ok(roast);
  assert.equal(roast.tone, 'roast');
});

test('derivePlayerCardMeta prioritizes room status, today ratings, sentiment, comments, likes, with heat last and >=3 items', () => {
  const rich = derivePlayerCardMeta(
    {
      ratingCount: 8,
      todayRatingCount: 3,
      commentCount: 4,
      totalLikes: 6,
      heatScore: 268,
      starDistribution: [
        { stars: 5, count: 6, percent: 75 },
        { stars: 4, count: 2, percent: 25 },
        { stars: 3, count: 0, percent: 0 },
        { stars: 2, count: 0, percent: 0 },
        { stars: 1, count: 0, percent: 0 },
      ],
    },
    { text: '热战中', tone: 'live' },
  );
  assert.deepEqual(
    rich.map((i) => i.text),
    ['热战中', '今日+3评', '75%五星', '4热评', '6亮', '热度268'],
  );
  assert.equal(rich[0].tone, 'live');

  const polarized = derivePlayerCardMeta({
    ratingCount: 6,
    todayRatingCount: 0,
    commentCount: 5,
    totalLikes: 3,
    heatScore: 180,
    starDistribution: [
      { stars: 5, count: 2, percent: 33.3 },
      { stars: 4, count: 1, percent: 16.7 },
      { stars: 3, count: 0, percent: 0 },
      { stars: 2, count: 1, percent: 16.7 },
      { stars: 1, count: 2, percent: 33.3 },
    ],
  });
  assert.deepEqual(
    polarized.map((i) => i.text),
    ['口碑两极', '5热评', '3亮', '热度180'],
  );

  // Sparse player with 1 rating still gets at least 3 items with heat last
  const sparse = derivePlayerCardMeta({
    ratingCount: 1,
    todayRatingCount: 0,
    commentCount: 0,
    totalLikes: 0,
    heatScore: 135,
    starDistribution: [
      { stars: 5, count: 1, percent: 100 },
      { stars: 4, count: 0, percent: 0 },
      { stars: 3, count: 0, percent: 0 },
      { stars: 2, count: 0, percent: 0 },
      { stars: 1, count: 0, percent: 0 },
    ],
  });
  assert.deepEqual(
    sparse.map((i) => i.text),
    ['0热评', '0亮', '热度135'],
  );

  // Brand new player with 0 data still gets at least 3 items with heat last
  const fresh = derivePlayerCardMeta({
    ratingCount: 0,
    todayRatingCount: 0,
    commentCount: 0,
    totalLikes: 0,
    heatScore: 0,
    starDistribution: [],
  });
  assert.deepEqual(
    fresh.map((i) => i.text),
    ['本周待评', '0热评', '热度0'],
  );
});

test('derivePlayerRoomStatusMap aggregates basketball rooms only and respects priority', () => {
  const nowMs = Date.parse('2026-12-04T13:00:00+08:00');
  const currentDate = '2026-12-04';
  const makeMember = (userId: string) => ({
    userId,
    nickname: userId,
    jerseyNumber: '01',
    joinedAt: '2026-12-04T10:00:00+08:00',
  });

  const statusMap = derivePlayerRoomStatusMap(
    [
      {
        id: 'r-playing',
        roomKind: 'basketball',
        title: '午场',
        courtNote: '1号场',
        courtType: 'half',
        mode: 'half_3v3',
        teamSize: 3,
        benchLimit: 4,
        status: 'playing',
        creatorId: 'p1',
        creatorNickname: 'p1',
        redTeam: [makeMember('p1'), null, null],
        blueTeam: [null, null, null],
        bench: [],
        startedAt: '2026-12-04T12:30:00+08:00',
        createdAt: '2026-12-04T11:00:00+08:00',
      },
      {
        id: 'r-upcoming',
        roomKind: 'basketball',
        title: '晚场',
        courtNote: '2号场',
        courtType: 'full',
        mode: 'full_5v5',
        teamSize: 5,
        benchLimit: 4,
        status: 'recruiting',
        creatorId: 'p2',
        creatorNickname: 'p2',
        redTeam: [makeMember('p2'), null, null, null, null],
        blueTeam: [null, null, null, null, null],
        bench: [makeMember('p1')],
        scheduledAt: '2026-12-04T19:30:00+08:00',
        createdAt: '2026-12-04T10:00:00+08:00',
      },
      {
        id: 'r-dining',
        roomKind: 'dining',
        title: '约饭',
        courtNote: '海底捞',
        courtType: 'dining',
        mode: 'dining',
        teamSize: 0,
        benchLimit: 0,
        status: 'recruiting',
        creatorId: 'p5',
        creatorNickname: 'p5',
        redTeam: [],
        blueTeam: [],
        bench: [],
        diningMembers: [makeMember('p5')],
        scheduledAt: '2026-12-04T20:00:00+08:00',
        createdAt: '2026-12-04T10:00:00+08:00',
      },
    ],
    [
      {
        id: 'r-recent-ended',
        roomKind: 'basketball',
        title: '早场',
        courtNote: '1号场',
        courtType: 'half',
        mode: 'half_3v3',
        teamSize: 3,
        benchLimit: 4,
        status: 'ended',
        creatorId: 'p3',
        creatorNickname: 'p3',
        redTeam: [makeMember('p3'), null, null],
        blueTeam: [null, null, null],
        bench: [],
        endedAt: '2026-12-04T11:30:00+08:00',
        createdAt: '2026-12-04T09:00:00+08:00',
      },
      {
        id: 'r-earlier-week',
        roomKind: 'basketball',
        title: '周二场',
        courtNote: '1号场',
        courtType: 'half',
        mode: 'half_3v3',
        teamSize: 3,
        benchLimit: 4,
        status: 'ended',
        creatorId: 'p4',
        creatorNickname: 'p4',
        redTeam: [makeMember('p4'), null, null],
        blueTeam: [null, null, null],
        bench: [],
        endedAt: '2026-12-01T21:00:00+08:00',
        createdAt: '2026-12-01T18:00:00+08:00',
      },
    ],
    currentDate,
    nowMs,
  );

  assert.deepEqual(statusMap.p1, { text: '热战中', tone: 'live' });
  assert.deepEqual(statusMap.p2, { text: '今日有局', tone: 'upcoming' });
  assert.deepEqual(statusMap.p3, { text: '刚打完', tone: 'recent' });
  assert.deepEqual(statusMap.p4, { text: '本周1场', tone: 'default' });
  assert.equal(statusMap.p5, undefined);
});

test('dynamic daily AI comment prompt pack is prioritized first and seamlessly falls back to local 1000+ bank', () => {
  const aiPraise = ['AI神准1', 'AI神准2', 'AI神准3', 'AI神准4', 'AI神准5', 'AI神准6'];
  const aiRoast = ['AI打铁1', 'AI打铁2', 'AI打铁3', 'AI打铁4', 'AI打铁5', 'AI打铁6'];
  const aiNeutral = ['AI稳健1', 'AI稳健2', 'AI稳健3', 'AI稳健4'];
  const aiPrompts = [
    'AI引导语：今天手感滚烫还是打铁？点我评',
    'AI引导语：是园区MVP还是快乐喜剧人？',
    'AI引导语：首评席空着，快来抢占沙发',
    'AI引导语：球风像哪位名宿？留句锐评',
  ];

  try {
    setDynamicCommentPromptPack({
      dateKey: '2026-12-04',
      praise: aiPraise,
      roast: aiRoast,
      neutral: aiNeutral,
      unratedPrompts: aiPrompts,
    });

    const aiTagSet = new Set([...aiPraise, ...aiRoast, ...aiNeutral]);
    const aiPraiseSet = new Set(aiPraise);

    // Round 1 (5 stars): all 8 tags should come from AI pool, with >=5 from AI praise
    const round1 = sampleHotCommentTags({ count: 8, stars: 5 });
    assert.equal(round1.length, 8);
    assert.ok(round1.every((t) => aiTagSet.has(t)));
    assert.ok(round1.filter((t) => aiPraiseSet.has(t)).length >= 5);

    // Exhaust all AI tags in exclude -> seamlessly pads full 8 tags from local static bank
    const afterExhausted = sampleHotCommentTags({
      count: 8,
      stars: 5,
      exclude: [...aiPraise, ...aiRoast, ...aiNeutral],
    });
    assert.equal(afterExhausted.length, 8);
    assert.ok(afterExhausted.every((t) => !aiTagSet.has(t)));

    // Card unrated prompt & composer placeholder both use AI guidance pool
    const cardPrompt = getUnratedCardPrompt('player_1', '2026-12-04');
    const inputPlaceholder = getCommentInputPlaceholder('player_1', '2026-12-04');
    assert.ok(aiPrompts.includes(cardPrompt));
    assert.ok(aiPrompts.includes(inputPlaceholder));
  } finally {
    setDynamicCommentPromptPack(null);
  }

  // After clearing dynamic pack, falls back cleanly to static bank
  const fallbackPrompt = getUnratedCardPrompt('player_1', '2026-12-04');
  assert.equal(fallbackPrompt.startsWith('AI引导语：'), false);
});

test('derivePlayerStyleTitle prioritizes daily AI styleTitles over static keyword rules, rotates by dateKey, and falls back cleanly', () => {
  const aiElite = [
    '冷血库里',
    '园区约基奇',
    '末节死神',
    '三分大爹',
    '绝杀真核',
    '硬解战神',
    '满分外援',
    '无解单打',
  ];
  const aiRoast = ['打铁大帝', '园区喜剧人', '寒冰老铁', '礼貌防守', '卧底MVP', '抽象大师'];
  const aiHype = ['步行街顶流', '热评焦点', '流量密码', '赛后主角'];

  const highScorerWithKeyword = {
    id: 'player_elite_1',
    averageScore: 9.2,
    ratingCount: 5,
    commentCount: 4,
    heatScore: 260,
    topComment: {
      id: 'c_kw1',
      authorNickname: '老王',
      content: '今天三分太神准了，防守也是铁血大闸',
      likeCount: 12,
    },
  };

  const lowScorerWithKeyword = {
    id: 'player_roast_1',
    averageScore: 4.3,
    ratingCount: 3,
    commentCount: 2,
    heatScore: 95,
    topComment: {
      id: 'c_kw2',
      authorNickname: '老王',
      content: '今天打铁声音太大，建议没收呼吸权',
      likeCount: 6,
    },
  };

  const hypePlayer = {
    id: 'player_hype_1',
    averageScore: 7.4,
    ratingCount: 4,
    commentCount: 7,
    heatScore: 210,
    topComment: {
      id: 'c_kw3',
      authorNickname: '老王',
      content: '今天这球太有讨论度了',
      likeCount: 8,
    },
  };

  const middlingPlayer = {
    id: 'player_mid_1',
    averageScore: 7.5,
    ratingCount: 5,
    commentCount: 3,
    heatScore: 140,
    topComment: {
      id: 'c_kw4',
      authorNickname: '老王',
      content: '三分偶尔进几个，防守也挺积极',
      likeCount: 2,
    },
  };

  try {
    setDynamicCommentPromptPack({
      dateKey: '2026-12-04',
      praise: ['热词夸1', '热词夸2'],
      roast: ['热词梗1', '热词梗2'],
      neutral: ['热词稳1', '热词稳2'],
      unratedPrompts: ['今天打得如何？点我来给首评'],
      styleTitles: {
        elite: aiElite,
        roast: aiRoast,
        hype: aiHype,
      },
    });

    // High scorer gets AI elite title (NOT intercepted by static KEYWORD_TITLE_RULES like 神射手/防守大闸)
    const eliteTitle = derivePlayerStyleTitle(highScorerWithKeyword, undefined, '2026-12-04');
    assert.ok(eliteTitle);
    assert.equal(eliteTitle.tone, 'elite');
    assert.ok(aiElite.includes(eliteTitle.label), `Expected AI elite title, got ${eliteTitle.label}`);

    // Low scorer gets AI roast title (NOT intercepted by static KEYWORD_TITLE_RULES)
    const roastTitle = derivePlayerStyleTitle(lowScorerWithKeyword, undefined, '2026-12-04');
    assert.ok(roastTitle);
    assert.equal(roastTitle.tone, 'roast');
    assert.ok(aiRoast.includes(roastTitle.label), `Expected AI roast title, got ${roastTitle.label}`);

    // High comment count mid scorer gets AI hype title
    const hypeTitle = derivePlayerStyleTitle(hypePlayer, undefined, '2026-12-04');
    assert.ok(hypeTitle);
    assert.equal(hypeTitle.tone, 'hype');
    assert.ok(aiHype.includes(hypeTitle.label), `Expected AI hype title, got ${hypeTitle.label}`);

    // Middling 7.5 score with normal comment count still gets null (Hupu selective threshold)
    assert.equal(derivePlayerStyleTitle(middlingPlayer, undefined, '2026-12-04'), null);

    // Same dateKey returns identical title (home card & share poster consistency)
    const eliteTitleAgain = derivePlayerStyleTitle(highScorerWithKeyword, undefined, '2026-12-04');
    assert.deepEqual(eliteTitleAgain, eliteTitle);

    // Switching dateKey across days rotates titles naturally
    const rotatedLabels = new Set<string>();
    for (let day = 1; day <= 15; day += 1) {
      const dateStr = `2026-12-${String(day).padStart(2, '0')}`;
      const picked = derivePlayerStyleTitle(highScorerWithKeyword, undefined, dateStr);
      if (picked) rotatedLabels.add(picked.label);
    }
    assert.ok(rotatedLabels.size >= 3, `Expected dateKey rotation to vary titles, got ${rotatedLabels.size}`);
  } finally {
    setDynamicCommentPromptPack(null);
  }

  // Once cleared, static KEYWORD_TITLE_RULES take effect again with zero regression
  const staticFallback = derivePlayerStyleTitle(highScorerWithKeyword, undefined, '2026-12-04');
  assert.ok(staticFallback);
  assert.equal(staticFallback.tone, 'elite');
  assert.ok(['神射手', '园区库里', '外线炮台'].includes(staticFallback.label));
});


