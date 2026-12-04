import fs from 'node:fs';
import path from 'node:path';
import { estimateTokenCount, getShanghaiDateParts } from '../src/shared/aiAnalytics';
import type {
  AiCallStatus,
  AiUsageSource,
  BootstrapResponse,
  DailyCommentPromptPack,
  DailyCommentPromptsAdminStatus,
  PublicPlayer,
} from '../src/shared/types';
import type { AiStore } from './aiStore';
import {
  defaultSuggestionLlmExecutor,
  type SuggestionLlmExecutor,
} from './aiSuggestions';

export const DAILY_TAG_BUCKET_TARGET = 15;
export const DAILY_UNRATED_PROMPT_TARGET = 20;
export const DAILY_COMMENT_PROMPTS_MAX_TOKENS = 960;
export const DAILY_COMMENT_PROMPTS_TIMEOUT_MS = 20_000;
const MIN_TOTAL_VALID_TAGS = 6;
const MIN_VALID_PROMPTS = 4;
const STORE_VERSION = 1;

const PRIVACY_DENY_PATTERN =
  /(登录账号|账号密码|密码是多少|匿名评论.*谁|谁匿名|真实作者|微信号|手机号|身份证|真实姓名)/;

const WEEKDAY_LABELS = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

const DAILY_STYLE_THEMES = [
  '复古NBA名宿与硬核球评',
  'CBA喜剧名场面与熟人互损',
  '末节大心脏与绝杀硬解',
  '铁血防守大闸与打铁文学',
  '园区野球夜场与赛后宵夜局',
  '季后赛高强度对抗与体能梗',
  '三分雨射手与空间魔法',
  '团队组织喂饼与球商拉满',
  '养生篮球与场边吃瓜氛围',
  '五大囧欢乐整活与反转夸奖',
] as const;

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
  lastStatus: 'idle' | 'completed' | 'error';
  lastError: string | null;
  model: string | null;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    usageSource: AiUsageSource;
  } | null;
  praise: string[];
  roast: string[];
  neutral: string[];
  unratedPrompts: string[];
}

export interface ParsedDailyCommentPack {
  praise: string[];
  roast: string[];
  neutral: string[];
  unratedPrompts: string[];
}

