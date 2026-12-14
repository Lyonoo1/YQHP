import type { AiSuggestionItem, MatchRoom, PlayerSummary, PublicPlayer } from './types';
import { getDiningCapacity, getDiningMembers, isDiningRoom, isRosterUser, sortLeaderboard } from './scoring';

export const MAX_AI_SUGGESTIONS = 30;

/**
 * R1.1：AI 帮写快捷线索标签（仅对球员展示）
 */
export const COMMENT_ASSIST_QUICK_HINTS: readonly string[] = [
  '三分准',
  '防守硬',
  '篮板',
  '传球',
  '拼劲',
  '手感冰',
  '体能',
  '失误多',
] as const;

export type AiPromptSuggestion = AiSuggestionItem;

export interface AiPromptGroup {
  category: string;
  items: AiPromptSuggestion[];
}

export interface AiSuggestionContext {
  players: PlayerSummary[];
  rooms: MatchRoom[];
  currentUser: PublicPlayer;
}

export interface AiSuggestionPageResult {
  items: AiPromptSuggestion[];
  page: number;
  totalPages: number;
  totalItems: number;
}

export type AiConversationTopic =
  | 'player_compare'
  | 'leaderboard'
  | 'room_matchup'
  | 'dining'
  | 'personal_scout'
  | 'tactics_recovery'
  | 'hupu_comment'
  | 'general';

export const AI_PROMPT_GROUPS: AiPromptGroup[] = [
  {
    category: '园区战况',
    items: [
      {
        id: 'mvp_heat',
        category: '园区战况',
        tag: '榜单分析',
        label: '本周热度榜和 MVP 格局怎么看？',
        prompt: '结合本周园区最新评分榜和热度榜数据，聊聊前几名热门球手的表现亮点和 MVP 竞争格局。',
      },
      {
        id: 'top_players',
        category: '园区战况',
        tag: '球手点评',
        label: '盘点目前均分最高的几位球手',
        prompt: '帮我盘点目前园区均分最高的几位球手，结合大家的热评说说他们的打法特点。',
      },
    ],
  },
  {
    category: '我的球探',
    items: [
      {
        id: 'my_report',
        category: '我的球探',
        tag: '个人球探',
        label: '看看我本周的球探评价',
        prompt: '结合我本人的本周评分、热度排名和约球参与记录，直接聊聊我的场上表现评价和下场发力点。',
      },
      {
        id: 'recommend_room',
        category: '我的球探',
        tag: '约球推荐',
        label: '现在有哪场约球房适合我加入？',
        prompt: '看看当前园区正在招人或待开打的约球房，结合我的情况推荐 1 到 2 场最适合加入的球局并说明理由。',
      },
    ],
  },
  {
    category: '分队与锐评',
    items: [
      {
        id: 'balance_5v5',
        category: '分队与锐评',
        tag: '均衡分队',
        label: '按园区活跃球手排一套 5v5 均衡分队',
        prompt: '根据当前园区活跃球手的本周评分和热评球风，排一套实力均衡的 5v5 红蓝队分队方案，并说说关键对位。',
      },
      {
        id: 'hupu_comment',
        category: '分队与锐评',
        tag: '园区点评',
        label: '聊聊本周最亮眼和最搞笑的球友热评',
        prompt: '结合本周园区大家留下的热评和评分数据，挑几条最有梗、最传神的评价聊聊背后的球手表现。',
      },
    ],
  },
];

export const ALL_AI_PROMPTS: AiPromptSuggestion[] = AI_PROMPT_GROUPS.flatMap((g) => g.items);

export function normalizePromptKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\s，。！？、,.!?:：;；"'“”‘’「」《》()（）\[\]-]+/g, '');
}

function findOpenBasketballRooms(rooms: MatchRoom[]): MatchRoom[] {
  return (Array.isArray(rooms) ? rooms : []).filter((r) => {
    if (isDiningRoom(r) || r.status !== 'recruiting') return false;
    const filled = r.redTeam.filter(Boolean).length + r.blueTeam.filter(Boolean).length;
    return filled < r.teamSize * 2 || r.bench.length < r.benchLimit;
  });
}

function findActiveDiningRooms(rooms: MatchRoom[]): MatchRoom[] {
  return (Array.isArray(rooms) ? rooms : []).filter((r) => {
    if (!isDiningRoom(r) || r.status === 'ended') return false;
    const capacity = getDiningCapacity(r);
    const members = getDiningMembers(r);
    return members.length < capacity || r.status === 'recruiting';
  });
}

