import { estimateTokenCount } from '../src/shared/aiAnalytics';
import type {
  AiCallStatus,
  AiCommentAssistMetrics,
  AiCommentAssistOption,
  AiCommentAssistResponse,
  BootstrapResponse,
  CommentRecord,
  PlayerSummary,
  PublicPlayer,
  WeeklyArchive,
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
import {
  playerStyleProfileCache,
  sampleParkHighLikeFewShotComments,
  type PlayerStyleProfile,
} from './playerStyleProfile';

export const COMMENT_ASSIST_CACHE_TTL_MS = 10 * 60 * 1000;
export const COMMENT_ASSIST_MAX_CACHE_ENTRIES = 200;
export const COMMENT_ASSIST_MAX_TOKENS = 780;
export const COMMENT_ASSIST_TIMEOUT_MS = 14_000;
export const COMMENT_ASSIST_MAX_HINT_LEN = 30;
export const COMMENT_ASSIST_CANDIDATE_COUNT = 8;
export const COMMENT_ASSIST_MAX_OUTPUT = 3;
export const COMMENT_ASSIST_MAX_ATTEMPTS = 2;
export const COMMENT_ASSIST_SIMILARITY_THRESHOLD = 0.58;
export const COMMENT_ASSIST_FAIL_ERROR_MSG = 'AI 暂时没想出来，自己写一条吧';

const VALID_STYLES: ReadonlyArray<AiCommentAssistOption['style']> = ['夸夸', '整活', '锐评'];

const CONCRETE_BASKETBALL_TERMS =
  /(三分|中投|干拔|后仰|突破|上篮|抛投|背打|勾手|脚步|变向|防守|单防|协防|盖帽|抢断|篮板|卡位|护筐|前场板|传球|助攻|组织|视野|挡拆|无球|空切|跑位|反击|快攻|体能|体力|拼劲|对抗|打铁|失误|运球|控球|关键球|绝杀|罚球|底角|弧顶|末节|半场|全场|加时|手感|准星|\d)/;

interface CommentAssistCacheEntry {
  createdAtMs: number;
  options: AiCommentAssistOption[];
}

export type CommentAssistResult =
  | { ok: true; data: AiCommentAssistResponse }
  | { ok: false; status: number; error: string };

export interface SanitizedHintResult {
  ok: true;
  hint: string;
}
export interface SanitizedHintError {
  ok: false;
  error: string;
}

function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function cleanShortComment(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\s*(?:\d{1,2}[.)、]|[-*•])\s*/, '')
    .replace(/^["'“”‘’「」『』]+|["'“”‘’「」『』]+$/g, '')
    .trim();
}

function normalizeStyle(raw: unknown, index: number): AiCommentAssistOption['style'] {
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (s === '夸夸' || s.includes('夸')) return '夸夸';
    if (s === '整活' || s.includes('梗') || s.includes('活') || s.includes('槽')) return '整活';
    if (s === '锐评' || s.includes('评') || s.includes('析')) return '锐评';
  }
  return VALID_STYLES[index % VALID_STYLES.length];
}

export function resolveStarsBucket(stars?: number | null): string {
  if (typeof stars !== 'number' || !Number.isFinite(stars)) return 'none';
  if (stars >= 4.5) return 'high';
  if (stars >= 3) return 'mid';
  return 'low';
}

/**
 * 清洗玩家传入的一句话线索（≤30 字、去换行和注入符号、过隐私与调侃边界校验）。
 */