function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function extractFencedBodies(text: string): string[] {
  const bodies: string[] = [];
  const regex = /```(?:json|text|txt)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const inner = match[1]?.trim();
    if (inner) bodies.push(inner);
  }
  return bodies;
}

function cleanItemText(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\s*(?:\d{1,2}[.)、]|[-*•])\s*/, '')
    .replace(/^["'“”‘’「」『』]+|["'“”‘’「」『』]+$/g, '')
    .trim();
}

function sanitizeList(
  rawItems: string[],
  minLen: number,
  maxLen: number,
  maxCount: number,
  globalSeen?: Set<string>,
): string[] {
  const localSeen = new Set<string>();
  const out: string[] = [];

  for (const raw of rawItems) {
    if (out.length >= maxCount) break;
    const item = cleanItemText(raw);
    if (item.length < minLen || item.length > maxLen) continue;
    if (PRIVACY_DENY_PATTERN.test(item)) continue;
    const key = item.toLowerCase();
    if (localSeen.has(key)) continue;
    if (globalSeen?.has(key)) continue;
    localSeen.add(key);
    globalSeen?.add(key);
    out.push(item);
  }
  return out;
}

function splitCompactRow(body: string): string[] {
  const normalized = body.replace(/｜/g, '|');
  if (normalized.includes('|')) {
    return normalized.split('|');
  }
  if (normalized.includes('、')) {
    return normalized.split('、');
  }
  return normalized.split(/[，,；;]/);
}

function tryParseJsonPack(cleaned: string): {
  praise: string[];
  roast: string[];
  neutral: string[];
  unratedPrompts: string[];
} | null {
  const candidates: string[] = [...extractFencedBodies(cleaned), cleaned];
  const firstObj = cleaned.indexOf('{');
  const lastObj = cleaned.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    candidates.push(cleaned.slice(firstObj, lastObj + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const obj = parsed as Record<string, unknown>;
      const toStrings = (val: unknown): string[] => {
        if (Array.isArray(val)) {
          return val.filter((v): v is string => typeof v === 'string');
        }
        if (typeof val === 'string') {
          return splitCompactRow(val);
        }
        return [];
      };
      const praise = toStrings(obj.p ?? obj.P ?? obj.praise ?? obj['夸赞']);
      const roast = toStrings(obj.r ?? obj.R ?? obj.roast ?? obj['吐槽']);
      const neutral = toStrings(obj.n ?? obj.N ?? obj.neutral ?? obj['中立']);
      const unratedPrompts = toStrings(
        obj.g ?? obj.G ?? obj.prompts ?? obj.guides ?? obj.unratedPrompts ?? obj['引导语'],
      );
      if (praise.length + roast.length + neutral.length + unratedPrompts.length > 0) {
        return { praise, roast, neutral, unratedPrompts };
      }
    } catch {
      // Ignore malformed JSON candidate
    }
  }
  return null;
}

function resolveSectionBucket(rawHeader: string): 'p' | 'r' | 'n' | 'g' | null {
  const h = rawHeader.replace(/[*_`（）()【】[\]\s]/g, '').toLowerCase();
  if (h === 'p' || h === 'praise' || h.startsWith('夸')) return 'p';
  if (h === 'r' || h === 'roast' || h.startsWith('吐槽') || h.startsWith('玩梗')) return 'r';
  if (h === 'n' || h === 'neutral' || h.startsWith('中立')) return 'n';
  if (
    h === 'g' ||
    h === 'guide' ||
    h === 'guides' ||
    h === 'prompt' ||
    h === 'prompts' ||
    h.includes('引导')
  ) {
    return 'g';
  }
  return null;
}

/**
 * Parses compact JSON (`{"p":[...],"r":[...],"n":[...],"g":[...]}`) as primary format,
 * with fallbacks for labeled pipe/comma lines (`P:/R:/N:/G:` or Chinese headers)
 * and bare 4-line delimited output. Never throws.
 */