export function mergeSuggestionPools(
  groups: AiPromptSuggestion[][],
  options?: {
    excludePrompts?: string[];
    maxCount?: number;
  },
): AiPromptSuggestion[] {
  const maxCount = Math.max(
    0,
    Math.min(MAX_AI_SUGGESTIONS, Math.trunc(options?.maxCount ?? MAX_AI_SUGGESTIONS)),
  );
  if (maxCount === 0) return [];

  const excludeSet = new Set(
    (options?.excludePrompts ?? []).map(normalizePromptKey).filter(Boolean),
  );
  const seenPrompts = new Set<string>();
  const seenLabels = new Set<string>();
  const merged: AiPromptSuggestion[] = [];

  for (const group of groups) {
    if (!Array.isArray(group)) continue;
    for (const item of group) {
      if (!item || typeof item.label !== 'string' || typeof item.prompt !== 'string') continue;
      const label = item.label.trim();
      const prompt = item.prompt.trim();
      if (!label || !prompt) continue;

      const pKey = normalizePromptKey(prompt);
      const lKey = normalizePromptKey(label);
      if (!pKey || !lKey) continue;
      if (excludeSet.has(pKey) || excludeSet.has(lKey)) continue;
      if (seenPrompts.has(pKey) || seenLabels.has(lKey)) continue;

      seenPrompts.add(pKey);
      seenLabels.add(lKey);
      merged.push({
        ...item,
        label,
        prompt,
      });

      if (merged.length >= maxCount) {
        return merged;
      }
    }
  }

  return merged;
}

export function sliceSuggestionPage(
  pool: AiPromptSuggestion[],
  batchIndex: number,
  pageSize: number,
): AiSuggestionPageResult {
  const safeSize = Math.max(1, Math.trunc(pageSize));
  if (pool.length === 0) {
    return { items: [], page: 1, totalPages: 1, totalItems: 0 };
  }
  const totalPages = Math.max(1, Math.ceil(pool.length / safeSize));
  const safePageIdx = ((Math.trunc(batchIndex) % totalPages) + totalPages) % totalPages;
  const start = safePageIdx * safeSize;
  return {
    items: pool.slice(start, start + safeSize),
    page: safePageIdx + 1,
    totalPages,
    totalItems: pool.length,
  };
}

export interface DeferredSuggestionMergeResult {
  pool: AiPromptSuggestion[];
  nextBatchIndex: number;
  insertedCount: number;
}

export function mergeDeferredSuggestions(params: {
  currentPool: AiPromptSuggestion[];
  incomingItems: AiPromptSuggestion[];
  extraTailItems?: AiPromptSuggestion[];
  currentBatchIndex: number;
  pageSize: number;
  excludePrompts?: string[];
  maxCount?: number;
}): DeferredSuggestionMergeResult {
  const safeSize = Math.max(1, Math.trunc(params.pageSize));
  const maxCount = Math.max(
    safeSize,
    Math.min(MAX_AI_SUGGESTIONS, Math.trunc(params.maxCount ?? MAX_AI_SUGGESTIONS)),
  );
  const currentPool = Array.isArray(params.currentPool) ? params.currentPool : [];
  const incomingItems = Array.isArray(params.incomingItems) ? params.incomingItems : [];
  const extraTailItems = Array.isArray(params.extraTailItems) ? params.extraTailItems : [];

  if (currentPool.length === 0) {
    const pool = mergeSuggestionPools([incomingItems, extraTailItems], {
      excludePrompts: params.excludePrompts,
      maxCount,
    });
    return {
      pool,
      nextBatchIndex: 0,
      insertedCount: pool.length,
    };
  }

  const existingKeys = new Set<string>();
  for (const item of currentPool) {
    const pKey = normalizePromptKey(item.prompt);
    const lKey = normalizePromptKey(item.label);
    if (pKey) existingKeys.add(pKey);
    if (lKey) existingKeys.add(lKey);
  }

  const currentTotalPages = Math.max(1, Math.ceil(currentPool.length / safeSize));
  const curPageIdx =
    ((Math.trunc(params.currentBatchIndex) % currentTotalPages) + currentTotalPages) %
    currentTotalPages;
  const pageStart = curPageIdx * safeSize;
  const pageEnd = Math.min(currentPool.length, pageStart + safeSize);
  const currentPageItems = currentPool.slice(pageStart, pageEnd);

  const normalizedIncoming = mergeSuggestionPools([incomingItems], {
    excludePrompts: params.excludePrompts,
    maxCount,
  });

  const prefix = currentPool.slice(0, pageEnd);
  const tail = currentPool.slice(pageEnd);

  const canKeepCurrentPageOffset =
    pageEnd < maxCount && pageEnd + normalizedIncoming.length <= maxCount;

  const pool = canKeepCurrentPageOffset
    ? mergeSuggestionPools([prefix, normalizedIncoming, tail, extraTailItems], {
        excludePrompts: params.excludePrompts,
        maxCount,
      })
    : mergeSuggestionPools([currentPageItems, normalizedIncoming, currentPool, extraTailItems], {
        excludePrompts: params.excludePrompts,
        maxCount,
      });

  const nextBatchIndex = canKeepCurrentPageOffset ? curPageIdx : 0;

  let insertedCount = 0;
  for (const item of pool) {
    const pKey = normalizePromptKey(item.prompt);
    const lKey = normalizePromptKey(item.label);
    if (pKey && !existingKeys.has(pKey) && lKey && !existingKeys.has(lKey)) {
      insertedCount += 1;
    }
  }

  return {
    pool,
    nextBatchIndex,
    insertedCount,
  };
}

