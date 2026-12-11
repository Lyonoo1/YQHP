import {
  ANONYMOUS_DISPLAY_NAME,
  getRoomAllStarterMembers,
  getShanghaiDateKey,
  isDiningRoom,
  isRosterUser,
} from './scoring';
import type { CommentRecord, MatchRoom, PlayerSummary, UserRole } from './types';

export type WeeklyAwardKind =
  | 'most_discussed'
  | 'brightest_comment'
  | 'most_controversial'
  | 'park_ironman';

export interface WeeklyAwardCard {
  kind: WeeklyAwardKind;
  emoji: string;
  badge: string;
  playerId: string;
  playerNickname: string;
  playerJerseyNumber: string;
  playerAvatarBg?: string;
  playerAvatarPreset?: string;
  playerRole?: UserRole;
  headline: string;
  subtitle: string;
  commentId?: string;
  commentAuthor?: string;
  likeCount?: number;
}

export interface ComputeWeeklyAwardsInput {
  players: PlayerSummary[];
  commentsByPlayer?: Record<string, CommentRecord[]>;
  rooms?: MatchRoom[];
  roomHistory?: MatchRoom[];
  currentDate: string;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseDateKeyUtcMs(dateKey: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  return Date.UTC(year, month - 1, day);
}

function extractRoomDateKey(room: MatchRoom): string | null {
  const raw = room.endedAt ?? room.startedAt ?? room.scheduledAt ?? room.createdAt;
  if (!raw || typeof raw !== 'string') return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return null;
  return getShanghaiDateKey(new Date(ts));
}

function isWithinRecent7Days(roomDateKey: string | null, currentDateKey: string): boolean {
  if (!roomDateKey) return false;
  const roomMs = parseDateKeyUtcMs(roomDateKey);
  const currentMs = parseDateKeyUtcMs(currentDateKey);
  if (roomMs === null || currentMs === null) return false;
  const diffDays = Math.floor((currentMs - roomMs) / MS_PER_DAY);
  return diffDays >= 0 && diffDays <= 6;
}

function normalizePreview(raw: string, maxChars = 44): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1)}…`;
}

function computeStarControversy(player: PlayerSummary): {
  variance: number;
  minStar: number;
  maxStar: number;
  spread: number;
  totalCount: number;
} | null {
  if (player.ratingCount < 3 || !Array.isArray(player.starDistribution)) {
    return null;
  }

  let totalCount = 0;
  let weightedSum = 0;
  let minStar = Infinity;
  let maxStar = -Infinity;

  for (const row of player.starDistribution) {
    const count = Math.max(0, Math.floor(row.count ?? 0));
    if (count <= 0) continue;
    totalCount += count;
    weightedSum += row.stars * count;
    if (row.stars < minStar) minStar = row.stars;
    if (row.stars > maxStar) maxStar = row.stars;
  }

  if (totalCount < 3 || !Number.isFinite(minStar) || !Number.isFinite(maxStar) || maxStar <= minStar) {
    return null;
  }

  const mean = weightedSum / totalCount;
  let varianceSum = 0;
  for (const row of player.starDistribution) {
    const count = Math.max(0, Math.floor(row.count ?? 0));
    if (count <= 0) continue;
    const diff = row.stars - mean;
    varianceSum += count * diff * diff;
  }
  const variance = varianceSum / totalCount;
  if (variance <= 0) return null;

  return {
    variance,
    minStar,
    maxStar,
    spread: maxStar - minStar,
    totalCount,
  };
}

function toBasePlayerFields(player: PlayerSummary) {
  return {
    playerId: player.id,
    playerNickname: player.nickname,
    playerJerseyNumber: player.jerseyNumber,
    playerAvatarBg: player.avatarBg,
    playerAvatarPreset: player.avatarPreset,
    playerRole: player.role,
  };
}

/**
 * 纯函数计算本周榜单荣誉 / 吃瓜看板（最多 4 张卡，数据不足时自动隐藏）。
 */
export function computeWeeklyAwards(input: ComputeWeeklyAwardsInput): WeeklyAwardCard[] {
  const rosterPlayers = (input.players ?? []).filter(isRosterUser);
  if (rosterPlayers.length === 0) return [];

  const commentsByPlayer = input.commentsByPlayer ?? {};
  const rosterById = new Map<string, PlayerSummary>(rosterPlayers.map((p) => [p.id, p]));
  const awards: WeeklyAwardCard[] = [];

  // 1. 🔥 本周热议王：评论 + 回复互动总数最高球手
  let bestDiscussed: {
    player: PlayerSummary;
    interactions: number;
    commentCount: number;
    replyCount: number;
  } | null = null;

  for (const player of rosterPlayers) {
    const list = commentsByPlayer[player.id] ?? [];
    const replyCount = list.reduce((sum, c) => sum + (c.replies?.length ?? 0), 0);
    const computedInteractions = list.length + replyCount;
    const interactions = Math.max(computedInteractions, player.commentCount ?? 0);
    if (interactions <= 0) continue;

    if (
      !bestDiscussed ||
      interactions > bestDiscussed.interactions ||
      (interactions === bestDiscussed.interactions &&
        (player.totalLikes > bestDiscussed.player.totalLikes ||
          (player.totalLikes === bestDiscussed.player.totalLikes &&
            (player.ratingCount > bestDiscussed.player.ratingCount ||
              (player.ratingCount === bestDiscussed.player.ratingCount &&
                player.heatScore > bestDiscussed.player.heatScore)))))
    ) {
      bestDiscussed = {
        player,
        interactions,
        commentCount: list.length,
        replyCount,
      };
    }
  }

  if (bestDiscussed) {
    const { player, interactions, commentCount, replyCount } = bestDiscussed;
    const detailText =
      commentCount > 0 && replyCount > 0
        ? `${commentCount}条热评 · ${replyCount}条回复`
        : `${player.ratingCount}次评分 · 热度 ${player.heatScore}`;
    awards.push({
      kind: 'most_discussed',
      emoji: '🔥',
      badge: '本周热议王',
      ...toBasePlayerFields(player),
      headline: `${interactions} 条讨论热议`,
      subtitle: detailText,
    });
  }

  // 2. 💡 本周最亮神评：最高赞评论（无赞时取最新长评/热门评）
  let bestCommentCandidate: {
    player: PlayerSummary;
    comment: CommentRecord;
    likeCount: number;
    contentLength: number;
    createdMs: number;
  } | null = null;

  for (const player of rosterPlayers) {
    const list = commentsByPlayer[player.id] ?? [];
    for (const comment of list) {
      const trimmed = comment.content?.trim() ?? '';
      if (!trimmed) continue;
      const likeCount = Array.isArray(comment.likedBy) ? comment.likedBy.length : 0;
      const createdMs = Date.parse(comment.createdAt);
      const safeCreatedMs = Number.isFinite(createdMs) ? createdMs : 0;
      const contentLength = trimmed.length;

      if (!bestCommentCandidate) {
        bestCommentCandidate = {
          player,
          comment,
          likeCount,
          contentLength,
          createdMs: safeCreatedMs,
        };
        continue;
      }

      if (likeCount > bestCommentCandidate.likeCount) {
        bestCommentCandidate = {
          player,
          comment,
          likeCount,
          contentLength,
          createdMs: safeCreatedMs,
        };
        continue;
      }

      if (likeCount === bestCommentCandidate.likeCount) {
        if (likeCount > 0) {
          if (
            safeCreatedMs > bestCommentCandidate.createdMs ||
            (safeCreatedMs === bestCommentCandidate.createdMs &&
              contentLength > bestCommentCandidate.contentLength)
          ) {
            bestCommentCandidate = {
              player,
              comment,
              likeCount,
              contentLength,
              createdMs: safeCreatedMs,
            };
          }
        } else {
          // 均 0 赞时优先较充实评论（>= 8 字），再按最新时间排序
          const curSubstantial = contentLength >= 8 ? 1 : 0;
          const prevSubstantial = bestCommentCandidate.contentLength >= 8 ? 1 : 0;
          if (
            curSubstantial > prevSubstantial ||
            (curSubstantial === prevSubstantial &&
              (safeCreatedMs > bestCommentCandidate.createdMs ||
                (safeCreatedMs === bestCommentCandidate.createdMs &&
                  contentLength > bestCommentCandidate.contentLength)))
          ) {
            bestCommentCandidate = {
              player,
              comment,
              likeCount,
              contentLength,
              createdMs: safeCreatedMs,
            };
          }
        }
      }
    }
  }

  if (bestCommentCandidate) {
    const { player, comment, likeCount } = bestCommentCandidate;
    const displayAuthor = comment.anonymous
      ? ANONYMOUS_DISPLAY_NAME
      : comment.authorNickname?.trim() || ANONYMOUS_DISPLAY_NAME;
    awards.push({
      kind: 'brightest_comment',
      emoji: '💡',
      badge: '本周最亮神评',
      ...toBasePlayerFields(player),
      headline: `“${normalizePreview(comment.content)}”`,
      subtitle:
        likeCount > 0
          ? `${likeCount} 亮 · ${displayAuthor} 评 ${player.nickname}`
          : `${displayAuthor} 评 ${player.nickname}`,
      commentId: comment.id,
      commentAuthor: displayAuthor,
      likeCount,
    });
  }

  // 3. ⚡ 最大争议王：至少 3 人评分且星级方差/极差最大球手
  let bestControversy: {
    player: PlayerSummary;
    variance: number;
    minStar: number;
    maxStar: number;
    spread: number;
  } | null = null;

  for (const player of rosterPlayers) {
    const stats = computeStarControversy(player);
    if (!stats) continue;

    if (
      !bestControversy ||
      stats.variance > bestControversy.variance + 1e-9 ||
      (Math.abs(stats.variance - bestControversy.variance) <= 1e-9 &&
        (stats.spread > bestControversy.spread ||
          (stats.spread === bestControversy.spread &&
            (player.ratingCount > bestControversy.player.ratingCount ||
              (player.ratingCount === bestControversy.player.ratingCount &&
                player.heatScore > bestControversy.player.heatScore)))))
    ) {
      bestControversy = {
        player,
        variance: stats.variance,
        minStar: stats.minStar,
        maxStar: stats.maxStar,
        spread: stats.spread,
      };
    }
  }

  if (bestControversy) {
    const { player, minStar, maxStar, spread } = bestControversy;
    const scoreGap = spread * 2;
    const avgText = player.averageScore !== null ? `均分 ${player.averageScore.toFixed(1)}` : '';
    awards.push({
      kind: 'most_controversial',
      emoji: '⚡',
      badge: '最大争议王',
      ...toBasePlayerFields(player),
      headline: `${maxStar}★ ~ ${minStar}★ 分差拉满`,
      subtitle: `${player.ratingCount}人评 · 极差${scoreGap}分${avgText ? ` · ${avgText}` : ''}`,
    });
  }

  // 4. 🏀 园区劳模：近 7 天参局次数 + 参与评/评互动最活跃球手
  const matchCountByPlayer = new Map<string, number>();
  const authoredCountByPlayer = new Map<string, number>();
  const seenRoomIds = new Set<string>();

  const candidateRooms: MatchRoom[] = [
    ...(input.roomHistory ?? []),
    ...(input.rooms ?? []).filter((r) => r.status === 'playing' || r.status === 'ended'),
  ];

  for (const room of candidateRooms) {
    if (!room || seenRoomIds.has(room.id) || isDiningRoom(room)) continue;
    seenRoomIds.add(room.id);
    const roomDateKey = extractRoomDateKey(room);
    if (!isWithinRecent7Days(roomDateKey, input.currentDate)) continue;

    const participantIds = new Set<string>();
    for (const member of getRoomAllStarterMembers(room)) {
      if (rosterById.has(member.userId)) {
        participantIds.add(member.userId);
      }
    }
    for (const member of room.bench ?? []) {
      if (rosterById.has(member.userId)) {
        participantIds.add(member.userId);
      }
    }
    for (const uid of participantIds) {
      matchCountByPlayer.set(uid, (matchCountByPlayer.get(uid) ?? 0) + 1);
    }
  }

  for (const list of Object.values(commentsByPlayer)) {
    for (const comment of list ?? []) {
      // Strictly never attribute anonymous comments/replies to a real user
      if (!comment.anonymous && rosterById.has(comment.authorId)) {
        authoredCountByPlayer.set(
          comment.authorId,
          (authoredCountByPlayer.get(comment.authorId) ?? 0) + 1,
        );
      }
      for (const reply of comment.replies ?? []) {
        if (!reply.anonymous && rosterById.has(reply.authorId)) {
          authoredCountByPlayer.set(
            reply.authorId,
            (authoredCountByPlayer.get(reply.authorId) ?? 0) + 1,
          );
        }
      }
    }
  }

  let bestIronman: {
    player: PlayerSummary;
    matches: number;
    authored: number;
    score: number;
  } | null = null;

  for (const player of rosterPlayers) {
    const matches = matchCountByPlayer.get(player.id) ?? 0;
    const authored = authoredCountByPlayer.get(player.id) ?? 0;
    const score = matches * 3 + authored;
    if (score <= 0) continue;

    if (
      !bestIronman ||
      score > bestIronman.score ||
      (score === bestIronman.score &&
        (matches > bestIronman.matches ||
          (matches === bestIronman.matches &&
            (authored > bestIronman.authored ||
              (authored === bestIronman.authored &&
                player.heatScore > bestIronman.player.heatScore)))))
    ) {
      bestIronman = { player, matches, authored, score };
    }
  }

  if (bestIronman) {
    const { player, matches, authored } = bestIronman;
    const headline =
      matches > 0 && authored > 0
        ? `近7天 ${matches} 局 · ${authored} 互动`
        : matches > 0
          ? `近7天出勤 ${matches} 局`
          : `本周贡献 ${authored} 条互动`;
    const subtitle =
      matches > 0 ? '约球打卡最勤快的铁人' : '本周评论区最活跃气氛组';
    awards.push({
      kind: 'park_ironman',
      emoji: '🏀',
      badge: '园区劳模',
      ...toBasePlayerFields(player),
      headline,
      subtitle,
    });
  }

  return awards;
}
