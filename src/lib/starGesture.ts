export const STAR_HORIZONTAL_LOCK_PX = 10;
export const STAR_HORIZONTAL_RATIO = 1.5;
export const STAR_VERTICAL_CANCEL_PX = 8;
export const STAR_SCROLL_COOLDOWN_MS = 150;
export const STAR_MAX_TAP_DURATION_MS = 450;
export const STAR_MAX_TAP_SLOP_PX = 10;
export const STAR_SCROLL_DISPLACEMENT_PX = 2;

export type StarGesturePhase = 'idle' | 'pending' | 'horizontal' | 'scroll';

/**
 * 根据起点到当前点的位移判断手势意图：
 * - 明确横向滑动（|dx| >= 10 且 |dx| > |dy| * 1.5）→ 锁定为横滑打分
 * - 竖向或偏竖向移动（|dy| >= 8 且 |dy| >= |dx|）→ 判定为页面滚动，放弃打分
 * - 其余继续保持 pending
 */
export function classifyStarGestureMove(
  dx: number,
  dy: number,
): 'pending' | 'horizontal' | 'scroll' {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);

  if (absX >= STAR_HORIZONTAL_LOCK_PX && absX > absY * STAR_HORIZONTAL_RATIO) {
    return 'horizontal';
  }
  if (absY >= STAR_VERTICAL_CANCEL_PX && absY >= absX) {
    return 'scroll';
  }
  return 'pending';
}

export function isWithinScrollCooldown(
  nowMs: number,
  lastScrollAtMs: number,
  cooldownMs = STAR_SCROLL_COOLDOWN_MS,
): boolean {
  if (lastScrollAtMs <= 0) return false;
  return nowMs - lastScrollAtMs < cooldownMs;
}

export function canCommitStarTap(params: {
  dx: number;
  dy: number;
  durationMs: number;
  inScrollCooldown: boolean;
  scrollMoved: boolean;
  pointerType?: string;
}): boolean {
  const { dx, dy, durationMs, inScrollCooldown, scrollMoved, pointerType = 'touch' } = params;
  if (scrollMoved) return false;
  if (pointerType !== 'mouse' && inScrollCooldown) return false;
  if (Math.hypot(dx, dy) >= STAR_MAX_TAP_SLOP_PX) return false;
  if (pointerType !== 'mouse' && durationMs > STAR_MAX_TAP_DURATION_MS) return false;
  return true;
}

export interface ScrollSnapshot {
  windowY: number;
  windowX: number;
  ancestors: Array<{ el: HTMLElement; top: number; left: number }>;
}

export function captureScrollSnapshot(target: HTMLElement | null): ScrollSnapshot {
  const ancestors: Array<{ el: HTMLElement; top: number; left: number }> = [];
  if (typeof window === 'undefined') {
    return { windowY: 0, windowX: 0, ancestors };
  }
  let node = target?.parentElement ?? null;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1) {
      ancestors.push({ el: node, top: node.scrollTop, left: node.scrollLeft });
    }
    node = node.parentElement;
  }
  return {
    windowY: window.scrollY,
    windowX: window.scrollX,
    ancestors,
  };
}

export function hasScrollMoved(
  snapshot: ScrollSnapshot | null,
  thresholdPx = STAR_SCROLL_DISPLACEMENT_PX,
): boolean {
  if (!snapshot || typeof window === 'undefined') return false;
  if (
    Math.abs(window.scrollY - snapshot.windowY) > thresholdPx ||
    Math.abs(window.scrollX - snapshot.windowX) > thresholdPx
  ) {
    return true;
  }
  for (const item of snapshot.ancestors) {
    if (
      Math.abs(item.el.scrollTop - item.top) > thresholdPx ||
      Math.abs(item.el.scrollLeft - item.left) > thresholdPx
    ) {
      return true;
    }
  }
  return false;
}

let lastGlobalScrollAt = 0;
let scrollListenerAttached = false;

/**
 * 全局捕获阶段监听 scroll，覆盖 window 以及所有可滚动抽屉/容器，
 * 用于在惯性滚动刚结束的冷却期内屏蔽“刹停误点”。
 */
export function ensureGlobalScrollTracker(): void {
  if (scrollListenerAttached || typeof window === 'undefined') return;
  scrollListenerAttached = true;
  window.addEventListener(
    'scroll',
    () => {
      lastGlobalScrollAt = Date.now();
    },
    { capture: true, passive: true },
  );
}

export function getLastGlobalScrollAt(): number {
  return lastGlobalScrollAt;
}
