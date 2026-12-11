import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { estimateTokenCount, getShanghaiDateParts } from '../src/shared/aiAnalytics';
import { isDiningRoom, sortLeaderboard } from '../src/shared/scoring';
import type {
  AiCallStatus,
  AiLeaderboardDigestHighlight,
  AiLeaderboardDigestResponse,
  BootstrapResponse,
  PlayerSummary,
  PublicPlayer,
} from '../src/shared/types';
import type { AiStore } from './aiStore';
import {
  defaultSuggestionLlmExecutor,
  type SuggestionLlmExecutor,
} from './aiSuggestions';

export const DIGEST_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const DIGEST_MIN_REFRESH_INTERVAL_MS = 30 * 60 * 1000;
export const DIGEST_DELTA_THRESHOLD = 5;
export const DIGEST_ERROR_COOLDOWN_MS = 10 * 60 * 1000;
export const DIGEST_LLM_MAX_TOKENS = 700;
export const DIGEST_LLM_TIMEOUT_MS = 22_000;

const STORE_VERSION = 1;
const PRIVACY_DENY_PATTERN =
  /(登录账号|账号密码|密码是多少|匿名评论.*谁|谁匿名|真实作者|微信号|手机号|身份证|sk-[A-Za-z0-9._-]+)/i;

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
  digest: AiLeaderboardDigestResponse | null;
}

function createEmptyDiskState(): LeaderboardDigestDiskState {
  return {
    version: STORE_VERSION,
    weekKey: null,
    dataFingerprint: null,
    activityCount: 0,
    generatedAtMs: 0,
    digest: null,
  };
}

function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function cleanSingleLine(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function resolveDigestWeekKey(bootstrap: BootstrapResponse, nowMs: number): string {
  const dateStr = bootstrap.currentDate?.trim();
  const anchor = dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? `${dateStr}T12:00:00+08:00` : nowMs;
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

function buildCompactDigestContext(bootstrap: BootstrapResponse, weekKey: string): string {
  const players = Array.isArray(bootstrap.players) ? bootstrap.players : [];
  const heatRanked = sortLeaderboard(players, 'heat');
  const ratedPlayers = players.filter((p) => p.averageScore !== null && p.ratingCount > 0);
  const highestRanked = sortLeaderboard(ratedPlayers, 'highest');
  const lowestRanked = sortLeaderboard(ratedPlayers, 'lowest');

  const totalRatings = players.reduce((s, p) => s + p.ratingCount, 0);
  const totalComments = players.reduce((s, p) => s + p.commentCount, 0);

  const topHeatLines = heatRanked.slice(0, 8).map((p, idx) => {
    const score =
      p.averageScore !== null ? `${p.averageScore.toFixed(1)}分(${p.ratingCount}评)` : '未评分';
    const topC = p.topComment
      ? `；热评(${p.topComment.likeCount}亮/${p.topComment.anonymous ? '匿名球友' : p.topComment.authorNickname})：「${cleanSingleLine(p.topComment.content).slice(0, 30)}」`
      : '';
    return `${idx + 1}. ${p.nickname}(#${p.jerseyNumber}) ${score} 热度${p.heatScore} 评论${p.commentCount}${topC}`;
  });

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
      const scoreStr =
        typeof r.scoreRed === 'number' && typeof r.scoreBlue === 'number'
          ? ` 比分${r.scoreRed}:${r.scoreBlue}`
          : '';
      return `- 《${cleanSingleLine(r.title).slice(0, 24)}》${scoreStr}`;
    });

  return [
    `周次:${weekKey}（今日:${bootstrap.currentDate}），花名册:${players.length}人，本周累计评分:${totalRatings}次，评论:${totalComments}条`,
    `高分榜前列:${highText || '暂无'}`,
    `铁匠榜前列:${lowText || '暂无'}`,
    '热度榜Top8:',
    ...(topHeatLines.length > 0 ? topHeatLines : ['暂无球手数据']),
    ...(finishedBasketball.length > 0 ? ['近期完赛球局:', ...finishedBasketball] : []),
  ].join('\n');
}

