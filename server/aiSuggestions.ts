import OpenAI from 'openai';
import { estimateTokenCount, getShanghaiDateParts } from '../src/shared/aiAnalytics';
import { MAX_AI_SUGGESTIONS, normalizePromptKey } from '../src/shared/aiPrompts';
import {
  DINING_COST_MODE_LABELS,
  ROOM_MODE_CONFIGS,
  getDiningCapacity,
  getDiningMembers,
  isDiningRoom,
  sortLeaderboard,
} from '../src/shared/scoring';
import type {
  AiCallStatus,
  AiSuggestionItem,
  AiSuggestionsResponse,
  BootstrapResponse,
  PublicPlayer,
} from '../src/shared/types';
import type { AiStore } from './aiStore';
import { extractChunkWebSearchHit } from './aiWebSearch';

export const OPENING_LLM_TARGET_COUNT = 12;
export const FOLLOWUP_LLM_TARGET_COUNT = 5;
export const OPENING_CACHE_TTL_MS = 4 * 60 * 60 * 1000;
export const OPENING_ERROR_COOLDOWN_MS = 2 * 60 * 1000;
export const SUGGESTION_LLM_TIMEOUT_MS = 25_000;
export const OPENING_MAX_TOKENS = 2400;
export const FOLLOWUP_MAX_TOKENS = 1400;
const MIN_VALID_OPENING_ITEMS = 3;

const PRIVACY_DENY_PATTERN = /(登录账号|账号密码|密码是多少|匿名评论.*谁|谁匿名|真实作者)/;
const GENERIC_NON_PARK_SUGGESTION_PATTERN =
  /(?:拉伸清单|动态热身|赛前热身|球鞋选购|实战篮球鞋|选.*球鞋|护膝|护踝|补充电解质|赛后营养|单人特训|防拉伤|防崴脚|训练计划表)/;

export interface SuggestionLlmCallInput {
  creds: { apiKey: string; baseUrl: string; model: string };
  systemPrompt: string;
  userPrompt: string;
  maxTokens: number;
  timeoutMs: number;
  jsonMode?: boolean;
  enableSearch?: boolean;
  forcedSearch?: boolean;
  searchStrategy?: 'turbo' | 'standard' | 'pro';
  stream?: boolean;
}

export interface SuggestionLlmCallOutput {
  content: string;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
  webSearchUsed?: boolean;
}

export type SuggestionLlmExecutor = (
  input: SuggestionLlmCallInput,
) => Promise<SuggestionLlmCallOutput>;

interface OpeningCacheEntry {
  dateKey: string;
  modelKey: string;
  createdAtMs: number;
  items: AiSuggestionItem[];
}

interface OpeningInFlightEntry {
  dateKey: string;
  modelKey: string;
  promise: Promise<AiSuggestionsResponse>;
}

function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function extractJsonCandidates(rawText: string): string[] {
  const cleaned = stripThinkBlocks(rawText);
  if (!cleaned) return [];

  const candidates: string[] = [];

  // 1. Markdown fenced JSON blocks
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(cleaned)) !== null) {
    const inner = match[1]?.trim();
    if (inner) candidates.push(inner);
  }

  // 2. Whole cleaned text
  candidates.push(cleaned);

  // 3. First outermost {...} or [...] slice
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

  return candidates;
}

function cleanSingleLineText(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\s*(?:\d{1,2}[.)、]|[-*•])\s*/, '')
    .trim();
}

/**
 * Salvages completed `{...}` suggestion objects from a truncated JSON payload
 * (e.g. when the LLM hits max_tokens mid-item inside `"items":[...]`).
 * Uses a string- and escape-aware brace depth state machine and never throws.
 */
