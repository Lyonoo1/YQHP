import type { AiSuggestionItem, MatchRoom, PlayerSummary, PublicPlayer } from './types';
import { getDiningCapacity, getDiningMembers, isDiningRoom, sortLeaderboard } from './scoring';

export const MAX_AI_SUGGESTIONS = 30;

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
        label: '本周热度榜与 MVP 竞争分析',
        prompt: '请结合本周园区最新评分榜和热度榜数据，用表格对比前 5 名热门球手的表现亮点与 MVP 竞争格局。',
      },
      {
        id: 'top_players',
        category: '园区战况',
        tag: '球手点评',
        label: '评分最高球手特点盘点',
        prompt: '帮我盘点目前园区均分最高的几位球手，结合大家的热评总结他们的球风特点。',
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
        label: '生成我的个人球探报告',
        prompt: '结合我本人的本周评分、热度排名和约球参与记录，帮我生成一份简明有趣的个人球探报告与提升建议。',
      },
      {
        id: 'recommend_room',
        category: '我的球探',
        tag: '约球推荐',
        label: '推荐最适合我加入的约球房',
        prompt: '看看当前园区正在招人或待开打的约球房，结合我的情况推荐 1 到 2 场最适合我加入的球局并说明理由。',
      },
    ],
  },
  {
    category: '战术与约球',
    items: [
      {
        id: 'balance_5v5',
        category: '战术与约球',
        tag: '均衡分队',
        label: '按活跃球手推荐 5v5 均衡分队',
        prompt: '根据当前园区活跃球手的本周评分，帮我用表格设计一套实力均衡的 5v5 红蓝队分队方案，并给出对位看点。',
      },
      {
        id: 'recovery_plan',
        category: '战术与约球',
        tag: '热身恢复',
        label: '全场高强度后的 10 分钟拉伸方案',
        prompt: '打完高强度全场篮球后，给我一份 10 分钟内可完成的科学拉伸与防伤病恢复动作清单。',
      },
      {
        id: 'hupu_comment',
        category: '战术与约球',
        tag: '虎扑神评',
        label: '帮我写几条虎扑风球场夸夸神评',
        prompt: '帮我写 3 条适合发在园区虎扑评分里的幽默神评模板：分别夸神射手、防守大闸和传球大师。',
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

/**
 * Merges multiple suggestion lists in priority order, deduplicating by normalized
 * prompt and label, excluding already-asked prompts, and capping strictly at maxCount (default 30).
 */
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

/**
 * Slices a suggestion pool into strict non-repeating pages and wraps around cleanly
 * when batchIndex exceeds totalPages.
 */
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

/**
 * Merges asynchronously fetched LLM suggestions into the currently displayed pool
 * without disturbing the user's active page:
 * - Keeps the currently viewed page items identical at `nextBatchIndex`.
 * - Places freshly arrived `incomingItems` immediately on the next page (`nextBatchIndex + 1`).
 * - Respects deduplication, `excludePrompts`, and `maxCount` (default 30).
 */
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
    if ((pKey && !existingKeys.has(pKey)) && (lKey && !existingKeys.has(lKey))) {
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
 * Builds an instant, data-aware local opening suggestion pool capped at MAX_AI_SUGGESTIONS (30).
 * Combines live park players, comments, basketball rooms, dining rooms, and practical basketball topics.
 */
export function buildOpeningSuggestionPool(
  ctx: AiSuggestionContext,
  maxCount = MAX_AI_SUGGESTIONS,
): AiPromptSuggestion[] {
  const players = Array.isArray(ctx.players) ? ctx.players : [];
  const rooms = Array.isArray(ctx.rooms) ? ctx.rooms : [];
  const rankedByHeat = sortLeaderboard(players, 'heat');
  const rankedByScore = sortLeaderboard(players, 'highest').filter((p) => p.averageScore !== null);
  const top1 = rankedByHeat[0];
  const top2 = rankedByHeat[1];
  const top3 = rankedByHeat[2];
  const top4 = rankedByHeat[3];
  const highestPlayer = rankedByScore[0];
  const hotCommentPlayer = rankedByHeat.find((p) => Boolean(p.topComment?.content?.trim()));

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

  // Core batch 1 (first 4 items preserved for instant familiarity & test stability)
  pool.push({
    id: 'open_weekly_report',
    category: '园区周报',
    tag: '本周周报',
    label: '生成本周周报：盘点园区热度榜、高分榜与神评精选',
    prompt:
      '请结合本周园区实时评分、热度榜、高分榜、呼吸权榜、精选神评与约球房战况，用清晰的板块加表格生成一份有梗、接地气的「园区虎扑本周周报」，包含本周 MVP 预测、进步/话题球手以及趣味颁奖词。',
    source: 'local',
  });

  if (isSuperAdmin) {
    pool.push({
      id: 'open_admin_overview',
      category: '园区运营',
      tag: '运营复盘',
      label: '总结本周园区活跃度、评分热度与约球情况',
      prompt: '请从园区运营视角，用表格加要点总结本周园区球手评分活跃度、热门球手表现以及当前约球房的参与趋势。',
      source: 'local',
    });
  } else if (isSpectator) {
    pool.push({
      id: 'open_spectator_watchguide',
      category: '观赛指南',
      tag: '场边吃瓜',
      label: '场边吃瓜指南：本周最值得围观的焦点球手与看点',
      prompt:
        '我是一名场边观赛游客，请结合本周园区评分、热度榜和神评，用有趣接地气的解说视角给我整理一份「场边吃瓜观赛指南」，推荐最值得关注的球手和场边看点。',
      source: 'local',
    });
  } else {
    pool.push({
      id: 'open_my_scout',
      category: '我的球探',
      tag: '个人球探',
      label: `生成我（${ctx.currentUser.nickname}）的本周球探报告`,
      prompt: `结合我（${ctx.currentUser.nickname}）本周的评分、热度排名和约球参与记录，帮我生成一份简明有趣的个人球探报告与提分建议。`,
      source: 'local',
    });
  }

  if (isSpectator) {
    if (featuredRoom) {
      pool.push({
        id: `open_room_watch_${featuredRoom.id}`,
        category: '观赛预测',
        tag: '赛前前瞻',
        label: `「${featuredRoom.title}」阵容看点分析：哪队更有胜算？`,
        prompt: `作为场边观赛游客，帮我分析一下园区约球房「${featuredRoom.title}」目前的阵容配置和实力对比，说说比赛看点并预测哪边胜算更大。`,
        source: 'local',
      });
    } else if (featuredDining) {
      pool.push({
        id: `open_dining_watch_${featuredDining.id}`,
        category: '约饭情报',
        tag: '约饭探店',
        label: `约饭局「${featuredDining.title}」氛围怎么样？`,
        prompt: `介绍一下当前园区约饭局「${featuredDining.title}」的时间、餐厅、消费方式和已入局成员，看看适不适合去凑个热闹。`,
        source: 'local',
      });
    } else {
      pool.push({
        id: 'open_spectator_rooms',
        category: '观赛预测',
        tag: '场边看点',
        label: '最近有哪些精彩的园区球局或约饭局可以围观？',
        prompt: '看看当前园区有哪些约球房和约饭局，站在场边观赛游客的角度帮我盘点最值得围观的场次与热门看点。',
        source: 'local',
      });
    }
  } else if (featuredRoom) {
    pool.push({
      id: `open_room_${featuredRoom.id}`,
      category: '约球推荐',
      tag: '约球推荐',
      label: `「${featuredRoom.title}」阵容怎么样？适合加入吗？`,
      prompt: `帮我分析一下园区约球房「${featuredRoom.title}」目前的阵容配置和空位情况，并说说适合什么球风的球友加入。`,
      source: 'local',
    });
  } else {
    pool.push({
      id: 'open_room_general',
      category: '约球推荐',
      tag: '约球推荐',
      label: '推荐一场最适合我加入的园区约球局',
      prompt: '看看当前园区正在招人或待开打的约球房，结合我的情况推荐 1 到 2 场最适合我加入的球局并说明理由。',
      source: 'local',
    });
  }

  if (top1 && top2) {
    pool.push({
      id: `open_vs_${top1.id}_${top2.id}`,
      category: '球手对比',
      tag: '球手对比',
      label: `对比 ${top1.nickname} 和 ${top2.nickname} 本周表现谁更强？`,
      prompt: `请结合园区实时评分和热评，用表格对比一下「${top1.nickname}」和「${top2.nickname}」本周的表现特点、优势与谁更接近 MVP。`,
      source: 'local',
    });
  }

  // Live park roster & room dynamics
  pool.push(
    {
      id: 'open_heat_table',
      category: '园区战况',
      tag: '榜单分析',
      label: '用表格盘点本周热度前 5 球手与 MVP 预测',
      prompt:
        '请结合本周园区最新评分榜和热度榜数据，用表格盘点前 5 名热门球手的均分、评分次数和球风亮点，并预测本周 MVP。',
      source: 'local',
    },
    {
      id: 'open_draft_5v5',
      category: '战术与约球',
      tag: '均衡分队',
      label: '按活跃球手排一套 5v5 红蓝均衡分队表',
      prompt: '根据当前园区活跃球手的本周评分，用表格设计一套实力均衡的 5v5 红蓝队分队方案，并给出关键对位看点。',
      source: 'local',
    },
  );

  if (top1) {
    pool.push({
      id: `open_hupu_${top1.id}`,
      category: '虎扑神评',
      tag: '虎扑神评',
      label: `帮我给 ${top1.nickname} 写 3 条虎扑风格神评`,
      prompt: `结合「${top1.nickname}」的近期评分和大家对他的热评，帮我写 3 条不同风格的虎扑风神评（夸夸、调侃、专业球探各一条）。`,
      source: 'local',
    });
  }

  if (featuredDining) {
    pool.push({
      id: `open_dining_${featuredDining.id}`,
      category: '园区约饭',
      tag: '约饭推荐',
      label: `「${featuredDining.title}」约饭局氛围与破冰聊什么？`,
      prompt: `看看园区约饭房「${featuredDining.title}」当前的入局成员和餐厅信息，推荐几个打完球饭桌上大家都爱聊的篮球热梗和点菜建议。`,
      source: 'local',
    });
  }

  if (secondRoom) {
    pool.push({
      id: `open_room_${secondRoom.id}`,
      category: '约球推荐',
      tag: '约球分析',
      label: `「${secondRoom.title}」缺什么类型的球友补位？`,
      prompt: `分析一下园区约球房「${secondRoom.title}」当前阵容缺口，说说最需要哪种打法的球友加入以及上场打法建议。`,
      source: 'local',
    });
  }

  if (highestPlayer && highestPlayer.id !== top1?.id) {
    pool.push({
      id: `open_highest_${highestPlayer.id}`,
      category: '球手点评',
      tag: '均分领跑',
      label: `${highestPlayer.nickname} 凭什么均分领跑？拆解他的球风`,
      prompt: `结合当前园区均分领跑球手「${highestPlayer.nickname}」的评分与热评，拆解他受大家认可的核心技术亮点。`,
      source: 'local',
    });
  }

  if (top2 && top3) {
    pool.push({
      id: `open_vs_${top2.id}_${top3.id}`,
      category: '球手对比',
      tag: '双雄对比',
      label: `${top2.nickname} 和 ${top3.nickname} 谁更适合当球队核心？`,
      prompt: `用表格对比「${top2.nickname}」和「${top3.nickname}」本周的表现数据与特点，说说打团队 5v5 时谁更适合作为战术核心。`,
      source: 'local',
    });
  }

  if (hotCommentPlayer) {
    pool.push({
      id: `open_comment_${hotCommentPlayer.id}`,
      category: '热评解读',
      tag: '热评球探',
      label: `从大家的热评看 ${hotCommentPlayer.nickname} 场上有多难防？`,
      prompt: `结合球友给「${hotCommentPlayer.nickname}」留下的热评与评分，总结他最让人头疼的进攻威胁和针对性防守策略。`,
      source: 'local',
    });
  }

  if (top2) {
    pool.push({
      id: `open_hupu_${top2.id}`,
      category: '虎扑神评',
      tag: '虎扑神评',
      label: `给 ${top2.nickname} 写 3 条又皮又准的虎扑神评`,
      prompt: `结合「${top2.nickname}」近期的评分表现与球风，帮我写 3 条接地气又有梗的虎扑风评语，方便打分时直接发。`,
      source: 'local',
    });
  }

  if (top1 && top3) {
    pool.push({
      id: `open_duo_${top1.id}_${top3.id}`,
      category: '战术搭配',
      tag: '双人搭档',
      label: `${top1.nickname} 和 ${top3.nickname} 组队该怎么打配合？`,
      prompt: `如果把「${top1.nickname}」和「${top3.nickname}」分在同一队，结合园区实时表现给他们设计 2 套最容易打出来的球场配合。`,
      source: 'local',
    });
  }

  if (top4) {
    pool.push({
      id: 'open_darkhorse',
      category: '园区战况',
      tag: '黑马挖掘',
      label: '园区里有哪些被低估的高效实力派黑马？',
      prompt: '除了榜单最靠前的几位热门球手，结合当前园区评分和热评，帮我发掘 2 到 3 位容易被低估的实用型黑马球手。',
      source: 'local',
    });
  }

  if (isSuperAdmin) {
    pool.push(
      {
        id: 'open_admin_rooms',
        category: '园区运营',
        tag: '球房分析',
        label: '分析园区约球房与约饭房的活跃度与满员率',
        prompt: '从园区运营视角分析当前活跃约球房、约饭房以及近期历史房间的参与热度和时间段分布，给出提升开局率的建议。',
        source: 'local',
      },
      {
        id: 'open_admin_activity',
        category: '园区运营',
        tag: '活动策划',
        label: '策划一期高互动的园区篮球主题赛或榜单活动',
        prompt: '结合当前园区球手活跃情况，帮我设计一个低门槛、高参与度的周末园区篮球趣味赛或周榜评选玩法。',
        source: 'local',
      },
    );
  } else {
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
        label: '我距离本周园区热度前 3 还差哪些发力点？',
        prompt: `对比本周园区热度前 3 的球手，说说我（${ctx.currentUser.nickname}）接下来在球场表现和约球互动上怎么发力冲榜？`,
        source: 'local',
      },
    );
  }

  // Always-available rich park, tactics, training, recovery & Hupu culture pool (guarantees 30 unique items)
  pool.push(
    {
      id: 'open_tactics_3v3',
      category: '球场战术',
      tag: '战术配合',
      label: '半场 3v3 面对紧逼或联防怎么打？',
      prompt: '园区打半场 3v3 时遇到对手收缩内线或全场紧逼，给我 3 套普通球友也能立刻打出来的实用配合套路。',
      source: 'local',
    },
    {
      id: 'open_recovery',
      category: '体能防护',
      tag: '热身恢复',
      label: '打完高强度全场后的 10 分钟拉伸清单',
      prompt: '打完高强度全场篮球后，给我一份 10 分钟内可完成的科学拉伸与膝踝保护恢复动作表。',
      source: 'local',
    },
    {
      id: 'open_score_vs_heat',
      category: '园区战况',
      tag: '榜单解读',
      label: '对比园区“高均分榜”和“高热度榜”有什么看点？',
      prompt: '请结合当前园区数据，对比均分靠前和热度靠前球手的重叠与差异，聊聊为什么有些球手人气特别高。',
      source: 'local',
    },
    {
      id: 'open_draft_3v3',
      category: '战术与约球',
      tag: '3v3分队',
      label: '用园区活跃球手排两组势均力敌的半场 3v3',
      prompt: '从当前园区活跃球手里挑人，用表格排出两组实力接近、观赏性拉满的半场 3v3 对决阵容并点出胜负手。',
      source: 'local',
    },
    {
      id: 'open_weekly_awards',
      category: '园区战况',
      tag: '周度奖项',
      label: '评选本周园区最佳射手、最强拼劲与人气王',
      prompt: '结合园区本周评分、热度与热评内容，给球友们来一版有趣的“本周园区荣誉榜单”颁奖词。',
      source: 'local',
    },
    {
      id: 'open_tactics_5v5_zone',
      category: '球场战术',
      tag: '破联防',
      label: '野球全场遇到对手摆 2-3 联防怎么快速打穿？',
      prompt: '打野球 5v5 遇到对手死守 2-3 联防时，给我 3 个不需要复杂战术本就能立刻执行的破联防站位和传球路线。',
      source: 'local',
    },
    {
      id: 'open_pick_and_roll',
      category: '球场战术',
      tag: '挡拆细节',
      label: '野球打挡拆总被抢断，持球和掩护该注意啥？',
      prompt: '总结园区野球场打挡拆配合时，持球人和掩护人最常犯的 3 个失误，以及立刻能提升成功率的实战小技巧。',
      source: 'local',
    },
    {
      id: 'open_shooting_slump',
      category: '球技提升',
      tag: '投篮手感',
      label: '上场投篮连铁，5 分钟内怎么快速调回准星？',
      prompt: '比赛前或中场手感冰凉连续打铁时，给我一套 5 分钟快速找回投篮节奏和手感的调整步骤。',
      source: 'local',
    },
    {
      id: 'open_defense_1v1',
      category: '防守技巧',
      tag: '单防脚步',
      label: '防园区第一步很快的突破手，脚步怎么站最稳？',
      prompt: '面对第一步爆发力很强的突破型球友，防守站位、重心控制和滑步时机有哪些不吃晃的实用诀窍？',
      source: 'local',
    },
    {
      id: 'open_rebound_boxout',
      category: '球技提升',
      tag: '卡位篮板',
      label: '身高不占优势，野球场怎么抢下更多关键篮板？',
      prompt: '身高在球场不占优时，怎么通过预判落点和卡位技巧抢到更多后场与前场篮板？给 4 条可落地建议。',
      source: 'local',
    },
    {
      id: 'open_warmup_5min',
      category: '体能防护',
      tag: '赛前热身',
      label: '下班直接上场打球，5 分钟防拉伤动态热身表',
      prompt: '下班久坐后直接去球场开打很容易抽筋拉伤，给我一份 5 分钟原地就能做完的高效动态热身动作表。',
      source: 'local',
    },
    {
      id: 'open_ankle_knee',
      category: '体能防护',
      tag: '防崴脚',
      label: '野球场最容易崴脚伤膝的场景与落地保护技巧',
      prompt: '园区野球对抗不低，盘点最容易导致崴脚和膝盖劳损的 4 个高危动作，并给出落地保护和日常强化建议。',
      source: 'local',
    },
    {
      id: 'open_stamina_pacing',
      category: '体能防护',
      tag: '体能分配',
      label: '打满全场下半场腿软，场上怎么科学分配体力？',
      prompt: '上班族打 5v5 全场经常半场就没电，比赛里怎么通过跑位节奏、呼吸和轮换策略把体能留到关键时刻？',
      source: 'local',
    },
    {
      id: 'open_offball_cut',
      category: '球场战术',
      tag: '无球跑位',
      label: '球权不多时，无球空切和底角跑位怎么轻松得分？',
      prompt: '在持球核心多的野队里，不占球权的球友怎么利用反跑空切、底角埋伏和二次进攻拿到高分与高评价？',
      source: 'local',
    },
    {
      id: 'open_fastbreak_3v2',
      category: '球场战术',
      tag: '快攻配合',
      label: '全场快攻 3 打 2 怎么跑三线最稳不失误？',
      prompt: '野球场抓下篮板推快攻 3 打 2 时，中间持球人和两侧跟进队友该怎么分工跑位，才能把快攻打得又稳又帅？',
      source: 'local',
    },
    {
      id: 'open_clutch_decision',
      category: '球场战术',
      tag: '关键球',
      label: '野球最后 1 球打平，选单打还是打配合胜率更高？',
      prompt: '半场赛点球或全场最后 1 分钟打平时，怎么根据队友手感和对手防守习惯做出最稳妥的决胜球选择？',
      source: 'local',
    },
    {
      id: 'open_hupu_templates',
      category: '虎扑神评',
      tag: '万能神评',
      label: '给我 5 条万能虎扑风球场神评模板直接抄作业',
      prompt: '帮我写 5 条简短有梗的园区虎扑万能神评模板，分别覆盖神射手、篮板怪兽、组织大脑、铁血防守和关键先生。',
      source: 'local',
    },
    {
      id: 'open_foul_etiquette',
      category: '球场文化',
      tag: '野球礼仪',
      label: '野球场争议犯规与走步怎么体面沟通不伤和气？',
      prompt: '园区熟人打野球偶尔遇到体毛哨、走步或界外球争议，有哪些既讲规则又顾面子的高情商处理方式？',
      source: 'local',
    },
    {
      id: 'open_post_game_diet',
      category: '体能防护',
      tag: '赛后营养',
      label: '晚上打完高强度野球，赛后补水加餐怎么吃恢复快？',
      prompt: '晚上 8 点打完两小时高强度篮球，赛后补充电解质和吃什么加餐既利于肌肉恢复又不容易长胖影响睡眠？',
      source: 'local',
    },
    {
      id: 'open_weak_hand',
      category: '球技提升',
      tag: '弱侧手',
      label: '怎么用 1 周碎片练习快速提升左手上篮终结？',
      prompt: '针对右手惯用球友，给我一套每次 10 分钟、一周就能明显提升左手运球和篮下终结稳定性的实战训练动作。',
      source: 'local',
    },
    {
      id: 'open_team_chemistry',
      category: '战术与约球',
      tag: '野队磨合',
      label: '临时凑齐的 5 人野队，开场 3 分钟怎么快速磨合？',
      prompt: '和不太熟的园区球友临时组队打 5v5，开场前 3 分钟应该怎么快速定分工、沟通换防和建立传球信任？',
      source: 'local',
    },
    {
      id: 'open_solo_drill',
      category: '球技提升',
      tag: '单人特训',
      label: '一个人练球 20 分钟，最高效的投篮+运球计划表',
      prompt: '平时午休或下班一个人去球场练 20 分钟，用表格排一份兼顾热身、运球衔接和实战投篮的高效训练清单。',
      source: 'local',
    },
    {
      id: 'open_dining_recovery',
      category: '园区约饭',
      tag: '赛后聚餐',
      label: '打完球园区球友约饭聚餐，怎么点菜解馋又健康？',
      prompt: '打完两小时篮球和园区球友去聚餐约饭，给几个热门聚餐品类（烧烤/火锅/小炒）的点菜搭配建议，爽口又不拖累恢复。',
      source: 'local',
    },
    {
      id: 'open_gear_guide',
      category: '球场装备',
      tag: '装备避坑',
      label: '水泥/塑胶外场打球，选实战篮球鞋看哪几个硬指标？',
      prompt: '园区平时主要打室外塑胶或水泥场，挑选防侧翻、缓震和耐磨均衡的实战篮球鞋应该重点看哪 4 个指标？',
      source: 'local',
    },
    {
      id: 'open_passing_vision',
      category: '球技提升',
      tag: '传球视野',
      label: '怎么减少被包夹时的失误，练出更好的传球视野？',
      prompt: '野球场持球遇到双人夹击经常慌乱丢球，有哪些出球角度选择和抬头观察习惯能立刻降低失误率？',
      source: 'local',
    },
    {
      id: 'open_layup_contact',
      category: '球技提升',
      tag: '对抗终结',
      label: '突破到篮下总被干扰打铁，怎么练对抗后柔和终结？',
      prompt: '面对内线高个补防，外线球友在突破上篮时怎么运用护球步、身体对抗和打板角度提高篮下命中率？',
      source: 'local',
    },
    {
      id: 'open_switch_defense',
      category: '防守技巧',
      tag: '换防沟通',
      label: '半场挡拆防守到底该挤过、绕过还是直接换防？',
      prompt: '打野球半场遇到对手频繁叫挡拆，什么情况下该直接换防、什么情况下该绕防或延误？给我一张速查判断表。',
      source: 'local',
    },
    {
      id: 'open_free_throw_routine',
      category: '球技提升',
      tag: '心态调节',
      label: '关键时刻罚球或空位三分手紧，怎么稳住比赛心态？',
      prompt: '打到关键分时手臂发紧投篮变形，有哪些职业球员同款的呼吸与出手前固定动作可以快速稳住心态？',
      source: 'local',
    },
    {
      id: 'open_indoor_vs_outdoor',
      category: '球场文化',
      tag: '外场适应',
      label: '从室内木地板切到室外风场，投篮和运球怎么快速适应？',
      prompt: '室外球场有风、光线强且球面容易滑，打外场时在投篮弧度、运球节奏和选位上怎么快速调整适应？',
      source: 'local',
    },
  );

  return mergeSuggestionPools([pool], { maxCount });
}

/**
 * Generates instant, data-aware opening "猜你想问" suggestions using real park players,
 * active matchup rooms, and the logged-in user's role.
 */
export function buildOpeningSuggestions(
  ctx: AiSuggestionContext,
  batchIndex = 0,
  count = 4,
): AiPromptSuggestion[] {
  const pool = buildOpeningSuggestionPool(ctx, MAX_AI_SUGGESTIONS);
  return sliceSuggestionPage(pool, batchIndex, count).items;
}

/**
 * Detects the active conversation topic from the latest turn so post-reply
 * "猜你想问" follow-ups feel naturally connected to what was just discussed.
 */
export function detectConversationTopic(
  lastUserText: string,
  lastAssistantText: string,
  presetTag?: string,
): AiConversationTopic {
  const combined = `${presetTag ?? ''} ${lastUserText} ${lastAssistantText.slice(0, 320)}`.toLowerCase();

  if (/神评|文案|夸夸|调侃|评价模板|热评模板/.test(combined)) {
    return 'hupu_comment';
  }
  if (/约饭|聚餐|饭局|餐厅|点菜|干饭|请客|aa\s*制/.test(combined)) {
    return 'dining';
  }
  if (/约球|球房|分队|红队|蓝队|替补|阵容|5v5|3v3|4v4|2v2|组局/.test(combined)) {
    return 'room_matchup';
  }
  if (/个人球探|我的评分|我的排名|提升建议|提分|适合和我搭档/.test(combined)) {
    return 'personal_scout';
  }
  if (/拉伸|热身|护膝|护踝|伤病|体能|战术|挡拆|联防|投篮训练|突破/.test(combined)) {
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

/**
 * Builds a deduplicated contextual post-reply suggestion pool capped at MAX_AI_SUGGESTIONS (30).
 */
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
  const rankedByHeat = sortLeaderboard(ctx.players, 'heat');
  const top1 = rankedByHeat[0];
  const top2 = rankedByHeat[1];
  const openRooms = findOpenBasketballRooms(ctx.rooms);
  const featuredRoom = openRooms[0] ?? ctx.rooms.find((r) => !isDiningRoom(r));
  const featuredDining = findActiveDiningRooms(ctx.rooms)[0] ?? ctx.rooms.find((r) => isDiningRoom(r));

  // Find a real player mentioned in the latest exchange for sharper follow-ups
  const exchangeText = `${lastUserText} ${lastAssistantText}`;
  const mentionedPlayer = rankedByHeat.find(
    (p) => p.nickname.length >= 2 && exchangeText.includes(p.nickname),
  );
  const focusPlayer = mentionedPlayer ?? top1;

  const topicPools: Record<AiConversationTopic, AiPromptSuggestion[]> = {
    leaderboard: [
      {
        id: 'fu_lb_table',
        category: '追问',
        tag: '榜单对比',
        label: '用表格对比这几位热门球手的优势与短板',
        prompt: '请把刚才提到的几位热门球手做成一张对比表格，列出均分、打法特点、核心优势与潜在短板。',
        source: 'local',
      },
      {
        id: 'fu_lb_darkhorse',
        category: '追问',
        tag: '黑马挖掘',
        label: '园区里有哪些评分被低估的潜力黑马？',
        prompt: '除了榜单头部几位，结合当前园区评分和热评，帮我挖掘 2 到 3 位容易被低估的实用型球手或潜力黑马。',
        source: 'local',
      },
      {
        id: 'fu_lb_draft',
        category: '追问',
        tag: '均衡分队',
        label: '用这批球手排一套 5v5 红蓝均衡阵容',
        prompt: '如果把现在榜单上最活跃的球手拉来打一场 5v5，帮我用表格排一套实力最均衡的红蓝分队方案。',
        source: 'local',
      },
      {
        id: 'fu_lb_hupu',
        category: '追问',
        tag: '虎扑神评',
        label: focusPlayer ? `给 ${focusPlayer.nickname} 写两条虎扑风神评` : '给榜首球手写两条虎扑风神评',
        prompt: focusPlayer
          ? `结合「${focusPlayer.nickname}」的近期评分与热评风格，帮我写 2 条幽默又有梗的虎扑神评。`
          : '结合目前榜首球手的表现，帮我写 2 条幽默又有梗的虎扑神评。',
        source: 'local',
      },
      {
        id: 'fu_lb_room',
        category: '追问',
        tag: '约球推荐',
        label: '现在有哪些活跃约球房值得加入？',
        prompt: '顺便帮我看看现在园区里哪些约球房还在招人，推荐最值得加入的 1 到 2 场。',
        source: 'local',
      },
      {
        id: 'fu_lb_defense',
        category: '追问',
        tag: '针对限制',
        label: focusPlayer ? `场上对位 ${focusPlayer.nickname} 怎么防守最有效？` : '对位榜首球手该用什么防守策略？',
        prompt: focusPlayer
          ? `如果下一场球房里对位到「${focusPlayer.nickname}」，结合他的特点给我 3 条最实用的防守限制策略。`
          : '如果下一场球局对位到园区榜首球手，给我 3 条最实用的防守限制策略。',
        source: 'local',
      },
    ],
    player_compare: [
      {
        id: 'fu_cmp_1v1',
        category: '追问',
        tag: '单挑预测',
        label: '如果他们俩打半场单挑，胜负手在哪？',
        prompt: '如果刚才对比的球手打一场半场 1v1 单挑，分析一下各自最稳的得分手段与决胜关键。',
        source: 'local',
      },
      {
        id: 'fu_cmp_duo',
        category: '追问',
        tag: '双人搭档',
        label: '他俩如果组同一队，该怎么打挡拆配合？',
        prompt: '如果刚才提到的球手分在同一队，设计 2 套最能放大他们特点的球场配合战术。',
        source: 'local',
      },
      {
        id: 'fu_cmp_teammate',
        category: '追问',
        tag: '阵容拼图',
        label: '园区里谁最适合给他们当第三人拼图？',
        prompt: '结合园区花名册其他球手的特点，如果打 3v3，再配哪位球友当第三人最互补？',
        source: 'local',
      },
      {
        id: 'fu_cmp_hupu',
        category: '追问',
        tag: '虎扑神评',
        label: '各写一句一针见血的虎扑风格点评',
        prompt: '请用虎扑社区的风格，分别用一句话精准锐评刚才对比的这几位球手。',
        source: 'local',
      },
      {
        id: 'fu_cmp_5v5',
        category: '追问',
        tag: '带队能力',
        label: '放到 5v5 全场局里，谁的带队上限更高？',
        prompt: '把刚才对比的几位球手放到 5v5 全场团队对抗里，分析谁对队友的加成更大、带队上限更高。',
        source: 'local',
      },
    ],
    room_matchup: [
      {
        id: 'fu_room_tactics',
        category: '追问',
        tag: '比赛战术',
        label: '这套阵容上场该怎么分配进攻与防守？',
        prompt: '针对刚才讨论的阵容和约球局，给红蓝两队各提 2 条落地好执行的进攻和防守策略。',
        source: 'local',
      },
      {
        id: 'fu_room_bench',
        category: '追问',
        tag: '替补补强',
        label: featuredRoom ? `「${featuredRoom.title}」最适合再邀谁补位？` : '园区里最适合邀请哪位球友补位？',
        prompt: featuredRoom
          ? `结合园区花名册球手特点，「${featuredRoom.title}」如果还要补强或找替补，最推荐邀请哪两位球友？`
          : '结合园区花名册球手特点，这场球局如果还要补人或找替补，最推荐邀请哪两位球友？',
        source: 'local',
      },
      {
        id: 'fu_room_warmup',
        category: '追问',
        tag: '赛前热身',
        label: '开打前 5 分钟怎么快速热身防抽筋？',
        prompt: '这场球开打前，给我一份 5 分钟就能做完的高效动态热身流程，重点激活膝踝和手感。',
        source: 'local',
      },
      {
        id: 'fu_room_mvp',
        category: '追问',
        tag: '榜单预测',
        label: '这场打完谁最有可能拿高分和热评？',
        prompt: '预测一下刚才聊的这场球局打完后，谁最有机会打出高评分并收获全场最高热度？',
        source: 'local',
      },
      {
        id: 'fu_room_rotation',
        category: '追问',
        tag: '替补轮换',
        label: '替补人数多时怎么安排轮换大家体验最好？',
        prompt: '如果这场约球局到场替补较多，怎么安排换人节奏和计分规则让每个人都打得尽兴又不拖节奏？',
        source: 'local',
      },
    ],
    dining: [
      {
        id: 'fu_din_menu',
        category: '追问',
        tag: '点菜建议',
        label: '打完球聚餐怎么点菜既解馋又利于恢复？',
        prompt: '结合刚才聊的约饭局，推荐一套高蛋白又下饭的球友聚餐点菜思路，兼顾口福和体能恢复。',
        source: 'local',
      },
      {
        id: 'fu_din_topics',
        category: '追问',
        tag: '饭桌话题',
        label: '给我 3 个饭桌上绝对冷不了场的园区篮球话题',
        prompt: '结合园区本周热门球手和约球战况，帮我准备 3 个聚餐饭桌上能瞬间聊热气氛的有趣篮球话题。',
        source: 'local',
      },
      {
        id: 'fu_din_invite',
        category: '追问',
        tag: '顺路约球',
        label: featuredDining ? `顺便看看园区还有哪些约球房能和「${featuredDining.title}」串场` : '看看今天有哪些约球局能顺路组个打球+干饭连场',
        prompt: '结合园区当前活跃的约球房和约饭房时间，看看有没有适合“先打球后干饭”的完美串场组合。',
        source: 'local',
      },
      {
        id: 'fu_din_toast',
        category: '追问',
        tag: '球友祝酒词',
        label: '写两句虎扑味儿十足的赛后聚餐开场白',
        prompt: '帮我写 2 句轻松幽默、带点虎扑篮球社区味道的赛后约饭开场白，发群里或开饭前说都合适。',
        source: 'local',
      },
    ],
    personal_scout: [
      {
        id: 'fu_me_train',
        category: '追问',
        tag: '训练计划',
        label: '给我列一张一周 3 次的个人提升训练表',
        prompt: '结合你刚才给我的建议，用表格制定一份一周 3 次、每次 30 分钟的个人投篮与对抗提升计划。',
        source: 'local',
      },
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
        prompt: '帮我看看现在园区里正在招人的约球房，挑出最适合我风格加入的 1 到 2 场。',
        source: 'local',
      },
      {
        id: 'fu_me_heat',
        category: '追问',
        tag: '榜单分析',
        label: '我距离园区热度前 3 还差哪些发力点？',
        prompt: '对比当前园区热度前 3 的球手，说说我接下来在球场表现和互动上可以怎么发力冲榜？',
        source: 'local',
      },
      {
        id: 'fu_me_role',
        category: '追问',
        tag: '场上定位',
        label: '我在 5v5 里最容易打出高评分的角色是什么？',
        prompt: '结合我的个人特点，分析在园区 5v5 对局里扮演什么场上角色最容易帮球队赢球并拿高评分？',
        source: 'local',
      },
    ],
    tactics_recovery: [
      {
        id: 'fu_tac_table',
        category: '追问',
        tag: '动作清单',
        label: '把刚才的要点整理成速查表格方便保存',
        prompt: '请把刚才的战术或训练动作整理成一张简洁明了的 Markdown 表格（包含步骤、时长/要点和常见误区）。',
        source: 'local',
      },
      {
        id: 'fu_tac_counter',
        category: '追问',
        tag: '临场应变',
        label: '如果对手识破了这套打法怎么反制？',
        prompt: '如果对手在实战中针对性限制了这套打法，下一回合应该如何快速变招反制？',
        source: 'local',
      },
      {
        id: 'fu_tac_protect',
        category: '追问',
        tag: '伤病预防',
        label: '野球场最容易崴脚伤膝的动作怎么预防？',
        prompt: '园区野球对抗强度不低，有哪些落地和变向细节能最有效预防崴脚和膝盖劳损？',
        source: 'local',
      },
      {
        id: 'fu_tac_room',
        category: '追问',
        tag: '实战约球',
        label: '看看今天有哪些约球局可以直接实战练手',
        prompt: '帮我看看园区目前有哪些待开打的约球房，推荐一场适合去实战演练的球局。',
        source: 'local',
      },
      {
        id: 'fu_tac_mistakes',
        category: '追问',
        tag: '避坑指南',
        label: '业余球友执行这套动作最容易踩哪 3 个坑？',
        prompt: '针对刚才讲的战术或恢复动作，列出业余球友最容易做变形或踩坑的 3 个细节及纠正方法。',
        source: 'local',
      },
    ],
    hupu_comment: [
      {
        id: 'fu_hp_more',
        category: '追问',
        tag: '换个风格',
        label: '再来 3 条更毒舌搞笑一点的虎扑梗评',
        prompt: '再来 3 条更有虎扑社区味儿、轻松幽默带点善意调侃的神评，字数控制在 30 字以内方便直接发。',
        source: 'local',
      },
      {
        id: 'fu_hp_short',
        category: '追问',
        tag: '短评金句',
        label: '精简成 15 字以内的爆款短评金句',
        prompt: '把刚才的风格浓缩成 4 条 15 字以内、一眼就能亮起来的虎扑短评金句。',
        source: 'local',
      },
      {
        id: 'fu_hp_next',
        category: '追问',
        tag: '其他球手',
        label: top2 ? `也给 ${top2.nickname} 写两条专属神评` : '顺便盘点一下本周最火的热评',
        prompt: top2
          ? `顺便结合「${top2.nickname}」的球风和近期评分，也给他写 2 条专属虎扑神评。`
          : '顺便帮我盘点一下本周园区榜单上最精彩的热评亮点。',
        source: 'local',
      },
      {
        id: 'fu_hp_praise',
        category: '追问',
        tag: '高情商夸夸',
        label: '写 3 条给状态一般但很拼的球友的暖心神评',
        prompt: '帮我写 3 条适合发给今天手感不好但防守拼命的球友的高情商鼓励神评，既有梗又让人开心。',
        source: 'local',
      },
    ],
    general: [
      {
        id: 'fu_gen_table',
        category: '追问',
        tag: '表格总结',
        label: '把刚才的结论整理成重点表格',
        prompt: '请把刚才回答里的核心结论整理成一张清晰直观的对比表格，方便我快速查看。',
        source: 'local',
      },
      {
        id: 'fu_gen_heat',
        category: '追问',
        tag: '园区榜单',
        label: '顺便看看本周园区热度前 5 球手是谁',
        prompt: '结合园区最新数据，用表格盘点一下本周热度前 5 的球手和他们的打法亮点。',
        source: 'local',
      },
      {
        id: 'fu_gen_room',
        category: '追问',
        tag: '约球推荐',
        label: '现在有哪些约球房还缺人可以加入？',
        prompt: '帮我看看当前园区还在招人的约球房，推荐最适合加入的 1 到 2 场球局。',
        source: 'local',
      },
      {
        id: 'fu_gen_tactics',
        category: '追问',
        tag: '球场实战',
        label: '推荐一套野球场最实用的半场进攻套路',
        prompt: '给园区野球场推荐 2 套不需要复杂跑位、普通球友一听就能打出来的半场高效得分套路。',
        source: 'local',
      },
      {
        id: 'fu_gen_action',
        category: '追问',
        tag: '落地清单',
        label: '提炼 3 条下次打球马上能用的行动建议',
        prompt: '把刚才讨论的内容提炼成 3 条最精简、下次踏上球场立刻能照着做的行动要点。',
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

/**
 * Generates contextual post-reply "猜你想问" follow-up suggestions,
 * deduplicated against prompts already asked in this session.
 */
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