export function buildFallbackLeaderboardDigest(
  bootstrap: BootstrapResponse,
  nowMs: number = Date.now(),
): AiLeaderboardDigestResponse {
  const weekKey = resolveDigestWeekKey(bootstrap, nowMs);
  const updatedAt = new Date(nowMs).toISOString();
  const players = Array.isArray(bootstrap.players) ? bootstrap.players : [];
  const totalRatings = players.reduce((s, p) => s + p.ratingCount, 0);
  const totalComments = players.reduce((s, p) => s + p.commentCount, 0);

  const heatRanked = sortLeaderboard(players, 'heat');
  const rated = players.filter((p) => p.averageScore !== null && p.ratingCount > 0);
  const highRanked = sortLeaderboard(rated, 'highest');
  const lowRanked = sortLeaderboard(rated, 'lowest');

  if (rated.length === 0 && totalComments === 0) {
    return {
      weekKey,
      headline: '本周球场刚开张，首波MVP与神评席位虚位以待',
      summary: '本周榜单还没热身起来，打完球赶紧来给队友打个分、留条神评占领头排！',
      highlights: [
        {
          badge: '🔥',
          label: '抢占头排',
          text: `园区已有 ${players.length} 位球手在册，快去给今晚最炸的兄弟打响本周第一枪。`,
        },
      ],
      updatedAt,
      source: 'fallback',
      stale: false,
    };
  }

  const topHeat = heatRanked[0];
  const topHigh = highRanked[0];
  const topLow = lowRanked.find((p) => p.id !== topHigh?.id) ?? null;

  const highlights: AiLeaderboardDigestHighlight[] = [];
  if (topHeat && topHeat.heatScore > 0) {
    const scorePart =
      topHeat.averageScore !== null ? `${topHeat.averageScore.toFixed(1)}分` : '热度飙升';
    highlights.push({
      badge: '🔥',
      label: '话题顶流',
      playerId: topHeat.id,
      playerNickname: topHeat.nickname,
      text: `${topHeat.nickname}以${topHeat.heatScore}热度霸榜（${scorePart}，${topHeat.commentCount}条热议），场内场外都是焦点。`,
    });
  }

  if (topHigh && topHigh.id !== topHeat?.id) {
    highlights.push({
      badge: '👑',
      label: '稳健大腿',
      playerId: topHigh.id,
      playerNickname: topHigh.nickname,
      text: `${topHigh.nickname}手握${topHigh.averageScore!.toFixed(1)}均分（${topHigh.ratingCount}次评分）领跑高分榜，表现稳如老狗。`,
    });
  } else if (highRanked[1]) {
    const runner = highRanked[1];
    highlights.push({
      badge: '⚡',
      label: '紧咬榜首',
      playerId: runner.id,
      playerNickname: runner.nickname,
      text: `${runner.nickname}均分${runner.averageScore!.toFixed(1)}分紧追其后，随时可能完成反超。`,
    });
  }

  if (topLow && topLow.averageScore !== null && topLow.averageScore <= 7.5) {
    highlights.push({
      badge: '🧱',
      label: '手感待暖',
      playerId: topLow.id,
      playerNickname: topLow.nickname,
      text: `${topLow.nickname}暂居${topLow.averageScore.toFixed(1)}分，下场得赶紧把投篮包找回来。`,
    });
  } else {
    const bestCommentPlayer = [...players]
      .filter((p) => p.topComment)
      .sort((a, b) => (b.topComment?.likeCount ?? 0) - (a.topComment?.likeCount ?? 0))[0];
    if (bestCommentPlayer?.topComment) {
      highlights.push({
        badge: '💡',
        label: '本周亮评',
        playerId: bestCommentPlayer.id,
        playerNickname: bestCommentPlayer.nickname,
        text: `给${bestCommentPlayer.nickname}的神评「${cleanSingleLine(bestCommentPlayer.topComment.content).slice(0, 20)}」最受球友追捧。`,
      });
    }
  }

  const headline = topHigh
    ? `${topHigh.nickname} ${topHigh.averageScore!.toFixed(1)}分领跑，本周园区热议持续升温`
    : `${topHeat?.nickname ?? '园区群雄'}引爆本周热度榜`;

  const summary = `本周已累计 ${totalRatings} 次打分与 ${totalComments} 条球场锐评${
    topHeat ? `，${topHeat.nickname}热度登顶` : ''
  }${topHigh && topHigh.id !== topHeat?.id ? `，${topHigh.nickname}均分领跑` : ''}。`;

  return {
    weekKey,
    headline,
    summary,
    highlights: highlights.slice(0, 3),
    updatedAt,
    source: 'fallback',
    stale: false,
  };
}

