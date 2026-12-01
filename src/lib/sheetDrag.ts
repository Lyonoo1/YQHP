export const DRAG_ACTIVATION_PX = 6;
export const DEFAULT_DISMISS_DISTANCE_PX = 96;
export const DEFAULT_DISMISS_HEIGHT_RATIO = 0.22;
export const DEFAULT_DISMISS_VELOCITY_PX_PER_MS = 0.55;
export const MIN_VELOCITY_DISMISS_DISTANCE_PX = 36;

export interface DragDismissInput {
  offsetY: number;
  sheetHeight: number;
  velocityY: number;
}

/**
 * 判断手势位移是否应激活弹窗下拉关闭（需主要为向下拖动，避免误触发水平滑动或普通点击）。
 */
export function shouldActivateVerticalDrag(dx: number, dy: number): boolean {
  if (dy < DRAG_ACTIVATION_PX) return false;
  return dy > Math.abs(dx) * 1.15;
}

/**
 * 计算下拉跟随位移（向上拖动时锁定为 0，向下拖动保持 1:1 跟手）。
 */
export function computeDragOffset(rawDy: number): number {
  if (!Number.isFinite(rawDy) || rawDy <= 0) return 0;
  return Math.round(rawDy);
}

/**
 * 基于拖动距离与松手瞬时速度，判断是否应关闭弹窗。
 */
export function shouldDismissSheet({
  offsetY,
  sheetHeight,
  velocityY,
}: DragDismissInput): boolean {
  if (offsetY <= 0) return false;
  const safeHeight = Number.isFinite(sheetHeight) && sheetHeight > 0 ? sheetHeight : 480;
  const distanceThreshold = Math.min(
    DEFAULT_DISMISS_DISTANCE_PX,
    Math.max(64, Math.round(safeHeight * DEFAULT_DISMISS_HEIGHT_RATIO)),
  );
  if (offsetY >= distanceThreshold) {
    return true;
  }
  return (
    velocityY >= DEFAULT_DISMISS_VELOCITY_PX_PER_MS &&
    offsetY >= MIN_VELOCITY_DISMISS_DISTANCE_PX
  );
}

/**
 * 拖动过程中按下拉比例平滑淡化背景遮罩透明度。
 */
export function computeBackdropOpacity(offsetY: number, sheetHeight: number): number {
  if (!Number.isFinite(offsetY) || offsetY <= 0) return 1;
  const safeHeight = Number.isFinite(sheetHeight) && sheetHeight > 0 ? sheetHeight : 420;
  const ratio = Math.min(1, offsetY / Math.max(safeHeight, 320));
  return Number(Math.max(0.25, 1 - ratio * 0.65).toFixed(3));
}
