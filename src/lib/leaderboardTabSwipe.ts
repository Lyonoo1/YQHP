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
export const TAB_SWIPE_LOCK_PX = 8;
/** 横向位移至少是纵向位移的多少倍才锁死为水平切换手势 */
export const TAB_SWIPE_AXIS_RATIO = 1.15;
/** 慢滑触发 Tab 切换的屏宽比例（Apple TabView / UIScrollView 风格） */
export const TAB_SWIPE_DISTANCE_RATIO = 0.26;
/** 慢滑兜底最小横向位移（px） */
export const TAB_SWIPE_DISTANCE_THRESHOLD_PX = 56;
/** 快速轻拂（flick）触发切换的最小位移（px）与瞬时速度（px/ms） */
export const TAB_SWIPE_FLICK_MIN_PX = 20;
export const TAB_SWIPE_FLICK_VELOCITY_PX_PER_MS = 0.28;
/** 计算离手瞬时速度的采样时间窗口（ms） */
export const TAB_SWIPE_VELOCITY_WINDOW_MS = 90;

export type SwipeAxis = 'horizontal' | 'vertical' | null;

export interface SwipeTouchSample {
  x: number;
  t: number;
}

export function getLeaderboardTabIndex(tab: LeaderboardTabKey): number {
  const idx = LEADERBOARD_SWIPE_TABS.indexOf(tab);
  return idx >= 0 ? idx : 0;
}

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
 * 苹果 TabView(.page) 水平分页跟手位移：
 * - 有相邻目标页：1:1 跟手位移（夹紧在 [-viewportWidth, viewportWidth]）；
 * - 边界无目标页：iOS UIScrollView 经典橡皮筋阻尼公式 `d * 0.28 / (1 + d / W)`。
 */
export function computeSwipeDragOffset(
  dx: number,
  canSwipePrev: boolean,
  canSwipeNext: boolean,
  viewportWidth = 390,
): number {
  if (dx === 0) return 0;
  const width = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 390;
  // dx > 0 向右滑（查看左侧上一个 Tab），dx < 0 向左滑（查看右侧下一个 Tab）
  const hasTarget = dx > 0 ? canSwipePrev : canSwipeNext;
  if (hasTarget) {
    const clamped = Math.max(-width, Math.min(width, dx));
    return Math.round(clamped * 10) / 10;
  }
  const abs = Math.abs(dx);
  const damped = (abs * 0.28) / (1 + abs / Math.max(width, 320));
  const rounded = Math.round(damped * 10) / 10;
  return dx > 0 ? rounded : -rounded;
}

/**
 * 根据末尾 90ms 采样点计算离手瞬时水平速度（px/ms，带正负方向）。
 */
export function computeSwipeReleaseVelocity(samples: ReadonlyArray<SwipeTouchSample>): number {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  let anchor = samples[0];
  for (let i = samples.length - 2; i >= 0; i -= 1) {
    anchor = samples[i];
    if (last.t - anchor.t >= TAB_SWIPE_VELOCITY_WINDOW_MS) {
      break;
    }
  }
  const dt = last.t - anchor.t;
  if (dt <= 0) return 0;
  return (last.x - anchor.x) / dt;
}

/**
 * 计算顶部胶囊滑块的实时进度（0 = 热度榜，1 = 集锦锐评，2 = 周票选），
 * 供手指拖动时与分页轨道 1:1 实时联动。
 */
export function computeTabIndicatorProgress(
  currentIndex: number,
  dragOffsetX: number,
  viewportWidth: number,
): number {
  const maxIndex = LEADERBOARD_SWIPE_TABS.length - 1;
  const width = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 390;
  const raw = currentIndex - dragOffsetX / width;
  return Math.max(0, Math.min(maxIndex, raw));
}

/**
 * 松手时根据位移、屏宽比例与离手瞬时速度判断是否切换 Tab：
 * - dx < 0（左滑）→ 切到下一个 Tab（heat → highlights → vote）
 * - dx > 0（右滑）→ 切到上一个 Tab（vote → highlights → heat）
 */
export function resolveSwipeTargetTab(
  currentTab: LeaderboardTabKey,
  dx: number,
  durationMs: number,
  options?: { viewportWidth?: number; velocityX?: number },
): LeaderboardTabKey | null {
  const absX = Math.abs(dx);
  if (absX < TAB_SWIPE_FLICK_MIN_PX) return null;

  const viewportWidth = options?.viewportWidth;
  const distanceThreshold =
    typeof viewportWidth === 'number' && viewportWidth > 0
      ? Math.max(TAB_SWIPE_DISTANCE_THRESHOLD_PX, viewportWidth * TAB_SWIPE_DISTANCE_RATIO)
      : TAB_SWIPE_DISTANCE_THRESHOLD_PX;

  let directionalVelocity = 0;
  if (typeof options?.velocityX === 'number' && Number.isFinite(options.velocityX)) {
    // 瞬时速度必须与拖动总方向一致（防止往左拖后又往右推回来误切）
    if ((dx < 0 && options.velocityX < 0) || (dx > 0 && options.velocityX > 0)) {
      directionalVelocity = Math.abs(options.velocityX);
    }
  } else {
    const safeDuration = Math.max(1, durationMs);
    directionalVelocity = absX / safeDuration;
  }

  const triggered =
    absX >= distanceThreshold ||
    (absX >= TAB_SWIPE_FLICK_MIN_PX && directionalVelocity >= TAB_SWIPE_FLICK_VELOCITY_PX_PER_MS);
  if (!triggered) return null;
  return getAdjacentLeaderboardTab(currentTab, dx < 0 ? 'next' : 'prev');
}