export function salvageTruncatedSuggestionObjects(rawText: string): unknown[] {
  const cleaned = stripThinkBlocks(rawText);
  if (!cleaned) return [];

  // Strip optional leading markdown fence header (e.g. ```json)
  const unfenced = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');

  // Locate start of items/suggestions/questions array if present, else first '['
  const arrayKeyMatch = /"(?:items|suggestions|questions)"\s*:\s*\[/i.exec(unfenced);
  let scanStart = -1;
  if (arrayKeyMatch) {
    scanStart = arrayKeyMatch.index + arrayKeyMatch[0].length;
  } else {
    const firstBracket = unfenced.indexOf('[');
    if (firstBracket !== -1) {
      scanStart = firstBracket + 1;
    }
  }
  if (scanStart < 0 || scanStart >= unfenced.length) return [];

  const salvaged: unknown[] = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let objStart = -1;

  for (let i = scanStart; i < unfenced.length; i += 1) {
    const ch = unfenced[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      if (depth === 0) {
        objStart = i;
      }
      depth += 1;
    } else if (ch === '}') {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && objStart !== -1) {
          const slice = unfenced.slice(objStart, i + 1);
          objStart = -1;
          try {
            const parsed = JSON.parse(slice) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              salvaged.push(parsed);
            }
          } catch {
            // Skip malformed object slice
          }
        }
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
  }

  return salvaged;
}

/**
 * Parses and strictly sanitizes LLM-returned suggestion JSON into safe AiSuggestionItem[].
 * Supports both full keys (tag/label/prompt/category) and compact keys (t/l/p/c),
 * and automatically salvages completed items if output JSON was truncated.
 * Never throws; returns [] on malformed payloads so callers fall back cleanly without retries.
 */
export function parseLlmSuggestionsJson(
  rawText: string,
  options: {
    idPrefix: string;
    defaultCategory: string;
    defaultTag: string;
    maxCount: number;
    excludePrompts?: string[];
  },
): AiSuggestionItem[] {
  const maxCount = Math.max(0, Math.min(MAX_AI_SUGGESTIONS, Math.trunc(options.maxCount)));
  if (maxCount === 0 || !rawText || typeof rawText !== 'string') return [];

  let parsedRawList: unknown[] | null = null;
  for (const candidate of extractJsonCandidates(rawText)) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (Array.isArray(parsed)) {
        parsedRawList = parsed;
        break;
      }
      if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        const arr = obj.items ?? obj.suggestions ?? obj.questions;
        if (Array.isArray(arr)) {
          parsedRawList = arr;
          break;
        }
      }
    } catch {
      // Try next JSON extraction candidate
    }
  }

  if (!parsedRawList || parsedRawList.length === 0) {
    const salvaged = salvageTruncatedSuggestionObjects(rawText);
    if (salvaged.length > 0) {
      parsedRawList = salvaged;
    }
  }

  if (!parsedRawList || parsedRawList.length === 0) return [];

  const excludeSet = new Set(
    (options.excludePrompts ?? []).map(normalizePromptKey).filter(Boolean),
  );
  const seenPrompts = new Set<string>();
  const seenLabels = new Set<string>();
  const items: AiSuggestionItem[] = [];

  for (const entry of parsedRawList) {
    if (items.length >= maxCount) break;

    let rawLabel = '';
    let rawPrompt = '';
    let rawTag = '';
    let rawCategory = '';

    if (typeof entry === 'string') {
      rawLabel = entry;
      rawPrompt = entry;
    } else if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      rawLabel =
        typeof rec.label === 'string'
          ? rec.label
          : typeof rec.l === 'string'
            ? rec.l
            : typeof rec.question === 'string'
              ? rec.question
              : typeof rec.q === 'string'
                ? rec.q
                : '';
      rawPrompt =
        typeof rec.prompt === 'string'
          ? rec.prompt
          : typeof rec.p === 'string'
            ? rec.p
            : rawLabel;
      rawTag = typeof rec.tag === 'string' ? rec.tag : typeof rec.t === 'string' ? rec.t : '';
      rawCategory =
        typeof rec.category === 'string'
          ? rec.category
          : typeof rec.c === 'string'
            ? rec.c
            : '';
    }

    const label = cleanSingleLineText(rawLabel).slice(0, 42);
    const prompt = cleanSingleLineText(rawPrompt || label).slice(0, 180);
    if (label.length < 6 || prompt.length < 6) continue;
    if (PRIVACY_DENY_PATTERN.test(label) || PRIVACY_DENY_PATTERN.test(prompt)) continue;
    if (
      GENERIC_NON_PARK_SUGGESTION_PATTERN.test(label) ||
      GENERIC_NON_PARK_SUGGESTION_PATTERN.test(prompt)
    ) {
      continue;
    }

    const lKey = normalizePromptKey(label);
    const pKey = normalizePromptKey(prompt);
    if (!lKey || !pKey) continue;
    if (excludeSet.has(lKey) || excludeSet.has(pKey)) continue;
    if (seenLabels.has(lKey) || seenPrompts.has(pKey)) continue;

    seenLabels.add(lKey);
    seenPrompts.add(pKey);

    const tag = cleanSingleLineText(rawTag).slice(0, 8) || options.defaultTag;
    const category = cleanSingleLineText(rawCategory).slice(0, 10) || options.defaultCategory;

    items.push({
      id: `${options.idPrefix}_${items.length + 1}_${lKey.slice(0, 10)}`,
      category,
      tag,
      label,
      prompt,
      source: 'llm',
    });
  }

  return items;
}

