import path from 'node:path';
import { estimateTokenCount, getShanghaiDateParts } from '../src/shared/aiAnalytics';
import {
  getHotCommentTagBank,
  getStaticStyleTitleBank,
} from '../src/shared/hotCommentTags';
import type {
  AiCallStatus,
  AiUsageSource,
  BootstrapResponse,
  DailyCommentPromptPack,
  DailyCommentPromptsAdminStatus,
  DailyStyleTitleBuckets,
  PublicPlayer,
} from '../src/shared/types';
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

export const DAILY_PRAISE_TAG_TARGET = 100;
export const DAILY_ROAST_TAG_TARGET = 100;
export const DAILY_NEUTRAL_TAG_TARGET = 15;
export const DAILY_TAG_BUCKET_TARGET = DAILY_PRAISE_TAG_TARGET;
export const DAILY_UNRATED_PROMPT_TARGET = 20;
export const DAILY_TITLE_ELITE_TARGET = 80;
export const DAILY_TITLE_ROAST_TARGET = 12;
export const DAILY_TITLE_HYPE_TARGET = 8;
export const DAILY_TITLE_TOTAL_TARGET =
  DAILY_TITLE_ELITE_TARGET + DAILY_TITLE_ROAST_TARGET + DAILY_TITLE_HYPE_TARGET;

// Fresh AI-generated batch sizes per call (placed first, then deterministically topped up to full targets)
export const DAILY_LLM_PRAISE_COUNT = 16;
export const DAILY_LLM_ROAST_COUNT = 16;
export const DAILY_LLM_NEUTRAL_COUNT = 6;
export const DAILY_LLM_UNRATED_PROMPT_COUNT = 10;
export const DAILY_LLM_TITLE_ELITE_COUNT = 12;
export const DAILY_LLM_TITLE_ROAST_COUNT = 6;
export const DAILY_LLM_TITLE_HYPE_COUNT = 4;

export const DAILY_COMMENT_PROMPTS_MAX_TOKENS = 3600;
export const DAILY_COMMENT_PROMPTS_TIMEOUT_MS = 90_000;
export const DAILY_TRANSIENT_RETRY_DELAY_MS = 2_500;
export const DAILY_AUTO_RETRY_COOLDOWN_MS = 30 * 60 * 1000;
export const DAILY_MAX_AUTO_ATTEMPTS = 3;
const MIN_TOTAL_VALID_TAGS = 6;
const MIN_TOTAL_VALID_TITLES = 6;
const STORE_VERSION = 4;

const PRIVACY_DENY_PATTERN =
  /(登录账号|账号密码|密码是多少|匿名评论.*谁|谁匿名|真实作者|微信号|手机号|身份证|真实姓名)/;
const OFF_TOPIC_TAG_PATTERN =
  /(私生活|网络暴力|黑粉狂欢|喷子聚集|花边新闻|锁喉|下课|郭导|郭士强|杜锋|杨鸣|闵鹿蕾|邱彪|王博|刘维伟|许利民|北控|辽篮|辽宁男篮|广东宏远|新疆男篮|北京首钢|广厦|浙江稠州|山西男篮|吉林男篮|青岛男篮|南京同曦|上海久事|艾伦|琼斯|外援|姜伟泽|齐麟|张宁|杜润旺|程帅澎|付豪|范子铭|高诗岩|任骏飞|李晓旭|翟晓川|方硕|韩德君|原帅|阿不都|曾凡博|廖三宁|林葳|刘炜|周鹏|王哲林|周琦|胡明轩|徐杰|张镇麟|吴前|孙铭徽|郭艾伦|赵继伟|胡金秋|赵睿|朱芳雨|孙悦|丁彦雨航|王治郅|巴特尔|杨瀚森|崔永熙|波兰名宿|CBA名宿|CBA外援|范弗里特|库兹马|哈里斯|兰德尔|戈贝尔|普尔|西蒙斯|麦基|贝弗利|卡鲁索|霍勒迪|布伦森|哈利伯顿|福克斯|申京|阿门|文班|亚历山大|狄龙)/;

const WEEKDAY_LABELS = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

const DAILY_STYLE_THEMES = [
  '外线手感与关键三分雨',
  '熟人局球场互损与欢乐整活',
  '末节大心脏与绝杀硬解',
  '铁血防守大闸与打铁文学',
  '园区野球夜场与赛后宵夜局',
  '高强度对抗与体能拉满',
  '神准射手与空间拉开',
  '团队组织喂饼与球商拉满',
  '养生篮球与场边吃瓜氛围',
  '五大囧欢乐瞬间与反转夸奖',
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
  praise: string[];
  roast: string[];
  neutral: string[];
  unratedPrompts: string[];
  styleTitles: DailyStyleTitleBuckets;
  tagSentences: Record<string, string>;
}