export function parseDailyCommentPackOutput(rawText: string): ParsedDailyCommentPack {
  if (!rawText || typeof rawText !== 'string') {
    return { praise: [], roast: [], neutral: [], unratedPrompts: [] };
  }

  const cleaned = stripThinkBlocks(rawText);
  if (!cleaned) {
    return { praise: [], roast: [], neutral: [], unratedPrompts: [] };
  }

  let rawPraise: string[] = [];
  let rawRoast: string[] = [];
  let rawNeutral: string[] = [];
  let rawPrompts: string[] = [];

  // 1. Primary: compact JSON object
  const jsonParsed = tryParseJsonPack(cleaned);
  if (jsonParsed) {
    rawPraise = jsonParsed.praise;
    rawRoast = jsonParsed.roast;
    rawNeutral = jsonParsed.neutral;
    rawPrompts = jsonParsed.unratedPrompts;
  } else {
    // 2. Fallback: labeled lines (P:/R:/N:/G: or 夸赞:/吐槽:/中立:/引导语:, single-line or multi-line)
    const fenced = extractFencedBodies(cleaned);
    const bodyText = fenced[0] ?? cleaned;
    const lines = bodyText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let currentBucket: 'p' | 'r' | 'n' | 'g' | null = null;

    const pushToBucket = (bucket: 'p' | 'r' | 'n' | 'g', parts: string[]) => {
      if (bucket === 'p') rawPraise.push(...parts);
      else if (bucket === 'r') rawRoast.push(...parts);
      else if (bucket === 'n') rawNeutral.push(...parts);
      else rawPrompts.push(...parts);
    };

    for (const line of lines) {
      const stripped = line.replace(/^(?:[-*•]|\d{1,2}[.)、])\s*/, '').trim();
      const colonMatch = stripped.match(/^([^:：]{1,16})\s*[:：]\s*(.*)$/);
      if (colonMatch) {
        const bucket = resolveSectionBucket(colonMatch[1]);
        if (bucket) {
          currentBucket = bucket;
          const rest = colonMatch[2].trim();
          if (rest) pushToBucket(bucket, splitCompactRow(rest));
          continue;
        }
      }
      if (currentBucket) {
        pushToBucket(currentBucket, splitCompactRow(stripped));
      }
    }

    // 3. Last-resort fallback: exactly 4 unlabeled delimited lines mapped to P/R/N/G
    if (
      rawPraise.length + rawRoast.length + rawNeutral.length + rawPrompts.length === 0 &&
      lines.length === 4 &&
      lines.slice(0, 3).every((l) => /[|｜、,，]/.test(l))
    ) {
      rawPraise = splitCompactRow(lines[0]);
      rawRoast = splitCompactRow(lines[1]);
      rawNeutral = splitCompactRow(lines[2]);
      rawPrompts = splitCompactRow(lines[3]);
    }
  }

  // Enforce cross-bucket uniqueness across tags (praise > roast > neutral)
  const seenTags = new Set<string>();
  const praise = sanitizeList(rawPraise, 2, 18, DAILY_TAG_BUCKET_TARGET, seenTags);
  const roast = sanitizeList(rawRoast, 2, 18, DAILY_TAG_BUCKET_TARGET, seenTags);
  const neutral = sanitizeList(rawNeutral, 2, 18, DAILY_TAG_BUCKET_TARGET, seenTags);
  const unratedPrompts = sanitizeList(rawPrompts, 6, 28, DAILY_UNRATED_PROMPT_TARGET);

  return { praise, roast, neutral, unratedPrompts };
}

function getSeasonLabel(month: number): string {
  if (month >= 3 && month <= 5) return '春';
  if (month >= 6 && month <= 8) return '夏';
  if (month >= 9 && month <= 11) return '秋';
  return '冬';
}

