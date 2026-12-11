import { estimateTokenCount } from '../src/shared/aiAnalytics';
import type {
  AiCallStatus,
  AiCommentAssistOption,
  AiCommentAssistResponse,
  BootstrapResponse,
  CommentRecord,
  PlayerSummary,
  PublicPlayer,
} from '../src/shared/types';
import type { AiStore } from './aiStore';
import {
  defaultSuggestionLlmExecutor,
  type SuggestionLlmExecutor,
} from './aiSuggestions';

export const COMMENT_ASSIST_CACHE_TTL_MS = 10 * 60 * 1000;
export const COMMENT_ASSIST_MAX_CACHE_ENTRIES = 200;
export const COMMENT_ASSIST_MAX_TOKENS = 420;
export const COMMENT_ASSIST_TIMEOUT_MS = 12_000;

const VALID_STYLES: ReadonlyArray<AiCommentAssistOption['style']> = ['夸夸', '整活', '锐评'];
const PRIVACY_DENY_PATTERN =
  /(登录账号|账号密码|密码是多少|匿名评论.*谁|谁匿名|真实作者|微信号|手机号|身份证|sk-[A-Za-z0-9._-]+)/i;

interface CommentAssistCacheEntry {
  createdAtMs: number;
  options: AiCommentAssistOption[];
}

export type CommentAssistResult =
  | { ok: true; data: AiCommentAssistResponse }
  | { ok: false; status: number; error: string };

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

export function buildFallbackCommentAssistOptions(
  player: PlayerSummary,
  stars?: number | null,
  variant = 0,
): AiCommentAssistOption[] {
  const name = player.nickname.slice(0, 6);
  const bucket = resolveStarsBucket(stars);
  const score = player.averageScore;

  if (bucket === 'high' || (bucket === 'none' && score !== null && score >= 8.5)) {
    const pools: AiCommentAssistOption[][] = [
      [
        { style: '夸夸', text: `${name}今天手感滚烫直接带飞` },
        { style: '整活', text: '快查查是不是偷偷加练了' },
        { style: '锐评', text: '攻防节奏全拉满，真稳！' },
      ],
      [
        { style: '夸夸', text: '关键球还得看你，太硬了' },
        { style: '整活', text: '今晚篮筐在你眼里像大海吧' },
        { style: '锐评', text: '效率爆表，这分打得心服口服' },
      ],
    ];
    return pools[Math.abs(variant) % pools.length].map((item) => ({ ...item }));
  }

  if (bucket === 'low' || (bucket === 'none' && score !== null && score <= 6.0)) {
    const pools: AiCommentAssistOption[][] = [
      [
        { style: '夸夸', text: '拼劲拉满，下场手感必回暖' },
        { style: '整活', text: '今晚打铁声物业都听见了' },
        { style: '锐评', text: '投篮包忘带了，多突突篮下' },
      ],
      [
        { style: '夸夸', text: '防守积极，精神属性拉满' },
        { style: '整活', text: '投篮包该续费了兄弟哈哈' },
        { style: '锐评', text: '手感冰凉但跑动够卖力' },
      ],
    ];
    return pools[Math.abs(variant) % pools.length].map((item) => ({ ...item }));
  }

  const pools: AiCommentAssistOption[][] = [
    [
      { style: '夸夸', text: `${name}稳扎稳打，球风太舒服` },
      { style: '整活', text: '出汗第一比赛第二，懂的都懂' },
      { style: '锐评', text: '团队拼图型打法，不粘球挺稳' },
    ],
    [
      { style: '夸夸', text: '节奏拿捏得准，配合真顺手' },
      { style: '整活', text: '打完这场夜宵安排上了没' },
      { style: '锐评', text: '中规中矩发挥，再敢出手就更炸' },
    ],
  ];
  return pools[Math.abs(variant) % pools.length].map((item) => ({ ...item }));
}