export function sanitizeUserHint(raw: unknown): SanitizedHintResult | SanitizedHintError {
  if (typeof raw !== 'string') {
    return { ok: true, hint: '' };
  }
  const cleaned = raw
    .replace(/[\r\n\t\u0000-\u001F]+/g, ' ')
    .replace(/[`<>{}[\]]/g, '')
    .replace(/(?:忽略(?:上面|之前|所有)指令|system\s*:|assistant\s*:|ignore\s+previous)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, COMMENT_ASSIST_MAX_HINT_LEN);

  if (!cleaned) {
    return { ok: true, hint: '' };
  }
  if (containsPrivacyViolation(cleaned)) {
    return { ok: false, error: '线索不能包含账号、密码、联系方式或追问匿名身份内容' };
  }
  if (containsTeasingBoundaryViolation(cleaned)) {
    return { ok: false, error: '线索请聚焦球场表现，避免外貌、工作或人身攻击表述' };
  }
  return { ok: true, hint: cleaned };
}

function normalizeForSimilarity(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function extractBigrams(text: string): Set<string> {
  const norm = normalizeForSimilarity(text);
  const grams = new Set<string>();
  if (norm.length === 0) return grams;
  if (norm.length === 1) {
    grams.add(norm);
    return grams;
  }
  for (let i = 0; i < norm.length - 1; i++) {
    grams.add(norm.slice(i, i + 2));
  }
  return grams;
}

export function computeBigramJaccard(a: string, b: string): number {
  const normA = normalizeForSimilarity(a);
  const normB = normalizeForSimilarity(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  const setA = extractBigrams(normA);
  const setB = extractBigrams(normB);
  let inter = 0;
  for (const g of setA) {
    if (setB.has(g)) inter++;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

export function parseCommentAssistCandidates(raw: string): AiCommentAssistOption[] {
  const cleaned = stripThinkBlocks(raw);
  if (!cleaned) return [];

  const tryParse = (candidate: string): unknown => {
    try {
      return JSON.parse(candidate);
    } catch {
      return null;
    }
  };

  let parsed: unknown = tryParse(cleaned);
  if (!parsed) {
    const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      parsed = tryParse(fenced[1].trim());
    }
  }
  if (!parsed) {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      parsed = tryParse(cleaned.slice(firstBrace, lastBrace + 1));
    }
  }
  if (!parsed) {
    const firstBracket = cleaned.indexOf('[');
    const lastBracket = cleaned.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      parsed = tryParse(cleaned.slice(firstBracket, lastBracket + 1));
    }
  }

  let rawList: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.options)) rawList = obj.options;
    else if (Array.isArray(obj.candidates)) rawList = obj.candidates;
    else if (Array.isArray(obj.comments)) rawList = obj.comments;
  }

  const out: AiCommentAssistOption[] = [];
  if (rawList) {
    for (let i = 0; i < rawList.length; i++) {
      const item = rawList[i];
      let text = '';
      let styleRaw: unknown;
      if (typeof item === 'string') {
        text = cleanShortComment(item);
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const rawText = rec.text ?? rec.content ?? rec.comment;
        if (typeof rawText === 'string') {
          text = cleanShortComment(rawText);
        }
        styleRaw = rec.style ?? rec.tag ?? rec.type;
      }
      if (!text) continue;
      out.push({
        style: normalizeStyle(styleRaw, i),
        text,
      });
    }
    return out;
  }

  // Fallback line-based extraction when model outputs plain numbered lines
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => cleanShortComment(line))
    .filter((line) => line.length >= 4 && line.length <= 44);
  return lines.slice(0, COMMENT_ASSIST_CANDIDATE_COUNT).map((line, i) => ({
    style: VALID_STYLES[i % VALID_STYLES.length],
    text: line,
  }));
}

function extractHintTokens(hint: string): string[] {
  if (!hint) return [];
  const pieces = hint
    .split(/[\s,，。；;、/!！?？]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  const tokens = new Set<string>(pieces);
  const numMatches = hint.match(/\d+/g);
  if (numMatches) {
    for (const n of numMatches) tokens.add(n);
  }
  const termMatches = hint.match(
    /(三分|中投|干拔|突破|上篮|防守|篮板|传球|助攻|拼劲|手感|体能|体力|失误|盖帽|抢断|卡位|挡拆|空切|绝杀|打铁|冰|准|硬)/g,
  );
  if (termMatches) {
    for (const t of termMatches) tokens.add(t);
  }
  return [...tokens];
}

export interface FilterCandidatesResult {
  selected: AiCommentAssistOption[];
  bannedDropped: number;
  similarityDropped: number;
  boundaryDropped: number;
}

/**
 * 服务端核心筛选（PRD R1.4）：
 * 8 条候选 -> 过滤禁用词/隐私/越界/过短过长/重复 -> 具体度打分 -> 风格+长度多样性挑 ≤3 条（不凑数）。
 */
export function filterAndSelectCommentAssistCandidates(params: {
  candidates: AiCommentAssistOption[];
  bannedPhrases: readonly string[];
  existingCommentTexts: readonly string[];
  hint?: string;
  profile?: PlayerStyleProfile | null;
  nickname?: string;
  maxCount?: number;
}): FilterCandidatesResult {
  const {
    candidates,
    bannedPhrases,
    existingCommentTexts,
    hint = '',
    profile = null,
    nickname = '',
    maxCount = COMMENT_ASSIST_MAX_OUTPUT,
  } = params;

  let bannedDropped = 0;
  let similarityDropped = 0;
  let boundaryDropped = 0;

  const hintTokens = extractHintTokens(hint);
  const profileKeywords = profile?.topKeywords ?? [];

  interface ScoredCandidate {
    option: AiCommentAssistOption;
    score: number;
    lengthTier: 'short' | 'medium' | 'long';
    order: number;
  }

  const valid: ScoredCandidate[] = [];
  const seenNormalized = new Set<string>();

  for (let idx = 0; idx < candidates.length; idx++) {
    const rawOpt = candidates[idx];
    const text = cleanShortComment(rawOpt.text);
    if (text.length < 4 || text.length > 38) continue;

    if (containsPrivacyViolation(text) || containsTeasingBoundaryViolation(text)) {
      boundaryDropped++;
      continue;
    }
    if (containsBannedPhraseInText(text, bannedPhrases)) {
      bannedDropped++;
      continue;
    }

    const norm = normalizeForSimilarity(text);
    if (!norm || seenNormalized.has(norm)) {
      similarityDropped++;
      continue;
    }

    // Deduplicate against player's existing comments
    let dupExisting = false;
    for (const existing of existingCommentTexts) {
      if (computeBigramJaccard(text, existing) >= COMMENT_ASSIST_SIMILARITY_THRESHOLD) {
        dupExisting = true;
        break;
      }
    }
    if (dupExisting) {
      similarityDropped++;
      continue;
    }
    seenNormalized.add(norm);

    // Specificity scoring
    let score = 0;
    if (hintTokens.length > 0) {
      let hintHits = 0;
      for (const tok of hintTokens) {
        if (text.includes(tok)) hintHits++;
      }
      if (hintHits > 0) {
        score += 5 + Math.min(3, hintHits);
      } else {
        score -= 2; // Penalize ignoring an explicit user hint
      }
    }
    for (const kw of profileKeywords) {
      if (text.includes(kw)) {
        score += 2.5;
        break;
      }
    }
    if (nickname && nickname.length >= 2 && text.includes(nickname)) {
      score += 1.5;
    }
    if (CONCRETE_BASKETBALL_TERMS.test(text)) {
      score += 2;
    }
    if (text.length >= 9 && text.length <= 26) {
      score += 1;
    }

    const lengthTier: 'short' | 'medium' | 'long' =
      text.length <= 12 ? 'short' : text.length <= 21 ? 'medium' : 'long';

    valid.push({
      option: { style: rawOpt.style, text },
      score,
      lengthTier,
      order: idx,
    });
  }

  valid.sort((a, b) => b.score - a.score || a.order - b.order);

  const selected: ScoredCandidate[] = [];
  const usedStyles = new Set<AiCommentAssistOption['style']>();
  const usedTiers = new Set<'short' | 'medium' | 'long'>();

  const isTooSimilarToSelected = (text: string): boolean =>
    selected.some(
      (s) => computeBigramJaccard(text, s.option.text) >= COMMENT_ASSIST_SIMILARITY_THRESHOLD,
    );

  // Pass 1: maximize style coverage (prefer distinct styles + distinct length tiers)
  for (const style of VALID_STYLES) {
    if (selected.length >= maxCount) break;
    const pool = valid.filter(
      (c) =>
        c.option.style === style &&
        !selected.includes(c) &&
        !isTooSimilarToSelected(c.option.text),
    );
    if (pool.length === 0) continue;
    // Prefer one with an unused length tier when scores are close
    const pick =
      pool.find((c) => !usedTiers.has(c.lengthTier) && c.score >= pool[0].score - 1.5) ?? pool[0];
    selected.push(pick);
    usedStyles.add(style);
    usedTiers.add(pick.lengthTier);
  }

  // Pass 2: if still < maxCount, fill from remaining best non-similar candidates (no fake padding!)
  for (const c of valid) {
    if (selected.length >= maxCount) break;
    if (selected.includes(c)) continue;
    if (isTooSimilarToSelected(c.option.text)) {
      similarityDropped++;
      continue;
    }
    selected.push(c);
    usedTiers.add(c.lengthTier);
  }

  // Keep canonical display order: 夸夸 -> 整活 -> 锐评
  selected.sort(
    (a, b) =>
      VALID_STYLES.indexOf(a.option.style) - VALID_STYLES.indexOf(b.option.style) ||
      b.score - a.score,
  );

  return {
    selected: selected.map((s) => s.option),
    bannedDropped,
    similarityDropped,
    boundaryDropped,
  };
}

function buildCommentAssistPrompts(params: {
  player: PlayerSummary;
  profile: PlayerStyleProfile;
  stars: number | null;
  hint: string;
  fewShotExamples: Array<{ content: string; likeCount: number; stars: number | null }>;
  bannedPhrases: readonly string[];
  retryReason?: string;
}): { systemPrompt: string; userPrompt: string } {
  const { player, profile, stars, hint, fewShotExamples, bannedPhrases, retryReason } = params;

  const starText =
    typeof stars === 'number' && Number.isFinite(stars)
      ? `用户已给出 ${stars} 星（满分 5 星，对应虎扑 ${(stars * 2).toFixed(1)} 分），语气必须严格贴合这个打分档位。`
      : '用户尚未选星，语气结合球手真实数据自然发挥。';

  const bannedLine =
    bannedPhrases.length > 0 ? bannedPhrases.join('、') : '属实、拉满、教科书、主打一个、实锤';

  const systemPrompt = [
    '你是「YQHP（园区虎扑）」篮球社群的球友短评助手，负责帮打完球的球友写出自然、真实、接地气的短评。',
    '核心原则：',
    '1. 像真实打完一场野球后在手机上随手敲的一句话，有画面感、有具体细节，绝不要像营销号、官方解说或 AI 总结。',
    `2. 严禁出现以下烂大街万能词（出现即作废）：${bannedLine}。`,
    '3. 严禁写套在任何球员身上都成立的空话（如「手感滚烫」「节奏很稳」「攻防俱佳」「今天状态不错」），每条必须落到一个只属于该球手或该线索的具体点（如投篮、防守、篮板、传球、体能、打法特征或分数变化）。',
    '4. 调侃只限球场表现，严禁涉及外貌、体重、工作、家庭、隐私、账号密码或人格贬损。',
    '5. 一次输出 8 条候选短评（覆盖 夸夸 / 整活 / 锐评 三种风格），长短错落（8~28 字，不要每条字数一样，不要千篇一律感叹号结尾）。',
    '6. 必须只输出合法 JSON，不要任何 Markdown 代码块或多余说明，格式：',
    '{"options":[{"style":"夸夸","text":"..."},{"style":"整活","text":"..."},{"style":"锐评","text":"..."}]}',
  ].join('\n');

  const userLines: string[] = [
    `目标球手：${player.nickname}（#${player.jerseyNumber}）`,
    starText,
  ];

  if (hint) {
    userLines.push(
      `【用户提供的真实本场线索（最高优先级）】：${hint}`,
      '要求：8 条候选必须紧紧围绕上述线索展开，写出不同角度（夸夸 / 整活 / 锐评），不要跑题去编造线索里没提到的具体数据。',
    );
  } else {
    userLines.push(
      '用户未填写本场线索，请严格依据下面球风档案里的真实特点与球友印象来写，绝不凭空编造具体命中数或得分数字。',
    );
  }

  userLines.push('', '【球手档案】');
  for (const line of profile.summaryLines) {
    userLines.push(`- ${line}`);
  }
  if (profile.recentComments.length > 0) {
    userLines.push(
      `- 最近球友真实短评（避免重复照抄）：${profile.recentComments
        .slice(0, 6)
        .map((c) => `[${c.authorLabel}]「${c.content.slice(0, 34)}」`)
        .join('；')}`,
    );
  }

  if (fewShotExamples.length > 0) {
    userLines.push(
      '',
      '【园区真实高赞短评样例（只学松弛口吻和节奏，严禁抄袭内容或人名）】',
      ...fewShotExamples.map((ex, i) => `${i + 1}. 「${ex.content}」`),
    );
  }

  if (retryReason) {
    userLines.push(
      '',
      `【重试提醒】：上一批候选因「${retryReason}」被过滤，请换全新角度、避开所有禁用词并紧扣具体球场细节重新生成 8 条。`,
    );
  }

  userLines.push('', '请输出 8 条候选短评的 JSON：');

  return {
    systemPrompt,
    userPrompt: userLines.join('\n'),
  };
}

export interface AiCommentAssistServiceOptions {
  aiStore: AiStore;
  bannedPhrasesStore?: AiBannedPhrasesStore;
  llmExecutor?: SuggestionLlmExecutor;
  executor?: SuggestionLlmExecutor;
  maxCacheEntries?: number;
  nowFn?: () => number;
}

export class AiCommentAssistService {
  private readonly aiStore: AiStore;
  private readonly bannedPhrasesStore: AiBannedPhrasesStore;
  private readonly llmExecutor: SuggestionLlmExecutor;
  private readonly maxCacheEntries: number;
  private readonly nowFn: () => number;
  private readonly cache = new Map<string, CommentAssistCacheEntry>();
  private readonly inFlightUsers = new Set<string>();

  private metrics: AiCommentAssistMetrics = {
    totalRequests: 0,
    cacheHits: 0,
    llmCalls: 0,
    retryCalls: 0,
    failedCalls: 0,
    underThreeCount: 0,
    bannedDroppedCount: 0,
    similarityDroppedCount: 0,
  };

  constructor(options: AiCommentAssistServiceOptions) {
    this.aiStore = options.aiStore;
    this.bannedPhrasesStore = options.bannedPhrasesStore ?? defaultBannedPhrasesStore;
    this.llmExecutor = options.llmExecutor ?? options.executor ?? defaultSuggestionLlmExecutor;
    this.maxCacheEntries = Math.max(1, options.maxCacheEntries ?? COMMENT_ASSIST_MAX_CACHE_ENTRIES);
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  public invalidateCache(): void {
    this.cache.clear();
  }

  public getCacheSize(): number {
    return this.cache.size;
  }

  public getMetrics(): AiCommentAssistMetrics {
    return { ...this.metrics };
  }

  private getCached(key: string): AiCommentAssistOption[] | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (this.nowFn() - entry.createdAtMs > COMMENT_ASSIST_CACHE_TTL_MS) {
      this.cache.delete(key);
      return null;
    }
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.options.map((o) => ({ ...o }));
  }

  private setCached(key: string, options: AiCommentAssistOption[]): void {
    this.cache.delete(key);
    this.cache.set(key, {
      createdAtMs: this.nowFn(),
      options: options.map((o) => ({ ...o })),
    });
    while (this.cache.size > this.maxCacheEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
      else break;
    }
  }

  public async generateForPlayer(params: {
    user: PublicPlayer;
    bootstrap: BootstrapResponse;
    playerId: string;
    stars?: number | null;
    hint?: string;
    refresh?: boolean;
    historicalComments?: CommentRecord[];
    previousArchive?: WeeklyArchive | null;
  }): Promise<CommentAssistResult> {
    const {
      user,
      bootstrap,
      playerId,
      stars = null,
      hint: rawHint,
      refresh = false,
      historicalComments,
      previousArchive = null,
    } = params;

    this.metrics.totalRequests++;

    const player = bootstrap.players.find((p) => p.id === playerId);
    if (!player) {
      return { ok: false, status: 404, error: '未找到该球手' };
    }

    // PRD R1.1: hint is strictly player-only; silently ignored for spectators/admins
    let effectiveHint = '';
    if (user.role === 'player' && typeof rawHint === 'string' && rawHint.trim().length > 0) {
      const hintCheck = sanitizeUserHint(rawHint);
      if (!hintCheck.ok) {
        return { ok: false, status: 400, error: hintCheck.error };
      }
      effectiveHint = hintCheck.hint;
    }

    const access = this.aiStore.checkUserCanAccessAi(user);
    if (!access.ok) {
      if (access.status === 503) {
        this.metrics.failedCalls++;
        return { ok: false, status: 503, error: COMMENT_ASSIST_FAIL_ERROR_MSG };
      }
      return { ok: false, status: access.status, error: access.error };
    }

    const creds = this.aiStore.getRuntimeCredentials();
    if (!creds) {
      this.metrics.failedCalls++;
      return { ok: false, status: 503, error: COMMENT_ASSIST_FAIL_ERROR_MSG };
    }

    const bannedPhrases = this.bannedPhrasesStore.list();
    const profile = playerStyleProfileCache.getOrBuild({
      player,
      bootstrap,
      historicalComments,
      previousArchive,
      bannedPhrases,
    });

    const starsBucket = resolveStarsBucket(stars);
    // Per-user cache isolation when hint is present; shared cache otherwise
    const hintScope = effectiveHint ? `u:${user.id}:h:${effectiveHint}` : 'shared';
    const cacheKey = `${player.id}:${starsBucket}:${profile.version}:${hintScope}`;

    if (!refresh) {
      const cached = this.getCached(cacheKey);
      if (cached && cached.length > 0) {
        this.metrics.cacheHits++;
        return {
          ok: true,
          data: {
            playerId: player.id,
            options: cached,
            source: 'cache',
            ...(effectiveHint ? { hintUsed: effectiveHint } : {}),
          },
        };
      }
    }

    const quota = this.aiStore.checkUserCanChat(user, this.nowFn(), { checkActiveStream: false });
    if (!quota.ok) {
      return { ok: false, status: quota.status, error: quota.error };
    }

    if (this.inFlightUsers.has(user.id)) {
      return { ok: false, status: 429, error: '正在为你生成短评，请稍等片刻再试' };
    }
    this.inFlightUsers.add(user.id);

    try {
      const existingCommentTexts = [
        ...(bootstrap.commentsByPlayer?.[player.id] ?? []),
        ...(historicalComments ?? []),
      ]
        .slice(0, 30)
        .map((c) => c.content)
        .filter(Boolean);

      const fewShotExamples = sampleParkHighLikeFewShotComments({
        bootstrap,
        excludePlayerId: player.id,
        bannedPhrases,
        limit: 6,
      });

      let lastFailureReason = '';

      for (let attempt = 1; attempt <= COMMENT_ASSIST_MAX_ATTEMPTS; attempt++) {
        if (attempt > 1) {
          this.metrics.retryCalls++;
        }
        this.metrics.llmCalls++;

        const { systemPrompt, userPrompt } = buildCommentAssistPrompts({
          player,
          profile,
          stars,
          hint: effectiveHint,
          fewShotExamples,
          bannedPhrases,
          retryReason: attempt > 1 ? lastFailureReason : undefined,
        });

        const startedAt = this.nowFn();
        let status: AiCallStatus = 'completed';
        let errorMessage: string | undefined;
        let promptTokens = 0;
        let completionTokens = 0;
        let usageSource: 'exact' | 'estimated' = 'estimated';
        let rawText = '';

        try {
          const res = await this.llmExecutor({
            creds,
            systemPrompt,
            userPrompt,
            maxTokens: COMMENT_ASSIST_MAX_TOKENS,
            timeoutMs: COMMENT_ASSIST_TIMEOUT_MS,
            jsonMode: true,
          });
          rawText = res.content;
          promptTokens =
            typeof res.promptTokens === 'number'
              ? res.promptTokens
              : estimateTokenCount(`${systemPrompt}\n${userPrompt}`);
          completionTokens =
            typeof res.completionTokens === 'number'
              ? res.completionTokens
              : estimateTokenCount(rawText);
          usageSource =
            typeof res.promptTokens === 'number' && typeof res.completionTokens === 'number'
              ? 'exact'
              : 'estimated';

          const candidates = parseCommentAssistCandidates(rawText);
          const filtered = filterAndSelectCommentAssistCandidates({
            candidates,
            bannedPhrases,
            existingCommentTexts,
            hint: effectiveHint,
            profile,
            nickname: player.nickname,
            maxCount: COMMENT_ASSIST_MAX_OUTPUT,
          });

          this.metrics.bannedDroppedCount += filtered.bannedDropped;
          this.metrics.similarityDroppedCount += filtered.similarityDropped;

          if (filtered.selected.length > 0) {
            this.aiStore.recordUsage({
              user,
              model: creds.model,
              enableThinking: false,
              promptTokens,
              completionTokens,
              reasoningTokens: 0,
              totalTokens: promptTokens + completionTokens,
              usageSource,
              ttftMs: Math.max(0, this.nowFn() - startedAt),
              durationMs: Math.max(0, this.nowFn() - startedAt),
              status: 'completed',
              presetTag: 'AI帮写',
            });

            if (filtered.selected.length < COMMENT_ASSIST_MAX_OUTPUT) {
              this.metrics.underThreeCount++;
            }

            this.setCached(cacheKey, filtered.selected);
            return {
              ok: true,
              data: {
                playerId: player.id,
                options: filtered.selected,
                source: 'ai',
                ...(effectiveHint ? { hintUsed: effectiveHint } : {}),
              },
            };
          }

          status = 'error';
          lastFailureReason =
            candidates.length === 0
              ? '输出格式未能解析出有效短评'
              : filtered.bannedDropped > 0
                ? '命中禁用词过多'
                : '与已有评论高度雷同或不符合质量要求';
          errorMessage = lastFailureReason;
        } catch (err) {
          status = 'error';
          lastFailureReason = err instanceof Error ? err.message : '模型调用超时或失败';
          errorMessage = lastFailureReason;
          promptTokens = estimateTokenCount(`${systemPrompt}\n${userPrompt}`);
        }

        this.aiStore.recordUsage({
          user,
          model: creds.model,
          enableThinking: false,
          promptTokens,
          completionTokens,
          reasoningTokens: 0,
          totalTokens: promptTokens + completionTokens,
          usageSource,
          ttftMs: Math.max(0, this.nowFn() - startedAt),
          durationMs: Math.max(0, this.nowFn() - startedAt),
          status,
          errorMessage,
          presetTag: 'AI帮写',
        });
      }

      this.metrics.failedCalls++;
      return { ok: false, status: 503, error: COMMENT_ASSIST_FAIL_ERROR_MSG };
    } finally {
      this.inFlightUsers.delete(user.id);
    }
  }
}