/**
 * Builds a compact, privacy-redacted park snapshot for low-token suggestion generation.
 */
function buildCompactParkSummary(bootstrap: BootstrapResponse): string {
  const heatRanked = sortLeaderboard(bootstrap.players, 'heat');
  const topHeat = heatRanked.slice(0, 15).map((p, idx) => {
    const score = p.averageScore !== null ? `${p.averageScore.toFixed(1)}分(${p.ratingCount}评)` : '未评';
    const comment = p.topComment?.content
      ? ` 「${p.topComment.content.replace(/\s+/g, ' ').slice(0, 20)}」`
      : '';
    return `${idx + 1}.${p.nickname}(#${p.jerseyNumber}) ${score} 热${p.heatScore}${comment}`;
  });

  const activeRooms = bootstrap.rooms.slice(0, 6).map((r) => {
    if (isDiningRoom(r)) {
      const members = getDiningMembers(r);
      const cap = getDiningCapacity(r);
      const cost = DINING_COST_MODE_LABELS[r.diningCostMode ?? 'aa'] ?? 'AA制';
      return `- [约饭/${cost}]《${r.title}》地点:${r.courtNote || '待定'} (${members.length}/${cap}人)`;
    }
    const modeLabel = ROOM_MODE_CONFIGS[r.mode]?.shortLabel ?? r.mode;
    const filled = r.redTeam.filter(Boolean).length + r.blueTeam.filter(Boolean).length;
    const total = r.teamSize * 2;
    return `- [${modeLabel}]《${r.title}》场地:${r.courtNote || '待定'} (${filled}/${total}人,${r.status === 'playing' ? '进行中' : '招人中'})`;
  });

  return [
    `日期:${bootstrap.currentDate}，在册球手:${bootstrap.players.length}人，活跃房间:${bootstrap.rooms.length}个`,
    '热门球手:',
    ...(topHeat.length > 0 ? topHeat : ['暂无球手数据']),
    '活跃约球/约饭房:',
    ...(activeRooms.length > 0 ? activeRooms : ['暂无活跃房间']),
  ].join('\n');
}

function degradeOptionalLlmParams(
  params: Record<string, unknown>,
  errorMsg: string,
): Record<string, unknown> | null {
  const next = { ...params };
  let changed = false;

  if (/stream_options|include_usage/i.test(errorMsg) && 'stream_options' in next) {
    delete next.stream_options;
    changed = true;
  }
  if (/response_format|json_object/i.test(errorMsg) && 'response_format' in next) {
    delete next.response_format;
    changed = true;
  }
  if (/search_options|forced_search|search_strategy/i.test(errorMsg) && 'search_options' in next) {
    delete next.search_options;
    changed = true;
  }
  if (/enable_search/i.test(errorMsg) && ('enable_search' in next || 'search_options' in next)) {
    delete next.enable_search;
    delete next.search_options;
    changed = true;
  }
  if (/enable_thinking/i.test(errorMsg) && 'enable_thinking' in next) {
    delete next.enable_thinking;
    changed = true;
  }

  // Staircase fallback when an OpenAI-compatible gateway returns a generic 400 on combined options
  if (
    !changed &&
    /unsupported|invalid|unknown|not allowed|not support|unrecognized|extra_forbidden|conflict|search|json|format|thinking|stream_options/i.test(
      errorMsg,
    )
  ) {
    if ('stream_options' in next) {
      delete next.stream_options;
      changed = true;
    } else if ('response_format' in next && 'enable_search' in next) {
      delete next.response_format;
      changed = true;
    } else if ('search_options' in next) {
      delete next.search_options;
      changed = true;
    } else if ('enable_search' in next) {
      delete next.enable_search;
      changed = true;
    } else if ('response_format' in next) {
      delete next.response_format;
      changed = true;
    } else if ('enable_thinking' in next) {
      delete next.enable_thinking;
      changed = true;
    }
  }

  return changed ? next : null;
}