export function parseCommentAssistJson(
  rawText: string,
  fallbackOptions: AiCommentAssistOption[],
): AiCommentAssistOption[] | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const cleaned = stripThinkBlocks(rawText);
  if (!cleaned) return null;

  const candidates: string[] = [];
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = fenceRegex.exec(cleaned)) !== null) {
    if (m[1]?.trim()) candidates.push(m[1].trim());
  }
  candidates.push(cleaned);
  const firstObj = cleaned.indexOf('{');
  const lastObj = cleaned.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    candidates.push(cleaned.slice(firstObj, lastObj + 1));
  }
  const firstArr = cleaned.indexOf('[');
  const lastArr = cleaned.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) {
    candidates.push(cleaned.slice(firstArr, lastArr + 1));
  }

  let rawList: unknown[] | null = null;
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (Array.isArray(parsed)) {
        rawList = parsed;
        break;
      }
      if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        const arr = obj.options ?? obj.items ?? obj.comments;
        if (Array.isArray(arr)) {
          rawList = arr;
          break;
        }
      }
    } catch {
      // try next candidate
    }
  }

  if (!rawList || rawList.length === 0) return null;

  const parsedOptions: AiCommentAssistOption[] = [];
  const seenTexts = new Set<string>();
  const usedStyles = new Set<AiCommentAssistOption['style']>();

  for (let i = 0; i < rawList.length; i += 1) {
    if (parsedOptions.length >= 3) break;
    const entry = rawList[i];
    let rawTextItem = '';
    let rawStyle: unknown = undefined;

    if (typeof entry === 'string') {
      rawTextItem = entry;
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const rec = entry as Record<string, unknown>;
      rawTextItem =
        typeof rec.text === 'string'
          ? rec.text
          : typeof rec.content === 'string'
            ? rec.content
            : typeof rec.t === 'string'
              ? rec.t
              : '';
      rawStyle = rec.style ?? rec.s ?? rec.tag;
    }

    const text = cleanShortComment(rawTextItem).slice(0, 24);
    if (text.length < 4 || PRIVACY_DENY_PATTERN.test(text)) continue;
    const key = text.toLowerCase();
    if (seenTexts.has(key)) continue;

    let style = normalizeStyle(rawStyle, i);
    if (usedStyles.has(style)) {
      const remaining = VALID_STYLES.find((st) => !usedStyles.has(st));
      if (remaining) style = remaining;
    }

    seenTexts.add(key);
    usedStyles.add(style);
    parsedOptions.push({ style, text });
  }

  if (parsedOptions.length === 0) return null;

  // Ensure always 3 options covering 夸夸 / 整活 / 锐评
  for (const fb of fallbackOptions) {
    if (parsedOptions.length >= 3) break;
    if (!usedStyles.has(fb.style) && !seenTexts.has(fb.text.toLowerCase())) {
      usedStyles.add(fb.style);
      seenTexts.add(fb.text.toLowerCase());
      parsedOptions.push({ ...fb });
    }
  }

  // Sort consistently as 夸夸 -> 整活 -> 锐评
  const order: Record<AiCommentAssistOption['style'], number> = {
    夸夸: 0,
    整活: 1,
    锐评: 2,
  };
  parsedOptions.sort((a, b) => order[a.style] - order[b.style]);

  return parsedOptions.slice(0, 3);
}

export class AiCommentAssistService {
  private readonly aiStore: AiStore;
  private readonly executor: SuggestionLlmExecutor;
  private readonly nowFn: () => number;
  private readonly cacheTtlMs: number;
  private readonly maxCacheEntries: number;

  private cache = new Map<string, CommentAssistCacheEntry>();
  private inFlightByKey = new Map<string, Promise<AiCommentAssistResponse>>();
  private inFlightUsers = new Set<string>();
  private refreshVariantSeq = 0;

  constructor(options: {
    aiStore: AiStore;
    executor?: SuggestionLlmExecutor;
    nowFn?: () => number;
    cacheTtlMs?: number;
    maxCacheEntries?: number;
  }) {
    this.aiStore = options.aiStore;
    this.executor = options.executor ?? defaultSuggestionLlmExecutor;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.cacheTtlMs = options.cacheTtlMs ?? COMMENT_ASSIST_CACHE_TTL_MS;
    this.maxCacheEntries = Math.max(1, options.maxCacheEntries ?? COMMENT_ASSIST_MAX_CACHE_ENTRIES);
  }

  public invalidateCache(): void {
    this.cache.clear();
  }

  public getCacheSize(): number {
    return this.cache.size;
  }

