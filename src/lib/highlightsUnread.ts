import type { HighlightsActivityMeta } from '../shared/types';

export const HIGHLIGHTS_SEEN_STORAGE_PREFIX = 'yqhp_highlights_last_seen_v1:';
/**
 * 首次使用（本地和服务端均无已读水位）时的默认回溯窗口：
 * 只提醒最近 24 小时内发布的新集锦，避免将历史老帖全部标为未读。
 */
export const HIGHLIGHTS_FIRST_VISIT_LOOKBACK_MS = 24 * 60 * 60 * 1000;

export function parseIsoMs(iso: string | null | undefined): number {
  if (!iso || typeof iso !== 'string') return Number.NaN;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

export function pickLaterIso(
  ...candidates: Array<string | null | undefined>
): string | null {
  let best: string | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const item of candidates) {
    const ms = parseIsoMs(item);
    if (!Number.isNaN(ms) && ms > bestMs) {
      bestMs = ms;
      best = item as string;
    }
  }
  return best;
}

export function getHighlightsSeenStorageKey(userId: string | null | undefined): string {
  const scope = userId && userId.trim() ? userId.trim() : 'guest';
  return `${HIGHLIGHTS_SEEN_STORAGE_PREFIX}${scope}`;
}

export function readLocalHighlightsSeenAt(userId: string | null | undefined): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getHighlightsSeenStorageKey(userId));
    if (!raw || Number.isNaN(parseIsoMs(raw))) return null;
    return raw;
  } catch {
    return null;
  }
}

export function writeLocalHighlightsSeenAt(
  userId: string | null | undefined,
  iso: string | null | undefined,
): string | null {
  if (!iso || Number.isNaN(parseIsoMs(iso))) return readLocalHighlightsSeenAt(userId);
  const existing = readLocalHighlightsSeenAt(userId);
  const next = pickLaterIso(existing, iso) ?? iso;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(getHighlightsSeenStorageKey(userId), next);
    } catch {
      // Ignore storage quota or private browsing errors
    }
  }
  return next;
}

/**
 * 计算用户当前尚未查看的新集锦数量：
 * - 自己发布的集锦（isMine: true）不计入未读
 * - 若本地或服务端存在已读水位，取两者中较晚的时间作为基线
 * - 若首次访问无任何水位，默认仅统计最近 24 小时内发布的新集锦
 */
export function computeHighlightsUnreadCount(
  activity: HighlightsActivityMeta | null | undefined,
  localLastSeenAt: string | null | undefined,
): number {
  if (!activity || !Array.isArray(activity.recentPosts) || activity.recentPosts.length === 0) {
    return 0;
  }

  const effectiveSeenIso = pickLaterIso(localLastSeenAt, activity.lastSeenAt);
  let baselineMs: number;
  if (effectiveSeenIso) {
    baselineMs = parseIsoMs(effectiveSeenIso);
  } else {
    const serverNowMs = parseIsoMs(activity.serverNow);
    const anchorMs = Number.isNaN(serverNowMs) ? Date.now() : serverNowMs;
    baselineMs = anchorMs - HIGHLIGHTS_FIRST_VISIT_LOOKBACK_MS;
  }

  let count = 0;
  for (const post of activity.recentPosts) {
    if (post.isMine) continue;
    const createdMs = parseIsoMs(post.createdAt);
    if (!Number.isNaN(createdMs) && createdMs > baselineMs) {
      count += 1;
    }
  }
  return count;
}

/**
 * 解析标记已读时应写入的服务端时间游标（绝不使用可能偏快的客户端本地时钟覆盖）。
 */
export function resolveHighlightsSeenCursor(
  activity: HighlightsActivityMeta | null | undefined,
  extraPostCreatedAt?: string | null,
): string | null {
  return pickLaterIso(
    activity?.latestPostAt,
    extraPostCreatedAt,
    activity?.serverNow,
  );
}

export function formatHighlightsBadgeCount(count: number): string {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}