/**
 * R4.3：园区专属「猜你想问」本地题库（100% 绑定园区实时球员、评分、热评、约球/约饭局；
 * 彻底删除拉伸/热身/球鞋/饮食/单人训练等通用话题，且不再强制要求用表格）。
 */
export function buildOpeningSuggestionPool(
  ctx: AiSuggestionContext,
  maxCount = MAX_AI_SUGGESTIONS,
): AiPromptSuggestion[] {
  const players = (Array.isArray(ctx.players) ? ctx.players : []).filter((p) => isRosterUser(p));
  const rooms = Array.isArray(ctx.rooms) ? ctx.rooms : [];
  const rankedByHeat = sortLeaderboard(players, 'heat');
  const rankedByScore = sortLeaderboard(players, 'highest').filter((p) => p.averageScore !== null);
  const rankedByLow = sortLeaderboard(players, 'lowest').filter((p) => p.averageScore !== null);

  const top1 = rankedByHeat[0];
  const top2 = rankedByHeat[1];
  const top3 = rankedByHeat[2];
  const top4 = rankedByHeat[3];
  const top5 = rankedByHeat[4];
  const highestPlayer = rankedByScore[0];
  const lowestPlayer = rankedByLow[0];
  const hotCommentPlayers = rankedByHeat.filter((p) => Boolean(p.topComment?.content?.trim()));

  const basketballRooms = rooms.filter((r) => !isDiningRoom(r));
  const openBasketballRooms = findOpenBasketballRooms(rooms);
  const featuredRoom = openBasketballRooms[0] ?? basketballRooms[0];
  const secondRoom = openBasketballRooms[1] ?? basketballRooms[1];

  const activeDiningRooms = findActiveDiningRooms(rooms);
  const featuredDining = activeDiningRooms[0] ?? rooms.find((r) => isDiningRoom(r));

  const isSuperAdmin =
    ctx.currentUser.role === 'super_admin' || Boolean(ctx.currentUser.hiddenFromRoster);
  const isSpectator = ctx.currentUser.role === 'spectator';

  const pool: AiPromptSuggestion[] = [];

  // 1. Weekly summary (no forced table)
  pool.push({
    id: 'open_weekly_report',
    category: '园区周报',
    tag: '本周周报',
    label: '盘点本周园区热度榜、高分榜和亮眼热评',
    prompt:
      '结合本周园区实时评分、热度榜、高分榜、铁匠榜、精选热评和约球房战况，聊聊这周园区最有看点的球手和 MVP 热门。',
    source: 'local',
  });

  // 2. Role-specific personal question
  if (isSuperAdmin) {
    pool.push({
      id: 'open_admin_overview',
      category: '园区运营',
      tag: '运营复盘',
      label: '总结本周园区活跃度、评分热度和约球情况',
      prompt: '从园区运营视角总结本周球手评分活跃度、热门球手表现和当前约球房的参与趋势。',
      source: 'local',
    });
  } else if (isSpectator) {
    pool.push({
      id: 'open_spectator_watchguide',
      category: '观赛指南',
      tag: '场边吃瓜',
      label: '场边吃瓜指南：本周最值得围观哪几位球手？',
      prompt:
        '我是一名场边观赛游客，结合本周园区评分、热度榜和热评，聊聊最值得围观的几位焦点球手和场边看点。',
      source: 'local',
    });
  } else {
    pool.push({
      id: 'open_my_scout',
      category: '我的球探',
      tag: '个人球探',
      label: `聊聊我（${ctx.currentUser.nickname}）本周的园区球探评价`,
      prompt: `结合我（${ctx.currentUser.nickname}）本周的评分、热度排名和约球参与记录，直接聊聊我的场上印象和接下来怎么打更容易拿高分。`,
      source: 'local',
    });
  }

  // 3. Featured room / dining room
  if (isSpectator) {
    if (featuredRoom) {
      pool.push({
        id: `open_room_watch_${featuredRoom.id}`,
        category: '观赛预测',
        tag: '赛前前瞻',
        label: `「${featuredRoom.title}」阵容看点：哪队胜算更大？`,
        prompt: `作为场边观赛游客，分析一下园区约球房「${featuredRoom.title}」目前的阵容配置和实力对比，说说比赛看点并预测哪边胜算更大。`,
        source: 'local',
      });
    } else if (featuredDining) {
      pool.push({
        id: `open_dining_watch_${featuredDining.id}`,
        category: '约饭情报',
        tag: '约饭探店',
        label: `约饭局「${featuredDining.title}」现在谁去了？`,
        prompt: `介绍一下当前园区约饭局「${featuredDining.title}」的时间、餐厅、消费方式和已入局成员，看看氛围怎么样。`,
        source: 'local',
      });
    } else {
      pool.push({
        id: 'open_spectator_rooms',
        category: '观赛预测',
        tag: '场边看点',
        label: '最近有哪些精彩的园区球局或约饭局可以围观？',
        prompt: '看看当前园区有哪些约球房和约饭局，站在场边观赛游客的角度盘点最值得围观的场次与看点。',
        source: 'local',
      });
    }
  } else if (featuredRoom) {
    pool.push({
      id: `open_room_${featuredRoom.id}`,
      category: '约球推荐',
      tag: '约球推荐',
      label: `「${featuredRoom.title}」阵容怎么样？适合加入吗？`,
      prompt: `分析一下园区约球房「${featuredRoom.title}」目前的阵容配置和空位情况，说说适合什么打法的球友加入。`,
      source: 'local',
    });
  } else {
    pool.push({
      id: 'open_room_general',
      category: '约球推荐',
      tag: '约球推荐',
      label: '现在有哪些园区约球局值得报名？',
      prompt: '看看当前园区正在招人或待开打的约球房，结合我的情况推荐 1 到 2 场最适合加入的球局并说明理由。',
      source: 'local',
    });
  }

  // 4. Head-to-head player comparisons from live roster
  if (top1 && top2) {
    pool.push({
      id: `open_vs_${top1.id}_${top2.id}`,
      category: '球手对比',
      tag: '球手对比',
      label: `${top1.nickname} 和 ${top2.nickname} 本周谁更接近 MVP？`,
      prompt: `结合园区实时评分和热评，对比「${top1.nickname}」和「${top2.nickname}」本周的表现特点、优势以及谁更接近 MVP。`,
      source: 'local',
    });
  }

  // 5. Park-specific matchups, rankings & roster insights
  pool.push(
    {
      id: 'open_heat_top5',
      category: '园区战况',
      tag: '榜单分析',
      label: '本周热度前 5 球手各自凭什么上榜？',
      prompt: '结合本周园区最新评分榜和热度榜数据，聊聊前 5 名热门球手的均分、评分次数和各自被大家夸得最多的亮点。',
      source: 'local',
    },
    {
      id: 'open_draft_5v5',
      category: '约球分队',
      tag: '均衡分队',
      label: '按园区活跃球手排一套 5v5 红蓝均衡分队',
      prompt: '根据当前园区活跃球手的本周评分和热评球风，设计一套实力均衡的 5v5 红蓝队分队方案，并点出关键对位看点。',
      source: 'local',
    },
    {
      id: 'open_draft_3v3',
      category: '约球分队',
      tag: '3v3分队',
      label: '从园区活跃球手里排两组势均力敌的半场 3v3',
      prompt: '从当前园区活跃球手里挑人，排出两组实力接近、风格互补的半场 3v3 对决阵容并点出胜负手。',
      source: 'local',
    },
    {
      id: 'open_score_vs_heat',
      category: '园区战况',
      tag: '榜单解读',
      label: '园区高均分榜和高热度榜有哪些反差？',
      prompt: '结合当前园区数据，对比均分靠前和热度靠前球手的重叠与差异，聊聊为什么有些球手讨论度特别高。',
      source: 'local',
    },
  );

  if (highestPlayer && highestPlayer.id !== top1?.id) {
    pool.push({
      id: `open_highest_${highestPlayer.id}`,
      category: '球手点评',
      tag: '均分领跑',
      label: `${highestPlayer.nickname} 凭什么均分领跑？`,
      prompt: `结合当前园区均分领跑球手「${highestPlayer.nickname}」的评分与热评，聊聊他最受球友认可的技术特点。`,
      source: 'local',
    });
  }

  if (lowestPlayer && lowestPlayer.id !== top1?.id) {
    pool.push({
      id: `open_bounce_${lowestPlayer.id}`,
      category: '球手点评',
      tag: '反弹看点',
      label: `${lowestPlayer.nickname} 下场怎么打能把均分打回来？`,
      prompt: `结合「${lowestPlayer.nickname}」本周的评分和球友热评，用友善务实的球探视角说说他下场调整哪些环节最容易反弹。`,
      source: 'local',
    });
  }

  if (featuredDining) {
    pool.push({
      id: `open_dining_${featuredDining.id}`,
      category: '园区约饭',
      tag: '约饭推荐',
      label: `「${featuredDining.title}」约饭局目前什么情况？`,
      prompt: `看看园区约饭房「${featuredDining.title}」当前的入局成员、时间和餐厅信息，顺便推荐几个饭桌上大家会聊的园区球场话题。`,
      source: 'local',
    });
  }

  if (secondRoom) {
    pool.push({
      id: `open_room_${secondRoom.id}`,
      category: '约球推荐',
      tag: '约球分析',
      label: `「${secondRoom.title}」目前缺什么球风补位？`,
      prompt: `分析一下园区约球房「${secondRoom.title}」当前阵容缺口，说说最需要哪种打法的球友加入。`,
      source: 'local',
    });
  }

  if (top2 && top3) {
    pool.push({
      id: `open_vs_${top2.id}_${top3.id}`,
      category: '球手对比',
      tag: '双雄对比',
      label: `${top2.nickname} 和 ${top3.nickname} 打团队局谁更适合当核心？`,
      prompt: `对比「${top2.nickname}」和「${top3.nickname}」本周的表现数据和球友印象，说说打团队 5v5 时谁更适合作为进攻核心。`,
      source: 'local',
    });
  }

  for (const hp of hotCommentPlayers.slice(0, 3)) {
    pool.push({
      id: `open_comment_${hp.id}`,
      category: '热评解读',
      tag: '热评球探',
      label: `从大家的热评看 ${hp.nickname} 场上有多难防？`,
      prompt: `结合球友给「${hp.nickname}」留下的热评和评分，总结他最让人头疼的进攻威胁，以及对位他时怎么防更有效。`,
      source: 'local',
    });
  }

  if (top1 && top3) {
    pool.push({
      id: `open_duo_${top1.id}_${top3.id}`,
      category: '阵容搭配',
      tag: '双人搭档',
      label: `${top1.nickname} 和 ${top3.nickname} 分一队该怎么打配合？`,
      prompt: `如果把「${top1.nickname}」和「${top3.nickname}」分在同一队，结合园区实时表现聊聊他俩怎么打配合最有杀伤力。`,
      source: 'local',
    });
  }

  if (top4 && top5) {
    pool.push({
      id: `open_vs_${top4.id}_${top5.id}`,
      category: '球手对比',
      tag: '中坚对决',
      label: `${top4.nickname} 和 ${top5.nickname} 谁更有机会冲进热度前三？`,
      prompt: `结合「${top4.nickname}」和「${top5.nickname}」目前的评分、热度和评论数，聊聊谁更有势头冲进本周热度前三。`,
      source: 'local',
    });
  }

  if (top4) {
    pool.push({
      id: 'open_darkhorse',
      category: '园区战况',
      tag: '黑马挖掘',
      label: '园区里有哪些被低估的高效实力派黑马？',
      prompt: '除了榜单最靠前的几位热门球手，结合当前园区评分和热评，发掘 2 到 3 位容易被低估的实用型黑马球手。',
      source: 'local',
    });
  }

  if (isSuperAdmin) {
    pool.push(
      {
        id: 'open_admin_rooms',
        category: '园区运营',
        tag: '球房分析',
        label: '分析园区约球房和约饭房的活跃度与满员率',
        prompt: '从园区运营视角分析当前活跃约球房、约饭房以及近期历史房间的参与热度和时间分布，聊聊怎么提高开局率。',
        source: 'local',
      },
      {
        id: 'open_admin_activity',
        category: '园区运营',
        tag: '活动策划',
        label: '结合本周数据策划一期园区篮球主题局',
        prompt: '结合当前园区球手活跃情况和热门话题，设计一个低门槛、高参与度的周末园区篮球主题局或评选玩法。',
        source: 'local',
      },
    );
  } else if (!isSpectator) {
    pool.push(
      {
        id: 'open_my_partner',
        category: '我的球探',
        tag: '最佳搭档',
        label: '园区里哪几位球手的球风最适合和我搭档？',
        prompt: `结合我（${ctx.currentUser.nickname}）和园区其他球手的实时评分与热评，推荐 2 到 3 位和我最互补的搭档人选。`,
        source: 'local',
      },
      {
        id: 'open_my_push',
        category: '我的球探',
        tag: '冲榜攻略',
        label: '我距离本周园区热度前 3 还差哪一步？',
        prompt: `对比本周园区热度前 3 的球手，说说我（${ctx.currentUser.nickname}）接下来在球场表现和约球互动上怎么发力冲榜。`,
        source: 'local',
      },
    );
  }

  // Park-wide pure data questions (even when roster is small)
  pool.push(
    {
      id: 'open_weekly_awards',
      category: '园区战况',
      tag: '周度奖项',
      label: '给本周园区评个最佳射手、防守铁闸和话题王',
      prompt: '结合园区本周评分、热度与热评内容，给球友们评一版有据可依的「本周园区趣味奖项」。',
      source: 'local',
    },
    {
      id: 'open_unrated_spotlight',
      category: '园区战况',
      tag: '潜力关注',
      label: '本周还有哪些球手评分样本少但值得关注？',
      prompt: '看看园区花名册里本周评分次数还不多但有潜力的球手，聊聊下次约球可以重点观察谁。',
      source: 'local',
    },
    {
      id: 'open_best_starting_five',
      category: '约球分队',
      tag: '最强首发',
      label: '按本周状态选一套园区最强 5 人首发阵容',
      prompt: '结合园区所有球手本周的评分、热度和球友评论，选出一套攻防兼备的园区本周最佳 5 人首发并说说理由。',
      source: 'local',
    },
    {
      id: 'open_comment_highlights',
      category: '热评解读',
      tag: '热评盘点',
      label: '本周大家对园区球手吐槽和夸得最多的是什么？',
      prompt: '结合本周园区各球手的热评内容，总结一下这周球友们讨论最热的球场话题和名场面。',
      source: 'local',
    },
  );

  return mergeSuggestionPools([pool], { maxCount });
}