export interface ParsedDailyCommentPack {
  praise: string[];
  roast: string[];
  neutral: string[];
  unratedPrompts: string[];
  styleTitles: DailyStyleTitleBuckets;
  tagSentences?: Record<string, string>;
}

function createEmptyStyleTitles(): DailyStyleTitleBuckets {
  return { elite: [], roast: [], hype: [] };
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
    if (PRIVACY_DENY_PATTERN.test(item) || OFF_TOPIC_TAG_PATTERN.test(item)) continue;
    const key = item.toLowerCase();
    if (localSeen.has(key)) continue;
    if (globalSeen?.has(key)) continue;
    localSeen.add(key);
    globalSeen?.add(key);
    out.push(item);
  }
  return out;
}

function sanitizeTagEntriesWithSentences(
  rawItems: string[],
  minLen: number,
  maxLen: number,
  maxCount: number,
  globalSeen: Set<string>,
  tagSentencesOut: Record<string, string>,
): string[] {
  const localSeen = new Set<string>();
  const out: string[] = [];

  for (const raw of rawItems) {
    if (out.length >= maxCount) break;
    const pairMatch = raw.match(/^(.*?)(?:=>|->|＝＞)(.+)$/);
    const rawTag = pairMatch ? pairMatch[1] : raw;
    const rawSentence = pairMatch ? pairMatch[2] : '';

    const item = cleanItemText(rawTag);
    if (item.length < minLen || item.length > maxLen) continue;
    if (PRIVACY_DENY_PATTERN.test(item) || OFF_TOPIC_TAG_PATTERN.test(item)) continue;
    const key = item.toLowerCase();
    if (localSeen.has(key) || globalSeen.has(key)) continue;

    localSeen.add(key);
    globalSeen.add(key);
    out.push(item);

    if (rawSentence) {
      const sentence = cleanItemText(rawSentence);
      if (
        sentence.length >= 10 &&
        sentence.length <= 72 &&
        sentence !== item &&
        !PRIVACY_DENY_PATTERN.test(sentence) &&
        !OFF_TOPIC_TAG_PATTERN.test(sentence)
      ) {
        tagSentencesOut[item] = sentence;
      }
    }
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
  titleElite: string[];
  titleRoast: string[];
  titleHype: string[];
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
          const items: string[] = [];
          for (const v of val) {
            if (typeof v === 'string') {
              items.push(v);
            } else if (v && typeof v === 'object' && !Array.isArray(v)) {
              const rec = v as Record<string, unknown>;
              const t = typeof rec.tag === 'string' ? rec.tag : typeof rec.t === 'string' ? rec.t : '';
              const s =
                typeof rec.sentence === 'string'
                  ? rec.sentence
                  : typeof rec.s === 'string'
                    ? rec.s
                    : '';
              if (t && s) items.push(`${t}=>${s}`);
              else if (t) items.push(t);
            }
          }
          return items;
        }
        if (typeof val === 'string') {
          return splitCompactRow(val);
        }
        return [];
      };
      const nestedTitles =
        obj.styleTitles && typeof obj.styleTitles === 'object' && !Array.isArray(obj.styleTitles)
          ? (obj.styleTitles as Record<string, unknown>)
          : null;

      const praise = toStrings(obj.p ?? obj.P ?? obj.praise ?? obj['夸赞']);
      const roast = toStrings(obj.r ?? obj.R ?? obj.roast ?? obj['吐槽']);
      const neutral = toStrings(obj.n ?? obj.N ?? obj.neutral ?? obj['中立']);
      const unratedPrompts = toStrings(
        obj.g ?? obj.G ?? obj.prompts ?? obj.guides ?? obj.unratedPrompts ?? obj['引导语'],
      );
      const titleElite = toStrings(
        obj.te ?? obj.TE ?? obj.elite ?? obj.eliteTitles ?? nestedTitles?.elite ?? obj['高分称号'],
      );
      const titleRoast = toStrings(
        obj.tr ?? obj.TR ?? obj.roastTitles ?? nestedTitles?.roast ?? obj['低分称号'],
      );
      const titleHype = toStrings(
        obj.th ?? obj.TH ?? obj.hypeTitles ?? nestedTitles?.hype ?? obj['热议称号'],
      );
      if (
        praise.length +
          roast.length +
          neutral.length +
          unratedPrompts.length +
          titleElite.length +
          titleRoast.length +
          titleHype.length >
        0
      ) {
        return { praise, roast, neutral, unratedPrompts, titleElite, titleRoast, titleHype };
      }
    } catch {
      // Ignore malformed JSON candidate
    }
  }
  return null;
}

