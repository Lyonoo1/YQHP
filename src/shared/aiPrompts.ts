import type { MatchRoom, PlayerSummary, PublicPlayer } from './types';
import { sortLeaderboard } from './scoring';

export interface AiPromptSuggestion {
  id: string;
  category: string;
  tag: string;
  label: string;
  prompt: string;
}

export interface AiPromptGroup {
  category: string;
  items: AiPromptSuggestion[];
}

export interface AiSuggestionContext {
  players: PlayerSummary[];
  rooms: MatchRoom[];
  currentUser: PublicPlayer;
}

export type AiConversationTopic =
  | 'player_compare'
  | 'leaderboard'
  | 'room_matchup'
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

function normalizePromptKey(text: string): string {
  return text.trim().replace(/\s+/g, '').toLowerCase();
}

function findOpenRooms(rooms: MatchRoom[]): MatchRoom[] {
  return (Array.isArray(rooms) ? rooms : []).filter((r) => {
    if (r.status !== 'recruiting') return false;
    const filled = r.redTeam.filter(Boolean).length + r.blueTeam.filter(Boolean).length;
    return filled < r.teamSize * 2 || r.bench.length < r.benchLimit;
  });
}

function selectRotatedBatch(
  pool: AiPromptSuggestion[],
  batchIndex: number,
  count: number,
): AiPromptSuggestion[] {
  if (pool.length <= count) return pool;
  const safeBatch = ((batchIndex % Math.ceil(pool.length / count)) + Math.ceil(pool.length / count)) % Math.ceil(pool.length / count);
  const start = (safeBatch * count) % pool.length;
  const result: AiPromptSuggestion[] = [];
  for (let i = 0; i < count; i += 1) {
    result.push(pool[(start + i) % pool.length]);
  }
  return result;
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
  const rankedByHeat = sortLeaderboard(ctx.players, 'heat');
  const top1 = rankedByHeat[0];
  const top2 = rankedByHeat[1];
  const openRooms = findOpenRooms(ctx.rooms);
  const featuredRoom = openRooms[0] ?? ctx.rooms[0];
  const isSuperAdmin =
    ctx.currentUser.role === 'super_admin' || Boolean(ctx.currentUser.hiddenFromRoster);

  const pool: AiPromptSuggestion[] = [];

  // 1. Live leaderboard comparison table
  pool.push({
    id: 'open_heat_table',
    category: '园区战况',
    tag: '榜单分析',
    label: '用表格盘点本周热度前 5 球手与 MVP 预测',
    prompt: '请结合本周园区最新评分榜和热度榜数据，用表格盘点前 5 名热门球手的均分、评分次数和球风亮点，并预测本周 MVP。',
  });

  // 2. Role-tailored insight (Super Admin vs Player)
  if (isSuperAdmin) {
    pool.push({
      id: 'open_admin_overview',
      category: '园区运营',
      tag: '运营复盘',
      label: '总结本周园区活跃度、评分热度与约球情况',
      prompt: '请从园区运营视角，用表格加要点总结本周园区球手评分活跃度、热门球手表现以及当前约球房的参与趋势。',
    });
  } else {
    pool.push({
      id: 'open_my_scout',
      category: '我的球探',
      tag: '个人球探',
      label: `生成我（${ctx.currentUser.nickname}）的本周球探报告`,
      prompt: `结合我（${ctx.currentUser.nickname}）本周的评分、热度排名和约球参与记录，帮我生成一份简明有趣的个人球探报告与提分建议。`,
    });
  }

  // 3. Real room recommendation if an active room exists
  if (featuredRoom) {
    pool.push({
      id: `open_room_${featuredRoom.id}`,
      category: '约球推荐',
      tag: '约球推荐',
      label: `「${featuredRoom.title}」阵容怎么样？适合加入吗？`,
      prompt: `帮我分析一下园区约球房「${featuredRoom.title}」目前的阵容配置和空位情况，并说说适合什么球风的球友加入。`,
    });
  } else {
    pool.push({
      id: 'open_room_general',
      category: '约球推荐',
      tag: '约球推荐',
      label: '推荐一场最适合我加入的园区约球局',
      prompt: '看看当前园区正在招人或待开打的约球房，结合我的情况推荐 1 到 2 场最适合我加入的球局并说明理由。',
    });
  }

  // 4. Head-to-head comparison of live Top 2 players
  if (top1 && top2) {
    pool.push({
      id: `open_vs_${top1.id}_${top2.id}`,
      category: '球手对比',
      tag: '球手对比',
      label: `对比 ${top1.nickname} 和 ${top2.nickname} 本周表现谁更强？`,
      prompt: `请结合园区实时评分和热评，用表格对比一下「${top1.nickname}」和「${top2.nickname}」本周的表现特点、优势与谁更接近 MVP。`,
    });
  }

  // 5. Balanced 5v5 draft using real roster
  pool.push({
    id: 'open_draft_5v5',
    category: '战术与约球',
    tag: '均衡分队',
    label: '按活跃球手排一套 5v5 红蓝均衡分队表',
    prompt: '根据当前园区活跃球手的本周评分，用表格设计一套实力均衡的 5v5 红蓝队分队方案，并给出关键对位看点。',
  });

  // 6. Hupu comment helper for Top 1 player
  if (top1) {
    pool.push({
      id: `open_hupu_${top1.id}`,
      category: '虎扑神评',
      tag: '虎扑神评',
      label: `帮我给 ${top1.nickname} 写 3 条虎扑风格神评`,
      prompt: `结合「${top1.nickname}」的近期评分和大家对他的热评，帮我写 3 条不同风格的虎扑风神评（夸夸、调侃、专业球探各一条）。`,
    });
  }

  // 7. Practical half-court tactics
  pool.push({
    id: 'open_tactics_3v3',
    category: '球场战术',
    tag: '战术配合',
    label: '半场 3v3 面对紧逼或联防怎么打？',
    prompt: '园区打半场 3v3 时遇到对手收缩内线或全场紧逼，给我 3 套普通球友也能立刻打出来的实用配合套路。',
  });

  // 8. Post-game recovery table
  pool.push({
    id: 'open_recovery',
    category: '体能防护',
    tag: '热身恢复',
    label: '打完高强度全场后的 10 分钟拉伸清单',
    prompt: '打完高强度全场篮球后，给我一份 10 分钟内可完成的科学拉伸与膝踝保护恢复动作表。',
  });

  return selectRotatedBatch(pool, batchIndex, count);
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
  const {
    lastUserText,
    lastAssistantText,
    presetTag,
    askedPrompts,
    ctx,
    batchIndex = 0,
    count = 3,
  } = params;

  const topic = detectConversationTopic(lastUserText, lastAssistantText, presetTag);
  const rankedByHeat = sortLeaderboard(ctx.players, 'heat');
  const top1 = rankedByHeat[0];
  const top2 = rankedByHeat[1];
  const openRooms = findOpenRooms(ctx.rooms);
  const featuredRoom = openRooms[0] ?? ctx.rooms[0];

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
      },
      {
        id: 'fu_lb_darkhorse',
        category: '追问',
        tag: '黑马挖掘',
        label: '园区里有哪些评分被低估的潜力黑马？',
        prompt: '除了榜单头部几位，结合当前园区评分和热评，帮我挖掘 2 到 3 位容易被低估的实用型球手或潜力黑马。',
      },
      {
        id: 'fu_lb_draft',
        category: '追问',
        tag: '均衡分队',
        label: '用这批球手排一套 5v5 红蓝均衡阵容',
        prompt: '如果把现在榜单上最活跃的球手拉来打一场 5v5，帮我用表格排一套实力最均衡的红蓝分队方案。',
      },
      {
        id: 'fu_lb_hupu',
        category: '追问',
        tag: '虎扑神评',
        label: focusPlayer ? `给 ${focusPlayer.nickname} 写两条虎扑风神评` : '给榜首球手写两条虎扑风神评',
        prompt: focusPlayer
          ? `结合「${focusPlayer.nickname}」的近期评分与热评风格，帮我写 2 条幽默又有梗的虎扑神评。`
          : '结合目前榜首球手的表现，帮我写 2 条幽默又有梗的虎扑神评。',
      },
      {
        id: 'fu_lb_room',
        category: '追问',
        tag: '约球推荐',
        label: '现在有哪些活跃约球房值得加入？',
        prompt: '顺便帮我看看现在园区里哪些约球房还在招人，推荐最值得加入的 1 到 2 场。',
      },
    ],
    player_compare: [
      {
        id: 'fu_cmp_1v1',
        category: '追问',
        tag: '单挑预测',
        label: '如果他们俩打半场单挑，胜负手在哪？',
        prompt: '如果刚才对比的球手打一场半场 1v1 单挑，分析一下各自最稳的得分手段与决胜关键。',
      },
      {
        id: 'fu_cmp_duo',
        category: '追问',
        tag: '双人搭档',
        label: '他俩如果组同一队，该怎么打挡拆配合？',
        prompt: '如果刚才提到的球手分在同一队，设计 2 套最能放大他们特点的球场配合战术。',
      },
      {
        id: 'fu_cmp_teammate',
        category: '追问',
        tag: '阵容拼图',
        label: '园区里谁最适合给他们当第三人拼图？',
        prompt: '结合园区花名册其他球手的特点，如果打 3v3，再配哪位球友当第三人最互补？',
      },
      {
        id: 'fu_cmp_hupu',
        category: '追问',
        tag: '虎扑神评',
        label: '各写一句一针见血的虎扑风格点评',
        prompt: '请用虎扑社区的风格，分别用一句话精准锐评刚才对比的这几位球手。',
      },
    ],
    room_matchup: [
      {
        id: 'fu_room_tactics',
        category: '追问',
        tag: '比赛战术',
        label: '这套阵容上场该怎么分配进攻与防守？',
        prompt: '针对刚才讨论的阵容和约球局，给红蓝两队各提 2 条落地好执行的进攻和防守策略。',
      },
      {
        id: 'fu_room_bench',
        category: '追问',
        tag: '替补补强',
        label: featuredRoom ? `「${featuredRoom.title}」最适合再邀谁补位？` : '园区里最适合邀请哪位球友补位？',
        prompt: featuredRoom
          ? `结合园区花名册球手特点，「${featuredRoom.title}」如果还要补强或找替补，最推荐邀请哪两位球友？`
          : '结合园区花名册球手特点，这场球局如果还要补人或找替补，最推荐邀请哪两位球友？',
      },
      {
        id: 'fu_room_warmup',
        category: '追问',
        tag: '赛前热身',
        label: '开打前 5 分钟怎么快速热身防抽筋？',
        prompt: '这场球开打前，给我一份 5 分钟就能做完的高效动态热身流程，重点激活膝踝和手感。',
      },
      {
        id: 'fu_room_mvp',
        category: '追问',
        tag: '榜单预测',
        label: '这场打完谁最有可能拿高分和热评？',
        prompt: '预测一下刚才聊的这场球局打完后，谁最有机会打出高评分并收获全场最高热度？',
      },
    ],
    personal_scout: [
      {
        id: 'fu_me_train',
        category: '追问',
        tag: '训练计划',
        label: '给我列一张一周 3 次的个人提升训练表',
        prompt: '结合你刚才给我的建议，用表格制定一份一周 3 次、每次 30 分钟的个人投篮与对抗提升计划。',
      },
      {
        id: 'fu_me_partner',
        category: '追问',
        tag: '最佳搭档',
        label: '园区里谁的球风最适合和我搭档？',
        prompt: '根据园区各位球手的特点和热评，推荐 2 到 3 位最适合和我组队打球、最互补的园区搭档。',
      },
      {
        id: 'fu_me_rooms',
        category: '追问',
        tag: '约球推荐',
        label: '现在有哪些约球房适合我直接报名？',
        prompt: '帮我看看现在园区里正在招人的约球房，挑出最适合我风格加入的 1 到 2 场。',
      },
      {
        id: 'fu_me_heat',
        category: '追问',
        tag: '榜单分析',
        label: '我距离园区热度前 3 还差哪些发力点？',
        prompt: '对比当前园区热度前 3 的球手，说说我接下来在球场表现和互动上可以怎么发力冲榜？',
      },
    ],
    tactics_recovery: [
      {
        id: 'fu_tac_table',
        category: '追问',
        tag: '动作清单',
        label: '把刚才的要点整理成速查表格方便保存',
        prompt: '请把刚才的战术或训练动作整理成一张简洁明了的 Markdown 表格（包含步骤、时长/要点和常见误区）。',
      },
      {
        id: 'fu_tac_counter',
        category: '追问',
        tag: '临场应变',
        label: '如果对手识破了这套打法怎么反制？',
        prompt: '如果对手在实战中针对性限制了这套打法，下一回合应该如何快速变招反制？',
      },
      {
        id: 'fu_tac_protect',
        category: '追问',
        tag: '伤病预防',
        label: '野球场最容易崴脚伤膝的动作怎么预防？',
        prompt: '园区野球对抗强度不低，有哪些落地和变向细节能最有效预防崴脚和膝盖劳损？',
      },
      {
        id: 'fu_tac_room',
        category: '追问',
        tag: '实战约球',
        label: '看看今天有哪些约球局可以直接实战练手',
        prompt: '帮我看看园区目前有哪些待开打的约球房，推荐一场适合去实战演练的球局。',
      },
    ],
    hupu_comment: [
      {
        id: 'fu_hp_more',
        category: '追问',
        tag: '换个风格',
        label: '再来 3 条更毒舌搞笑一点的虎扑梗评',
        prompt: '再来 3 条更有虎扑社区味儿、轻松幽默带点善意调侃的神评，字数控制在 30 字以内方便直接发。',
      },
      {
        id: 'fu_hp_short',
        category: '追问',
        tag: '短评金句',
        label: '精简成 15 字以内的爆款短评金句',
        prompt: '把刚才的风格浓缩成 4 条 15 字以内、一眼就能亮起来的虎扑短评金句。',
      },
      {
        id: 'fu_hp_next',
        category: '追问',
        tag: '其他球手',
        label: top2 ? `也给 ${top2.nickname} 写两条专属神评` : '顺便盘点一下本周最火的热评',
        prompt: top2
          ? `顺便结合「${top2.nickname}」的球风和近期评分，也给他写 2 条专属虎扑神评。`
          : '顺便帮我盘点一下本周园区榜单上最精彩的热评亮点。',
      },
    ],
    general: [
      {
        id: 'fu_gen_table',
        category: '追问',
        tag: '表格总结',
        label: '把刚才的结论整理成重点表格',
        prompt: '请把刚才回答里的核心结论整理成一张清晰直观的对比表格，方便我快速查看。',
      },
      {
        id: 'fu_gen_heat',
        category: '追问',
        tag: '园区榜单',
        label: '顺便看看本周园区热度前 5 球手是谁',
        prompt: '结合园区最新数据，用表格盘点一下本周热度前 5 的球手和他们的打法亮点。',
      },
      {
        id: 'fu_gen_room',
        category: '追问',
        tag: '约球推荐',
        label: '现在有哪些约球房还缺人可以加入？',
        prompt: '帮我看看当前园区还在招人的约球房，推荐最适合加入的 1 到 2 场球局。',
      },
      {
        id: 'fu_gen_tactics',
        category: '追问',
        tag: '球场实战',
        label: '推荐一套野球场最实用的半场进攻套路',
        prompt: '给园区野球场推荐 2 套不需要复杂跑位、普通球友一听就能打出来的半场高效得分套路。',
      },
    ],
  };

  const askedSet = new Set(askedPrompts.map(normalizePromptKey));
  const combinedPool = [
    ...topicPools[topic],
    ...buildOpeningSuggestions(ctx, 0, 8),
  ];

  // Deduplicate by id, normalized prompt, and normalized label; exclude already asked
  const seenPrompts = new Set<string>();
  const filtered: AiPromptSuggestion[] = [];
  for (const item of combinedPool) {
    const pKey = normalizePromptKey(item.prompt);
    const lKey = normalizePromptKey(item.label);
    if (askedSet.has(pKey) || askedSet.has(lKey)) continue;
    if (seenPrompts.has(pKey)) continue;
    seenPrompts.add(pKey);
    filtered.push(item);
  }

  return selectRotatedBatch(filtered, batchIndex, count);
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