export function parseLeaderboardDigestJson(
  rawText: string,
  players: PlayerSummary[],
  meta: { weekKey: string; updatedAt: string; model: string },
): AiLeaderboardDigestResponse | null {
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

  let parsedObj: Record<string, unknown> | null = null;
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedObj = parsed as Record<string, unknown>;
        break;
      }
    } catch {
      // try next candidate
    }
  }
  if (!parsedObj) return null;

  const rawHeadline =
    typeof parsedObj.headline === 'string'
      ? parsedObj.headline
      : typeof parsedObj.title === 'string'
        ? parsedObj.title
        : '';
  const rawSummary =
    typeof parsedObj.summary === 'string'
      ? parsedObj.summary
      : typeof parsedObj.overview === 'string'
        ? parsedObj.overview
        : '';

  const headline = cleanSingleLine(rawHeadline).slice(0, 48);
  const summary = cleanSingleLine(rawSummary).slice(0, 140);
  if (headline.length < 4 || summary.length < 8) return null;
  if (PRIVACY_DENY_PATTERN.test(headline) || PRIVACY_DENY_PATTERN.test(summary)) return null;

  const playerById = new Map<string, PlayerSummary>();
  const playerByNickname = new Map<string, PlayerSummary>();
  for (const p of players) {
    playerById.set(p.id, p);
    playerByNickname.set(p.nickname.trim().toLowerCase(), p);
  }

  const rawHighlights = Array.isArray(parsedObj.highlights) ? parsedObj.highlights : [];
  const highlights: AiLeaderboardDigestHighlight[] = [];
  const seenTexts = new Set<string>();

  for (const entry of rawHighlights) {
    if (highlights.length >= 4) break;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const text = cleanSingleLine(typeof rec.text === 'string' ? rec.text : '').slice(0, 80);
    if (text.length < 6 || PRIVACY_DENY_PATTERN.test(text)) continue;
    const textKey = text.toLowerCase();
    if (seenTexts.has(textKey)) continue;
    seenTexts.add(textKey);

    const badge = cleanSingleLine(typeof rec.badge === 'string' ? rec.badge : '🏀').slice(0, 4) || '🏀';
    const label = cleanSingleLine(typeof rec.label === 'string' ? rec.label : '').slice(0, 10) || undefined;

    let matchedPlayer: PlayerSummary | undefined;
    if (typeof rec.playerId === 'string' && playerById.has(rec.playerId)) {
      matchedPlayer = playerById.get(rec.playerId);
    } else if (typeof rec.playerNickname === 'string' && rec.playerNickname.trim()) {
      matchedPlayer = playerByNickname.get(rec.playerNickname.trim().toLowerCase());
    }

    highlights.push({
      badge,
      ...(label ? { label } : {}),
      ...(matchedPlayer ? { playerId: matchedPlayer.id, playerNickname: matchedPlayer.nickname } : {}),
      text,
    });
  }

  if (highlights.length === 0) return null;

  return {
    weekKey: meta.weekKey,
    headline,
    summary,
    highlights,
    updatedAt: meta.updatedAt,
    source: 'ai',
    model: meta.model,
    stale: false,
  };
}

