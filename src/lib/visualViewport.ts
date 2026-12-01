export interface VisualViewportMetrics {
  layoutHeight: number;
  visualHeight: number;
  visualOffsetTop: number;
  baselineHeight?: number;
}

export interface ModalViewportLayout {
  isKeyboardOpen: boolean;
  shouldLockViewport: boolean;
  top: number;
  height: number;
}

const KEYBOARD_HEIGHT_THRESHOLD_PX = 120;
const MIN_MODAL_VIEWPORT_HEIGHT_PX = 220;

/**
 * Computes the exact fixed backdrop box anchored to window.visualViewport so
 * mobile virtual keyboards (especially iOS Safari & iOS Standalone PWA) never
 * push modal headers off the top of the screen.
 */
export function computeModalViewportLayout(metrics: VisualViewportMetrics): ModalViewportLayout {
  const layoutHeight =
    Number.isFinite(metrics.layoutHeight) && metrics.layoutHeight > 0
      ? metrics.layoutHeight
      : 0;
  const visualHeight =
    Number.isFinite(metrics.visualHeight) && metrics.visualHeight > 0
      ? metrics.visualHeight
      : layoutHeight;
  const visualOffsetTop =
    Number.isFinite(metrics.visualOffsetTop) && metrics.visualOffsetTop > 0
      ? metrics.visualOffsetTop
      : 0;
  const baselineHeight =
    typeof metrics.baselineHeight === 'number' &&
    Number.isFinite(metrics.baselineHeight) &&
    metrics.baselineHeight > 0
      ? Math.max(layoutHeight, metrics.baselineHeight)
      : layoutHeight;

  const heightDrop = baselineHeight - visualHeight;
  const isKeyboardOpen = heightDrop >= KEYBOARD_HEIGHT_THRESHOLD_PX;
  const shouldLockViewport = isKeyboardOpen || visualOffsetTop > 1;

  return {
    isKeyboardOpen,
    shouldLockViewport,
    top: shouldLockViewport ? Math.max(0, Math.round(visualOffsetTop)) : 0,
    height: shouldLockViewport
      ? Math.max(MIN_MODAL_VIEWPORT_HEIGHT_PX, Math.round(visualHeight))
      : Math.round(layoutHeight),
  };
}
