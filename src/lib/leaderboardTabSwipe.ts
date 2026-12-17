import type { LeaderboardTabKey } from '../shared/types';

/** 热度榜顶部三个 Tab 的固定左右顺序 */
export const LEADERBOARD_SWIPE_TABS: readonly LeaderboardTabKey[] = [
  'heat',
  'highlights',
  'vote',
];

/** 避开 iOS / 微信系统左右边缘返回手势的安全区宽度（px） */
export const TAB_SWIPE_EDGE_GUARD_PX = 24;
/** 判定拖动方向轴的最小位移（px） */
export const TAB_SWIPE_LOCK_PX = 10;
/** 横向位移至少是纵向位移的多少倍才锁死为水平切换手势 */
export const TAB_SWIPE_AXIS_RATIO = 1.25;
/** 慢滑触发 Tab 切换的最小横向位移（px） */
export const TAB_SWIPE_DISTANCE_THRESHOLD_PX = 56;
/** 快速轻拂（flick）触发切换的最小位移（px）与速度（px/ms） */
export const TAB_SWIPE_FLICK_MIN_PX = 28;
export const TAB_SWIPE_FLICK_VELOCITY_PX_PER_MS = 0.35;

export type SwipeAxis = 'horizontal' | 'vertical' | null;

export function getAdjacentLeaderboardTab(
  currentTab: LeaderboardTabKey,
  direction: 'prev' | 'next',
): LeaderboardTabKey | null {
  const index = LEADERBOARD_SWIPE_TABS.indexOf(currentTab);
  if (index < 0) return null;
  const targetIndex = direction === 'next' ? index + 1 : index - 1;
  if (targetIndex < 0 || targetIndex >= LEADERBOARD_SWIPE_TABS.length) {
    return null;
  }
  return LEADERBOARD_SWIPE_TABS[targetIndex];
}

export function isEdgeGuardTouch(clientX: number, viewportWidth: number): boolean {
  if (!Number.isFinite(clientX) || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return false;
  }
  return clientX < TAB_SWIPE_EDGE_GUARD_PX || clientX > viewportWidth - TAB_SWIPE_EDGE_GUARD_PX;
}

export function resolveSwipeAxis(dx: number, dy: number): SwipeAxis {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < TAB_SWIPE_LOCK_PX && absY < TAB_SWIPE_LOCK_PX) {
    return null;
  }
  if (absX >= TAB_SWIPE_LOCK_PX && absX > absY * TAB_SWIPE_AXIS_RATIO) {
    return 'horizontal';
  }
  return 'vertical';
}

/**
 * 计算水平跟手位移（带边界强阻尼，给用户轻量且跟手的物理反馈）
 */
export function computeSwipeDragOffset(
  dx: number,
  canSwipePrev: boolean,
  canSwipeNext: boolean,
): number {
  if (dx === 0) return 0;
  // dx > 0 表示向右滑（查看左侧上一个 Tab），dx < 0 表示向左滑（查看右侧下一个 Tab）
  const hasTarget = dx > 0 ? canSwipePrev : canSwipeNext;
  const factor = hasTarget ? 0.32 : 0.12;
  const maxOffset = hasTarget ? 48 : 14;
  const raw = dx * factor;
  return Math.max(-maxOffset, Math.min(maxOffset, Math.round(raw * 10) / 10));
}

/**
 * 松手时根据位移与持续时间判断是否切换 Tab：
 * - dx < 0（左滑）→ 切到下一个 Tab（heat → highlights → vote）
 * - dx > 0（右滑）→ 切到上一个 Tab（vote → highlights → heat）
 */
export function resolveSwipeTargetTab(
  currentTab: LeaderboardTabKey,
  dx: number,
  durationMs: number,
): LeaderboardTabKey | null {
  const absX = Math.abs(dx);
  const safeDuration = Math.max(1, durationMs);
  const velocity = absX / safeDuration;
  const triggered =
    absX >= TAB_SWIPE_DISTANCE_THRESHOLD_PX ||
    (absX >= TAB_SWIPE_FLICK_MIN_PX && velocity >= TAB_SWIPE_FLICK_VELOCITY_PX_PER_MS);
  if (!triggered) return null;
  return getAdjacentLeaderboardTab(currentTab, dx < 0 ? 'next' : 'prev');
}
