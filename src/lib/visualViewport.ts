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
export const IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX = 64;

/**
 * Detects iOS / iPadOS mobile browsers & Standalone PWAs where WebKit renders
 * a floating keyboard accessory toolbar above the software keyboard.
 */
export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return /Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;
}

/**
 * Detects iOS / mobile Standalone PWA mode (added to Home Screen).
 * In iOS 26 Standalone PWA, visualViewport.height already excludes the floating
 * (^ v ✓) accessory capsule, whereas in non-standalone iOS browsers (WeChat WKWebView / Safari)
 * visualViewport.height ends at the top of the software keyboard and the capsule floats on top.
 */
export function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(display-mode: standalone)').matches;
  }
  return false;
}

/**
 * Returns safe bottom padding for sticky bottom composers.
 * - Non-standalone iOS (WeChat WKWebView / Safari): reserves clearance above the
 *   floating iOS 26 (^ v ✓) accessory capsule so it never overlaps the send/action row.
 * - iOS Standalone PWA & Android: visualViewport.height already clears the accessory bar,
 *   so only minimal resting bottom padding is used to avoid a blank white gap.
 */
export function getComposerKeyboardPaddingBottom(
  isKeyboardOpen: boolean,
  isIOS: boolean = isIOSDevice(),
  restingMinPx = 8,
  isStandalone: boolean = isStandalonePWA(),
): string {
  if (isKeyboardOpen) {
    return isIOS && !isStandalone
      ? `${IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX}px`
      : `${restingMinPx}px`;
  }
  return `max(${restingMinPx}px, env(safe-area-inset-bottom, 0px))`;
}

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
