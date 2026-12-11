import path from 'node:path';
import { estimateTokenCount, getShanghaiDateParts } from '../src/shared/aiAnalytics';
import type {
  AiCallStatus,
  AiUsageSource,
  BootstrapResponse,
  CommentRecord,
  DailyCommentPromptPack,
  DailyCommentPromptTagMeta,
  DailyCommentPromptsAdminStatus,
  DailyCommentPromptsRunStats,
  DailyCommentTagBucket,
  DailyStyleTitleBuckets,
  PublicPlayer,
} from '../src/shared/types';
import {
  AiBannedPhrasesStore,
  aiBannedPhrasesStore as defaultBannedPhrasesStore,
  containsBannedPhraseInText,
  containsPrivacyViolation,
  containsTeasingBoundaryViolation,
} from './aiBannedPhrases';
import type { AiStore } from './aiStore';
import {
  defaultSuggestionLlmExecutor,
  type SuggestionLlmExecutor,
} from './aiSuggestions';
import { migrateDailyPromptsJsonToSqlite } from './db/legacyMigration';
import { getAppMeta, getMainDbPath, initMainSchema, setAppMeta } from './db/mainSchema';
import {
  checkpointAndClose,
  openSqliteDatabase,
  toPlainRow,
  withImmediateTransaction,
  type SqliteDb,
} from './db/sqlite';

export const DAILY_LLM_INCREMENTAL_MAX = 10;
export const DAILY_LLM_PRAISE_MAX = 4;
export const DAILY_LLM_ROAST_MAX = 4;
export const DAILY_LLM_NEUTRAL_MAX = 2;
export const DAILY_REAL_CORPUS_MIN_LIKES = 1;
export const DAILY_REAL_CORPUS_MAX_DAYS = 14;
export const DAILY_REAL_CORPUS_MAX_PER_BUCKET = 30;
export const DAILY_TAG_MAX_LEN = 20;
export const DAILY_TAG_MIN_LEN = 2;
export const DAILY_REAL_TAG_MIN_LEN = 4;

export const DAILY_COMMENT_PROMPTS_MAX_TOKENS = 1600;
export const DAILY_COMMENT_PROMPTS_TIMEOUT_MS = 45_000;
export const DAILY_TRANSIENT_RETRY_DELAY_MS = 2_000;
export const DAILY_AUTO_RETRY_COOLDOWN_MS = 30 * 60 * 1000;
export const DAILY_MAX_AUTO_ATTEMPTS = 3;
const STORE_VERSION = 5;

const OFF_TOPIC_TAG_PATTERN =
  /(私生活|网络暴力|黑粉狂欢|喷子聚集|花边新闻|锁喉|下课|郭导|郭士强|杜锋|杨鸣|闵鹿蕾|邱彪|王博|刘维伟|许利民|北控|辽篮|辽宁男篮|广东宏远|新疆男篮|北京首钢|广厦|浙江稠州|山西男篮|吉林男篮|青岛男篮|南京同曦|上海久事|艾伦|琼斯|外援|姜伟泽|齐麟|张宁|杜润旺|程帅澎|付豪|范子铭|高诗岩|任骏飞|李晓旭|翟晓川|方硕|韩德君|原帅|阿不都|曾凡博|廖三宁|林葳|刘炜|周鹏|王哲林|周琦|胡明轩|徐杰|张镇麟|吴前|孙铭徽|郭艾伦|赵继伟|胡金秋|赵睿|朱芳雨|孙悦|丁彦雨航|王治郅|巴特尔|杨瀚森|崔永熙|波兰名宿|CBA名宿|CBA外援|范弗里特|库兹马|哈里斯|兰德尔|戈贝尔|普尔|西蒙斯|麦基|贝弗利|卡鲁索|霍勒迪|布伦森|哈利伯顿|福克斯|申京|阿门|文班|亚历山大|狄龙)/;

/**
 * 严格的夸/损桶情感词校验（修复 praise 混入铁王/断电/梦游等串库 bug）。
 */
const ROAST_LEXICAL_PATTERN =
  /(?:铁王|铁匠|打铁|断电|梦游|呼吸权|卧底|寒冰|拉胯|失误多|失误王|黄油手|折返跑|散步|隐身|手感冰|状态冰|空篮不进|三不沾|走步|迷路|隐形|防守黑洞|黑洞|太铁|很铁|太冰|打铁匠|眼神防守|空气墙|带歪节奏|送人头|坑队友|软脚虾|漏勺)/;

const PRAISE_LEXICAL_PATTERN =
  /(?:大腿|真稳|稳如|太准|真准|大心脏|绝杀|无解|核心|带队|全能|神射手|防守大闸|护筐稳|篮板王|抢板稳|传球舒服|视野好|拼劲足|得分王|靠谱|真香|能打|关键先生|命中率高|准星在线|神仙球|真大腿|很稳|稳健|硬解)/;

const CURATED_UNRATED_PROMPTS: readonly string[] = [
  '今天场上哪一球让你印象最深？来写第一条点评',
  '刚打完的局，先聊聊他的手感或防守表现',
  '进攻还是防守更突出？抢个沙发给个定调',
  '今天是稳住节奏还是有点铁？留句实在话',
  '有没有哪个关键回合让你记住了？来说两句',
  '三分、突破、篮板，今天哪项最亮眼？',
  '还没人开评，快来给这场表现打个样',
  '和他同队或对位体验如何？说说真实感受',
  '体能、拼劲、配合度，挑一个点聊聊',
  '今天状态在线吗？留一条简短点评',
  '这周打下来感觉进步在哪？写一句实在的',
  '攻防两端哪个瞬间最难忘？来开第一评',
];