export async function defaultSuggestionLlmExecutor(
  input: SuggestionLlmCallInput,
): Promise<SuggestionLlmCallOutput> {
  const openai = new OpenAI({
    apiKey: input.creds.apiKey,
    baseURL: input.creds.baseUrl,
    timeout: input.timeoutMs,
    maxRetries: 0,
  });

  const useStream = Boolean(input.stream);

  let activeParams: Record<string, unknown> = {
    model: input.creds.model,
    messages: [
      { role: 'system', content: input.systemPrompt },
      { role: 'user', content: input.userPrompt },
    ],
    max_tokens: input.maxTokens,
    temperature: 0.85,
    enable_thinking: false,
    ...(useStream ? { stream: true, stream_options: { include_usage: true } } : {}),
    ...(input.jsonMode ? { response_format: { type: 'json_object' } } : {}),
    ...(input.enableSearch
      ? {
          enable_search: true,
          search_options: {
            forced_search: Boolean(input.forcedSearch),
            search_strategy: input.searchStrategy ?? 'turbo',
          },
        }
      : {}),
  };

  const maxCompatRetries = 4;

  if (useStream) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error(`Request timed out after ${input.timeoutMs}ms`));
    }, input.timeoutMs);
    timer.unref?.();

    try {
      for (let attempt = 0; attempt <= maxCompatRetries; attempt += 1) {
        try {
          const stream = (await openai.chat.completions.create(
            activeParams as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming,
            { signal: controller.signal },
          )) as unknown as AsyncIterable<Record<string, unknown>>;

          let content = '';
          let promptTokens: number | null = null;
          let completionTokens: number | null = null;
          let totalTokens: number | null = null;
          let detectedWebSearch = false;

          for await (const chunk of stream) {
            if (extractChunkWebSearchHit(chunk).hit) {
              detectedWebSearch = true;
            }
            const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
            const firstChoice = choices[0] as
              | { delta?: { content?: string | null }; message?: { content?: string | null } }
              | undefined;
            const deltaText =
              typeof firstChoice?.delta?.content === 'string'
                ? firstChoice.delta.content
                : typeof firstChoice?.message?.content === 'string'
                  ? firstChoice.message.content
                  : '';
            if (deltaText) {
              content += deltaText;
            }
            const usage = chunk.usage as
              | {
                  prompt_tokens?: number;
                  completion_tokens?: number;
                  total_tokens?: number;
                }
              | undefined
              | null;
            if (usage && typeof usage === 'object') {
              if (typeof usage.prompt_tokens === 'number') promptTokens = usage.prompt_tokens;
              if (typeof usage.completion_tokens === 'number') {
                completionTokens = usage.completion_tokens;
              }
              if (typeof usage.total_tokens === 'number') totalTokens = usage.total_tokens;
            }
          }

          return {
            content,
            promptTokens,
            completionTokens,
            totalTokens,
            webSearchUsed: detectedWebSearch || Boolean(activeParams.enable_search),
          };
        } catch (err) {
          if (controller.signal.aborted) {
            throw new Error(`Request timed out after ${input.timeoutMs}ms`);
          }
          const status =
            err && typeof err === 'object' && 'status' in err
              ? (err as { status?: unknown }).status
              : undefined;
          const msg = err instanceof Error ? err.message : String(err ?? '');
          if (status === 400 && attempt < maxCompatRetries) {
            const degraded = degradeOptionalLlmParams(activeParams, msg);
            if (degraded) {
              activeParams = degraded;
              continue;
            }
          }
          throw err;
        }
      }
      throw new Error('模型未返回有效响应');
    } finally {
      clearTimeout(timer);
    }
  }

  let completion: OpenAI.Chat.Completions.ChatCompletion | null = null;

  for (let attempt = 0; attempt <= maxCompatRetries; attempt += 1) {
    try {
      completion = (await openai.chat.completions.create(
        activeParams as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming,
      )) as OpenAI.Chat.Completions.ChatCompletion;
      break;
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'status' in err
          ? (err as { status?: unknown }).status
          : undefined;
      const msg = err instanceof Error ? err.message : String(err ?? '');
      if (status === 400 && attempt < maxCompatRetries) {
        const degraded = degradeOptionalLlmParams(activeParams, msg);
        if (degraded) {
          activeParams = degraded;
          continue;
        }
      }
      throw err;
    }
  }

  if (!completion) {
    throw new Error('模型未返回有效响应');
  }

  return {
    content: completion.choices?.[0]?.message?.content ?? '',
    promptTokens: completion.usage?.prompt_tokens ?? null,
    completionTokens: completion.usage?.completion_tokens ?? null,
    totalTokens: completion.usage?.total_tokens ?? null,
    webSearchUsed: Boolean(activeParams.enable_search),
  };
}

