import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { estimateTokenCount, getShanghaiDateParts } from '../src/shared/aiAnalytics';
import { isDiningRoom, isRosterUser, sortLeaderboard } from '../src/shared/scoring';
import type {
  AiCallStatus,
  AiLeaderboardDigestAdminStatus,
  AiLeaderboardDigestHighlight,
  AiLeaderboardDigestResponse,
  BootstrapResponse,
  CommentRecord,
  PlayerSummary,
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

export const DIGEST_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const DIGEST_MIN_REFRESH_INTERVAL_MS = 30 * 60 * 1000;
export const DIGEST_DELTA_THRESHOLD = 5;
export const DIGEST_ERROR_COOLDOWN_MS = 10 * 60 * 1000;
export const DIGEST_LLM_MAX_TOKENS = 720;
export const DIGEST_LLM_TIMEOUT_MS = 22_000;

const STORE_VERSION = 2;

export const SYSTEM_LEADERBOARD_DIGEST_USER: PublicPlayer = {
  id: 'system_leaderboard_digest',
  account: 'SYS_DIGEST',
  nickname: '榜单锐评任务',
  jerseyNumber: '00',
  role: 'super_admin',
  hiddenFromRoster: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

interface LeaderboardDigestDiskState {
  version: number;
  weekKey: string | null;
  dataFingerprint: string | null;
  activityCount: number;
  generatedAtMs: number;
  takenDownWeekKey: string | null;
  takenDownAt: string | null;
  lastError: string | null;
  digest: AiLeaderboardDigestResponse | null;
}

export interface DigestFactIndex {
  weekKey: string;
  contextText: string;
  allowedNumbers: Set<string>;
  allowedDecimals: Set<string>;
  rosterNicknames: string[];
  lowestPlayerNicknames: Set<string>;
  allowedCommentSnippets: string[];
  selfCommentContents: string[];
}

export interface DigestFactValidationResult {
  ok: boolean;
  reasons: string[];
}

function createEmptyDiskState(): LeaderboardDigestDiskState {
  return {
    version: STORE_VERSION,
    weekKey: null,
    dataFingerprint: null,
    activityCount: 0,
    generatedAtMs: 0,
    takenDownWeekKey: null,
    takenDownAt: null,
    lastError: null,
    digest: null,
  };
}

function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function cleanSingleLine(raw: string): string {
  return String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveDigestWeekKey(bootstrap: BootstrapResponse, nowMs: number): string {
  const dateStr = bootstrap.currentDate?.trim();
  const anchor =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? `${dateStr}T12:00:00+08:00` : nowMs;
  return getShanghaiDateParts(anchor).weekStartDateKey;
}

export function computeLeaderboardDigestFingerprint(
  bootstrap: BootstrapResponse,
  nowMs: number = Date.now(),
): { weekKey: string; fingerprint: string; activityCount: number } {
  const weekKey = resolveDigestWeekKey(bootstrap, nowMs);
  const players = Array.isArray(bootstrap.players) ? bootstrap.players : [];

  let totalRatings = 0;
  let totalComments = 0;
  for (const p of players) {
    totalRatings += p.ratingCount ?? 0;
    totalComments += p.commentCount ?? 0;
  }

  const topHeat = sortLeaderboard(players, 'heat')
    .slice(0, 8)
    .map((p) => ({
      id: p.id,
      avg: p.averageScore,
      rc: p.ratingCount,
      cc: p.commentCount,
      hs: p.heatScore,
      tcId: p.topComment?.id ?? null,
      tcLikes: p.topComment?.likeCount ?? 0,
    }));

  const recentRooms = (bootstrap.roomHistory ?? [])
    .filter((r) => !isDiningRoom(r))
    .slice(0, 4)
    .map((r) => ({
      id: r.id,
      endedAt: r.endedAt ?? null,
      red: r.scoreRed ?? null,
      blue: r.scoreBlue ?? null,
    }));

  const payload = JSON.stringify({
    weekKey,
    totalRatings,
    totalComments,
    topHeat,
    recentRooms,
  });
  const fingerprint = crypto.createHash('sha1').update(payload).digest('hex').slice(0, 16);

  return {
    weekKey,
    fingerprint,
    activityCount: totalRatings + totalComments,
  };
}

/**
 * 选出球员的非自黑最高赞评论（R3.2：严禁把球员自己骂自己的评论喂给锐评当梗）。
 */
function pickSafeExternalTopComment(
  player: PlayerSummary,
  commentsByPlayer: Record<string, CommentRecord[]> | undefined,
): { content: string; likeCount: number; authorLabel: string } | null {
  const list = commentsByPlayer?.[player.id] ?? [];
  const externalList = list
    .filter(
      (c) =>
        c.authorId !== player.id &&
        c.content &&
        !containsPrivacyViolation(c.content) &&
        !containsTeasingBoundaryViolation(c.content),
    )
    .sort((a, b) => (b.likedBy?.length ?? 0) - (a.likedBy?.length ?? 0));

  if (externalList.length > 0) {
    const best = externalList[0];
    return {
      content: cleanSingleLine(best.content).slice(0, 32),
      likeCount: best.likedBy?.length ?? 0,
      authorLabel: best.anonymous ? '匿名球友' : best.authorNickname || '球友',
    };
  }

  // Fallback to player.topComment only if it is NOT authored by the player themselves
  const tc = player.topComment;
  if (
    tc &&
    tc.content &&
    (tc.anonymous || tc.authorNickname !== player.nickname) &&
    !containsPrivacyViolation(tc.content) &&
    !containsTeasingBoundaryViolation(tc.content)
  ) {
    return {
      content: cleanSingleLine(tc.content).slice(0, 32),
      likeCount: tc.likeCount ?? 0,
      authorLabel: tc.anonymous ? '匿名球友' : tc.authorNickname || '球友',
    };
  }

  return null;
}

/**
 * 构建本周事实索引与紧凑上下文（R3.1 / R3.2）。
 */
export function buildDigestFactIndex(
  bootstrap: BootstrapResponse,
  weekKey: string,
): DigestFactIndex {
  const players = (Array.isArray(bootstrap.players) ? bootstrap.players : []).filter((p) =>
    isRosterUser(p),
  );
  const heatRanked = sortLeaderboard(players, 'heat');
  const ratedPlayers = players.filter((p) => p.averageScore !== null && p.ratingCount > 0);
  const highestRanked = sortLeaderboard(ratedPlayers, 'highest');
  const lowestRanked = sortLeaderboard(ratedPlayers, 'lowest');

  const totalRatings = players.reduce((s, p) => s + p.ratingCount, 0);
  const totalComments = players.reduce((s, p) => s + p.commentCount, 0);

  const allowedNumbers = new Set<string>([
    String(totalRatings),
    String(totalComments),
    String(players.length),
    String(ratedPlayers.length),
  ]);
  const allowedDecimals = new Set<string>();
  const allowedCommentSnippets: string[] = [];
  const selfCommentContents: string[] = [];

  // Collect self-comments so validator can explicitly reject quoting them
  for (const [pid, list] of Object.entries(bootstrap.commentsByPlayer ?? {})) {
    for (const c of list ?? []) {
      if (c.authorId === pid && c.content) {
        selfCommentContents.push(cleanSingleLine(c.content));
      }
    }
  }

  const addNumberToken = (n: number | null | undefined) => {
    if (typeof n !== 'number' || !Number.isFinite(n)) return;
    if (Number.isInteger(n)) {
      allowedNumbers.add(String(n));
    } else {
      const f1 = n.toFixed(1);
      allowedDecimals.add(f1);
      allowedNumbers.add(f1);
      if (f1.endsWith('.0')) {
        allowedNumbers.add(f1.slice(0, -2));
      }
    }
  };

  for (const p of players) {
    addNumberToken(p.averageScore);
    if (p.averageScore !== null) {
      allowedDecimals.add(p.averageScore.toFixed(1));
      allowedNumbers.add(p.averageScore.toFixed(1));
    }
    addNumberToken(p.ratingCount);
    addNumberToken(p.commentCount);
    addNumberToken(p.totalLikes);
    addNumberToken(p.heatScore);
    if (p.jerseyNumber) {
      allowedNumbers.add(p.jerseyNumber.trim());
    }
  }

  const topHeatLines = heatRanked.slice(0, 8).map((p, idx) => {
    const score =
      p.averageScore !== null ? `${p.averageScore.toFixed(1)}分(${p.ratingCount}评)` : '未评分';
    const safeTop = pickSafeExternalTopComment(p, bootstrap.commentsByPlayer);
    let topC = '';
    if (safeTop) {
      addNumberToken(safeTop.likeCount);
      allowedCommentSnippets.push(safeTop.content);
      topC = `；热评(${safeTop.likeCount}亮/${safeTop.authorLabel})：「${safeTop.content}」`;
    }
    return `${idx + 1}. ${p.nickname}(#${p.jerseyNumber}) ${score} 热度${p.heatScore} 评论${p.commentCount}${topC}`;
  });

  // Also include other external comments from top players into allowed snippets
  for (const p of heatRanked.slice(0, 12)) {
    const list = bootstrap.commentsByPlayer?.[p.id] ?? [];
    for (const c of list) {
      if (c.authorId === p.id) continue;
      const clean = cleanSingleLine(c.content);
      if (clean.length >= 4 && !containsPrivacyViolation(clean)) {
        allowedCommentSnippets.push(clean);
        addNumberToken(c.likedBy?.length ?? 0);
      }
    }
  }

  const highText = highestRanked
    .slice(0, 3)
    .map((p) => `${p.nickname}(${p.averageScore!.toFixed(1)}分/${p.ratingCount}评)`)
    .join('、');

  const lowText = lowestRanked
    .slice(0, 3)
    .map((p) => `${p.nickname}(${p.averageScore!.toFixed(1)}分/${p.ratingCount}评)`)
    .join('、');

  const finishedBasketball = (bootstrap.roomHistory ?? [])
    .filter((r) => !isDiningRoom(r))
    .slice(0, 4)
    .map((r) => {
      if (typeof r.scoreRed === 'number') addNumberToken(r.scoreRed);
      if (typeof r.scoreBlue === 'number') addNumberToken(r.scoreBlue);
      const scoreStr =
        typeof r.scoreRed === 'number' && typeof r.scoreBlue === 'number'
          ? ` 比分${r.scoreRed}:${r.scoreBlue}`
          : '';
      return `${cleanSingleLine(r.title).slice(0, 18)}${scoreStr}`;
    });
  addNumberToken(finishedBasketball.length);

  const activeBasketball = (bootstrap.rooms ?? []).filter((r) => !isDiningRoom(r)).length;
  addNumberToken(activeBasketball);

  const contextText = [
    `统计周期：本周（周一 ${weekKey} 起），累计评分 ${totalRatings} 次、评论 ${totalComments} 条，进行中约球局 ${activeBasketball} 场。`,
    topHeatLines.length > 0 ? `热度榜 Top${topHeatLines.length}：\n${topHeatLines.join('\n')}` : '本周暂无球员数据。',
    highText ? `高分榜前三：${highText}` : '',
    lowText ? `低分榜（铁匠榜）后三：${lowText}` : '',
    finishedBasketball.length > 0 ? `近期完赛战报：${finishedBasketball.join('；')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  // Extract any numeric tokens present in contextText as well (e.g. room title "3v3")
  for (const m of contextText.match(/\d+(?:\.\d+)?/g) ?? []) {
    allowedNumbers.add(m);
    if (m.includes('.')) allowedDecimals.add(m);
  }

  return {
    weekKey,
    contextText,
    allowedNumbers,
    allowedDecimals,
    rosterNicknames: players.map((p) => p.nickname).filter((n) => n.trim().length > 0),
    lowestPlayerNicknames: new Set(lowestRanked.slice(0, 3).map((p) => p.nickname)),
    allowedCommentSnippets,
    selfCommentContents,
  };
}

/**
 * 检查是否存在基础语病、重复词或昵称误拼接（R3.3）。
 */
export function hasGrammarOrNicknameSpliceIssue(
  text: string,
  rosterNicknames: readonly string[],
): string | null {
  const clean = cleanSingleLine(text);
  if (!clean) return null;

  // 1. 3+ repeated identical non-punctuation characters (e.g. 啊啊啊 / 铁铁铁)
  if (/([\u4e00-\u9fa5])\1{2,}/.test(clean)) {
    return '存在连续重复字语病';
  }
  // 2. Repeated 2~4 char CJK phrase stutter (e.g. 铁匠榜铁匠榜)
  if (/([\u4e00-\u9fa5]{2,4})\1/.test(clean)) {
    return '存在短语重复语病';
  }

  // 3. Direct concatenation of two distinct roster nicknames without separator
  const validNicks = rosterNicknames.filter((n) => n.length >= 2);
  for (let i = 0; i < validNicks.length; i += 1) {
    for (let j = 0; j < validNicks.length; j += 1) {
      if (i === j) continue;
      if (clean.includes(`${validNicks[i]}${validNicks[j]}`)) {
        return `疑似昵称误拼接（${validNicks[i]}${validNicks[j]}）`;
      }
    }
  }

  return null;
}

function hasCommentSnippetMatch(text: string, allowedSnippets: readonly string[]): boolean {
  const normalizedText = cleanSingleLine(text);
  for (const snippet of allowedSnippets) {
    const clean = cleanSingleLine(snippet);
    if (clean.length < 4) continue;
    // Check if at least a 4-char contiguous substring of the real comment appears in text
    if (normalizedText.includes(clean)) return true;
    const len = Math.min(clean.length, 24);
    for (let i = 0; i <= len - 4; i += 1) {
      const sub = clean.slice(i, i + 4);
      if (/^[\p{P}\p{S}\s]+$/u.test(sub)) continue;
      if (normalizedText.includes(sub)) return true;
    }
  }
  return false;
}

function extractVerifiedNumbersInText(text: string, factIndex: DigestFactIndex): {
  verifiedCount: number;
  unverified: string[];
} {
  const clean = cleanSingleLine(text);
  const unverified: string[] = [];
  let verifiedCount = 0;

  // 1. Every decimal number MUST exist in factIndex.allowedDecimals
  const decimals = clean.match(/\d+\.\d+/g) ?? [];
  for (const dec of decimals) {
    if (factIndex.allowedDecimals.has(dec) || factIndex.allowedNumbers.has(dec)) {
      verifiedCount += 1;
    } else {
      unverified.push(dec);
    }
  }

  // 2. Check integer numbers (ignoring those already matched as part of decimals, dates, or 3v3/5v5/1v1)
  const stripped = clean
    .replace(/\d+\.\d+/g, ' ')
    .replace(/\b[1-5]v[1-5]\b/gi, ' ')
    .replace(/\d{4}-\d{2}-\d{2}/g, ' ');

  const intMatches = [...stripped.matchAll(/(?:第\s*)?(\d+)(?:\s*(名|位|分|评|条|亮|赞|场|人|次|个|热度))?/g)];
  for (const match of intMatches) {
    const numStr = match[1];
    const unit = match[2] ?? '';
    const isRankOrdinal = match[0].startsWith('第') || unit === '名' || unit === '位';
    const numVal = Number(numStr);

    if (factIndex.allowedNumbers.has(numStr)) {
      verifiedCount += 1;
      continue;
    }
    // Small rank ordinals 1..3 (e.g. "第1名", "前3") are allowed structural references
    if (isRankOrdinal && numVal >= 1 && numVal <= 8) {
      continue;
    }
    // Generic small counts without metrics (e.g. "一两球" uses Chinese; digits like "1场" or "50分" must match!)
    if (unit || numVal > 3) {
      unverified.push(`${numStr}${unit}`);
    }
  }

  return { verifiedCount, unverified };
}

/**
 * R3.1 / R3.2 / R3.3 综合事实锁与风控校验：
 * 1. 禁用词 / 隐私 / 调侃边界硬拦截
 * 2. 数字必须能在输入数据中找到
 * 3. 引号引用内容（≥4字）必须能在真实评论/标题/昵称中找到，且严禁引用球员自黑评论
 * 4. 每条 highlight 必须包含 ≥1 个事实锚点（经过校验的数字或评论原文片段）
 * 5. 基础语病与昵称拼接检查
 */
export function verifyDigestFacts(params: {
  digest: Pick<AiLeaderboardDigestResponse, 'headline' | 'summary' | 'highlights'>;
  factIndex: DigestFactIndex;
  bannedPhrases: readonly string[];
}): DigestFactValidationResult {
  const { digest, factIndex, bannedPhrases } = params;
  const reasons: string[] = [];

  const allTexts: Array<{ field: string; text: string }> = [
    { field: 'headline', text: digest.headline },
    { field: 'summary', text: digest.summary },
    ...digest.highlights.map((h, i) => ({ field: `highlights[${i}].badge`, text: h.badge })),
    ...digest.highlights.map((h, i) => ({ field: `highlights[${i}].text`, text: h.text })),
  ];

  for (const { field, text } of allTexts) {
    if (!text) continue;
    if (containsPrivacyViolation(text)) {
      reasons.push(`${field} 命中隐私红线`);
    }
    if (containsTeasingBoundaryViolation(text)) {
      reasons.push(`${field} 超出球场调侃边界`);
    }
    if (containsBannedPhraseInText(text, bannedPhrases)) {
      reasons.push(`${field} 包含禁用词`);
    }
    const grammarErr = hasGrammarOrNicknameSpliceIssue(text, factIndex.rosterNicknames);
    if (grammarErr) {
      reasons.push(`${field} ${grammarErr}`);
    }

    // Check self-deprecating comment leakage (R3.2)
    for (const selfContent of factIndex.selfCommentContents) {
      if (selfContent.length >= 4 && text.includes(selfContent.slice(0, Math.min(selfContent.length, 8)))) {
        reasons.push(`${field} 违规引用了球员自黑评论`);
        break;
      }
    }

    // Check quoted strings inside 「...」 or “...” exist in input data
    const quotes = [...text.matchAll(/[「“"']([^」”"']{4,32})[」”"']/g)];
    for (const q of quotes) {
      const quoted = cleanSingleLine(q[1]);
      if (
        !factIndex.contextText.includes(quoted) &&
        !factIndex.allowedCommentSnippets.some((s) => s.includes(quoted))
      ) {
        reasons.push(`${field} 出现无法核验的引用「${quoted}」`);
      }
    }
  }

  // Verify numbers across headline, summary, and highlights
  const numCheckHeadline = extractVerifiedNumbersInText(digest.headline, factIndex);
  if (numCheckHeadline.unverified.length > 0) {
    reasons.push(`headline 出现未在数据中出现的数字：${numCheckHeadline.unverified.join(',')}`);
  }
  const numCheckSummary = extractVerifiedNumbersInText(digest.summary, factIndex);
  if (numCheckSummary.unverified.length > 0) {
    reasons.push(`summary 出现未在数据中出现的数字：${numCheckSummary.unverified.join(',')}`);
  }

  // Verify each highlight
  const rosterSet = new Set(factIndex.rosterNicknames);
  for (let i = 0; i < digest.highlights.length; i += 1) {
    const h = digest.highlights[i];
    if (h.playerNickname && !rosterSet.has(h.playerNickname)) {
      reasons.push(`highlights[${i}] 球手昵称不在花名册中：${h.playerNickname}`);
    }
    const numCheck = extractVerifiedNumbersInText(h.text, factIndex);
    if (numCheck.unverified.length > 0) {
      reasons.push(`highlights[${i}] 出现未核验数字：${numCheck.unverified.join(',')}`);
    }
    // Check factual anchor requirement (R3.1: >=1 verified number OR verified comment snippet)
    const hasCommentAnchor = hasCommentSnippetMatch(h.text, factIndex.allowedCommentSnippets);
    if (numCheck.verifiedCount === 0 && !hasCommentAnchor) {
      reasons.push(`highlights[${i}] 缺少具体事实锚点（无核验数字或真实评论引用）`);
    }
    // Catch mismatched 铁匠榜 claim against non-lowest players
    if (
      h.text.includes('铁匠榜') &&
      h.playerNickname &&
      factIndex.lowestPlayerNicknames.size > 0 &&
      !factIndex.lowestPlayerNicknames.has(h.playerNickname)
    ) {
      reasons.push(`highlights[${i}] 铁匠榜归属与实际低分榜不符`);
    }
  }

  return {
    ok: reasons.length === 0,
    reasons,
  };
}

export function buildLeaderboardDigestPrompts(
  bootstrap: BootstrapResponse,
  weekKey: string,
  bannedPhrases: readonly string[] = [],
  retryFeedback?: string,
): { systemPrompt: string; userPrompt: string; factIndex: DigestFactIndex } {
  const factIndex = buildDigestFactIndex(bootstrap, weekKey);
  const bannedLine =
    bannedPhrases.length > 0
      ? `绝对禁用词（出现任意一个整份作废）：${bannedPhrases.join('、')}`
      : '';

  const systemPrompt = [
    '你是园区业余篮球榜单专栏编辑，负责写本周园区榜单锐评。语气像熟人球友聊球，简短自然、有事实依据，拒绝空话套话。',
    '严格只输出 JSON（不要 markdown 代码块、不要解释、不要 <think> 标签）：',
    '{"headline":"14-24字本周总标题","summary":"24-44字一句话总览","highlights":[{"badge":"2-4字标签","playerNickname":"准确完整球手昵称或空串","text":"18-36字带事实的点评"}]}',
    '强约束（服务端会逐项校验，违规直接退回）：',
    '1. 事实锁：headline、summary、highlights 中出现的所有数字（均分、评分数、亮数、比分等）和引号引用，必须严格来自下方园区数据，禁止编造或四舍五入捏造数字。',
    '2. 每条 highlight 必须包含至少 1 个事实锚点（具体数字或下方真实评论原文片段），highlights 给 2~3 条。',
    '3. 球手昵称必须与下方名单完全一致，严禁简写或拼接两个名字。',
    '4. 调侃边界：仅调侃球场表现，严禁涉及外貌/胖瘦/工作/家庭/隐私/登录账号/匿名身份，严禁对低分球员进行人格贬损。',
    bannedLine,
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = [
    '以下是本周园区真实榜单与战报数据（仅基于此作答）：',
    factIndex.contextText,
    retryFeedback ? `\n【上一次生成未通过事实与风控校验，请务必修正】：${retryFeedback}` : '',
    '请直接返回 JSON。',
  ]
    .filter(Boolean)
    .join('\n');

  return { systemPrompt, userPrompt, factIndex };
}

export function parseLeaderboardDigestJson(
  raw: string,
  bootstrap: BootstrapResponse,
): Pick<AiLeaderboardDigestResponse, 'headline' | 'summary' | 'highlights'> | null {
  const stripped = stripThinkBlocks(raw)
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  if (!stripped) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    const first = stripped.indexOf('{');
    const last = stripped.lastIndexOf('}');
    if (first === -1 || last <= first) return null;
    try {
      parsed = JSON.parse(stripped.slice(first, last + 1));
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  const headline = typeof obj.headline === 'string' ? cleanSingleLine(obj.headline) : '';
  const summary = typeof obj.summary === 'string' ? cleanSingleLine(obj.summary) : '';

  if (headline.length < 6 || headline.length > 42) return null;
  if (summary.length < 10 || summary.length > 88) return null;

  const playersByNick = new Map<string, PlayerSummary>();
  for (const p of bootstrap.players ?? []) {
    playersByNick.set(p.nickname.trim(), p);
  }

  const rawHighlights = Array.isArray(obj.highlights) ? obj.highlights : [];
  const highlights: AiLeaderboardDigestHighlight[] = [];
  for (const item of rawHighlights) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const badge = cleanSingleLine(String(rec.badge ?? rec.tag ?? '焦点')).slice(0, 8);
    const text = cleanSingleLine(String(rec.text ?? rec.content ?? '')).slice(0, 64);
    if (!badge || text.length < 8) continue;

    const nick = typeof rec.playerNickname === 'string' ? cleanSingleLine(rec.playerNickname) : '';
    let matchedPlayer: PlayerSummary | undefined = nick ? playersByNick.get(nick) : undefined;
    if (!matchedPlayer) {
      for (const p of bootstrap.players ?? []) {
        if (p.nickname.length >= 2 && text.includes(p.nickname)) {
          matchedPlayer = p;
          break;
        }
      }
    }

    highlights.push({
      badge,
      ...(matchedPlayer ? { playerId: matchedPlayer.id, playerNickname: matchedPlayer.nickname } : {}),
      text,
    });
    if (highlights.length >= 3) break;
  }

  if (highlights.length === 0) return null;
  return { headline, summary, highlights };
}

export function buildHiddenDigestResponse(
  weekKey: string,
  takenDown = false,
  takenDownAt: string | null = null,
): AiLeaderboardDigestResponse {
  return {
    weekKey,
    headline: '',
    summary: '',
    highlights: [],
    updatedAt: takenDownAt ?? new Date().toISOString(),
    source: 'fallback',
    hidden: true,
    takenDown,
    takenDownAt,
  };
}

export interface AiLeaderboardDigestServiceOptions {
  aiStore: AiStore;
  bannedPhrasesStore?: AiBannedPhrasesStore;
  executor?: SuggestionLlmExecutor;
  nowFn?: () => number;
  dataDir?: string;
}

export class AiLeaderboardDigestService {
  private readonly aiStore: AiStore;
  private readonly bannedPhrasesStore: AiBannedPhrasesStore;
  private readonly executor: SuggestionLlmExecutor;
  private readonly nowFn: () => number;
  private readonly filePath: string;
  private state: LeaderboardDigestDiskState;
  private inFlightPromise: Promise<AiLeaderboardDigestResponse | null> | null = null;
  private lastErrorAtMs = 0;

  constructor(options: AiLeaderboardDigestServiceOptions) {
    this.aiStore = options.aiStore;
    this.bannedPhrasesStore = options.bannedPhrasesStore ?? defaultBannedPhrasesStore;
    this.executor = options.executor ?? defaultSuggestionLlmExecutor;
    this.nowFn = options.nowFn ?? (() => Date.now());
    const dataDir = options.dataDir ? path.resolve(options.dataDir) : this.aiStore.getDataDir();
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'ai-leaderboard-digest.json');
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): LeaderboardDigestDiskState {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<LeaderboardDigestDiskState>;
        if (parsed && typeof parsed === 'object') {
          return {
            version: typeof parsed.version === 'number' ? parsed.version : 1,
            weekKey: typeof parsed.weekKey === 'string' ? parsed.weekKey : null,
            dataFingerprint: typeof parsed.dataFingerprint === 'string' ? parsed.dataFingerprint : null,
            activityCount:
              typeof parsed.activityCount === 'number' && Number.isFinite(parsed.activityCount)
                ? Math.max(0, Math.trunc(parsed.activityCount))
                : 0,
            generatedAtMs:
              typeof parsed.generatedAtMs === 'number' && Number.isFinite(parsed.generatedAtMs)
                ? Math.max(0, Math.trunc(parsed.generatedAtMs))
                : 0,
            takenDownWeekKey:
              typeof parsed.takenDownWeekKey === 'string' ? parsed.takenDownWeekKey : null,
            takenDownAt: typeof parsed.takenDownAt === 'string' ? parsed.takenDownAt : null,
            lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
            digest:
              parsed.digest &&
              typeof parsed.digest === 'object' &&
              typeof parsed.digest.headline === 'string' &&
              Array.isArray(parsed.digest.highlights)
                ? parsed.digest
                : null,
          };
        }
      }
    } catch (err) {
      console.error('Failed to load AI leaderboard digest cache, starting clean:', err);
    }
    return createEmptyDiskState();
  }

  private saveToDisk(): void {
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  public invalidateCache(): void {
    this.state = {
      ...createEmptyDiskState(),
      takenDownWeekKey: this.state.takenDownWeekKey,
      takenDownAt: this.state.takenDownAt,
    };
    this.lastErrorAtMs = 0;
    try {
      this.saveToDisk();
    } catch {
      // ignore
    }
  }

  private isTakenDownForWeek(weekKey: string): boolean {
    return this.state.takenDownWeekKey === weekKey;
  }

  /**
   * R3.4：管理员一键下架当周锐评。
   */
  public takedownDigest(bootstrap: BootstrapResponse): AiLeaderboardDigestAdminStatus {
    const nowMs = this.nowFn();
    const weekKey = resolveDigestWeekKey(bootstrap, nowMs);
    this.state.takenDownWeekKey = weekKey;
    this.state.takenDownAt = new Date(nowMs).toISOString();
    this.saveToDisk();
    return this.getAdminStatus(bootstrap);
  }

  public getAdminStatus(bootstrap: BootstrapResponse): AiLeaderboardDigestAdminStatus {
    const nowMs = this.nowFn();
    const weekKey = resolveDigestWeekKey(bootstrap, nowMs);
    const takenDown = this.isTakenDownForWeek(weekKey);
    const digest = this.state.digest ? { ...this.state.digest } : null;
    return {
      weekKey,
      configured: Boolean(this.aiStore.getRuntimeCredentials()),
      hasDigest: Boolean(digest && !takenDown),
      takenDown,
      takenDownAt: takenDown ? this.state.takenDownAt : null,
      lastError: this.state.lastError,
      updatedAt: digest?.updatedAt ?? null,
      digest,
    };
  }

  private shouldTriggerBackgroundRefresh(
    fp: { weekKey: string; fingerprint: string; activityCount: number },
    nowMs: number,
  ): boolean {
    if (this.isTakenDownForWeek(fp.weekKey)) return false;
    if (!this.aiStore.getRuntimeCredentials()) return false;
    if (this.inFlightPromise) return false;
    if (this.lastErrorAtMs > 0 && nowMs - this.lastErrorAtMs < DIGEST_ERROR_COOLDOWN_MS) {
      return false;
    }
    if (fp.activityCount === 0) return false;

    const cached = this.state.digest;
    if (!cached || this.state.weekKey !== fp.weekKey) {
      return true;
    }

    const ageMs = nowMs - this.state.generatedAtMs;
    if (ageMs >= DIGEST_CACHE_TTL_MS) {
      return true;
    }
    if (ageMs < DIGEST_MIN_REFRESH_INTERVAL_MS) {
      return false;
    }
    const delta = Math.abs(fp.activityCount - this.state.activityCount);
    return this.state.dataFingerprint !== fp.fingerprint && delta >= DIGEST_DELTA_THRESHOLD;
  }

  /**
   * 同步 0ms 返回缓存（或已下架/隐藏状态），必要时后台单飞刷新。
   * 校验失败时保留上一份有效锐评或隐藏，绝不展示造假内容。
   */
  public getDigest(bootstrap: BootstrapResponse): AiLeaderboardDigestResponse {
    const nowMs = this.nowFn();
    const fp = computeLeaderboardDigestFingerprint(bootstrap, nowMs);

    if (this.isTakenDownForWeek(fp.weekKey)) {
      return buildHiddenDigestResponse(fp.weekKey, true, this.state.takenDownAt);
    }

    const cached = this.state.digest;
    const isFreshThisWeek = Boolean(
      cached && this.state.weekKey === fp.weekKey && nowMs - this.state.generatedAtMs < DIGEST_CACHE_TTL_MS,
    );

    if (this.shouldTriggerBackgroundRefresh(fp, nowMs)) {
      void this.triggerRefresh(bootstrap, fp, false).catch(() => {});
    }

    if (cached && this.state.weekKey === fp.weekKey) {
      return {
        ...cached,
        stale: !isFreshThisWeek,
      };
    }

    // If we have a previous valid digest from an earlier week, retain it as stale fallback instead of fabricating
    if (cached && cached.source === 'ai') {
      return {
        ...cached,
        stale: true,
      };
    }

    return buildHiddenDigestResponse(fp.weekKey, false, null);
  }

  /**
   * R3.4：管理员一键重新生成（解除下架状态并执行事实锁 + 最多重试 1 次）。
   */
  public async forceRefresh(
    bootstrap: BootstrapResponse,
  ): Promise<
    | { ok: true; digest: AiLeaderboardDigestResponse; status: AiLeaderboardDigestAdminStatus }
    | { ok: false; statusCode: number; error: string }
  > {
    if (!this.aiStore.getRuntimeCredentials()) {
      return {
        ok: false,
        statusCode: 400,
        error: '请先配置并保存 AI 模型 API Key 后再刷新榜单锐评',
      };
    }
    const nowMs = this.nowFn();
    const fp = computeLeaderboardDigestFingerprint(bootstrap, nowMs);
    if (fp.activityCount === 0) {
      return {
        ok: false,
        statusCode: 400,
        error: '本周尚无评分或评论数据，暂无法生成榜单锐评',
      };
    }

    // Clear takedown for current week when admin explicitly regenerates
    if (this.state.takenDownWeekKey === fp.weekKey) {
      this.state.takenDownWeekKey = null;
      this.state.takenDownAt = null;
      this.saveToDisk();
    }

    const result = await this.triggerRefresh(bootstrap, fp, true);
    if (!result) {
      return {
        ok: false,
        statusCode: 502,
        error: this.state.lastError || '模型生成锐评未通过事实校验，已保留原内容',
      };
    }
    return {
      ok: true,
      digest: result,
      status: this.getAdminStatus(bootstrap),
    };
  }

  public async waitForInFlight(): Promise<void> {
    if (this.inFlightPromise) {
      await this.inFlightPromise;
    }
  }

  private triggerRefresh(
    bootstrap: BootstrapResponse,
    fp: { weekKey: string; fingerprint: string; activityCount: number },
    manual: boolean,
  ): Promise<AiLeaderboardDigestResponse | null> {
    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }

    const run = async (): Promise<AiLeaderboardDigestResponse | null> => {
      const creds = this.aiStore.getRuntimeCredentials();
      if (!creds) return null;

      const bannedPhrases = this.bannedPhrasesStore.list();
      const maxAttempts = 2; // Initial + retry 1 time on fact/boundary validation failure (R3.1)
      let retryFeedback: string | undefined;
      let lastFailureReason = '榜单锐评生成失败';

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const startedAtMs = this.nowFn();
        const { systemPrompt, userPrompt, factIndex } = buildLeaderboardDigestPrompts(
          bootstrap,
          fp.weekKey,
          bannedPhrases,
          retryFeedback,
        );
        const estPromptTokens = estimateTokenCount(`${systemPrompt}\n${userPrompt}`);

        let callStatus: AiCallStatus = 'completed';
        let callError: string | undefined;
        let rawContent = '';
        let exactPrompt: number | null = null;
        let exactCompletion: number | null = null;
        let exactTotal: number | null = null;
        let validDigest: AiLeaderboardDigestResponse | null = null;

        try {
          const res = await this.executor({
            creds,
            systemPrompt,
            userPrompt,
            maxTokens: DIGEST_LLM_MAX_TOKENS,
            timeoutMs: DIGEST_LLM_TIMEOUT_MS,
            jsonMode: true,
          });
          rawContent = res.content ?? '';
          exactPrompt = typeof res.promptTokens === 'number' ? res.promptTokens : null;
          exactCompletion = typeof res.completionTokens === 'number' ? res.completionTokens : null;
          exactTotal = typeof res.totalTokens === 'number' ? res.totalTokens : null;

          const parsed = parseLeaderboardDigestJson(rawContent, bootstrap);
          if (!parsed) {
            callStatus = 'error';
            callError = '模型返回 JSON 格式不合法或缺少亮点';
            retryFeedback = callError;
            lastFailureReason = callError;
          } else {
            const validation = verifyDigestFacts({
              digest: parsed,
              factIndex,
              bannedPhrases,
            });
            if (!validation.ok) {
              callStatus = 'error';
              const joinedReasons = validation.reasons.slice(0, 3).join('；');
              callError = `事实/风控校验未通过：${joinedReasons}`;
              retryFeedback = joinedReasons;
              lastFailureReason = callError;
            } else {
              const finishedAtMs = this.nowFn();
              validDigest = {
                weekKey: fp.weekKey,
                headline: parsed.headline,
                summary: parsed.summary,
                highlights: parsed.highlights,
                updatedAt: new Date(finishedAtMs).toISOString(),
                source: 'ai',
                model: creds.model,
                stale: false,
                hidden: false,
                takenDown: false,
                takenDownAt: null,
              };
            }
          }
        } catch (err) {
          callStatus = 'error';
          const msg = err instanceof Error ? err.message : String(err ?? 'digest_error');
          callError = msg.replace(/sk-[A-Za-z0-9._-]+/gi, 'sk-****').slice(0, 140);
          retryFeedback = '请简洁快速输出合法 JSON';
          lastFailureReason = callError;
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
            user: SYSTEM_LEADERBOARD_DIGEST_USER,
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
            presetTag: manual ? '榜单锐评(手动)' : '榜单锐评',
            createdAt: new Date(finishedAtMs).toISOString(),
          });
        }

        if (validDigest) {
          this.state = {
            version: STORE_VERSION,
            weekKey: fp.weekKey,
            dataFingerprint: fp.fingerprint,
            activityCount: fp.activityCount,
            generatedAtMs: this.nowFn(),
            takenDownWeekKey: null,
            takenDownAt: null,
            lastError: null,
            digest: validDigest,
          };
          this.lastErrorAtMs = 0;
          this.saveToDisk();
          return validDigest;
        }
      }

      // Both attempts failed: keep previous valid digest (do NOT overwrite with bad content), record error
      this.lastErrorAtMs = this.nowFn();
      this.state.lastError = lastFailureReason;
      try {
        this.saveToDisk();
      } catch {
        // ignore
      }
      return null;
    };

    const promise = run().finally(() => {
      if (this.inFlightPromise === promise) {
        this.inFlightPromise = null;
      }
    });
    this.inFlightPromise = promise;
    return promise;
  }
}
