import { isRosterUser, sortLeaderboard } from '../src/shared/scoring';
import type {
  BootstrapResponse,
  CommentRecord,
  PlayerSummary,
  WeeklyArchive,
} from '../src/shared/types';
import {
  DEFAULT_BANNED_PHRASES,
  containsBannedPhraseInText,
  containsPrivacyViolation,
  containsTeasingBoundaryViolation,
} from './aiBannedPhrases';

const BASKETBALL_KEYWORDS: readonly string[] = [
  '三分',
  '底角',
  '弧顶',
  '中投',
  '干拔',
  '后仰',
  '突破',
  '上篮',
  '抛投',
  '背打',
  '勾手',
  '脚步',
  '变向',
  '防守',
  '单防',
  '协防',
  '追防',
  '盖帽',
  '大帽',
  '抢断',
  '篮板',
  '前场板',
  '卡位',
  '护筐',
  '传球',
  '助攻',
  '组织',
  '视野',
  '挡拆',
  '顺下',
  '无球',
  '空切',
  '跑位',
  '反击',
  '快攻',
  '体能',
  '体力',
  '拼劲',
  '对抗',
  '打铁',
  '失误',
  '运球',
  '控球',
  '关键球',
  '绝杀',
  '罚球',
  '手感',
  '准星',
];

export interface PlayerStyleProfileComment {
  id: string;
  content: string;
  authorLabel: string;
  stars: number | null;
  likeCount: number;
  createdAt: string;
}

export interface PlayerStyleProfile {
  playerId: string;
  nickname: string;
  jerseyNumber: string;
  version: string;
  currentAvgScore: number | null;
  prevAvgScore: number | null;
  scoreDelta: number | null;
  currentHeatRank: number | null;
  prevHeatRank: number | null;
  heatRankDelta: number | null;
  topKeywords: string[];
  topLikedComments: PlayerStyleProfileComment[];
  recentComments: PlayerStyleProfileComment[];
  summaryLines: string[];
}

export interface BuildPlayerStyleProfileParams {
  player: PlayerSummary;
  bootstrap: BootstrapResponse;
  historicalComments?: readonly CommentRecord[];
  previousArchive?: WeeklyArchive | null;
  bannedPhrases?: readonly string[];
}

