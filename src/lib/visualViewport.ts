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

export interface ComposerViewportPlacementOptions {
  isKeyboardOpen: boolean;
  isIOS?: boolean;
  isStandalone?: boolean;
  restingMinPx?: number;
  keyboardMinPx?: number;
  floatingMinPx?: number;
}

export interface ComposerViewportPlacement {
  /**
   * True on non-standalone iOS (WeChat WKWebView / Safari) while the software keyboard is open,
   * where iOS 26 floats Liquid Glass (^ v ✓) capsules over the bottom ~60px of visualViewport.
   * Detaching the composer into a floating rounded card lifted above that zone avoids both
   * capsule occlusion (Apple keyboard) and a solid white bottom slab (WeType / subtracted viewport).
   */
  floating: boolean;
  /** Vertical lift (px) from the bottom edge of visualViewport when floating is true; 0 when docked. */
  floatingBottomOffsetPx: number;
  /** Internal CSS paddingBottom for the composer container itself (never a giant solid white gap). */
  paddingBottom: string;
}

const KEYBOARD_HEIGHT_THRESHOLD_PX = 120;
const MIN_MODAL_VIEWPORT_HEIGHT_PX = 220;

/**
 * Vertical clearance (px) for the iOS 26 floating Liquid Glass (^ v ✓) accessory capsules
 * in non-standalone iOS containers (WeChat WKWebView / Safari). Applied as a transparent lift
 * under a floating composer card rather than solid white footer padding.
 */
export const IOS_FLOATING_ACCESSORY_OFFSET_PX = 60;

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
 * visualViewport.height can still be overlapped by the floating capsule.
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
 * Computes how a sticky/bottom composer should sit relative to the active visualViewport.
 * - Keyboard closed: docked flush at the bottom with safe-area-inset-bottom.
 * - Keyboard open on Standalone PWA / Android / Desktop: docked flush with compact padding (no white gap).
 * - Keyboard open on non-standalone iOS (WeChat WKWebView / Safari): detached floating card lifted
 *   above the bottom 60px floating-capsule danger zone with compact internal padding (zero occlusion,
 *   zero solid white slab regardless of Apple Keyboard vs WeType).
 */
export function computeComposerViewportPlacement(
  options: ComposerViewportPlacementOptions,
): ComposerViewportPlacement {
  const {
    isKeyboardOpen,
    isIOS = isIOSDevice(),
    isStandalone = isStandalonePWA(),
    restingMinPx = 8,
    keyboardMinPx = restingMinPx,
    floatingMinPx = 10,
  } = options;

  if (!isKeyboardOpen) {
    return {
      floating: false,
      floatingBottomOffsetPx: 0,
      paddingBottom: `max(${restingMinPx}px, env(safe-area-inset-bottom, 0px))`,
    };
  }

  if (isIOS && !isStandalone) {
    return {
      floating: true,
      floatingBottomOffsetPx: IOS_FLOATING_ACCESSORY_OFFSET_PX,
      paddingBottom: `${floatingMinPx}px`,
    };
  }

  return {
    floating: false,
    floatingBottomOffsetPx: 0,
    paddingBottom: `${keyboardMinPx}px`,
  };
}

/**
 * Compact internal bottom padding helper for composers (delegates to computeComposerViewportPlacement
 * so no composer ever paints a hardcoded 68px solid white slab).
 */
export function getComposerKeyboardPaddingBottom(
  isKeyboardOpen: boolean,
  isIOS: boolean = isIOSDevice(),
  restingMinPx = 8,
  isStandalone: boolean = isStandalonePWA(),
): string {
  return computeComposerViewportPlacement({
    isKeyboardOpen,
    isIOS,
    isStandalone,
    restingMinPx,
    keyboardMinPx: restingMinPx,
    floatingMinPx: restingMinPx,
  }).paddingBottom;
}

/**
 * Computes the exact fixed backdrop box anchored to window.visualViewport so
 * mobile virtual keyboards (especially iOS Safari, WeChat WKWebView & Standalone PWA)
 * never push modal headers off the top of the screen.
 *
 * Locking is intentionally gated on `isKeyboardOpen` so iOS 26's stale non-zero
 * `visualViewport.offsetTop` after keyboard dismissal cannot strand fixed overlays off-axis.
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
  const shouldLockViewport = isKeyboardOpen;

  return {
    isKeyboardOpen,
    shouldLockViewport,
    top: shouldLockViewport ? Math.max(0, Math.round(visualOffsetTop)) : 0,
    height: shouldLockViewport
      ? Math.max(MIN_MODAL_VIEWPORT_HEIGHT_PX, Math.round(visualHeight))
      : Math.round(layoutHeight),
  };
}