export class AiSuggestionService {
  private readonly aiStore: AiStore;
  private readonly executor: SuggestionLlmExecutor;
  private readonly nowFn: () => number;
  private readonly openingCacheTtlMs: number;
  private readonly errorCooldownMs: number;

  private openingCache: OpeningCacheEntry | null = null;
  private openingInFlight: OpeningInFlightEntry | null = null;
  private openingCooldownUntilMs = 0;
  private followUpInFlightUsers = new Set<string>();

  constructor(options: {
    aiStore: AiStore;
    executor?: SuggestionLlmExecutor;
    nowFn?: () => number;
    openingCacheTtlMs?: number;
    errorCooldownMs?: number;
  }) {
    this.aiStore = options.aiStore;
    this.executor = options.executor ?? defaultSuggestionLlmExecutor;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.openingCacheTtlMs = options.openingCacheTtlMs ?? OPENING_CACHE_TTL_MS;
    this.errorCooldownMs = options.errorCooldownMs ?? OPENING_ERROR_COOLDOWN_MS;
  }

  public invalidateCache(): void {
    this.openingCache = null;
    this.openingInFlight = null;
    this.openingCooldownUntilMs = 0;
  }

  private getModelKey(creds: { baseUrl: string; model: string }): string {
    return `${creds.baseUrl}|${creds.model}`;
  }

  public getCachedOpeningSnapshot(
    dateKey: string,
    modelKey: string,
    nowMs: number = this.nowFn(),
  ): AiSuggestionItem[] {
    const cache = this.openingCache;
    if (!cache) return [];
    if (cache.dateKey !== dateKey || cache.modelKey !== modelKey) return [];
    if (nowMs - cache.createdAtMs >= this.openingCacheTtlMs) return [];
    return cache.items.map((item) => ({ ...item }));
  }