export function buildOpeningSuggestions(
  ctx: AiSuggestionContext,
  batchIndex = 0,
  count = 4,
): AiPromptSuggestion[] {
  const pool = buildOpeningSuggestionPool(ctx, MAX_AI_SUGGESTIONS);
  return sliceSuggestionPage(pool, batchIndex, count).items;
}

export function detectConversationTopic(
  lastUserText: string,
  lastAssistantText: string,
  presetTag?: string,
): AiConversationTopic {
  const combined = `${presetTag ?? ''} ${lastUserText} ${lastAssistantText.slice(0, 320)}`.toLowerCase();

  if (/神评|文案|夸夸|调侃|评价|热评/.test(combined)) {
    return 'hupu_comment';
  }
  if (/约饭|聚餐|饭局|餐厅|点菜|干饭|请客|aa\s*制/.test(combined)) {
    return 'dining';
  }
  if (/约球|球房|分队|红队|蓝队|替补|轮换|阵容|5v5|3v3|4v4|2v2|组局/.test(combined)) {
    return 'room_matchup';
  }
  if (/个人球探|我的评分|我的排名|提升建议|提分|适合和我搭档/.test(combined)) {
    return 'personal_scout';
  }
  if (/战术|挡拆|联防|对位|防守/.test(combined)) {
    return 'tactics_recovery';
  }
  if (/对比|vs|谁更强|单挑|优缺点/.test(combined)) {
    return 'player_compare';
  }
  if (/榜单|热度|均分|mvp|排名|前\s*3|前\s*5|球手/.test(combined)) {
    return 'leaderboard';
  }
  return 'general';
}