export const SYSTEM_DAILY_PROMPTS_USER: PublicPlayer = {
  id: 'system_daily_prompts',
  account: 'SYS_DAILY',
  nickname: '每日词库任务',
  jerseyNumber: '00',
  role: 'super_admin',
  hiddenFromRoster: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

interface DailyCommentPromptsDiskState {
  version: number;
  generatedDateKey: string | null;
  generatedAt: string | null;
  lastAttemptDateKey: string | null;
  lastAttemptAt: string | null;
  autoAttemptsDateKey: string | null;
  autoAttemptsCount: number;
  lastStatus: 'idle' | 'completed' | 'error';
  lastError: string | null;
  model: string | null;
  webSearchUsed: boolean;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    usageSource: AiUsageSource;
  } | null;
  stats: DailyCommentPromptsRunStats | null;
  praise: string[];
  roast: string[];
  neutral: string[];
  unratedPrompts: string[];
  styleTitles: DailyStyleTitleBuckets;
  tagSentences: Record<string, string>;
  tagMeta: DailyCommentPromptTagMeta[];
}

export interface StructuredAiDailyTagItem {
  bucket: DailyCommentTagBucket;
  tag: string;
  sentence: string;
}

export interface ParsedAiDailyIncrementalOutput {
  items: StructuredAiDailyTagItem[];
  styleTitles: DailyStyleTitleBuckets;
  droppedCount: number;
}

function createEmptyStyleTitles(): DailyStyleTitleBuckets {
  return { elite: [], roast: [], hype: [] };
}

function createEmptyDiskState(): DailyCommentPromptsDiskState {
  return {
    version: STORE_VERSION,
    generatedDateKey: null,
    generatedAt: null,
    lastAttemptDateKey: null,
    lastAttemptAt: null,
    autoAttemptsDateKey: null,
    autoAttemptsCount: 0,
    lastStatus: 'idle',
    lastError: null,
    model: null,
    webSearchUsed: false,
    tokenUsage: null,
    stats: null,
    praise: [],
    roast: [],
    neutral: [],
    unratedPrompts: [],
    styleTitles: createEmptyStyleTitles(),
    tagSentences: {},
    tagMeta: [],
  };
}

