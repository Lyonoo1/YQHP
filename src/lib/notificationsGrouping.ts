import type { UserNotification } from '../shared/types';

export type NotificationFilter = 'all' | 'interaction' | 'rating' | 'room';
export type NotificationTimeBucket = 'today' | 'yesterday' | 'earlier';

export interface NotificationTimeGroup<T extends { createdAt: string }> {
  bucket: NotificationTimeBucket;
  label: string;
  items: T[];
}

const BUCKET_LABELS: Record<NotificationTimeBucket, string> = {
  today: '今天',
  yesterday: '昨天',
  earlier: '更早',
};

const BUCKET_ORDER: readonly NotificationTimeBucket[] = ['today', 'yesterday', 'earlier'];

function getStartOfDayMs(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * 按本地自然日历零点将消息归入「今天 / 昨天 / 更早」时间分区
 */
export function classifyNotificationBucket(
  iso: string,
  now: Date = new Date(),
): NotificationTimeBucket {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'earlier';

  const startOfToday = getStartOfDayMs(now);
  if (ts >= startOfToday) return 'today';

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const startOfYesterday = yesterday.getTime();
  if (ts >= startOfYesterday) return 'yesterday';

  return 'earlier';
}

/**
 * 苹果风格紧凑时间戳：
 * - 1 分钟内：刚刚
 * - 1 小时内：N分钟前
 * - 今天/昨天：HH:mm（配合分组标题「今天」「昨天」无冗余重复）
 * - 更早（同年）：M月D日
 * - 更早（跨年）：YYYY/MM/DD
 */
export function formatNotificationTime(iso: string, now: Date = new Date()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';

  const diffMs = now.getTime() - ts;
  if (diffMs >= 0 && diffMs < 60_000) return '刚刚';
  if (diffMs >= 0 && diffMs < 3_600_000) {
    return `${Math.floor(diffMs / 60_000)}分钟前`;
  }

  const d = new Date(ts);
  const bucket = classifyNotificationBucket(iso, now);
  if (bucket === 'today' || bucket === 'yesterday') {
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
}

/**
 * 按时间分区聚合消息列表，仅返回非空分组并保持每组内原有顺序
 */
export function groupNotificationsByTime<T extends { createdAt: string }>(
  items: readonly T[],
  now: Date = new Date(),
): NotificationTimeGroup<T>[] {
  const buckets: Record<NotificationTimeBucket, T[]> = {
    today: [],
    yesterday: [],
    earlier: [],
  };

  for (const item of items) {
    const bucket = classifyNotificationBucket(item.createdAt, now);
    buckets[bucket].push(item);
  }

  const groups: NotificationTimeGroup<T>[] = [];
  for (const bucket of BUCKET_ORDER) {
    if (buckets[bucket].length > 0) {
      groups.push({
        bucket,
        label: BUCKET_LABELS[bucket],
        items: buckets[bucket],
      });
    }
  }
  return groups;
}

export function isInteractionNotification(kind: UserNotification['kind']): boolean {
  return (
    kind === 'comment' ||
    kind === 'reply' ||
    kind === 'like' ||
    kind === 'highlight_like' ||
    kind === 'highlight_comment' ||
    kind === 'highlight_reply' ||
    kind === 'highlight_mention'
  );
}

export function isRoomNotification(kind: UserNotification['kind']): boolean {
  return (
    kind === 'room_invite' ||
    kind === 'dining_application' ||
    kind === 'post_match_rate'
  );
}

/**
 * 计算各分类未读数量
 */
export function countUnreadByFilter(
  notifications: readonly UserNotification[],
  serverUnreadCount: number,
): {
  allUnread: number;
  interactionUnread: number;
  ratingUnread: number;
  roomUnread: number;
} {
  let interactionUnread = 0;
  let ratingUnread = 0;
  let roomUnread = 0;
  for (const item of notifications) {
    if (item.read) continue;
    if (item.kind === 'rating') ratingUnread += 1;
    else if (isInteractionNotification(item.kind)) interactionUnread += 1;
    else if (isRoomNotification(item.kind)) roomUnread += 1;
  }
  return {
    allUnread: serverUnreadCount,
    interactionUnread,
    ratingUnread,
    roomUnread,
  };
}

/**
 * 按分类与「仅看未读」过滤消息（保留本次打开刚读完的 sessionReadIds，避免条目在阅读中途突然消失）
 */
export function filterNotifications(
  notifications: readonly UserNotification[],
  filter: NotificationFilter,
  onlyUnread: boolean,
  sessionReadIds: ReadonlySet<string>,
): UserNotification[] {
  let base: UserNotification[] = Array.from(notifications);
  if (filter === 'rating') {
    base = base.filter((n) => n.kind === 'rating');
  } else if (filter === 'interaction') {
    base = base.filter((n) => isInteractionNotification(n.kind));
  } else if (filter === 'room') {
    base = base.filter((n) => isRoomNotification(n.kind));
  }
  if (onlyUnread) {
    base = base.filter((n) => !n.read || sessionReadIds.has(n.id));
  }
  return base;
}