export function buildFollowUpSuggestionPool(params: {
  lastUserText: string;
  lastAssistantText: string;
  presetTag?: string;
  askedPrompts: string[];
  ctx: AiSuggestionContext;
  maxCount?: number;
}): AiPromptSuggestion[] {
  const {
    lastUserText,
    lastAssistantText,
    presetTag,
    askedPrompts,
    ctx,
    maxCount = MAX_AI_SUGGESTIONS,
  } = params;

  const topic = detectConversationTopic(lastUserText, lastAssistantText, presetTag);
  const rosterPlayers = (Array.isArray(ctx.players) ? ctx.players : []).filter((p) => isRosterUser(p));
  const rankedByHeat = sortLeaderboard(rosterPlayers, 'heat');
  const top1 = rankedByHeat[0];
  const top2 = rankedByHeat[1];
  const openRooms = findOpenBasketballRooms(ctx.rooms);
  const featuredRoom = openRooms[0] ?? ctx.rooms.find((r) => !isDiningRoom(r));
  const featuredDining =
    findActiveDiningRooms(ctx.rooms)[0] ?? ctx.rooms.find((r) => isDiningRoom(r));

  const exchangeText = `${lastUserText} ${lastAssistantText}`;
  const mentionedPlayer = rankedByHeat.find(
    (p) => p.nickname.length >= 2 && exchangeText.includes(p.nickname),
  );
  const focusPlayer = mentionedPlayer ?? top1;

  const topicPools: Record<AiConversationTopic, AiPromptSuggestion[]> = {
    leaderboard: [
      {
        id: 'fu_lb_compare',
        category: '追问',
        tag: '优势短板',
        label: '对比这几位热门球手各自的优势和短板',
        prompt: '把刚才提到的几位热门球手拆开聊聊，直接说说各自的均分表现、核心优势和明显短板。',
        source: 'local',
      },
      {
        id: 'fu_lb_darkhorse',
        category: '追问',
        tag: '黑马挖掘',
        label: '园区里还有哪些被低估的潜力黑马？',
        prompt: '除了榜单头部几位，结合当前园区评分和热评，聊聊还有哪 2 到 3 位容易被低估的实力派球手。',
        source: 'local',
      },
      {
        id: 'fu_lb_draft',
        category: '追问',
        tag: '均衡分队',
        label: '拿这批活跃球手排一套 5v5 红蓝均衡分队',
        prompt: '如果把现在榜单上最活跃的球手拉来打一场 5v5，怎么排红蓝两队实力最均衡？',
        source: 'local',
      },
      {
        id: 'fu_lb_defense',
        category: '追问',
        tag: '针对限制',
        label: focusPlayer ? `场上对位 ${focusPlayer.nickname} 怎么防更有效？` : '对位榜首球手怎么防最有效？',
        prompt: focusPlayer
          ? `如果下一场球房里对位到「${focusPlayer.nickname}」，结合大家对他的热评，给几条实用的防守限制思路。`
          : '如果下一场球局对位到园区榜首球手，结合他的特点给几条实用的防守限制思路。',
        source: 'local',
      },
      {
        id: 'fu_lb_room',
        category: '追问',
        tag: '约球推荐',
        label: '现在有哪些活跃约球房值得加入？',
        prompt: '顺便看看现在园区里哪些约球房还在招人，推荐最值得加入的 1 到 2 场。',
        source: 'local',
      },
    ],
    player_compare: [
      {
        id: 'fu_cmp_1v1',
        category: '追问',
        tag: '单挑预测',
        label: '如果他俩打半场 1v1，胜负手在哪？',
        prompt: '如果刚才对比的球手打一场半场 1v1 单挑，结合他俩的园区热评分析各自最稳的得分手段与胜负手。',
        source: 'local',
      },
      {
        id: 'fu_cmp_duo',
        category: '追问',
        tag: '双人搭档',
        label: '他俩如果分同一队该怎么打配合？',
        prompt: '如果刚才提到的球手分在同一队，结合他们的特点聊聊怎么打配合最顺手。',
        source: 'local',
      },
      {
        id: 'fu_cmp_teammate',
        category: '追问',
        tag: '第三人拼图',
        label: '打 3v3 园区里谁最适合当他们的第三人？',
        prompt: '结合园区花名册其他球手的特点，如果打 3v3，再配哪位园区球友当第三人最互补？',
        source: 'local',
      },
      {
        id: 'fu_cmp_5v5',
        category: '追问',
        tag: '带队能力',
        label: '放到 5v5 全场局里，谁对队友加成更大？',
        prompt: '把刚才对比的几位球手放到园区 5v5 全场对抗里，分析谁对队友的加成更大、带队上限更高。',
        source: 'local',
      },
    ],
    room_matchup: [
      {
        id: 'fu_room_tactics',
        category: '追问',
        tag: '对位思路',
        label: '这套阵容上场红蓝两队怎么打对位？',
        prompt: '针对刚才讨论的阵容和约球局，聊聊红蓝两队各自该抓哪个错位、重点防谁。',
        source: 'local',
      },
      {
        id: 'fu_room_bench',
        category: '追问',
        tag: '摇人补位',
        label: featuredRoom ? `「${featuredRoom.title}」最适合再摇谁补位？` : '园区里最适合再邀请哪位球友补位？',
        prompt: featuredRoom
          ? `结合园区花名册球手特点，「${featuredRoom.title}」如果还要补位或找轮换，最推荐邀请哪两位园区球友？`
          : '结合园区花名册球手特点，这场球局如果还要补人或找轮换，最推荐邀请哪两位园区球友？',
        source: 'local',
      },
      {
        id: 'fu_room_mvp',
        category: '追问',
        tag: '高分预测',
        label: '这场打完谁最有可能拿全场高分？',
        prompt: '预测一下刚才聊的这场球局打完后，谁最有机会打出高评分并收获最多球友点亮？',
        source: 'local',
      },
    ],
    dining: [
      {
        id: 'fu_din_topics',
        category: '追问',
        tag: '饭桌话题',
        label: '给几个饭桌上能聊嗨的园区球场话题',
        prompt: '结合园区本周热门球手和约球战况，挑 3 个赛后饭桌上大家都爱聊的园区篮球话题。',
        source: 'local',
      },
      {
        id: 'fu_din_invite',
        category: '追问',
        tag: '打球串场',
        label: featuredDining
          ? `看看有没有约球房能和「${featuredDining.title}」串场`
          : '看看今天有没有能先打球再干饭的串场组合',
        prompt: '结合园区当前活跃的约球房和约饭房时间，看看有没有适合先打球后干饭的串场组合。',
        source: 'local',
      },
    ],
    personal_scout: [
      {
        id: 'fu_me_partner',
        category: '追问',
        tag: '最佳搭档',
        label: '园区里谁的球风最适合和我搭档？',
        prompt: '根据园区各位球手的特点和热评，推荐 2 到 3 位最适合和我组队打球、最互补的园区搭档。',
        source: 'local',
      },
      {
        id: 'fu_me_rooms',
        category: '追问',
        tag: '约球推荐',
        label: '现在有哪些约球房适合我直接报名？',
        prompt: '看看现在园区里正在招人的约球房，挑出最适合我风格加入的 1 到 2 场。',
        source: 'local',
      },
      {
        id: 'fu_me_heat',
        category: '追问',
        tag: '榜单差距',
        label: '我距离园区热度前 3 还差哪一环？',
        prompt: '对比当前园区热度前 3 的球手，说说我接下来在球场表现和约球互动上怎么发力冲榜。',
        source: 'local',
      },
    ],
    tactics_recovery: [
      {
        id: 'fu_tac_matchup',
        category: '追问',
        tag: '园区实战',
        label: focusPlayer ? `拿这套思路对位 ${focusPlayer.nickname} 管用吗？` : '拿这套思路打园区热门球手管用吗？',
        prompt: focusPlayer
          ? `如果把刚才聊的防守/进攻思路用到园区对位「${focusPlayer.nickname}」身上，需要注意哪些针对细节？`
          : '如果把刚才聊的思路用到园区实战局里，针对咱们园区热门球手的球风该怎么微调？',
        source: 'local',
      },
      {
        id: 'fu_tac_room',
        category: '追问',
        tag: '实战约球',
        label: '看看今天园区有哪些约球房可以直接打',
        prompt: '帮我看看园区目前有哪些待开打的约球房，推荐一场适合去实战演练的球局。',
        source: 'local',
      },
    ],
    hupu_comment: [
      {
        id: 'fu_hp_next',
        category: '追问',
        tag: '其他球手',
        label: top2 ? `再聊聊 ${top2.nickname} 的热评和球风` : '再盘点几位本周热评有意思的球手',
        prompt: top2
          ? `顺便结合「${top2.nickname}」的评分和热评，聊聊大家对他评价最准的点在哪。`
          : '顺便盘点一下本周园区榜单上最有意思的几条球友热评。',
        source: 'local',
      },
      {
        id: 'fu_hp_compare',
        category: '追问',
        tag: '印象对比',
        label: '这些热评和球手的实际评分匹配吗？',
        prompt: '对比一下园区球手的热评风评和实际均分，看看有没有口碑和分数反差最大的球手。',
        source: 'local',
      },
    ],
    general: [
      {
        id: 'fu_gen_heat',
        category: '追问',
        tag: '园区榜单',
        label: '顺便看看本周园区热度前 5 球手是谁',
        prompt: '结合园区最新数据，聊聊本周热度前 5 的球手和各自的表现亮点。',
        source: 'local',
      },
      {
        id: 'fu_gen_room',
        category: '追问',
        tag: '约球推荐',
        label: '现在有哪些约球房还缺人可以加入？',
        prompt: '看看当前园区还在招人的约球房，推荐最适合加入的 1 到 2 场球局。',
        source: 'local',
      },
      {
        id: 'fu_gen_darkhorse',
        category: '追问',
        tag: '黑马观察',
        label: '本周有没有被低估的园区实力派球手？',
        prompt: '除了排名前几的熟面孔，结合本周数据聊聊有没有容易被低估的园区实用型球手。',
        source: 'local',
      },
    ],
  };

  return mergeSuggestionPools(
    [topicPools[topic], buildOpeningSuggestionPool(ctx, MAX_AI_SUGGESTIONS)],
    {
      excludePrompts: askedPrompts,
      maxCount,
    },
  );
}

