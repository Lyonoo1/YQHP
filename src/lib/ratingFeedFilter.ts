import type { MatchRoom, PlayerSummary } from '../shared/types';

export type RatingQuickFilter = 'unrated_today' | 'playing_today' | 'no_comments';

export interface RatingQuickFilterOption {
  id: RatingQuickFilter;
  label: string;
  requiresAuth?: boolean;
}

export const RATING_QUICK_FILTER_OPTIONS: readonly RatingQuickFilterOption[] = [
  { id: 'unrated_today', label: '今日未评', requiresAuth: true },
  { id: 'playing_today', label: '今日有球' },
  { id: 'no_comments', label: '暂无热评' },
];

export function getRatingQuickFilterLabel(filter: RatingQuickFilter): string {
  return (
    RATING_QUICK_FILTER_OPTIONS.find((item) => item.id === filter)?.label ?? ''
  );
}

function toShanghaiDateKey(iso?: string): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts + 8 * 3_600_000).toISOString().slice(0, 10);
}

function isBasketballRoom(room: MatchRoom): boolean {
  return room.roomKind !== 'dining' && room.mode !== 'dining';
}

function collectRoomMemberIds(room: MatchRoom, target: Set<string>): void {
  for (const slot of room.redTeam || []) {
    if (slot?.userId) target.add(slot.userId);
  }
  for (const slot of room.blueTeam || []) {
    if (slot?.userId) target.add(slot.userId);
  }
  for (const team of room.extraTeams || []) {
    for (const slot of team || []) {
      if (slot?.userId) target.add(slot.userId);
    }
  }
  for (const member of room.bench || []) {
    if (member?.userId) target.add(member.userId);
  }
}

/**
 * 提取「今日有球」球手集合：
 * 今日进行中、今日即将开打（waiting/full）、或今日已结束的篮球局（不含饭局）参赛成员。
 */
export function getTodayBasketballPlayerIds(
  rooms: readonly MatchRoom[],
  roomHistory: readonly MatchRoom[],
  currentDate: string,
): Set<string> {
  const playerIds = new Set<string>();

  for (const room of rooms) {
    if (!isBasketballRoom(room)) continue;
    if (room.status === 'playing') {
      collectRoomMemberIds(room, playerIds);
      continue;
    }
    if (room.status === 'recruiting') {
      const refDate = toShanghaiDateKey(room.scheduledAt || room.createdAt);
      if (refDate === currentDate) {
        collectRoomMemberIds(room, playerIds);
      }
      continue;
    }
    if (room.status === 'ended') {
      const refDate = toShanghaiDateKey(
        room.endedAt || room.startedAt || room.scheduledAt || room.createdAt,
      );
      if (refDate === currentDate) {
        collectRoomMemberIds(room, playerIds);
      }
    }
  }

  for (const room of roomHistory) {
    if (!isBasketballRoom(room)) continue;
    const refDate = toShanghaiDateKey(
      room.endedAt || room.startedAt || room.scheduledAt || room.createdAt,
    );
    if (refDate === currentDate) {
      collectRoomMemberIds(room, playerIds);
    }
  }

  return playerIds;
}

export interface FilterRatingFeedParams {
  players: readonly PlayerSummary[];
  query: string;
  quickFilter: RatingQuickFilter | null;
  currentUserId: string | null;
  todayBasketballPlayerIds: ReadonlySet<string>;
  pinnedPlayerIds?: ReadonlySet<string>;
}

/**
 * 按搜索词与快捷过滤标签筛选首页在册球手，并支持防瞬移 pinnedPlayerIds 保留。
 */
export function filterRatingFeedPlayers({
  players,
  query,
  quickFilter,
  currentUserId,
  todayBasketballPlayerIds,
  pinnedPlayerIds,
}: FilterRatingFeedParams): PlayerSummary[] {
  const q = query.trim().toLowerCase();

  return players
    .filter((p) => {
      if (q) {
        const matchesQuery =
          p.nickname.toLowerCase().includes(q) ||
          p.jerseyNumber.includes(q) ||
          p.account.toLowerCase().includes(q);
        if (!matchesQuery) return false;
      }

      if (!quickFilter) return true;
      if (pinnedPlayerIds && pinnedPlayerIds.has(p.id)) return true;

      if (quickFilter === 'unrated_today') {
        return p.myStars === null && p.id !== currentUserId;
      }
      if (quickFilter === 'playing_today') {
        return todayBasketballPlayerIds.has(p.id);
      }
      if (quickFilter === 'no_comments') {
        return p.commentCount === 0;
      }
      return true;
    })
    .sort((a, b) => {
      if (b.heatScore !== a.heatScore) return b.heatScore - a.heatScore;
      return a.nickname.localeCompare(b.nickname, 'zh-CN');
    });
}