  /**
   * Returns park-wide shared opening suggestions.
   * - Cache hit: 0 upstream LLM calls, 0 quota deduction, 0 usage logs.
   * - Concurrent miss: single-flight promise coalescing (only 1 LLM call).
   * - Error / quota exceeded / cooldown: returns graceful fallback without retrying.
   */
  public async getOpeningSuggestions(params: {
    user: PublicPlayer;
    bootstrap: BootstrapResponse;
  }): Promise<AiSuggestionsResponse> {
    const { user, bootstrap } = params;
    const nowMs = this.nowFn();
    const dateKey = getShanghaiDateParts(nowMs).dateKey;

    const access = this.aiStore.checkUserCanAccessAi(user);
    if (!access.ok) {
      return {
        items: [],
        source: 'fallback',
        degraded: true,
        reason: 'access_denied',
        cacheDateKey: dateKey,
      };
    }

    const creds = this.aiStore.getRuntimeCredentials();
    if (!creds) {
      return {
        items: [],
        source: 'fallback',
        degraded: true,
        reason: 'unconfigured',
        cacheDateKey: dateKey,
      };
    }

    const modelKey = this.getModelKey(creds);

    // 1. Shared cache hit -> instant return with zero cost
    const cached = this.getCachedOpeningSnapshot(dateKey, modelKey, nowMs);
    if (cached.length > 0) {
      return {
        items: cached,
        source: 'cache',
        cacheDateKey: dateKey,
      };
    }

    // 2. Single-flight coalescing -> join in-progress generation without extra LLM calls or quota
    if (
      this.openingInFlight &&
      this.openingInFlight.dateKey === dateKey &&
      this.openingInFlight.modelKey === modelKey
    ) {
      const sharedRes = await this.openingInFlight.promise;
      return {
        ...sharedRes,
        items: sharedRes.items.map((item) => ({ ...item })),
        source: sharedRes.items.length > 0 ? 'cache' : 'fallback',
      };
    }

    // 3. Circuit-breaker error cooldown -> skip upstream call cleanly
    if (nowMs < this.openingCooldownUntilMs) {
      return {
        items: [],
        source: 'fallback',
        degraded: true,
        reason: 'cooldown',
        cacheDateKey: dateKey,
      };
    }

    // 4. Quota & rate-limit check (shared with chat limits, only charged on real upstream call)
    const gate = this.aiStore.checkUserCanChat(user, nowMs, { checkActiveStream: false });
    if (!gate.ok) {
      return {
        items: [],
        source: 'fallback',
        degraded: true,
        reason: 'quota_limited',
        cacheDateKey: dateKey,
      };
    }

    const taskPromise = this.runOpeningGeneration({
      user,
      bootstrap,
      creds,
      dateKey,
      modelKey,
    });

    this.openingInFlight = { dateKey, modelKey, promise: taskPromise };
    try {
      return await taskPromise;
    } finally {
      if (this.openingInFlight?.promise === taskPromise) {
        this.openingInFlight = null;
      }
    }
  }