export interface ParkFewShotCommentSample {
  playerId: string;
  content: string;
  likeCount: number;
  stars: number | null;
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function sanitizeCommentContent(content: string): string {
  return String(content || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function toSafeProfileComment(comment: CommentRecord): PlayerStyleProfileComment {
  const authorLabel = comment.anonymous
    ? '匿名球友'
    : (comment.authorNickname || '球友').trim() || '球友';
  const likeCount = Array.isArray(comment.likedBy) ? comment.likedBy.length : 0;
  return {
    id: comment.id,
    content: sanitizeCommentContent(comment.content),
    authorLabel,
    stars: typeof comment.authorStars === 'number' && Number.isFinite(comment.authorStars)
      ? comment.authorStars
      : null,
    likeCount,
    createdAt: comment.createdAt || '',
  };
}

function mergePlayerComments(
  playerId: string,
  bootstrap: BootstrapResponse,
  historicalComments?: readonly CommentRecord[],
): CommentRecord[] {
  const rawList: CommentRecord[] = [
    ...(bootstrap.commentsByPlayer?.[playerId] ?? []),
    ...(historicalComments ?? []),
  ];
  const byId = new Map<string, CommentRecord>();
  for (const c of rawList) {
    if (!c || !c.id) continue;
    if (c.playerId && c.playerId !== playerId) continue;
    if (!byId.has(c.id)) {
      byId.set(c.id, c);
    }
  }
  return Array.from(byId.values());
}

export function extractKeywordsFromComments(
  comments: readonly CommentRecord[],
  limit = 6,
): string[] {
  const counts = new Map<string, number>();
  for (const c of comments) {
    const text = sanitizeCommentContent(c.content);
    if (!text) continue;
    for (const kw of BASKETBALL_KEYWORDS) {
      if (text.includes(kw)) {
        counts.set(kw, (counts.get(kw) ?? 0) + 1);
      }
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .slice(0, Math.max(1, limit))
    .map(([kw]) => kw);
}

function computeProfileVersion(params: BuildPlayerStyleProfileParams, comments: readonly CommentRecord[]): string {
  const { player, previousArchive, bannedPhrases } = params;
  let latestCreatedAt = '';
  let latestId = '';
  let totalLikes = 0;
  for (const c of comments) {
    const likes = Array.isArray(c.likedBy) ? c.likedBy.length : 0;
    totalLikes += likes;
    if ((c.createdAt || '') >= latestCreatedAt) {
      latestCreatedAt = c.createdAt || '';
      latestId = c.id;
    }
  }
  const scorePart = player.averageScore !== null ? player.averageScore.toFixed(2) : 'na';
  const prevPart = previousArchive?.weekKey ?? 'none';
  const bannedCount = bannedPhrases ? bannedPhrases.length : DEFAULT_BANNED_PHRASES.length;
  return [
    player.id,
    scorePart,
    player.ratingCount,
    player.heatScore,
    comments.length,
    totalLikes,
    latestId,
    latestCreatedAt,
    prevPart,
    bannedCount,
  ].join('|');
}

export function buildPlayerStyleProfile(
  params: BuildPlayerStyleProfileParams,
): PlayerStyleProfile {
  const {
    player,
    bootstrap,
    historicalComments,
    previousArchive = null,
    bannedPhrases = DEFAULT_BANNED_PHRASES,
  } = params;

  const mergedComments = mergePlayerComments(player.id, bootstrap, historicalComments);
  const safeComments = mergedComments
    .filter((c) => {
      const text = sanitizeCommentContent(c.content);
      if (!text) return false;
      if (containsPrivacyViolation(text)) return false;
      return true;
    })
    .map(toSafeProfileComment);

  const topLikedComments = [...safeComments]
    .sort((a, b) => b.likeCount - a.likeCount || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 6);

  const recentComments = [...safeComments]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.likeCount - a.likeCount)
    .slice(0, 8);

  const topKeywords = extractKeywordsFromComments(mergedComments, 6);

  const rosterPlayers = bootstrap.players.filter((p) => isRosterUser(p));
  const currentHeatRanked = sortLeaderboard(rosterPlayers, 'heat');
  const currentRankIdx = currentHeatRanked.findIndex((p) => p.id === player.id);
  const currentHeatRank = currentRankIdx >= 0 ? currentRankIdx + 1 : null;

  let prevAvgScore: number | null = null;
  let prevHeatRank: number | null = null;
  if (previousArchive && Array.isArray(previousArchive.players) && previousArchive.players.length > 0) {
    const prevRoster = previousArchive.players.filter((p) => isRosterUser(p));
    const prevHeatRanked = sortLeaderboard(prevRoster, 'heat');
    const prevIdx = prevHeatRanked.findIndex((p) => p.id === player.id);
    if (prevIdx >= 0) {
      prevHeatRank = prevIdx + 1;
      const prevPlayer = prevHeatRanked[prevIdx];
      prevAvgScore = typeof prevPlayer.averageScore === 'number' ? prevPlayer.averageScore : null;
    }
  }

  const currentAvgScore =
    typeof player.averageScore === 'number' && Number.isFinite(player.averageScore)
      ? player.averageScore
      : null;

  const scoreDelta =
    currentAvgScore !== null && prevAvgScore !== null
      ? roundOneDecimal(currentAvgScore - prevAvgScore)
      : null;

  const heatRankDelta =
    currentHeatRank !== null && prevHeatRank !== null
      ? prevHeatRank - currentHeatRank
      : null;

  const summaryLines: string[] = [];
  const scoreText =
    currentAvgScore !== null
      ? `${currentAvgScore.toFixed(1)}分（${player.ratingCount}次评分）`
      : '暂无评分';
  const rankText =
    currentHeatRank !== null ? `热度第 ${currentHeatRank} 名（热度 ${player.heatScore}）` : `热度 ${player.heatScore}`;
  summaryLines.push(`基本表现：${player.nickname}（#${player.jerseyNumber}），本周均分 ${scoreText}，${rankText}`);

  if (scoreDelta !== null || heatRankDelta !== null) {
    const deltaParts: string[] = [];
    if (scoreDelta !== null) {
      const sign = scoreDelta > 0 ? '+' : '';
      deltaParts.push(`均分较上周 ${sign}${scoreDelta.toFixed(1)}（上周 ${prevAvgScore!.toFixed(1)} 分）`);
    }
    if (heatRankDelta !== null) {
      if (heatRankDelta > 0) {
        deltaParts.push(`热度排名上升 ${heatRankDelta} 位（上周第 ${prevHeatRank} 名）`);
      } else if (heatRankDelta < 0) {
        deltaParts.push(`热度排名下降 ${Math.abs(heatRankDelta)} 位（上周第 ${prevHeatRank} 名）`);
      } else {
        deltaParts.push(`热度排名与上周持平（第 ${prevHeatRank} 名）`);
      }
    }
    summaryLines.push(`走势变化：${deltaParts.join('；')}`);
  }

  if (topKeywords.length > 0) {
    summaryLines.push(`球风高频关键词：${topKeywords.join('、')}`);
  }

  const cleanHighlights = topLikedComments
    .filter((c) => !containsBannedPhraseInText(c.content, bannedPhrases))
    .slice(0, 3);
  if (cleanHighlights.length > 0) {
    summaryLines.push(
      `高赞球友印象：${cleanHighlights
        .map((c) => `[${c.authorLabel}]「${c.content.slice(0, 32)}」`)
        .join('；')}`,
    );
  }

  const version = computeProfileVersion(params, mergedComments);

  return {
    playerId: player.id,
    nickname: player.nickname,
    jerseyNumber: player.jerseyNumber,
    version,
    currentAvgScore,
    prevAvgScore,
    scoreDelta,
    currentHeatRank,
    prevHeatRank,
    heatRankDelta,
    topKeywords,
    topLikedComments,
    recentComments,
    summaryLines,
  };
}

export function sampleParkHighLikeFewShotComments(params: {
  bootstrap: BootstrapResponse;
  excludePlayerId?: string;
  bannedPhrases?: readonly string[];
  limit?: number;
}): ParkFewShotCommentSample[] {
  const {
    bootstrap,
    excludePlayerId,
    bannedPhrases = DEFAULT_BANNED_PHRASES,
    limit = 6,
  } = params;

  const candidates: Array<ParkFewShotCommentSample & { createdAt: string }> = [];
  const commentsByPlayer = bootstrap.commentsByPlayer ?? {};

  for (const [playerId, list] of Object.entries(commentsByPlayer)) {
    if (excludePlayerId && playerId === excludePlayerId) continue;
    if (!Array.isArray(list)) continue;
    for (const c of list) {
      const content = sanitizeCommentContent(c.content);
      if (content.length < 6 || content.length > 60) continue;
      if (containsPrivacyViolation(content)) continue;
      if (containsTeasingBoundaryViolation(content)) continue;
      if (containsBannedPhraseInText(content, bannedPhrases)) continue;
      const likeCount = Array.isArray(c.likedBy) ? c.likedBy.length : 0;
      candidates.push({
        playerId,
        content,
        likeCount,
        stars: typeof c.authorStars === 'number' && Number.isFinite(c.authorStars) ? c.authorStars : null,
        createdAt: c.createdAt || '',
      });
    }
  }

  candidates.sort(
    (a, b) => b.likeCount - a.likeCount || b.createdAt.localeCompare(a.createdAt),
  );

  const result: ParkFewShotCommentSample[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    if (result.length >= Math.max(0, limit)) break;
    const norm = item.content.toLowerCase().replace(/\s+/g, '');
    if (seen.has(norm)) continue;
    seen.add(norm);
    result.push({
      playerId: item.playerId,
      content: item.content,
      likeCount: item.likeCount,
      stars: item.stars,
    });
  }

  return result;
}

export class PlayerStyleProfileCache {
  private readonly maxEntries: number;
  private readonly cache = new Map<string, PlayerStyleProfile>();

  constructor(maxEntries = 100) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  public getOrBuild(params: BuildPlayerStyleProfileParams): PlayerStyleProfile {
    const mergedComments = mergePlayerComments(
      params.player.id,
      params.bootstrap,
      params.historicalComments,
    );
    const version = computeProfileVersion(params, mergedComments);
    const cached = this.cache.get(params.player.id);
    if (cached && cached.version === version) {
      // Refresh LRU position
      this.cache.delete(params.player.id);
      this.cache.set(params.player.id, cached);
      return cached;
    }

    const built = buildPlayerStyleProfile(params);
    this.cache.delete(params.player.id);
    this.cache.set(params.player.id, built);
    while (this.cache.size > this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
      else break;
    }
    return built;
  }

  public invalidate(playerId?: string): void {
    if (playerId) {
      this.cache.delete(playerId);
    } else {
      this.cache.clear();
    }
  }
}

export const playerStyleProfileCache = new PlayerStyleProfileCache();