function cleanItemText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/^\s*(?:[-*•·]|\d+[.、)）])\s*/, '')
    .replace(/^["'“”‘’「」『』#]+|["'“”‘’「」『』]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTagForDedup(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

/**
 * 标准 Levenshtein 编辑距离（用于 R2.2 热词去重）。
 */
export function computeLevenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

export function isNearDuplicateTag(candidate: string, existingNormalizedList: readonly string[]): boolean {
  const norm = normalizeTagForDedup(candidate);
  if (!norm) return true;
  for (const existing of existingNormalizedList) {
    if (!existing) continue;
    if (norm === existing) return true;
    const maxLen = Math.max(norm.length, existing.length);
    const minLen = Math.min(norm.length, existing.length);
    if (minLen >= 4 && (norm.includes(existing) || existing.includes(norm))) {
      return true;
    }
    const dist = computeLevenshteinDistance(norm, existing);
    if (maxLen <= 5 && dist <= 1) return true;
    if (maxLen > 5 && (dist <= 2 || 1 - dist / maxLen >= 0.72)) return true;
  }
  return false;
}

/**
 * 情感桶一致性硬校验（R2.1 / R2.2）：防止损人词混入 praise 或夸奖词混入 roast。
 */
export function validateTagBucketConsistency(text: string, bucket: DailyCommentTagBucket): boolean {
  const clean = cleanItemText(text);
  if (!clean) return false;
  const hasRoast = ROAST_LEXICAL_PATTERN.test(clean);
  const hasPraise = PRAISE_LEXICAL_PATTERN.test(clean);
  if (bucket === 'praise' && hasRoast) return false;
  if (bucket === 'roast' && hasPraise && !hasRoast) return false;
  return true;
}

export function classifyRealCommentBucket(comment: Pick<CommentRecord, 'content' | 'authorStars'>): DailyCommentTagBucket | null {
  const text = cleanItemText(comment.content);
  if (!text) return null;
  const hasRoast = ROAST_LEXICAL_PATTERN.test(text);
  const hasPraise = PRAISE_LEXICAL_PATTERN.test(text);

  if (typeof comment.authorStars === 'number' && Number.isFinite(comment.authorStars)) {
    if (comment.authorStars >= 4) {
      // High stars but clearly roasting -> reject rather than pollute praise
      return hasRoast ? null : 'praise';
    }
    if (comment.authorStars <= 2) {
      // Low stars but purely praising -> reject rather than pollute roast
      return hasPraise && !hasRoast ? null : 'roast';
    }
  }

  if (hasRoast && !hasPraise) return 'roast';
  if (hasPraise && !hasRoast) return 'praise';
  if (hasRoast && hasPraise) return null;
  return 'neutral';
}

function isCleanTagText(
  text: string,
  bannedPhrases: readonly string[],
  minLen: number,
  maxLen: number,
): boolean {
  if (text.length < minLen || text.length > maxLen) return false;
  if (containsPrivacyViolation(text)) return false;
  if (containsTeasingBoundaryViolation(text)) return false;
  if (OFF_TOPIC_TAG_PATTERN.test(text)) return false;
  if (containsBannedPhraseInText(text, bannedPhrases)) return false;
  return true;
}

/**
 * R2.1：从近期真实评论中挖掘高赞短评作为词库主体。
 */
export function mineRealCorpusTags(params: {
  comments: readonly CommentRecord[];
  bannedPhrases: readonly string[];
  minLikes?: number;
  maxPerBucket?: number;
}): {
  items: DailyCommentPromptTagMeta[];
  droppedCount: number;
} {
  const minLikes = params.minLikes ?? DAILY_REAL_CORPUS_MIN_LIKES;
  const maxPerBucket = params.maxPerBucket ?? DAILY_REAL_CORPUS_MAX_PER_BUCKET;

  // Sort by likes desc, then newest first
  const sorted = [...params.comments].sort(
    (a, b) =>
      (b.likedBy?.length ?? 0) - (a.likedBy?.length ?? 0) ||
      String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')),
  );

  const items: DailyCommentPromptTagMeta[] = [];
  const acceptedNorms: string[] = [];
  const bucketCounts: Record<DailyCommentTagBucket, number> = {
    praise: 0,
    roast: 0,
    neutral: 0,
  };
  let droppedCount = 0;

  for (const comment of sorted) {
    const likes = comment.likedBy?.length ?? 0;
    if (likes < minLikes) continue;

    const text = cleanItemText(comment.content);
    if (!isCleanTagText(text, params.bannedPhrases, DAILY_REAL_TAG_MIN_LEN, DAILY_TAG_MAX_LEN)) {
      droppedCount += 1;
      continue;
    }

    const bucket = classifyRealCommentBucket(comment);
    if (!bucket || !validateTagBucketConsistency(text, bucket)) {
      droppedCount += 1;
      continue;
    }

    if (bucketCounts[bucket] >= maxPerBucket) continue;

    if (isNearDuplicateTag(text, acceptedNorms)) {
      droppedCount += 1;
      continue;
    }

    acceptedNorms.push(normalizeTagForDedup(text));
    bucketCounts[bucket] += 1;
    items.push({
      tag: text,
      bucket,
      source: 'real',
      hits: 0,
      createdAt: comment.createdAt,
    });
  }

  return { items, droppedCount };
}

function stripThinkAndFence(raw: string): string {
  return String(raw ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?\s*/gi, '')
    .replace(/```/g, '')
    .trim();
}

function normalizeBucket(raw: unknown): DailyCommentTagBucket | null {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'praise' || s === '夸' || s === '夸夸') return 'praise';
  if (s === 'roast' || s === '损' || s === '吐槽' || s === '锐评') return 'roast';
  if (s === 'neutral' || s === '中性' || s === '观望') return 'neutral';
  return null;
}

/**
 * R2.2：解析结构化增量 AI 输出（仅接受 { bucket, tag, sentence } 对象，绝不接受交替平铺数组）。
 */
export function parseStructuredDailyAiOutput(
  raw: string,
  options: {
    bannedPhrases: readonly string[];
    existingNormalizedTags?: readonly string[];
  },
): ParsedAiDailyIncrementalOutput {
  const cleaned = stripThinkAndFence(raw);
  const empty: ParsedAiDailyIncrementalOutput = {
    items: [],
    styleTitles: createEmptyStyleTitles(),
    droppedCount: 0,
  };
  if (!cleaned) return empty;

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return empty;
      }
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return empty;
  }

  const root = parsed as Record<string, unknown>;
  const rawItems = Array.isArray(root.items) ? root.items : [];
  const acceptedNorms = [...(options.existingNormalizedTags ?? [])];
  const acceptedItems: StructuredAiDailyTagItem[] = [];
  const bucketCounts: Record<DailyCommentTagBucket, number> = {
    praise: 0,
    roast: 0,
    neutral: 0,
  };
  const bucketCaps: Record<DailyCommentTagBucket, number> = {
    praise: DAILY_LLM_PRAISE_MAX,
    roast: DAILY_LLM_ROAST_MAX,
    neutral: DAILY_LLM_NEUTRAL_MAX,
  };
  let droppedCount = 0;

  for (const entry of rawItems) {
    if (acceptedItems.length >= DAILY_LLM_INCREMENTAL_MAX) break;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      droppedCount += 1;
      continue;
    }
    const rec = entry as Record<string, unknown>;
    const bucket = normalizeBucket(rec.bucket ?? rec.b ?? rec.type);
    const tag = cleanItemText(rec.tag ?? rec.t);
    const sentence = cleanItemText(rec.sentence ?? rec.s);

    if (!bucket) {
      droppedCount += 1;
      continue;
    }
    if (bucketCounts[bucket] >= bucketCaps[bucket]) continue;

    if (!isCleanTagText(tag, options.bannedPhrases, DAILY_TAG_MIN_LEN, 14)) {
      droppedCount += 1;
      continue;
    }
    if (
      sentence &&
      (!isCleanTagText(sentence, options.bannedPhrases, 6, 36) || sentence === tag)
    ) {
      droppedCount += 1;
      continue;
    }
    if (!validateTagBucketConsistency(tag, bucket)) {
      droppedCount += 1;
      continue;
    }
    if (sentence && !validateTagBucketConsistency(sentence, bucket)) {
      droppedCount += 1;
      continue;
    }
    if (isNearDuplicateTag(tag, acceptedNorms)) {
      droppedCount += 1;
      continue;
    }

    acceptedNorms.push(normalizeTagForDedup(tag));
    bucketCounts[bucket] += 1;
    acceptedItems.push({ bucket, tag, sentence });
  }

  // Parse optional styleTitles (strictly filtered, zero splicing)
  const styleTitles = createEmptyStyleTitles();
  const rawTitles =
    root.styleTitles && typeof root.styleTitles === 'object'
      ? (root.styleTitles as Record<string, unknown>)
      : null;
  if (rawTitles) {
    const titleSeen: string[] = [];
    const fillTitleBucket = (rawArr: unknown, target: string[], cap: number) => {
      if (!Array.isArray(rawArr)) return;
      for (const item of rawArr) {
        if (target.length >= cap) break;
        const t = cleanItemText(item);
        if (!isCleanTagText(t, options.bannedPhrases, 2, 6)) continue;
        if (isNearDuplicateTag(t, titleSeen)) continue;
        titleSeen.push(normalizeTagForDedup(t));
        target.push(t);
      }
    };
    fillTitleBucket(rawTitles.elite, styleTitles.elite, 12);
    fillTitleBucket(rawTitles.roast, styleTitles.roast, 8);
    fillTitleBucket(rawTitles.hype, styleTitles.hype, 6);
  }

  return {
    items: acceptedItems,
    styleTitles,
    droppedCount,
  };
}

export function getCuratedDailyUnratedPrompts(dateKey: string): string[] {
  let seed = 0;
  for (let i = 0; i < dateKey.length; i += 1) {
    seed = (seed * 31 + dateKey.charCodeAt(i)) >>> 0;
  }
  const offset = seed % CURATED_UNRATED_PROMPTS.length;
  return [
    ...CURATED_UNRATED_PROMPTS.slice(offset),
    ...CURATED_UNRATED_PROMPTS.slice(0, offset),
  ];
}

export function buildDailyIncrementalPrompt(params: {
  todayDateKey: string;
  bootstrap: BootstrapResponse | null;
  realCorpusSample: readonly DailyCommentPromptTagMeta[];
  bannedPhrases: readonly string[];
}): { systemPrompt: string; userPrompt: string } {
  const { todayDateKey, bootstrap, realCorpusSample, bannedPhrases } = params;

  const bannedLine =
    bannedPhrases.length > 0
      ? `绝对禁用词（出现任意一个该条直接作废）：${bannedPhrases.join('、')}`
      : '';

  const systemPrompt = [
    '你是园区业余篮球评分社区的热词编辑，负责每天少量补充贴合本周球场氛围的新鲜快捷热词。',
    '核心规则：',
    `1. 严格输出纯 JSON：{"items":[{"bucket":"praise"|"roast"|"neutral","tag":"2-10字短标签","sentence":"8-24字自然球友口语整句"},...],"styleTitles":{"elite":["2-5字称号"],"roast":["2-5字调侃称号"],"hype":["2-5字热议称号"]}}。`,
    `2. items 总数控制在 8~${DAILY_LLM_INCREMENTAL_MAX} 条（最多 ${DAILY_LLM_PRAISE_MAX} 条 praise、${DAILY_LLM_ROAST_MAX} 条 roast、${DAILY_LLM_NEUTRAL_MAX} 条 neutral），宁缺毋滥。`,
    '3. 严格区分情感：praise 只能是夸奖/肯定表现，绝不能混入打铁/断电/梦游/失误等损人词；roast 只能温和调侃球场表现（如打铁/慢热/黄油手），严禁涉及外貌/身材/工作/家庭/隐私或人格贬损。',
    '4. 严禁模板拼接（不要造"X教科书示范"、"X拉满"、"X让队友打得特轻松"这类套话），要像熟人打完野球随口说的真话。',
    bannedLine,
    '5. 不要输出 markdown 代码块、不要解释、不要 <think> 标签。',
  ]
    .filter(Boolean)
    .join('\n');

  const recentHotComments: string[] = [];
  if (bootstrap?.commentsByPlayer) {
    const flat: CommentRecord[] = [];
    for (const list of Object.values(bootstrap.commentsByPlayer)) {
      if (Array.isArray(list)) flat.push(...list);
    }
    flat
      .sort((a, b) => (b.likedBy?.length ?? 0) - (a.likedBy?.length ?? 0))
      .slice(0, 8)
      .forEach((c) => {
        const t = cleanItemText(c.content);
        if (t && !containsPrivacyViolation(t)) {
          recentHotComments.push(t.slice(0, 32));
        }
      });
  }

  const existingRealTags = realCorpusSample
    .slice(0, 18)
    .map((m) => m.tag)
    .join('、');

  const userPrompt = [
    `日期：${todayDateKey}。`,
    recentHotComments.length > 0
      ? `本周园区球友近期热门话题参考：${recentHotComments.join(' / ')}。`
      : '本周园区正常约球与评分进行中。',
    existingRealTags
      ? `以下词条已从真实评论中收录，请避开同义重复：${existingRealTags}。`
      : '',
    `请补充 8~${DAILY_LLM_INCREMENTAL_MAX} 条全新、口语化、贴合野球场实战的新词（每条含 bucket、tag、sentence），并附带少量球风称号 styleTitles。`,
  ]
    .filter(Boolean)
    .join('\n');

  return { systemPrompt, userPrompt };
}

function isTransientRefreshError(err: unknown): boolean {
  const status =
    err && typeof err === 'object' && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : Number.NaN;
  if (
    Number.isFinite(status) &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  ) {
    return false;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (/invalid_api_key|authentication|unauthorized|forbidden|permission/i.test(msg)) {
    return false;
  }
  return true;
}

export class DailyCommentPromptService {
  private readonly aiStore: AiStore;
  private readonly bannedPhrasesStore: AiBannedPhrasesStore;
  private readonly executor: SuggestionLlmExecutor;
  private readonly nowFn: () => number;
  private readonly retryDelayMs: number;
  private readonly dataDir: string;
  private readonly getRecentCommentsFn?: () => CommentRecord[];
  private readonly minRealLikes: number;
  private readonly db: SqliteDb;
  private state: DailyCommentPromptsDiskState;
  private inFlightPromise: Promise<DailyCommentPromptsAdminStatus> | null = null;
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: {
    aiStore: AiStore;
    bannedPhrasesStore?: AiBannedPhrasesStore;
    executor?: SuggestionLlmExecutor;
    nowFn?: () => number;
    retryDelayMs?: number;
    dataDir?: string;
    getRecentComments?: () => CommentRecord[];
    minRealLikes?: number;
  }) {
    this.aiStore = options.aiStore;
    this.bannedPhrasesStore = options.bannedPhrasesStore ?? defaultBannedPhrasesStore;
    this.executor = options.executor ?? defaultSuggestionLlmExecutor;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? DAILY_TRANSIENT_RETRY_DELAY_MS);
    this.dataDir = options.dataDir ? path.resolve(options.dataDir) : this.aiStore.getDataDir();
    this.getRecentCommentsFn = options.getRecentComments;
    this.minRealLikes = options.minRealLikes ?? DAILY_REAL_CORPUS_MIN_LIKES;
    this.db = openSqliteDatabase(getMainDbPath(this.dataDir));
    initMainSchema(this.db);
    try {
      migrateDailyPromptsJsonToSqlite(this.db, this.dataDir);
    } catch (err) {
      console.error('Failed to migrate legacy ai-comment-prompts.json:', err);
    }
    if (getAppMeta(this.db, 'migrated_daily_prompts_json') !== '1') {
      withImmediateTransaction(this.db, () => {
        setAppMeta(this.db, 'migrated_daily_prompts_json', '1');
      });
    }
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): DailyCommentPromptsDiskState {
    try {
      const row = toPlainRow<{ state_json?: string }>(
        this.db.prepare('SELECT state_json FROM daily_comment_prompts WHERE id = 1').get(),
      );
      if (row?.state_json) {
        const parsed = JSON.parse(row.state_json) as Partial<DailyCommentPromptsDiskState>;
        const banned = this.bannedPhrasesStore.list();
        const acceptedNorms: string[] = [];

        const cleanBucket = (arr: unknown, bucket: DailyCommentTagBucket): string[] => {
          if (!Array.isArray(arr)) return [];
          const out: string[] = [];
          for (const rawItem of arr) {
            const t = cleanItemText(rawItem);
            if (!isCleanTagText(t, banned, DAILY_TAG_MIN_LEN, DAILY_TAG_MAX_LEN)) continue;
            if (!validateTagBucketConsistency(t, bucket)) continue;
            if (isNearDuplicateTag(t, acceptedNorms)) continue;
            acceptedNorms.push(normalizeTagForDedup(t));
            out.push(t);
          }
          return out;
        };

        const praise = cleanBucket(parsed.praise, 'praise');
        const roast = cleanBucket(parsed.roast, 'roast');
        const neutral = cleanBucket(parsed.neutral, 'neutral');

        const persistedDateKey =
          typeof parsed.generatedDateKey === 'string'
            ? parsed.generatedDateKey
            : getShanghaiDateParts(this.nowFn()).dateKey;
        const unratedPrompts = getCuratedDailyUnratedPrompts(persistedDateKey);

        const rawStyleTitles =
          parsed.styleTitles && typeof parsed.styleTitles === 'object'
            ? parsed.styleTitles
            : createEmptyStyleTitles();
        const titleNorms: string[] = [];
        const cleanTitles = (arr: unknown, cap: number): string[] => {
          if (!Array.isArray(arr)) return [];
          const out: string[] = [];
          for (const rawItem of arr) {
            if (out.length >= cap) break;
            const t = cleanItemText(rawItem);
            if (!isCleanTagText(t, banned, 2, 6)) continue;
            if (isNearDuplicateTag(t, titleNorms)) continue;
            titleNorms.push(normalizeTagForDedup(t));
            out.push(t);
          }
          return out;
        };

        const tagSentences: Record<string, string> = {};
        const validTags = new Set<string>([...praise, ...roast, ...neutral]);
        if (parsed.tagSentences && typeof parsed.tagSentences === 'object') {
          for (const [kRaw, vRaw] of Object.entries(parsed.tagSentences)) {
            const k = cleanItemText(kRaw);
            const v = cleanItemText(vRaw);
            if (validTags.has(k) && v && v !== k && isCleanTagText(v, banned, 6, 48)) {
              tagSentences[k] = v;
            }
          }
        }

        // Rebuild / sanitize tagMeta
        const metaMap = new Map<string, DailyCommentPromptTagMeta>();
        if (Array.isArray(parsed.tagMeta)) {
          for (const m of parsed.tagMeta) {
            if (!m || typeof m !== 'object') continue;
            const t = cleanItemText(m.tag);
            const b = normalizeBucket(m.bucket);
            if (!t || !b || !validTags.has(t)) continue;
            metaMap.set(`${b}:${t}`, {
              tag: t,
              bucket: b,
              source: m.source === 'real' ? 'real' : 'ai',
              ...(tagSentences[t] ? { sentence: tagSentences[t] } : {}),
              hits: typeof m.hits === 'number' && Number.isFinite(m.hits) ? Math.max(0, Math.trunc(m.hits)) : 0,
              ...(typeof m.createdAt === 'string' ? { createdAt: m.createdAt } : {}),
            });
          }
        }
        const ensureMeta = (list: string[], bucket: DailyCommentTagBucket) => {
          for (const tag of list) {
            const key = `${bucket}:${tag}`;
            if (!metaMap.has(key)) {
              metaMap.set(key, {
                tag,
                bucket,
                source: 'ai',
                ...(tagSentences[tag] ? { sentence: tagSentences[tag] } : {}),
                hits: 0,
              });
            }
          }
        };
        ensureMeta(praise, 'praise');
        ensureMeta(roast, 'roast');
        ensureMeta(neutral, 'neutral');

        const lastStatus =
          parsed.lastStatus === 'completed' || parsed.lastStatus === 'error'
            ? parsed.lastStatus
            : 'idle';
        const persistedVersion =
          typeof parsed.version === 'number' && Number.isFinite(parsed.version)
            ? parsed.version
            : 1;

        return {
          version: persistedVersion,
          generatedDateKey:
            typeof parsed.generatedDateKey === 'string' ? parsed.generatedDateKey : null,
          generatedAt: typeof parsed.generatedAt === 'string' ? parsed.generatedAt : null,
          lastAttemptDateKey:
            typeof parsed.lastAttemptDateKey === 'string' ? parsed.lastAttemptDateKey : null,
          lastAttemptAt: typeof parsed.lastAttemptAt === 'string' ? parsed.lastAttemptAt : null,
          autoAttemptsDateKey:
            typeof parsed.autoAttemptsDateKey === 'string'
              ? parsed.autoAttemptsDateKey
              : typeof parsed.lastAttemptDateKey === 'string'
                ? parsed.lastAttemptDateKey
                : null,
          autoAttemptsCount:
            typeof parsed.autoAttemptsCount === 'number' && Number.isFinite(parsed.autoAttemptsCount)
              ? Math.max(0, Math.trunc(parsed.autoAttemptsCount))
              : 0,
          lastStatus,
          lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
          model: typeof parsed.model === 'string' ? parsed.model : null,
          webSearchUsed: false,
          tokenUsage:
            parsed.tokenUsage &&
            typeof parsed.tokenUsage.promptTokens === 'number' &&
            typeof parsed.tokenUsage.completionTokens === 'number' &&
            typeof parsed.tokenUsage.totalTokens === 'number'
              ? {
                  promptTokens: Math.max(0, Math.trunc(parsed.tokenUsage.promptTokens)),
                  completionTokens: Math.max(0, Math.trunc(parsed.tokenUsage.completionTokens)),
                  totalTokens: Math.max(0, Math.trunc(parsed.tokenUsage.totalTokens)),
                  usageSource:
                    parsed.tokenUsage.usageSource === 'exact' ? 'exact' : 'estimated',
                }
              : null,
          stats:
            parsed.stats && typeof parsed.stats === 'object'
              ? {
                  realMinedCount: Math.max(0, Math.trunc(Number(parsed.stats.realMinedCount) || 0)),
                  aiAddedCount: Math.max(0, Math.trunc(Number(parsed.stats.aiAddedCount) || 0)),
                  droppedCount: Math.max(0, Math.trunc(Number(parsed.stats.droppedCount) || 0)),
                  realRatio: Number.isFinite(Number(parsed.stats.realRatio))
                    ? Math.max(0, Math.min(1, Number(parsed.stats.realRatio)))
                    : 0,
                }
              : null,
          praise,
          roast,
          neutral,
          unratedPrompts,
          styleTitles: {
            elite: cleanTitles(rawStyleTitles.elite, 20),
            roast: cleanTitles(rawStyleTitles.roast, 12),
            hype: cleanTitles(rawStyleTitles.hype, 10),
          },
          tagSentences,
          tagMeta: [...metaMap.values()],
        };
      }
    } catch (err) {
      console.error('Failed to load daily comment prompts store, using clean fallback:', err);
    }
    return createEmptyDiskState();
  }

  private saveToDisk(): void {
    const updatedAt =
      this.state.generatedAt ?? this.state.lastAttemptAt ?? new Date(this.nowFn()).toISOString();
    withImmediateTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO daily_comment_prompts (id, state_json, updated_at)
           VALUES (1, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             state_json = excluded.state_json,
             updated_at = excluded.updated_at`,
        )
        .run(JSON.stringify(this.state), updatedAt);
    });
  }

  public close(): void {
    this.stopScheduler();
    checkpointAndClose(this.db);
  }

  private hasValidPersistedPack(): boolean {
    return this.state.praise.length + this.state.roast.length + this.state.neutral.length > 0;
  }

  public getPublicPack(nowMs: number = this.nowFn()): DailyCommentPromptPack {
    const todayDateKey = getShanghaiDateParts(nowMs).dateKey;
    if (!this.aiStore.isDailyCommentPromptsEnabled() || !this.hasValidPersistedPack()) {
      return {
        dateKey: todayDateKey,
        praise: [],
        roast: [],
        neutral: [],
        unratedPrompts: getCuratedDailyUnratedPrompts(todayDateKey),
        styleTitles: createEmptyStyleTitles(),
        tagMeta: [],
        webSearchUsed: false,
        generatedAt: null,
        source: 'fallback',
      };
    }

    const packDateKey = this.state.generatedDateKey ?? todayDateKey;
    return {
      dateKey: packDateKey,
      praise: [...this.state.praise],
      roast: [...this.state.roast],
      neutral: [...this.state.neutral],
      unratedPrompts: getCuratedDailyUnratedPrompts(packDateKey),
      styleTitles: {
        elite: [...this.state.styleTitles.elite],
        roast: [...this.state.styleTitles.roast],
        hype: [...this.state.styleTitles.hype],
      },
      ...(Object.keys(this.state.tagSentences).length > 0
        ? { tagSentences: { ...this.state.tagSentences } }
        : {}),
      tagMeta: this.state.tagMeta.map((m) => ({ ...m })),
      webSearchUsed: false,
      generatedAt: this.state.generatedAt,
      source: 'ai',
    };
  }

  public getAdminStatus(nowMs: number = this.nowFn()): DailyCommentPromptsAdminStatus {
    const todayDateKey = getShanghaiDateParts(nowMs).dateKey;
    return {
      enabled: this.aiStore.isDailyCommentPromptsEnabled(),
      configured: this.aiStore.isConfigured(),
      todayDateKey,
      generatedDateKey: this.state.generatedDateKey,
      lastAttemptDateKey: this.state.lastAttemptDateKey,
      lastAttemptAt: this.state.lastAttemptAt,
      lastStatus: this.state.lastStatus,
      lastError: this.state.lastError,
      inFlight: this.inFlightPromise !== null,
      model: this.state.model,
      webSearchUsed: false,
      tokenUsage: this.state.tokenUsage ? { ...this.state.tokenUsage } : null,
      stats: this.state.stats ? { ...this.state.stats } : null,
      pack: this.getPublicPack(nowMs),
    };
  }

  /**
   * R2.4：管理员一键下架单条热词。
   */
  public removeTag(
    bucket: DailyCommentTagBucket,
    rawTag: string,
  ): { ok: true; status: DailyCommentPromptsAdminStatus } | { ok: false; error: string } {
    const tag = cleanItemText(rawTag);
    if (!tag) {
      return { ok: false, error: '请指定要下架的词条' };
    }
    const targetList = this.state[bucket];
    if (!Array.isArray(targetList)) {
      return { ok: false, error: '无效的词库分类' };
    }
    const before = targetList.length;
    this.state[bucket] = targetList.filter((t) => t !== tag);
    if (this.state[bucket].length === before) {
      return { ok: false, error: '未在当前词库中找到该词条' };
    }
    delete this.state.tagSentences[tag];
    this.state.tagMeta = this.state.tagMeta.filter(
      (m) => !(m.bucket === bucket && m.tag === tag),
    );
    this.saveToDisk();
    return { ok: true, status: this.getAdminStatus(this.nowFn()) };
  }

  /**
   * R2.4：记录单条热词命中次数。
   */
  public recordTagHit(rawTag: string): boolean {
    const tag = cleanItemText(rawTag);
    if (!tag) return false;
    const found = this.state.tagMeta.find((m) => m.tag === tag);
    if (!found) return false;
    found.hits += 1;
    this.saveToDisk();
    return true;
  }

  public async checkAndRefreshIfDue(
    getBootstrap?: () => BootstrapResponse | null,
  ): Promise<{ triggered: boolean; status: DailyCommentPromptsAdminStatus }> {
    const nowMs = this.nowFn();
    const todayDateKey = getShanghaiDateParts(nowMs).dateKey;

    if (!this.aiStore.isDailyCommentPromptsEnabled()) {
      return { triggered: false, status: this.getAdminStatus(nowMs) };
    }
    if (!this.aiStore.getRuntimeCredentials()) {
      return { triggered: false, status: this.getAdminStatus(nowMs) };
    }
    if (this.inFlightPromise) {
      const status = await this.inFlightPromise;
      return { triggered: false, status };
    }
    if (this.state.lastAttemptDateKey === todayDateKey) {
      const needsVersionBackfill = this.state.version < STORE_VERSION;
      const attemptsToday =
        this.state.autoAttemptsDateKey === todayDateKey ? this.state.autoAttemptsCount : 1;
      const lastAttemptMs = this.state.lastAttemptAt ? Date.parse(this.state.lastAttemptAt) : Number.NaN;
      const cooldownElapsed =
        !Number.isFinite(lastAttemptMs) || nowMs - lastAttemptMs >= DAILY_AUTO_RETRY_COOLDOWN_MS;
      const canAutoRetryAfterError =
        this.state.generatedDateKey !== todayDateKey &&
        this.state.lastStatus === 'error' &&
        cooldownElapsed &&
        attemptsToday < DAILY_MAX_AUTO_ATTEMPTS;

      if (!needsVersionBackfill && !canAutoRetryAfterError) {
        return { triggered: false, status: this.getAdminStatus(nowMs) };
      }
    }

    const status = await this.executeRefresh({
      bootstrap: getBootstrap ? getBootstrap() : null,
      manual: false,
    });
    return { triggered: true, status };
  }

  public async forceRefreshNow(
    getBootstrap?: () => BootstrapResponse | null,
  ): Promise<
    | { ok: true; status: DailyCommentPromptsAdminStatus }
    | { ok: false; statusCode: number; error: string }
  > {
    if (!this.aiStore.getRuntimeCredentials()) {
      return {
        ok: false,
        statusCode: 400,
        error: '请先配置并保存 AI 模型 API Key 后再手动刷新每日词库',
      };
    }
    if (this.inFlightPromise) {
      const status = await this.inFlightPromise;
      return { ok: true, status };
    }
    const status = await this.executeRefresh({
      bootstrap: getBootstrap ? getBootstrap() : null,
      manual: true,
    });
    return { ok: true, status };
  }

  public startForceRefreshNow(
    getBootstrap?: () => BootstrapResponse | null,
  ):
    | { ok: true; status: DailyCommentPromptsAdminStatus }
    | { ok: false; statusCode: number; error: string } {
    if (!this.aiStore.getRuntimeCredentials()) {
      return {
        ok: false,
        statusCode: 400,
        error: '请先配置并保存 AI 模型 API Key 后再手动刷新每日词库',
      };
    }
    if (!this.inFlightPromise) {
      void this.executeRefresh({
        bootstrap: getBootstrap ? getBootstrap() : null,
        manual: true,
      }).catch((err) => {
        console.error('Background daily comment prompts refresh error:', err);
      });
    }
    return { ok: true, status: this.getAdminStatus(this.nowFn()) };
  }

  private collectCommentsForMining(bootstrap: BootstrapResponse | null): CommentRecord[] {
    const seen = new Set<string>();
    const out: CommentRecord[] = [];
    const pushList = (list: readonly CommentRecord[] | undefined) => {
      if (!list) return;
      for (const c of list) {
        if (!c || !c.id || seen.has(c.id)) continue;
        seen.add(c.id);
        out.push(c);
      }
    };

    if (this.getRecentCommentsFn) {
      try {
        pushList(this.getRecentCommentsFn());
      } catch {
        // Ignore provider error and fall back to bootstrap comments
      }
    }
    if (bootstrap?.commentsByPlayer) {
      for (const list of Object.values(bootstrap.commentsByPlayer)) {
        pushList(list);
      }
    }
    return out;
  }

  private executeRefresh(params: {
    bootstrap: BootstrapResponse | null;
    manual: boolean;
  }): Promise<DailyCommentPromptsAdminStatus> {
    const run = async (): Promise<DailyCommentPromptsAdminStatus> => {
      const creds = this.aiStore.getRuntimeCredentials();
      const startedAtMs = this.nowFn();
      const todayDateKey = getShanghaiDateParts(startedAtMs).dateKey;

      if (!creds) {
        return this.getAdminStatus(startedAtMs);
      }

      this.state.lastAttemptDateKey = todayDateKey;
      this.state.lastAttemptAt = new Date(startedAtMs).toISOString();
      if (!params.manual) {
        if (this.state.autoAttemptsDateKey === todayDateKey) {
          this.state.autoAttemptsCount += 1;
        } else {
          this.state.autoAttemptsDateKey = todayDateKey;
          this.state.autoAttemptsCount = 1;
        }
      }
      this.saveToDisk();

      const bannedPhrases = this.bannedPhrasesStore.list();
      const allComments = this.collectCommentsForMining(params.bootstrap);

      // R2.1: Mine real high-like park comments first (subject to banned/privacy/sentiment checks)
      const mined = mineRealCorpusTags({
        comments: allComments,
        bannedPhrases,
        minLikes: this.minRealLikes,
        maxPerBucket: DAILY_REAL_CORPUS_MAX_PER_BUCKET,
      });

      const realNorms = mined.items.map((m) => normalizeTagForDedup(m.tag));
      const { systemPrompt, userPrompt } = buildDailyIncrementalPrompt({
        todayDateKey,
        bootstrap: params.bootstrap,
        realCorpusSample: mined.items,
        bannedPhrases,
      });
      const estPromptTokens = estimateTokenCount(`${systemPrompt}\n${userPrompt}`);

      let callStatus: AiCallStatus = 'completed';
      let callError: string | undefined;
      let rawContent = '';
      let exactPrompt: number | null = null;
      let exactCompletion: number | null = null;
      let exactTotal: number | null = null;

      try {
        const invokeExecutor = () =>
          this.executor({
            creds,
            systemPrompt,
            userPrompt,
            maxTokens: DAILY_COMMENT_PROMPTS_MAX_TOKENS,
            timeoutMs: DAILY_COMMENT_PROMPTS_TIMEOUT_MS,
            jsonMode: true,
          });

        let res;
        try {
          res = await invokeExecutor();
        } catch (firstErr) {
          if (!isTransientRefreshError(firstErr)) {
            throw firstErr;
          }
          if (this.retryDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
          }
          res = await invokeExecutor();
        }

        rawContent = res.content ?? '';
        exactPrompt = typeof res.promptTokens === 'number' ? res.promptTokens : null;
        exactCompletion = typeof res.completionTokens === 'number' ? res.completionTokens : null;
        exactTotal = typeof res.totalTokens === 'number' ? res.totalTokens : null;

        // R2.2: Parse strictly structured AI incremental items (zero template splicing!)
        const parsedAi = parseStructuredDailyAiOutput(rawContent, {
          bannedPhrases,
          existingNormalizedTags: realNorms,
        });

        const totalValid = mined.items.length + parsedAi.items.length;
        if (totalValid === 0) {
          callStatus = 'error';
          callError = '本次真实语料与 AI 增量校验后无可用新词，已保留旧词库';
        } else {
          // Preserve existing hit counts for tags that survive across refreshes
          const prevHitsByKey = new Map<string, number>();
          for (const prev of this.state.tagMeta) {
            prevHitsByKey.set(`${prev.bucket}:${prev.tag}`, prev.hits);
          }

          const nowIso = new Date(this.nowFn()).toISOString();
          const nextPraise: string[] = [];
          const nextRoast: string[] = [];
          const nextNeutral: string[] = [];
          const nextSentences: Record<string, string> = {};
          const nextMeta: DailyCommentPromptTagMeta[] = [];

          // 1. Real corpus first (priority)
          for (const item of mined.items) {
            if (item.bucket === 'praise') nextPraise.push(item.tag);
            else if (item.bucket === 'roast') nextRoast.push(item.tag);
            else nextNeutral.push(item.tag);
            nextMeta.push({
              ...item,
              hits: prevHitsByKey.get(`${item.bucket}:${item.tag}`) ?? 0,
            });
          }

          // 2. Validated AI incremental items second
          for (const item of parsedAi.items) {
            if (item.bucket === 'praise') nextPraise.push(item.tag);
            else if (item.bucket === 'roast') nextRoast.push(item.tag);
            else nextNeutral.push(item.tag);
            if (item.sentence) {
              nextSentences[item.tag] = item.sentence;
            }
            nextMeta.push({
              tag: item.tag,
              bucket: item.bucket,
              source: 'ai',
              ...(item.sentence ? { sentence: item.sentence } : {}),
              hits: prevHitsByKey.get(`${item.bucket}:${item.tag}`) ?? 0,
              createdAt: nowIso,
            });
          }

          this.state.version = STORE_VERSION;
          this.state.praise = nextPraise;
          this.state.roast = nextRoast;
          this.state.neutral = nextNeutral;
          this.state.unratedPrompts = getCuratedDailyUnratedPrompts(todayDateKey);
          this.state.tagSentences = nextSentences;
          this.state.tagMeta = nextMeta;

          const hasNewTitles =
            parsedAi.styleTitles.elite.length +
              parsedAi.styleTitles.roast.length +
              parsedAi.styleTitles.hype.length >
            0;
          if (hasNewTitles) {
            this.state.styleTitles = parsedAi.styleTitles;
          }

          const realCount = mined.items.length;
          const aiCount = parsedAi.items.length;
          this.state.stats = {
            realMinedCount: realCount,
            aiAddedCount: aiCount,
            droppedCount: mined.droppedCount + parsedAi.droppedCount,
            realRatio: realCount + aiCount > 0 ? Number((realCount / (realCount + aiCount)).toFixed(2)) : 0,
          };
          this.state.webSearchUsed = false;
          this.state.generatedDateKey = todayDateKey;
          this.state.generatedAt = nowIso;
        }
      } catch (err) {
        callStatus = 'error';
        const rawErr = err instanceof Error ? err.message : String(err ?? '每日词库更新失败');
        if (/timeout|timed out|ETIMEDOUT|aborted/i.test(rawErr)) {
          callError = '模型接口响应超时（已保留旧词库），请检查模型连通性或稍后重试';
        } else {
          callError = rawErr.replace(/sk-[A-Za-z0-9._-]+/gi, 'sk-****').slice(0, 140);
        }
      } finally {
        const finishedAtMs = this.nowFn();
        const durationMs = Math.max(1, finishedAtMs - startedAtMs);
        const hasExact = exactPrompt !== null && exactCompletion !== null;
        const finalPromptTokens = hasExact
          ? exactPrompt!
          : callStatus === 'error' && !rawContent
            ? 0
            : estPromptTokens;
        const finalCompletionTokens = hasExact
          ? exactCompletion!
          : rawContent
            ? estimateTokenCount(rawContent)
            : 0;
        const finalTotalTokens =
          hasExact && exactTotal !== null ? exactTotal : finalPromptTokens + finalCompletionTokens;
        const usageSource: AiUsageSource = hasExact ? 'exact' : 'estimated';

        this.state.lastStatus = callStatus === 'completed' ? 'completed' : 'error';
        this.state.lastError = callError ?? null;
        this.state.model = creds.model;
        this.state.tokenUsage = {
          promptTokens: finalPromptTokens,
          completionTokens: finalCompletionTokens,
          totalTokens: finalTotalTokens,
          usageSource,
        };
        this.saveToDisk();

        this.aiStore.recordUsage({
          user: SYSTEM_DAILY_PROMPTS_USER,
          model: creds.model,
          enableThinking: false,
          promptTokens: finalPromptTokens,
          completionTokens: finalCompletionTokens,
          reasoningTokens: 0,
          totalTokens: finalTotalTokens,
          usageSource,
          ttftMs: durationMs,
          durationMs,
          status: callStatus,
          errorMessage: callError,
          presetTag: params.manual ? '每日词库(手动)' : '每日词库',
          createdAt: new Date(finishedAtMs).toISOString(),
        });
      }

      return this.getAdminStatus(this.nowFn());
    };

    const promise = run().finally(() => {
      if (this.inFlightPromise === promise) {
        this.inFlightPromise = null;
      }
    });
    this.inFlightPromise = promise;
    return promise;
  }

  public startScheduler(
    getBootstrap: () => BootstrapResponse | null,
    options?: { intervalMs?: number; initialDelayMs?: number },
  ): void {
    this.stopScheduler();
    const intervalMs = options?.intervalMs ?? 30_000;
    const initialDelayMs = options?.initialDelayMs ?? 1_500;

    const tick = () => {
      void this.checkAndRefreshIfDue(getBootstrap).catch((err) => {
        console.error('Daily comment prompts scheduler error:', err);
      });
    };

    this.startupTimer = setTimeout(tick, initialDelayMs);
    this.startupTimer.unref?.();

    this.schedulerTimer = setInterval(tick, intervalMs);
    this.schedulerTimer.unref?.();
  }

  public stopScheduler(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }
}