/**
 * Salvages completed string items from a truncated JSON object (e.g. if the model hit max_tokens
 * mid-array on the last key) so a nearly-complete generation still succeeds cleanly.
 */
function tryParseTruncatedJsonPack(cleaned: string): {
  praise: string[];
  roast: string[];
  neutral: string[];
  unratedPrompts: string[];
  titleElite: string[];
  titleRoast: string[];
  titleHype: string[];
} | null {
  const firstObj = cleaned.indexOf('{');
  if (firstObj === -1) return null;
  const body = cleaned.slice(firstObj);

  const extractArrayStrings = (keys: string[]): string[] => {
    for (const key of keys) {
      const keyRegex = new RegExp(`"${escapeRegExp(key)}"\\s*:\\s*\\[`, 'i');
      const match = keyRegex.exec(body);
      if (!match) continue;
      let idx = match.index + match[0].length;
      const items: string[] = [];
      while (idx < body.length) {
        // Skip whitespace and commas
        while (idx < body.length && /[\s,]/.test(body[idx])) idx += 1;
        if (idx >= body.length || body[idx] === ']') break;
        if (body[idx] === '"') {
          let end = idx + 1;
          let escaped = false;
          while (end < body.length) {
            const ch = body[end];
            if (escaped) {
              escaped = false;
            } else if (ch === '\\') {
              escaped = true;
            } else if (ch === '"') {
              break;
            }
            end += 1;
          }
          if (end >= body.length) break; // Unterminated trailing string
          const slice = body.slice(idx, end + 1);
          try {
            const parsedStr = JSON.parse(slice);
            if (typeof parsedStr === 'string') items.push(parsedStr);
          } catch {
            // Skip malformed string literal
          }
          idx = end + 1;
        } else {
          // Unexpected token (e.g. object entry or malformed syntax) -> stop scanning this array
          break;
        }
      }
      if (items.length > 0) return items;
    }
    return [];
  };

  const praise = extractArrayStrings(['p', 'praise', '夸赞']);
  const roast = extractArrayStrings(['r', 'roast', '吐槽']);
  const neutral = extractArrayStrings(['n', 'neutral', '中立']);
  const unratedPrompts = extractArrayStrings(['g', 'prompts', 'guides', 'unratedPrompts', '引导语']);
  const titleElite = extractArrayStrings(['te', 'elite', 'eliteTitles', '高分称号']);
  const titleRoast = extractArrayStrings(['tr', 'roastTitles', '低分称号']);
  const titleHype = extractArrayStrings(['th', 'hypeTitles', '热议称号']);

  if (
    praise.length +
      roast.length +
      neutral.length +
      unratedPrompts.length +
      titleElite.length +
      titleRoast.length +
      titleHype.length >
    0
  ) {
    return { praise, roast, neutral, unratedPrompts, titleElite, titleRoast, titleHype };
  }
  return null;
}

type SectionBucket = 'p' | 'r' | 'n' | 'g' | 'te' | 'tr' | 'th';