function pickDailyStyleTheme(dateKey: string): string {
  let hash = 2166136261;
  for (let i = 0; i < dateKey.length; i++) {
    hash ^= dateKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return DAILY_STYLE_THEMES[hash % DAILY_STYLE_THEMES.length];
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts anonymized, compact park basketball vibe snippets from recent high-like comments.
 * Strictly strips player nicknames / accounts / jersey numbers and caps total length <= 80 chars
 * to keep input tokens ultra-low and prevent player-specific leakage into shared cards.
 */
export function buildCompactParkVibeSnippets(bootstrap?: BootstrapResponse | null): string {
  if (!bootstrap) return '';

  const nicknamesToStrip = Array.from(
    new Set(
      (bootstrap.players ?? [])
        .map((p) => p.nickname?.trim())
        .filter((name): name is string => Boolean(name && name.length >= 2)),
    ),
  ).sort((a, b) => b.length - a.length);

  const rawComments: Array<{ content: string; likes: number }> = [];
  const commentsByPlayer = bootstrap.commentsByPlayer ?? {};
  for (const list of Object.values(commentsByPlayer)) {
    for (const c of list ?? []) {
      if (c?.content) {
        rawComments.push({
          content: c.content,
          likes: Array.isArray(c.likedBy) ? c.likedBy.length : 0,
        });
      }
    }
  }
  if (rawComments.length === 0) {
    for (const p of bootstrap.players ?? []) {
      if (p.topComment?.content) {
        rawComments.push({
          content: p.topComment.content,
          likes: p.topComment.likeCount ?? 0,
        });
      }
    }
  }

  rawComments.sort((a, b) => b.likes - a.likes);

  const snippets: string[] = [];
  const seen = new Set<string>();
  let totalChars = 0;

  for (const entry of rawComments) {
    if (snippets.length >= 5 || totalChars >= 76) break;
    let text = entry.content
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/@\S+/g, '')
      .replace(/#\d{1,3}/g, '')
      .trim();

    for (const name of nicknamesToStrip) {
      if (text.includes(name)) {
        text = text.replace(new RegExp(escapeRegExp(name), 'g'), '');
      }
    }

    text = text
      .replace(/\s+/g, ' ')
      .replace(/^[，,。.!！?？：:；;、\s]+|[，,。.!！?？：:；;、\s]+$/g, '')
      .trim();

    if (text.length < 3) continue;
    if (PRIVACY_DENY_PATTERN.test(text)) continue;

    const short = text.slice(0, 14);
    if (seen.has(short)) continue;
    if (totalChars + short.length > 80) continue;

    seen.add(short);
    snippets.push(short);
    totalChars += short.length + 1;
  }

  return snippets.join('/');
}

export function buildDailyCommentPromptRequest(params: {
  dateKey: string;
  month: number;
  dayOfWeek: number;
  vibeSnippets?: string;
}): { systemPrompt: string; userPrompt: string } {
  const weekday = WEEKDAY_LABELS[params.dayOfWeek] ?? '';
  const season = getSeasonLabel(params.month);
  const theme = pickDailyStyleTheme(params.dateKey);

  const systemPrompt = [
    '你是园区虎扑篮球社区文案官。严格只输出1个合法JSON对象，不要解释或Markdown：',
    `{"p":[${DAILY_TAG_BUCKET_TARGET}个夸球手热词,2-9字],"r":[${DAILY_TAG_BUCKET_TARGET}个善意吐槽玩梗热词,2-9字],"n":[${DAILY_TAG_BUCKET_TARGET}个中立球风热词,2-9字],"g":[${DAILY_UNRATED_PROMPT_TARGET}句邀请球友给TA打分/写锐评的引导语,10-20字]}`,
    '格式示例：{"p":["三分雨","攻防一体"],"r":["手感冰凉","眼神防守"],"n":["慢热稳健","蓝领拼图"],"g":["今天手感滚烫还是打铁？点我开评","是园区MVP还是卧底？来打首分"]}',
    '要求：接地气NBA/CBA/虎扑/熟人野球风，g必须是引导打分或评论的互动句，不提具体人名、账号或隐私，全员通用、互不重复。',
  ].join('\n');

  const userLines = [
    `日期:${params.dateKey}(${weekday}·${season}) 风格:${theme}`,
    params.vibeSnippets ? `近期球场氛围灵感:${params.vibeSnippets}` : '',
    `请直接输出包含 p(${DAILY_TAG_BUCKET_TARGET})、r(${DAILY_TAG_BUCKET_TARGET})、n(${DAILY_TAG_BUCKET_TARGET})、g(${DAILY_UNRATED_PROMPT_TARGET}) 的紧凑JSON：`,
  ].filter(Boolean);

  return {
    systemPrompt,
    userPrompt: userLines.join('\n'),
  };
}

function createEmptyDiskState(): DailyCommentPromptsDiskState {
  return {
    version: STORE_VERSION,
    generatedDateKey: null,
    generatedAt: null,
    lastAttemptDateKey: null,
    lastAttemptAt: null,
    lastStatus: 'idle',
    lastError: null,
    model: null,
    tokenUsage: null,
    praise: [],
    roast: [],
    neutral: [],
    unratedPrompts: [],
  };
}

export class DailyCommentPromptService {
  private readonly aiStore: AiStore;
  private readonly executor: SuggestionLlmExecutor;
  private readonly nowFn: () => number;
  private readonly dataDir: string;
  private readonly storeFile: string;
  private state: DailyCommentPromptsDiskState;
  private inFlightPromise: Promise<DailyCommentPromptsAdminStatus> | null = null;
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: {
    aiStore: AiStore;
    executor?: SuggestionLlmExecutor;
    nowFn?: () => number;
    dataDir?: string;
  }) {
    this.aiStore = options.aiStore;
    this.executor = options.executor ?? defaultSuggestionLlmExecutor;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.dataDir = options.dataDir ? path.resolve(options.dataDir) : this.aiStore.getDataDir();
    this.storeFile = path.join(this.dataDir, 'ai-comment-prompts.json');
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): DailyCommentPromptsDiskState {
    try {
      if (fs.existsSync(this.storeFile)) {
        const raw = fs.readFileSync(this.storeFile, 'utf8');
        const parsed = JSON.parse(raw) as Partial<DailyCommentPromptsDiskState>;
        const cleanArr = (arr: unknown, minLen: number, maxLen: number, cap: number): string[] =>
          Array.isArray(arr)
            ? sanitizeList(
                arr.filter((x): x is string => typeof x === 'string'),
                minLen,
                maxLen,
                cap,
              )
            : [];

        const seen = new Set<string>();
        const praise = Array.isArray(parsed.praise)
          ? sanitizeList(
              parsed.praise.filter((x): x is string => typeof x === 'string'),
              2,
              18,
              DAILY_TAG_BUCKET_TARGET,
              seen,
            )
          : [];
        const roast = Array.isArray(parsed.roast)
          ? sanitizeList(
              parsed.roast.filter((x): x is string => typeof x === 'string'),
              2,
              18,
              DAILY_TAG_BUCKET_TARGET,
              seen,
            )
          : [];
        const neutral = Array.isArray(parsed.neutral)
          ? sanitizeList(
              parsed.neutral.filter((x): x is string => typeof x === 'string'),
              2,
              18,
              DAILY_TAG_BUCKET_TARGET,
              seen,
            )
          : [];
        const unratedPrompts = cleanArr(parsed.unratedPrompts, 6, 28, DAILY_UNRATED_PROMPT_TARGET);

        const lastStatus =
          parsed.lastStatus === 'completed' || parsed.lastStatus === 'error'
            ? parsed.lastStatus
            : 'idle';

        return {
          version: STORE_VERSION,
          generatedDateKey:
            typeof parsed.generatedDateKey === 'string' ? parsed.generatedDateKey : null,
          generatedAt: typeof parsed.generatedAt === 'string' ? parsed.generatedAt : null,
          lastAttemptDateKey:
            typeof parsed.lastAttemptDateKey === 'string' ? parsed.lastAttemptDateKey : null,
          lastAttemptAt: typeof parsed.lastAttemptAt === 'string' ? parsed.lastAttemptAt : null,
          lastStatus,
          lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
          model: typeof parsed.model === 'string' ? parsed.model : null,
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
          praise,
          roast,
          neutral,
          unratedPrompts,
        };
      }
    } catch (err) {
      console.error('Failed to load daily comment prompts store, using clean fallback:', err);
    }
    return createEmptyDiskState();
  }

  private saveToDisk(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmpFile = `${this.storeFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(this.state, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpFile, this.storeFile);
  }

  private hasValidPersistedPack(): boolean {
    const tagCount =
      this.state.praise.length + this.state.roast.length + this.state.neutral.length;
    return tagCount >= MIN_TOTAL_VALID_TAGS && this.state.unratedPrompts.length >= MIN_VALID_PROMPTS;
  }

  public getPublicPack(nowMs: number = this.nowFn()): DailyCommentPromptPack {
    const todayDateKey = getShanghaiDateParts(nowMs).dateKey;
    if (!this.aiStore.isDailyCommentPromptsEnabled() || !this.hasValidPersistedPack()) {
      return {
        dateKey: todayDateKey,
        praise: [],
        roast: [],
        neutral: [],
        unratedPrompts: [],
        generatedAt: null,
        source: 'fallback',
      };
    }

    return {
      dateKey: this.state.generatedDateKey ?? todayDateKey,
      praise: [...this.state.praise],
      roast: [...this.state.roast],
      neutral: [...this.state.neutral],
      unratedPrompts: [...this.state.unratedPrompts],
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
      tokenUsage: this.state.tokenUsage ? { ...this.state.tokenUsage } : null,
      pack: this.getPublicPack(nowMs),
    };
  }

  /**
   * Automatic daily 00:00 (Asia/Shanghai) check + missed-window catch-up.
   * Hard guarantee: at most 1 automatic upstream call per Shanghai calendar day.
   * Never retries automatically on upstream error or parse failure.
   */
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
      return { triggered: false, status: this.getAdminStatus(nowMs) };
    }

    const status = await this.executeRefresh({
      bootstrap: getBootstrap ? getBootstrap() : null,
      manual: false,
    });
    return { triggered: true, status };
  }

  /**
   * Super-admin manual refresh trigger (bypasses daily attempt lock, still single-flight).
   */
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
        error: '请先在上方保存有效的 AI 模型 API Key 后再手动更新词库',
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

  private executeRefresh(params: {
    bootstrap: BootstrapResponse | null;
    manual: boolean;
  }): Promise<DailyCommentPromptsAdminStatus> {
    const creds = this.aiStore.getRuntimeCredentials();
    const startedAtMs = this.nowFn();
    if (!creds) {
      return Promise.resolve(this.getAdminStatus(startedAtMs));
    }

    const parts = getShanghaiDateParts(startedAtMs);
    const todayDateKey = parts.dateKey;

    // Stamp & persist attempt date immediately so crashes or concurrent ticks can never fire twice today
    this.state.lastAttemptDateKey = todayDateKey;
    this.state.lastAttemptAt = new Date(startedAtMs).toISOString();
    this.saveToDisk();

    const vibeSnippets = buildCompactParkVibeSnippets(params.bootstrap);
    const { systemPrompt, userPrompt } = buildDailyCommentPromptRequest({
      dateKey: todayDateKey,
      month: parts.month,
      dayOfWeek: parts.dayOfWeek,
      vibeSnippets,
    });
    const estPromptTokens = estimateTokenCount(systemPrompt) + estimateTokenCount(userPrompt) + 10;

    const run = async (): Promise<DailyCommentPromptsAdminStatus> => {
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
          maxTokens: DAILY_COMMENT_PROMPTS_MAX_TOKENS,
          timeoutMs: DAILY_COMMENT_PROMPTS_TIMEOUT_MS,
          jsonMode: true,
        });
        rawContent = res.content ?? '';
        exactPrompt = typeof res.promptTokens === 'number' ? res.promptTokens : null;
        exactCompletion = typeof res.completionTokens === 'number' ? res.completionTokens : null;
        exactTotal = typeof res.totalTokens === 'number' ? res.totalTokens : null;

        const parsed = parseDailyCommentPackOutput(rawContent);
        const totalTags =
          parsed.praise.length + parsed.roast.length + parsed.neutral.length;

        if (totalTags < MIN_TOTAL_VALID_TAGS || parsed.unratedPrompts.length < MIN_VALID_PROMPTS) {
          callStatus = 'error';
          callError = `模型返回词条不足（热词 ${totalTags} 条，引导语 ${parsed.unratedPrompts.length} 条），已保留原词库兜底`;
        } else {
          this.state.praise = parsed.praise;
          this.state.roast = parsed.roast;
          this.state.neutral = parsed.neutral;
          this.state.unratedPrompts = parsed.unratedPrompts;
          this.state.generatedDateKey = todayDateKey;
          this.state.generatedAt = new Date(this.nowFn()).toISOString();
        }
      } catch (err) {
        callStatus = 'error';
        const rawErr = err instanceof Error ? err.message : String(err ?? '每日词库更新失败');
        callError = rawErr.replace(/sk-[A-Za-z0-9._-]+/gi, 'sk-****').slice(0, 140);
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
          presetTag: params.manual ? '每日评论词库(手动)' : '每日评论词库',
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