  private async runOpeningGeneration(params: {
    user: PublicPlayer;
    bootstrap: BootstrapResponse;
    creds: { apiKey: string; baseUrl: string; model: string };
    dateKey: string;
    modelKey: string;
  }): Promise<AiSuggestionsResponse> {
    const { user, bootstrap, creds, dateKey, modelKey } = params;
    const startedAtMs = this.nowFn();
    const compactPark = buildCompactParkSummary(bootstrap);

    const systemPrompt = [
      '你是「园区虎扑」篮球社区的灵感推荐官，负责给「猜你想问」生成贴合本园区实时数据的提问建议。',
      '严格要求：',
      `1. 仅输出合法紧凑 JSON，格式为 {"items":[{"t":"2-4字标签","l":"12-24字展示问句","p":"完整清晰可直接发给AI球探的提问"}]}，不要输出任何额外解释文字。`,
      `2. 生成 ${OPENING_LLM_TARGET_COUNT} 条互不重复、强绑定本园区数据的提问，聚焦：园区榜单球手点评、真实球手对比、约球/约饭局阵容分析、热评解读、分队搭配等。`,
      '3. 严禁生成与园区数据无关的通用话题（禁止拉伸、热身、球鞋选购、饮食营养、个人训练表等），也不要在问题里强制要求「用表格」回答。',
      '4. 必须引用下方真实球手昵称、热评或约球/约饭房间名，绝不编造不存在的球手或房间，绝不涉及账号、密码或匿名评论真实作者。',
      '5. 不要生成“我的个人球探报告”这类单人视角问题（全站球友共享此题库）。',
    ].join('\n');

    const userPrompt = `【今日园区实时摘要】\n${compactPark}\n\n请直接输出 ${OPENING_LLM_TARGET_COUNT} 条新鲜不重复的 JSON 问题列表。`;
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
        maxTokens: OPENING_MAX_TOKENS,
        timeoutMs: SUGGESTION_LLM_TIMEOUT_MS,
        jsonMode: true,
      });
      rawContent = res.content ?? '';
      exactPrompt = typeof res.promptTokens === 'number' ? res.promptTokens : null;
      exactCompletion = typeof res.completionTokens === 'number' ? res.completionTokens : null;
      exactTotal = typeof res.totalTokens === 'number' ? res.totalTokens : null;

      const items = parseLlmSuggestionsJson(rawContent, {
        idPrefix: `llm_open_${dateKey.replace(/-/g, '')}`,
        defaultCategory: 'AI灵感',
        defaultTag: '园区推荐',
        maxCount: OPENING_LLM_TARGET_COUNT,
      });

      if (items.length < MIN_VALID_OPENING_ITEMS) {
        callStatus = 'error';
        callError = '推荐问题 JSON 解析条数不足，已降级本地题库';
        this.openingCooldownUntilMs = this.nowFn() + this.errorCooldownMs;
        return {
          items: [],
          source: 'fallback',
          degraded: true,
          reason: 'parse_failed',
          cacheDateKey: dateKey,
        };
      }

      this.openingCache = {
        dateKey,
        modelKey,
        createdAtMs: this.nowFn(),
        items,
      };
      this.openingCooldownUntilMs = 0;

      return {
        items: items.map((item) => ({ ...item })),
        source: 'llm',
        cacheDateKey: dateKey,
      };
    } catch (err) {
      callStatus = 'error';
      callError = err instanceof Error ? err.message.slice(0, 140) : '生成推荐问题失败';
      this.openingCooldownUntilMs = this.nowFn() + this.errorCooldownMs;
      return {
        items: [],
        source: 'fallback',
        degraded: true,
        reason: 'upstream_error',
        cacheDateKey: dateKey,
      };
    } finally {
      const durationMs = Math.max(1, this.nowFn() - startedAtMs);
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
        presetTag: '猜你想问',
        createdAt: new Date(this.nowFn()).toISOString(),
      });
    }
  }

  /**
   * Generates up to FOLLOWUP_LLM_TARGET_COUNT contextual follow-up questions in a single non-thinking LLM call.
   * Also attaches cached park-wide opening suggestions (if available) for free deduplicated padding up to 30 items.
   */
  public async getFollowUpSuggestions(params: {
    user: PublicPlayer;
    bootstrap: BootstrapResponse;
    lastUserText: string;
    lastAssistantText: string;
    presetTag?: string;
    askedPrompts?: string[];
  }): Promise<AiSuggestionsResponse> {
    const { user, bootstrap, presetTag } = params;
    const nowMs = this.nowFn();
    const dateKey = getShanghaiDateParts(nowMs).dateKey;

    const access = this.aiStore.checkUserCanAccessAi(user);
    if (!access.ok) {
      return {
        items: [],
        sharedOpeningItems: [],
        source: 'fallback',
        degraded: true,
        reason: 'access_denied',
        cacheDateKey: dateKey,
      };
    }

    const creds = this.aiStore.getRuntimeCredentials();
    if (!creds) {
      return {
        items: [],
        sharedOpeningItems: [],
        source: 'fallback',
        degraded: true,
        reason: 'unconfigured',
        cacheDateKey: dateKey,
      };
    }

    const modelKey = this.getModelKey(creds);
    const sharedOpeningItems = this.getCachedOpeningSnapshot(dateKey, modelKey, nowMs);

    const lastUserText = (params.lastUserText ?? '').trim().slice(0, 300);
    const lastAssistantText = (params.lastAssistantText ?? '').trim().slice(0, 800);
    const askedPrompts = (Array.isArray(params.askedPrompts) ? params.askedPrompts : [])
      .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      .slice(-12)
      .map((p) => p.trim().slice(0, 100));

    if (!lastUserText && !lastAssistantText) {
      return {
        items: [],
        sharedOpeningItems,
        source: 'fallback',
        degraded: true,
        reason: 'empty_context',
        cacheDateKey: dateKey,
      };
    }

    // Per-user concurrency guard so rapid/duplicate clicks cannot spawn parallel LLM calls
    if (this.followUpInFlightUsers.has(user.id)) {
      return {
        items: [],
        sharedOpeningItems,
        source: 'fallback',
        degraded: true,
        reason: 'in_flight',
        cacheDateKey: dateKey,
      };
    }

    const gate = this.aiStore.checkUserCanChat(user, nowMs, { checkActiveStream: false });
    if (!gate.ok) {
      return {
        items: [],
        sharedOpeningItems,
        source: 'fallback',
        degraded: true,
        reason: 'quota_limited',
        cacheDateKey: dateKey,
      };
    }

    this.followUpInFlightUsers.add(user.id);
    const startedAtMs = this.nowFn();
    const compactPark = buildCompactParkSummary(bootstrap);

    const systemPrompt = [
      '你是「园区虎扑」AI 球探的追问推荐助手，根据刚刚结束的这轮对话，生成自然、贴合园区真实数据的追问问题。',
      '严格要求：',
      `1. 仅输出合法紧凑 JSON，格式为 {"items":[{"t":"2-4字标签","l":"12-24字简短追问","p":"完整清晰可直接发给AI球探的追问"}]}，不要输出任何额外文字。`,
      `2. 生成 ${FOLLOWUP_LLM_TARGET_COUNT} 条互不重复的园区向追问（如对位限制、点名园区真实球手对比、约球/约饭延展、热评深挖等），不要强制要求用表格，不要扯到拉伸/热身/球鞋/饮食等无关通用话题。`,
      '3. 绝不重复用户已经问过的问题，绝不编造不存在的球手或房间，绝不涉及账号、密码或匿名评论真实作者。',
    ].join('\n');

    const userPrompt = [
      presetTag ? `当前话题标签：${presetTag.slice(0, 24)}` : '',
      `【用户刚刚提问】\n${lastUserText || '（无）'}`,
      `【AI 球探刚刚回复摘要】\n${lastAssistantText || '（无）'}`,
      askedPrompts.length > 0 ? `【本会话已问过（请避开重复）】\n- ${askedPrompts.join('\n- ')}` : '',
      `【当前园区参考摘要】\n${compactPark}`,
      `请直接输出 ${FOLLOWUP_LLM_TARGET_COUNT} 条追问 JSON。`,
    ]
      .filter(Boolean)
      .join('\n\n');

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
        maxTokens: FOLLOWUP_MAX_TOKENS,
        timeoutMs: SUGGESTION_LLM_TIMEOUT_MS,
        jsonMode: true,
      });
      rawContent = res.content ?? '';
      exactPrompt = typeof res.promptTokens === 'number' ? res.promptTokens : null;
      exactCompletion = typeof res.completionTokens === 'number' ? res.completionTokens : null;
      exactTotal = typeof res.totalTokens === 'number' ? res.totalTokens : null;

      const items = parseLlmSuggestionsJson(rawContent, {
        idPrefix: `llm_fu_${startedAtMs.toString(36)}`,
        defaultCategory: '追问',
        defaultTag: '深度追问',
        maxCount: FOLLOWUP_LLM_TARGET_COUNT,
        excludePrompts: askedPrompts,
      });

      if (items.length === 0) {
        callStatus = 'error';
        callError = '追问 JSON 解析为空，已降级本地题库';
        return {
          items: [],
          sharedOpeningItems,
          source: 'fallback',
          degraded: true,
          reason: 'parse_failed',
          cacheDateKey: dateKey,
        };
      }

      return {
        items,
        sharedOpeningItems,
        source: 'llm',
        cacheDateKey: dateKey,
      };
    } catch (err) {
      callStatus = 'error';
      callError = err instanceof Error ? err.message.slice(0, 140) : '生成追问失败';
      return {
        items: [],
        sharedOpeningItems,
        source: 'fallback',
        degraded: true,
        reason: 'upstream_error',
        cacheDateKey: dateKey,
      };
    } finally {
      this.followUpInFlightUsers.delete(user.id);
      const durationMs = Math.max(1, this.nowFn() - startedAtMs);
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
        presetTag: '追问推荐',
        createdAt: new Date(this.nowFn()).toISOString(),
      });
    }
  }
}