function resolveSectionBucket(rawHeader: string): SectionBucket | null {
  const h = rawHeader.replace(/[*_`（）()【】[\]\s]/g, '').toLowerCase();
  if (h === 'te' || h === 'elite' || h === 'elitetitles' || h.includes('高分称号') || h.includes('封神称号')) {
    return 'te';
  }
  if (h === 'tr' || h === 'roasttitles' || h.includes('低分称号') || h.includes('玩梗称号')) {
    return 'tr';
  }
  if (h === 'th' || h === 'hypetitles' || h.includes('热议称号') || h.includes('话题称号')) {
    return 'th';
  }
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
 * Parses compact JSON (`{"p":[...],"r":[...],"n":[...],"g":[...],"te":[...],"tr":[...],"th":[...]}`)
 * as primary format, with fallbacks for labeled pipe/comma lines (`P:/R:/N:/G:/TE:/TR:/TH:` or Chinese headers)
 * and bare 4-line / 7-line delimited output. Never throws.
 */
export function parseDailyCommentPackOutput(rawText: string): ParsedDailyCommentPack {
  if (!rawText || typeof rawText !== 'string') {
    return {
      praise: [],
      roast: [],
      neutral: [],
      unratedPrompts: [],
      styleTitles: createEmptyStyleTitles(),
    };
  }

  const cleaned = stripThinkBlocks(rawText);
  if (!cleaned) {
    return {
      praise: [],
      roast: [],
      neutral: [],
      unratedPrompts: [],
      styleTitles: createEmptyStyleTitles(),
    };
  }

  let rawPraise: string[] = [];
  let rawRoast: string[] = [];
  let rawNeutral: string[] = [];
  let rawPrompts: string[] = [];
  let rawTitleElite: string[] = [];
  let rawTitleRoast: string[] = [];
  let rawTitleHype: string[] = [];

  // 1. Primary: compact JSON object (with truncated-JSON salvage fallback)
  const jsonParsed = tryParseJsonPack(cleaned) ?? tryParseTruncatedJsonPack(cleaned);
  if (jsonParsed) {
    rawPraise = jsonParsed.praise;
    rawRoast = jsonParsed.roast;
    rawNeutral = jsonParsed.neutral;
    rawPrompts = jsonParsed.unratedPrompts;
    rawTitleElite = jsonParsed.titleElite;
    rawTitleRoast = jsonParsed.titleRoast;
    rawTitleHype = jsonParsed.titleHype;
  } else {
    // 2. Fallback: labeled lines (P:/R:/N:/G:/TE:/TR:/TH: or Chinese headers)
    const fenced = extractFencedBodies(cleaned);
    const bodyText = fenced[0] ?? cleaned;
    const lines = bodyText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let currentBucket: SectionBucket | null = null;

    const pushToBucket = (bucket: SectionBucket, parts: string[]) => {
      if (bucket === 'p') rawPraise.push(...parts);
      else if (bucket === 'r') rawRoast.push(...parts);
      else if (bucket === 'n') rawNeutral.push(...parts);
      else if (bucket === 'g') rawPrompts.push(...parts);
      else if (bucket === 'te') rawTitleElite.push(...parts);
      else if (bucket === 'tr') rawTitleRoast.push(...parts);
      else rawTitleHype.push(...parts);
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

    // 3. Last-resort fallback: bare 4-line or 7-line delimited output
    const totalCollected =
      rawPraise.length +
      rawRoast.length +
      rawNeutral.length +
      rawPrompts.length +
      rawTitleElite.length +
      rawTitleRoast.length +
      rawTitleHype.length;
    if (
      totalCollected === 0 &&
      (lines.length === 4 || lines.length === 7) &&
      lines.slice(0, 3).every((l) => /[|｜、,，]/.test(l))
    ) {
      rawPraise = splitCompactRow(lines[0]);
      rawRoast = splitCompactRow(lines[1]);
      rawNeutral = splitCompactRow(lines[2]);
      rawPrompts = splitCompactRow(lines[3]);
      if (lines.length === 7) {
        rawTitleElite = splitCompactRow(lines[4]);
        rawTitleRoast = splitCompactRow(lines[5]);
        rawTitleHype = splitCompactRow(lines[6]);
      }
    }
  }

  // Enforce cross-bucket uniqueness across tags (praise > roast > neutral) and collect paired AI sentences
  const seenTags = new Set<string>();
  const tagSentences: Record<string, string> = {};
  const praise = sanitizeTagEntriesWithSentences(
    rawPraise,
    2,
    18,
    DAILY_PRAISE_TAG_TARGET,
    seenTags,
    tagSentences,
  );
  const roast = sanitizeTagEntriesWithSentences(
    rawRoast,
    2,
    18,
    DAILY_ROAST_TAG_TARGET,
    seenTags,
    tagSentences,
  );
  const neutral = sanitizeTagEntriesWithSentences(
    rawNeutral,
    2,
    18,
    DAILY_NEUTRAL_TAG_TARGET,
    seenTags,
    tagSentences,
  );
  const unratedPrompts = sanitizeList(rawPrompts, 6, 28, DAILY_UNRATED_PROMPT_TARGET);

  // Enforce strict 2-6 char length & cross-bucket uniqueness across styleTitles (elite > roast > hype)
  const seenTitles = new Set<string>();
  const elite = sanitizeList(rawTitleElite, 2, 6, DAILY_TITLE_ELITE_TARGET, seenTitles);
  const roastTitles = sanitizeList(rawTitleRoast, 2, 6, DAILY_TITLE_ROAST_TARGET, seenTitles);
  const hype = sanitizeList(rawTitleHype, 2, 6, DAILY_TITLE_HYPE_TARGET, seenTitles);

  return {
    praise,
    roast,
    neutral,
    unratedPrompts,
    styleTitles: {
      elite,
      roast: roastTitles,
      hype,
    },
    ...(Object.keys(tagSentences).length > 0 ? { tagSentences } : {}),
  };
}

function deterministicShuffleStrings(items: readonly string[], seedKey: string): string[] {
  const copy = [...items];
  let state = 2166136261;
  for (let i = 0; i < seedKey.length; i++) {
    state ^= seedKey.charCodeAt(i);
    state = Math.imul(state, 16777619) >>> 0;
  }
  const nextRand = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function padBucket(
  existing: string[],
  target: number,
  candidates: readonly string[],
  seen: Set<string>,
  minLen: number,
  maxLen: number,
): string[] {
  const out = [...existing];
  if (out.length >= target) return out.slice(0, target);
  for (const raw of candidates) {
    if (out.length >= target) break;
    const item = cleanItemText(raw);
    if (item.length < minLen || item.length > maxLen) continue;
    if (PRIVACY_DENY_PATTERN.test(item)) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function getCuratedDailyUnratedPrompts(dateKey: string): string[] {
  const tagBank = getHotCommentTagBank();
  const seen = new Set<string>();
  return padBucket(
    [],
    DAILY_UNRATED_PROMPT_TARGET,
    deterministicShuffleStrings(tagBank.unratedPrompts, `${dateKey}:prompts`),
    seen,
    6,
    28,
  );
}

/**
 * Keeps all AI-generated tags & style titles first, and deterministically tops up any shortfall
 * from the curated local basketball buzzword & title banks (rotated by dateKey)
 * so daily packs reliably reach 100 praise tags, 100 roast tags, and 100 titles (80/12/8).
 * Unrated card prompts always come purely from the curated local bank (zero AI hallucinated names/teams).
 */
export function topUpDailyPackToTargets(
  parsed: ParsedDailyCommentPack,
  dateKey: string,
): ParsedDailyCommentPack {
  const tagBank = getHotCommentTagBank();
  const titleBank = getStaticStyleTitleBank();

  const seenTags = new Set<string>();
  const registerSeen = (items: string[], target: Set<string>) => {
    for (const item of items) {
      target.add(item.toLowerCase());
    }
  };
  registerSeen(parsed.praise, seenTags);
  registerSeen(parsed.roast, seenTags);
  registerSeen(parsed.neutral, seenTags);

  const prioritizeConcise = (pool: readonly string[], salt: string): string[] => {
    const concise = pool.filter((t) => t.length >= 2 && t.length <= 10);
    const longer = pool.filter((t) => t.length > 10 && t.length <= 16);
    return [
      ...deterministicShuffleStrings(concise, `${dateKey}:${salt}:short`),
      ...deterministicShuffleStrings(longer, `${dateKey}:${salt}:long`),
    ];
  };

  const praise = padBucket(
    parsed.praise,
    DAILY_PRAISE_TAG_TARGET,
    prioritizeConcise(tagBank.praise, 'praise'),
    seenTags,
    2,
    18,
  );
  const roast = padBucket(
    parsed.roast,
    DAILY_ROAST_TAG_TARGET,
    prioritizeConcise(tagBank.roast, 'roast'),
    seenTags,
    2,
    18,
  );
  const neutral = padBucket(
    parsed.neutral,
    DAILY_NEUTRAL_TAG_TARGET,
    prioritizeConcise(tagBank.neutral, 'neutral'),
    seenTags,
    2,
    18,
  );

  const unratedPrompts = getCuratedDailyUnratedPrompts(dateKey);

  const seenTitles = new Set<string>();
  registerSeen(parsed.styleTitles.elite, seenTitles);
  registerSeen(parsed.styleTitles.roast, seenTitles);
  registerSeen(parsed.styleTitles.hype, seenTitles);

  const elite = padBucket(
    parsed.styleTitles.elite,
    DAILY_TITLE_ELITE_TARGET,
    deterministicShuffleStrings(titleBank.elite, `${dateKey}:title-elite`),
    seenTitles,
    2,
    6,
  );
  const roastTitles = padBucket(
    parsed.styleTitles.roast,
    DAILY_TITLE_ROAST_TARGET,
    deterministicShuffleStrings(titleBank.roast, `${dateKey}:title-roast`),
    seenTitles,
    2,
    6,
  );
  const hype = padBucket(
    parsed.styleTitles.hype,
    DAILY_TITLE_HYPE_TARGET,
    deterministicShuffleStrings(titleBank.hype, `${dateKey}:title-hype`),
    seenTitles,
    2,
    6,
  );

  return {
    praise,
    roast,
    neutral,
    unratedPrompts,
    styleTitles: {
      elite,
      roast: roastTitles,
      hype,
    },
    ...(parsed.tagSentences && Object.keys(parsed.tagSentences).length > 0
      ? { tagSentences: { ...parsed.tagSentences } }
      : {}),
  };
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
    '你是园区虎扑篮球社区文案官。紧扣园区熟人打球实战场景，严格只输出1个合法紧凑JSON对象，不要解释或Markdown：',
    `{"p":[${DAILY_LLM_PRAISE_COUNT}条夸赞短评,4-12字],"r":[${DAILY_LLM_ROAST_COUNT}条善意吐槽玩梗短评,4-12字],"n":[${DAILY_LLM_NEUTRAL_COUNT}条中立球风短评,4-12字],"te":[${DAILY_LLM_TITLE_ELITE_COUNT}个高分球风称号,2-6字],"tr":[${DAILY_LLM_TITLE_ROAST_COUNT}个低分玩梗称号,2-6字],"th":[${DAILY_LLM_TITLE_HYPE_COUNT}个话题热议称号,2-6字]}`,
    '硬要求：p/r/n直接输出4-12字精悍熟人野球短句梗（无需扩写长句）；所有词条和称号紧扣园区普通球友实战表现（投篮/防守/传球/体能/关键球/熟人互动）；严禁现实球队名、教练名、外援名、冷门CBA/NBA球员名或赛事八卦；称号2-6字互不重复；口语自然；严禁提站内人名或隐私。',
  ].join('\n');

  const userLines = [
    `日期:${params.dateKey}(${weekday}·${season}) 风格:${theme}`,
    params.vibeSnippets ? `近期球场氛围灵感:${params.vibeSnippets}` : '',
    `请直接输出包含 p(${DAILY_LLM_PRAISE_COUNT})、r(${DAILY_LLM_ROAST_COUNT})、n(${DAILY_LLM_NEUTRAL_COUNT})、te(${DAILY_LLM_TITLE_ELITE_COUNT})、tr(${DAILY_LLM_TITLE_ROAST_COUNT})、th(${DAILY_LLM_TITLE_HYPE_COUNT}) 的紧凑JSON：`,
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
    autoAttemptsDateKey: null,
    autoAttemptsCount: 0,
    lastStatus: 'idle',
    lastError: null,
    model: null,
    webSearchUsed: false,
    tokenUsage: null,
    praise: [],
    roast: [],
    neutral: [],
    unratedPrompts: [],
    styleTitles: createEmptyStyleTitles(),
    tagSentences: {},
  };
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
  private readonly executor: SuggestionLlmExecutor;
  private readonly nowFn: () => number;
  private readonly retryDelayMs: number;
  private readonly dataDir: string;
  private readonly db: SqliteDb;
  private state: DailyCommentPromptsDiskState;
  private inFlightPromise: Promise<DailyCommentPromptsAdminStatus> | null = null;
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: {
    aiStore: AiStore;
    executor?: SuggestionLlmExecutor;
    nowFn?: () => number;
    retryDelayMs?: number;
    dataDir?: string;
  }) {
    this.aiStore = options.aiStore;
    this.executor = options.executor ?? defaultSuggestionLlmExecutor;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? DAILY_TRANSIENT_RETRY_DELAY_MS);
    this.dataDir = options.dataDir ? path.resolve(options.dataDir) : this.aiStore.getDataDir();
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
        const seen = new Set<string>();
        const praise = Array.isArray(parsed.praise)
          ? sanitizeList(
              parsed.praise.filter((x): x is string => typeof x === 'string'),
              2,
              18,
              DAILY_PRAISE_TAG_TARGET,
              seen,
            )
          : [];
        const roast = Array.isArray(parsed.roast)
          ? sanitizeList(
              parsed.roast.filter((x): x is string => typeof x === 'string'),
              2,
              18,
              DAILY_ROAST_TAG_TARGET,
              seen,
            )
          : [];
        const neutral = Array.isArray(parsed.neutral)
          ? sanitizeList(
              parsed.neutral.filter((x): x is string => typeof x === 'string'),
              2,
              18,
              DAILY_NEUTRAL_TAG_TARGET,
              seen,
            )
          : [];
        const persistedDateKey =
          typeof parsed.generatedDateKey === 'string'
            ? parsed.generatedDateKey
            : getShanghaiDateParts(this.nowFn()).dateKey;
        const unratedPrompts = getCuratedDailyUnratedPrompts(persistedDateKey);

        const seenTitles = new Set<string>();
        const rawStyleTitles =
          parsed.styleTitles && typeof parsed.styleTitles === 'object'
            ? parsed.styleTitles
            : createEmptyStyleTitles();
        const titleElite = Array.isArray(rawStyleTitles.elite)
          ? sanitizeList(
              rawStyleTitles.elite.filter((x): x is string => typeof x === 'string'),
              2,
              6,
              DAILY_TITLE_ELITE_TARGET,
              seenTitles,
            )
          : [];
        const titleRoast = Array.isArray(rawStyleTitles.roast)
          ? sanitizeList(
              rawStyleTitles.roast.filter((x): x is string => typeof x === 'string'),
              2,
              6,
              DAILY_TITLE_ROAST_TARGET,
              seenTitles,
            )
          : [];
        const titleHype = Array.isArray(rawStyleTitles.hype)
          ? sanitizeList(
              rawStyleTitles.hype.filter((x): x is string => typeof x === 'string'),
              2,
              6,
              DAILY_TITLE_HYPE_TARGET,
              seenTitles,
            )
          : [];

        const lastStatus =
          parsed.lastStatus === 'completed' || parsed.lastStatus === 'error'
            ? parsed.lastStatus
            : 'idle';

        // Preserve persisted version (e.g. 1) so v1 caches without styleTitles trigger a one-time v2 backfill
        const persistedVersion =
          typeof parsed.version === 'number' && Number.isFinite(parsed.version)
            ? parsed.version
            : 1;

        const tagSentences: Record<string, string> = {};
        if (parsed.tagSentences && typeof parsed.tagSentences === 'object') {
          for (const [rawKey, rawVal] of Object.entries(parsed.tagSentences)) {
            const k = cleanItemText(rawKey);
            const v = typeof rawVal === 'string' ? cleanItemText(rawVal) : '';
            if (
              k.length >= 2 &&
              k.length <= 18 &&
              v.length >= 10 &&
              v.length <= 72 &&
              v !== k &&
              !PRIVACY_DENY_PATTERN.test(k) &&
              !OFF_TOPIC_TAG_PATTERN.test(k) &&
              !PRIVACY_DENY_PATTERN.test(v) &&
              !OFF_TOPIC_TAG_PATTERN.test(v)
            ) {
              tagSentences[k] = v;
            }
          }
        }

        const lastAttemptDateKey =
          typeof parsed.lastAttemptDateKey === 'string' ? parsed.lastAttemptDateKey : null;
        const autoAttemptsDateKey =
          typeof parsed.autoAttemptsDateKey === 'string'
            ? parsed.autoAttemptsDateKey
            : lastAttemptDateKey;
        const autoAttemptsCount =
          typeof parsed.autoAttemptsCount === 'number' && Number.isFinite(parsed.autoAttemptsCount)
            ? Math.max(0, Math.trunc(parsed.autoAttemptsCount))
            : lastAttemptDateKey
              ? 1
              : 0;

        return {
          version: persistedVersion,
          generatedDateKey:
            typeof parsed.generatedDateKey === 'string' ? parsed.generatedDateKey : null,
          generatedAt: typeof parsed.generatedAt === 'string' ? parsed.generatedAt : null,
          lastAttemptDateKey,
          lastAttemptAt: typeof parsed.lastAttemptAt === 'string' ? parsed.lastAttemptAt : null,
          autoAttemptsDateKey,
          autoAttemptsCount,
          lastStatus,
          lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
          model: typeof parsed.model === 'string' ? parsed.model : null,
          webSearchUsed: Boolean(parsed.webSearchUsed),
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
          styleTitles: {
            elite: titleElite,
            roast: titleRoast,
            hype: titleHype,
          },
          tagSentences,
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
    const tagCount =
      this.state.praise.length + this.state.roast.length + this.state.neutral.length;
    return tagCount >= MIN_TOTAL_VALID_TAGS;
  }

  private hasFullTargetPack(): boolean {
    return (
      this.state.praise.length >= DAILY_PRAISE_TAG_TARGET &&
      this.state.roast.length >= DAILY_ROAST_TAG_TARGET &&
      this.state.styleTitles.elite.length >= DAILY_TITLE_ELITE_TARGET &&
      this.state.styleTitles.roast.length >= DAILY_TITLE_ROAST_TARGET &&
      this.state.styleTitles.hype.length >= DAILY_TITLE_HYPE_TARGET
    );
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
        styleTitles: createEmptyStyleTitles(),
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
      webSearchUsed: this.state.webSearchUsed,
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
      webSearchUsed: this.state.webSearchUsed,
      tokenUsage: this.state.tokenUsage ? { ...this.state.tokenUsage } : null,
      pack: this.getPublicPack(nowMs),
    };
  }

  /**
   * Automatic daily 00:00 (Asia/Shanghai) check + bounded same-day error catch-up.
   * - Succeeds once per Shanghai day (with a one-time backfill for older store versions).
   * - If today's refresh failed and `generatedDateKey !== todayDateKey`, allows automatic
   *   catch-up after >= 30min cooldown up to 3 automatic attempts per day.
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
      const needsVersionBackfill =
        this.state.version < STORE_VERSION && (!this.hasFullTargetPack() || this.state.webSearchUsed);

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

  /**
   * Super-admin async manual refresh trigger: immediately starts generation in the background
   * and returns the current inFlight status so HTTP gateways / proxies can never time out.
   */
  public startForceRefreshNow(
    getBootstrap?: () => BootstrapResponse | null,
  ):
    | { ok: true; status: DailyCommentPromptsAdminStatus }
    | { ok: false; statusCode: number; error: string } {
    if (!this.aiStore.getRuntimeCredentials()) {
      return {
        ok: false,
        statusCode: 400,
        error: '请先在上方保存有效的 AI 模型 API Key 后再手动更新词库',
      };
    }

    if (!this.inFlightPromise) {
      void this.executeRefresh({
        bootstrap: getBootstrap ? getBootstrap() : null,
        manual: true,
      }).catch(() => {
        // executeRefresh already records errors into disk state and usage logs
      });
    }

    return { ok: true, status: this.getAdminStatus() };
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

    // Stamp & persist version + attempt metadata immediately so crashes or concurrent ticks stay bounded
    this.state.version = STORE_VERSION;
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
        const invokeExecutor = () =>
          this.executor({
            creds,
            systemPrompt,
            userPrompt,
            maxTokens: DAILY_COMMENT_PROMPTS_MAX_TOKENS,
            timeoutMs: DAILY_COMMENT_PROMPTS_TIMEOUT_MS,
            jsonMode: true,
            enableSearch: false,
            forcedSearch: false,
            stream: true,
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

        const parsed = parseDailyCommentPackOutput(rawContent);
        const totalTags =
          parsed.praise.length + parsed.roast.length + parsed.neutral.length;
        const totalTitles =
          parsed.styleTitles.elite.length +
          parsed.styleTitles.roast.length +
          parsed.styleTitles.hype.length;

        if (totalTags < MIN_TOTAL_VALID_TAGS && totalTitles < MIN_TOTAL_VALID_TITLES) {
          callStatus = 'error';
          callError = `模型返回词条不足（热词 ${totalTags} 条，称号 ${totalTitles} 条），已保留原词库兜底`;
        } else {
          const hasExistingTags = this.hasValidPersistedPack();
          const hasExistingTitles =
            this.state.styleTitles.elite.length +
              this.state.styleTitles.roast.length +
              this.state.styleTitles.hype.length >=
            MIN_TOTAL_VALID_TITLES;

          const mergedInput: ParsedDailyCommentPack = {
            praise:
              totalTags >= MIN_TOTAL_VALID_TAGS
                ? parsed.praise
                : hasExistingTags
                  ? [...this.state.praise]
                  : [],
            roast:
              totalTags >= MIN_TOTAL_VALID_TAGS
                ? parsed.roast
                : hasExistingTags
                  ? [...this.state.roast]
                  : [],
            neutral:
              totalTags >= MIN_TOTAL_VALID_TAGS
                ? parsed.neutral
                : hasExistingTags
                  ? [...this.state.neutral]
                  : [],
            unratedPrompts: parsed.unratedPrompts,
            styleTitles:
              totalTitles >= MIN_TOTAL_VALID_TITLES
                ? parsed.styleTitles
                : hasExistingTitles
                  ? {
                      elite: [...this.state.styleTitles.elite],
                      roast: [...this.state.styleTitles.roast],
                      hype: [...this.state.styleTitles.hype],
                    }
                  : createEmptyStyleTitles(),
            ...(totalTags >= MIN_TOTAL_VALID_TAGS
              ? parsed.tagSentences && Object.keys(parsed.tagSentences).length > 0
                ? { tagSentences: parsed.tagSentences }
                : {}
              : Object.keys(this.state.tagSentences).length > 0
                ? { tagSentences: { ...this.state.tagSentences } }
                : {}),
          };

          const completedPack = topUpDailyPackToTargets(mergedInput, todayDateKey);
          this.state.praise = completedPack.praise;
          this.state.roast = completedPack.roast;
          this.state.neutral = completedPack.neutral;
          this.state.unratedPrompts = completedPack.unratedPrompts;
          this.state.styleTitles = completedPack.styleTitles;
          this.state.tagSentences = completedPack.tagSentences
            ? { ...completedPack.tagSentences }
            : {};
          this.state.webSearchUsed = false;
          this.state.generatedDateKey = todayDateKey;
          this.state.generatedAt = new Date(this.nowFn()).toISOString();
        }
      } catch (err) {
        callStatus = 'error';
        const rawErr = err instanceof Error ? err.message : String(err ?? '每日词库更新失败');
        if (/timeout|timed out|ETIMEDOUT|aborted/i.test(rawErr)) {
          callError = '模型接口响应超时（已保留原词库兜底），请检查模型连通性或稍后重试';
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
          presetTag: params.manual ? '每日词库与称号(手动)' : '每日词库与称号',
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