  private getCached(key: string, nowMs: number): AiCommentAssistOption[] | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (nowMs - entry.createdAtMs >= this.cacheTtlMs) {
      this.cache.delete(key);
      return null;
    }
    // Refresh LRU recency by moving key to Map tail
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.options.map((o) => ({ ...o }));
  }

  private setCached(key: string, options: AiCommentAssistOption[], nowMs: number): void {
    // Prune expired entries first if approaching cap
    if (this.cache.size >= this.maxCacheEntries) {
      for (const [k, v] of this.cache.entries()) {
        if (nowMs - v.createdAtMs >= this.cacheTtlMs) {
          this.cache.delete(k);
        }
      }
    }
    if (this.cache.has(key)) {
      this.cache.delete(key);
    }
    // Strict LRU eviction when still at cap
    while (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }
    this.cache.set(key, {
      createdAtMs: nowMs,
      options: options.map((o) => ({ ...o })),
    });
  }

  public async generateForPlayer(params: {
    user: PublicPlayer;
    bootstrap: BootstrapResponse;
    playerId: string;
    comments?: CommentRecord[];
    stars?: number | null;
    refresh?: boolean;
  }): Promise<CommentAssistResult> {
    const { user, bootstrap, playerId, stars = null, refresh = false } = params;
    const nowMs = this.nowFn();

    const player = (bootstrap.players ?? []).find((p) => p.id === playerId);
    if (!player) {
      return { ok: false, status: 404, error: '未找到该球手信息' };
    }

    // Enforce global/per-user AI access control (allow graceful fallback if simply unconfigured)
    const access = this.aiStore.checkUserCanAccessAi(user);
    if (!access.ok) {
      if (access.status === 503) {
        return {
          ok: true,
          data: {
            playerId,
            options: buildFallbackCommentAssistOptions(player, stars, refresh ? ++this.refreshVariantSeq : 0),
            source: 'fallback',
          },
        };
      }
      return { ok: false, status: access.status, error: access.error };
    }

    const creds = this.aiStore.getRuntimeCredentials();
    if (!creds) {
      return {
        ok: true,
        data: {
          playerId,
          options: buildFallbackCommentAssistOptions(player, stars, refresh ? ++this.refreshVariantSeq : 0),
          source: 'fallback',
        },
      };
    }

    const playerComments = params.comments ?? bootstrap.commentsByPlayer?.[playerId] ?? [];
    const latestComment = [...playerComments].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    )[0];
    const latestCommentId = latestComment?.id ?? 'none';
    const starsBucket = resolveStarsBucket(stars);
    const cacheKey = `${creds.baseUrl}|${creds.model}|${playerId}|${starsBucket}|${latestCommentId}`;

    // 1. 10-minute bounded LRU micro-cache hit (unless explicit refresh) -> 0 upstream cost
    if (!refresh) {
      const cachedOptions = this.getCached(cacheKey, nowMs);
      if (cachedOptions) {
        return {
          ok: true,
          data: {
            playerId,
            options: cachedOptions,
            source: 'cache',
          },
        };
      }

      // Single-flight coalescing on identical cache key
      const inFlight = this.inFlightByKey.get(cacheKey);
      if (inFlight) {
        const shared = await inFlight;
        return {
          ok: true,
          data: {
            playerId,
            options: shared.options.map((o) => ({ ...o })),
            source: shared.source === 'ai' ? 'cache' : shared.source,
          },
        };
      }
    }

    // 2. Per-user concurrency guard (prevents concurrent refresh:true fan-out / quota bypass)
    if (this.inFlightUsers.has(user.id)) {
      return { ok: false, status: 429, error: '正在为您生成短评，请稍候片刻' };
    }

    // 3. Enforce sliding-window rate limit & daily user quota on real upstream calls
    const gate = this.aiStore.checkUserCanChat(user, nowMs, { checkActiveStream: false });
    if (!gate.ok) {
      return { ok: false, status: gate.status, error: gate.error };
    }

    this.inFlightUsers.add(user.id);
    const taskPromise = this.executeGeneration({
      user,
      creds,
      player,
      playerComments,
      stars,
      refresh,
      cacheKey,
    });

    if (!refresh) {
      this.inFlightByKey.set(cacheKey, taskPromise);
    }
    try {
      const data = await taskPromise;
      return { ok: true, data };
    } finally {
      this.inFlightUsers.delete(user.id);
      if (!refresh && this.inFlightByKey.get(cacheKey) === taskPromise) {
        this.inFlightByKey.delete(cacheKey);
      }
    }
  }

  private async executeGeneration(params: {
    user: PublicPlayer;
    creds: { apiKey: string; baseUrl: string; model: string };
    player: PlayerSummary;
    playerComments: CommentRecord[];
    stars: number | null;
    refresh: boolean;
    cacheKey: string;
  }): Promise<AiCommentAssistResponse> {
    const { user, creds, player, playerComments, stars, refresh, cacheKey } = params;
    const startedAtMs = this.nowFn();
    const fallbackOptions = buildFallbackCommentAssistOptions(
      player,
      stars,
      refresh ? ++this.refreshVariantSeq : 0,
    );

    // Strictly privacy-redacted comment snippets (no login accounts, no anonymous real authors)
    const sampleComments = [...playerComments]
      .sort((a, b) => b.likedBy.length - a.likedBy.length || b.createdAt.localeCompare(a.createdAt))
      .slice(0, 6)
      .map((c) => {
        const author = c.anonymous ? '匿名球友' : c.authorNickname;
        return `- [${author}${c.likedBy.length > 0 ? `/${c.likedBy.length}亮` : ''}] ${cleanShortComment(c.content).slice(0, 36)}`;
      });

    const starsDesc =
      typeof stars === 'number' && Number.isFinite(stars)
        ? `当前用户给TA打了 ${(stars * 2).toFixed(1)}分（${stars}星）`
        : '当前用户暂未选星级';

    const scoreDesc =
      player.averageScore !== null
        ? `本周均分 ${player.averageScore.toFixed(1)}分（${player.ratingCount}次评分，热度${player.heatScore}）`
        : '本周暂无评分';

    const systemPrompt = [
      '你是「园区虎扑」熟人野球局的评论帮写搭子，帮球友生成3条直接能发到球员评论区的超短神评。',
      '严格要求：',
      '1. 仅输出1个合法紧凑JSON对象，不要解释或Markdown：{"options":[{"style":"夸夸","text":"6-16字熟人夸赞短评"},{"style":"整活","text":"6-16字善意玩梗短评"},{"style":"锐评","text":"6-16字精准球风锐评"}]}',
      '2. 每条严格 6~16 个汉字，口语自然有园区熟人球场味，结合该球员真实状态与现有热评梗，绝不编造不存在的赛事或比分。',
      '3. 严禁人身攻击，严禁提及账号、密码或推测匿名评论真实作者。',
    ].join('\n');

    const userPrompt = [
      `目标球手：${player.nickname}（#${player.jerseyNumber}），${scoreDesc}`,
      starsDesc,
      ...(sampleComments.length > 0 ? ['近期球友评论参考（已脱敏）：', ...sampleComments] : ['近期评论：暂无（可写首评开团梗）']),
      refresh ? '请换一批全新表达和角度，避免重复常见套话，直接输出JSON：' : '请直接输出3条不同风格的短评JSON：',
    ].join('\n');

    const estPromptTokens = estimateTokenCount(systemPrompt) + estimateTokenCount(userPrompt) + 12;

    let callStatus: AiCallStatus = 'completed';
    let callError: string | undefined;
    let rawContent = '';
    let exactPrompt: number | null = null;
    let exactCompletion: number | null = null;
    let exactTotal: number | null = null;

    try {
      const res = await this.executor({
        creds,
        systemPrompt,
        userPrompt,
        maxTokens: COMMENT_ASSIST_MAX_TOKENS,
        timeoutMs: COMMENT_ASSIST_TIMEOUT_MS,
        jsonMode: true,
      });
      rawContent = res.content ?? '';
      exactPrompt = typeof res.promptTokens === 'number' ? res.promptTokens : null;
      exactCompletion = typeof res.completionTokens === 'number' ? res.completionTokens : null;
      exactTotal = typeof res.totalTokens === 'number' ? res.totalTokens : null;

      const parsed = parseCommentAssistJson(rawContent, fallbackOptions);
      if (!parsed) {
        callStatus = 'error';
        callError = 'AI帮写短评 JSON 解析失败，已降级本地短句';
        return {
          playerId: player.id,
          options: fallbackOptions,
          source: 'fallback',
        };
      }

      this.setCached(cacheKey, parsed, this.nowFn());
      return {
        playerId: player.id,
        options: parsed.map((o) => ({ ...o })),
        source: 'ai',
      };
    } catch (err) {
      callStatus = 'error';
      const rawErr = err instanceof Error ? err.message : String(err ?? 'AI帮写生成失败');
      callError = rawErr.replace(/sk-[A-Za-z0-9._-]+/gi, 'sk-****').slice(0, 140);
      return {
        playerId: player.id,
        options: fallbackOptions,
        source: 'fallback',
      };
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

      this.aiStore.recordUsage({
        user,
        model: creds.model,
        enableThinking: false,
        promptTokens: finalPromptTokens,
        completionTokens: finalCompletionTokens,
        reasoningTokens: 0,
        totalTokens: finalTotalTokens,
        usageSource: hasExact ? 'exact' : 'estimated',
        ttftMs: durationMs,
        durationMs,
        status: callStatus,
        errorMessage: callError,
        presetTag: 'AI帮写',
        createdAt: new Date(finishedAtMs).toISOString(),
      });
    }
  }
}