export class AiLeaderboardDigestService {
  private readonly aiStore: AiStore;
  private readonly executor: SuggestionLlmExecutor;
  private readonly nowFn: () => number;
  private readonly dataDir: string;
  private readonly storeFile: string;
  private state: LeaderboardDigestDiskState;
  private inFlightPromise: Promise<AiLeaderboardDigestResponse> | null = null;
  private errorCooldownUntilMs = 0;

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
    this.storeFile = path.join(this.dataDir, 'ai-leaderboard-digest.json');
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): LeaderboardDigestDiskState {
    try {
      if (fs.existsSync(this.storeFile)) {
        const raw = fs.readFileSync(this.storeFile, 'utf8');
        const parsed = JSON.parse(raw) as Partial<LeaderboardDigestDiskState>;
        if (parsed && typeof parsed === 'object') {
          const digest =
            parsed.digest &&
            typeof parsed.digest === 'object' &&
            typeof parsed.digest.headline === 'string' &&
            typeof parsed.digest.summary === 'string' &&
            Array.isArray(parsed.digest.highlights)
              ? {
                  weekKey:
                    typeof parsed.digest.weekKey === 'string'
                      ? parsed.digest.weekKey
                      : typeof parsed.weekKey === 'string'
                        ? parsed.weekKey
                        : '',
                  headline: parsed.digest.headline,
                  summary: parsed.digest.summary,
                  highlights: parsed.digest.highlights.filter(
                    (h): h is AiLeaderboardDigestHighlight =>
                      Boolean(h && typeof h.badge === 'string' && typeof h.text === 'string'),
                  ),
                  updatedAt:
                    typeof parsed.digest.updatedAt === 'string'
                      ? parsed.digest.updatedAt
                      : new Date(0).toISOString(),
                  source: parsed.digest.source === 'ai' ? ('ai' as const) : ('fallback' as const),
                  ...(typeof parsed.digest.model === 'string' ? { model: parsed.digest.model } : {}),
                }
              : null;

          return {
            version: STORE_VERSION,
            weekKey: typeof parsed.weekKey === 'string' ? parsed.weekKey : digest?.weekKey ?? null,
            dataFingerprint:
              typeof parsed.dataFingerprint === 'string' ? parsed.dataFingerprint : null,
            activityCount:
              typeof parsed.activityCount === 'number' && Number.isFinite(parsed.activityCount)
                ? Math.max(0, Math.trunc(parsed.activityCount))
                : 0,
            generatedAtMs:
              typeof parsed.generatedAtMs === 'number' && Number.isFinite(parsed.generatedAtMs)
                ? Math.max(0, Math.trunc(parsed.generatedAtMs))
                : 0,
            digest: digest && digest.highlights.length > 0 ? digest : null,
          };
        }
      }
    } catch (err) {
      console.error('Failed to load AI leaderboard digest cache, using clean fallback:', err);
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

  public invalidateCache(): void {
    this.errorCooldownUntilMs = 0;
    this.state.dataFingerprint = null;
    this.state.generatedAtMs = 0;
  }

  public waitForInFlight(): Promise<AiLeaderboardDigestResponse> | null {
    return this.inFlightPromise;
  }

  /**
   * 0ms non-blocking leaderboard digest fetch.
   * Returns cached AI digest (or deterministic rule fallback) immediately, and triggers
   * a single-flight background refresh when expired (>6h) or materially updated (delta >= 5 & age >= 30m).
   */
  public getDigest(bootstrap: BootstrapResponse): AiLeaderboardDigestResponse {
    const nowMs = this.nowFn();
    const { weekKey, fingerprint, activityCount } = computeLeaderboardDigestFingerprint(
      bootstrap,
      nowMs,
    );
    const hasConfiguredAi = Boolean(this.aiStore.getRuntimeCredentials());
    const hasActivity = activityCount > 0;
    const isAiAutoRefreshEnabled =
      this.aiStore.getPublicStatus().bubbleEnabled && hasConfiguredAi && hasActivity;

    const cached = this.state.digest;
    const hasSameWeekAiCache = Boolean(
      cached && cached.source === 'ai' && this.state.weekKey === weekKey,
    );

    if (hasSameWeekAiCache && cached) {
      const ageMs = Math.max(0, nowMs - this.state.generatedAtMs);
      const isExpired = ageMs >= DIGEST_CACHE_TTL_MS;
      const isMateriallyChanged =
        fingerprint !== this.state.dataFingerprint &&
        Math.abs(activityCount - this.state.activityCount) >= DIGEST_DELTA_THRESHOLD &&
        ageMs >= DIGEST_MIN_REFRESH_INTERVAL_MS;

      const shouldRefresh =
        isAiAutoRefreshEnabled &&
        (isExpired || isMateriallyChanged) &&
        nowMs >= this.errorCooldownUntilMs;

      if (shouldRefresh) {
        this.launchBackgroundRefresh(bootstrap, { weekKey, fingerprint, activityCount });
      }

      return {
        ...cached,
        highlights: cached.highlights.map((h) => ({ ...h })),
        stale: isExpired || isMateriallyChanged,
      };
    }

    // No same-week AI cache yet -> return deterministic fallback immediately and kick off async refresh if enabled
    if (isAiAutoRefreshEnabled && nowMs >= this.errorCooldownUntilMs) {
      this.launchBackgroundRefresh(bootstrap, { weekKey, fingerprint, activityCount });
    }
    return buildFallbackLeaderboardDigest(bootstrap, nowMs);
  }

  /**
   * Super-admin manual refresh (single-flight, bypasses TTL/delta/cooldown).
   */
  public async forceRefresh(
    bootstrap: BootstrapResponse,
  ): Promise<
    | { ok: true; digest: AiLeaderboardDigestResponse }
    | { ok: false; statusCode: number; error: string }
  > {
    if (!this.aiStore.getRuntimeCredentials()) {
      return {
        ok: false,
        statusCode: 400,
        error: '请先在 AI 配置中保存有效的 API Key 后再刷新榜单锐评',
      };
    }

    this.errorCooldownUntilMs = 0;
    if (this.inFlightPromise) {
      const digest = await this.inFlightPromise;
      return { ok: true, digest };
    }

    const nowMs = this.nowFn();
    const meta = computeLeaderboardDigestFingerprint(bootstrap, nowMs);
    const digest = await this.runRefresh(bootstrap, meta);
    return { ok: true, digest };
  }

  private launchBackgroundRefresh(
    bootstrap: BootstrapResponse,
    meta: { weekKey: string; fingerprint: string; activityCount: number },
  ): void {
    if (this.inFlightPromise) return;
    void this.runRefresh(bootstrap, meta).catch(() => {
      // Errors are recorded into usage logs and cooldown inside runRefresh
    });
  }

  private runRefresh(
    bootstrap: BootstrapResponse,
    meta: { weekKey: string; fingerprint: string; activityCount: number },
  ): Promise<AiLeaderboardDigestResponse> {
    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }

    const task = this.executeRefresh(bootstrap, meta).finally(() => {
      if (this.inFlightPromise === task) {
        this.inFlightPromise = null;
      }
    });
    this.inFlightPromise = task;
    return task;
  }

  private async executeRefresh(
    bootstrap: BootstrapResponse,
    meta: { weekKey: string; fingerprint: string; activityCount: number },
  ): Promise<AiLeaderboardDigestResponse> {
    const startedAtMs = this.nowFn();
    const creds = this.aiStore.getRuntimeCredentials();
    if (!creds) {
      return buildFallbackLeaderboardDigest(bootstrap, startedAtMs);
    }

    const compactContext = buildCompactDigestContext(bootstrap, meta.weekKey);
    const systemPrompt = [
      '你是「园区虎扑」毒舌又接地气的篮球周报主编，负责为本周热度榜写一张精悍、有熟人局梗感的「AI 园区锐评」卡片。',
      '严格要求：',
      '1. 仅输出1个合法紧凑JSON对象，不要任何Markdown或解释文字，格式：{"headline":"12-26字吸睛标题","summary":"35-75字本周走势总评","highlights":[{"badge":"1个emoji","label":"2-4字标签","playerNickname":"榜单中真实球手昵称(可选)","text":"16-36字犀利趣味短评"}]}',
      '2. highlights 输出 2~3 条，分别聚焦热度顶流/高分大腿/铁匠或神评看点，必须严格基于下方真实数据，绝不编造球手或分数。',
      '3. 语气轻松幽默有虎扑社区感，善意调侃不人身攻击；严禁泄露登录账号、密码或推测匿名评论真实作者。',
    ].join('\n');

    const userPrompt = `【本周园区榜单实时快照】\n${compactContext}\n\n请直接输出本周「AI 园区锐评」JSON：`;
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
        maxTokens: DIGEST_LLM_MAX_TOKENS,
        timeoutMs: DIGEST_LLM_TIMEOUT_MS,
        jsonMode: true,
      });
      rawContent = res.content ?? '';
      exactPrompt = typeof res.promptTokens === 'number' ? res.promptTokens : null;
      exactCompletion = typeof res.completionTokens === 'number' ? res.completionTokens : null;
      exactTotal = typeof res.totalTokens === 'number' ? res.totalTokens : null;

      const finishedAtMs = this.nowFn();
      const parsed = parseLeaderboardDigestJson(rawContent, bootstrap.players ?? [], {
        weekKey: meta.weekKey,
        updatedAt: new Date(finishedAtMs).toISOString(),
        model: creds.model,
      });

      if (!parsed) {
        callStatus = 'error';
        callError = '榜单锐评 JSON 解析失败，已保留兜底摘要';
        this.errorCooldownUntilMs = finishedAtMs + DIGEST_ERROR_COOLDOWN_MS;
        return this.state.digest && this.state.weekKey === meta.weekKey
          ? { ...this.state.digest, stale: true }
          : buildFallbackLeaderboardDigest(bootstrap, finishedAtMs);
      }

      this.state = {
        version: STORE_VERSION,
        weekKey: meta.weekKey,
        dataFingerprint: meta.fingerprint,
        activityCount: meta.activityCount,
        generatedAtMs: finishedAtMs,
        digest: parsed,
      };
      this.errorCooldownUntilMs = 0;
      this.saveToDisk();

      return {
        ...parsed,
        highlights: parsed.highlights.map((h) => ({ ...h })),
      };
    } catch (err) {
      const failedAtMs = this.nowFn();
      callStatus = 'error';
      const rawErr = err instanceof Error ? err.message : String(err ?? '榜单锐评生成失败');
      callError = rawErr.replace(/sk-[A-Za-z0-9._-]+/gi, 'sk-****').slice(0, 140);
      this.errorCooldownUntilMs = failedAtMs + DIGEST_ERROR_COOLDOWN_MS;
      return this.state.digest && this.state.weekKey === meta.weekKey
        ? { ...this.state.digest, stale: true }
        : buildFallbackLeaderboardDigest(bootstrap, failedAtMs);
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
        presetTag: '榜单锐评',
        createdAt: new Date(finishedAtMs).toISOString(),
      });
    }
  }
}