export function buildFollowUpSuggestions(params: {
  lastUserText: string;
  lastAssistantText: string;
  presetTag?: string;
  askedPrompts: string[];
  ctx: AiSuggestionContext;
  batchIndex?: number;
  count?: number;
}): AiPromptSuggestion[] {
  const { batchIndex = 0, count = 3, ...rest } = params;
  const pool = buildFollowUpSuggestionPool({ ...rest, maxCount: MAX_AI_SUGGESTIONS });
  return sliceSuggestionPage(pool, batchIndex, count).items;
}

// Legacy inline exports kept for backward compatibility
export interface TextRun {
  text: string;
  bold?: boolean;
  code?: boolean;
}

export type MarkdownBlock =
  | { type: 'heading'; level: number; runs: TextRun[] }
  | { type: 'bullet'; runs: TextRun[] }
  | { type: 'ordered'; index: string; runs: TextRun[] }
  | { type: 'paragraph'; runs: TextRun[] };

export function parseInlineRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: text.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      runs.push({ text: token.slice(1, -1), code: true });
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    runs.push({ text: text.slice(lastIndex) });
  }

  return runs.length > 0 ? runs : [{ text }];
}

export function parseStructuredText(content: string): MarkdownBlock[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        runs: parseInlineRuns(headingMatch[2]),
      });
      continue;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      blocks.push({
        type: 'bullet',
        runs: parseInlineRuns(bulletMatch[1]),
      });
      continue;
    }

    const orderedMatch = trimmed.match(/^(\d+)[.)、]\s+(.+)$/);
    if (orderedMatch) {
      blocks.push({
        type: 'ordered',
        index: orderedMatch[1],
        runs: parseInlineRuns(orderedMatch[2]),
      });
      continue;
    }

    blocks.push({
      type: 'paragraph',
      runs: parseInlineRuns(trimmed),
    });
  }

  return blocks;
}
