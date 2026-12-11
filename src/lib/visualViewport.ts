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
  /**
   * True inside WeChat's WKWebView. WeChat shrinks the WebView above the native (^ v ✓)
   * accessory bar, so no extra clearance is needed there.
   */
  isWeChat?: boolean;
  restingMinPx?: number;
  keyboardMinPx?: number;
  floatingMinPx?: number;
}

export interface ComposerViewportPlacement {
  /**
   * True on iOS Standalone PWA / Safari (not WeChat) while the software keyboard is open,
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
 * in iOS Standalone PWA / Safari (WeChat already excludes it from visualViewport). Applied as a transparent lift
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
 * Detects WeChat's in-app browser (WKWebView on iOS).
 * Field-verified on iOS 26: WeChat resizes its WebView so visualViewport ends ABOVE the native
 * (^ v ✓) keyboard accessory bar — lifting the composer there leaves a ~60px empty gap.
 * Standalone PWA / Safari instead extend visualViewport UNDER the floating accessory capsule,
 * which then covers the composer's bottom row unless we lift it.
 */
export function isWeChatBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /MicroMessenger/i.test(navigator.userAgent || '');
}

/**
 * Whether bottom-anchored UI must be lifted above the iOS keyboard (^ v ✓) accessory capsule.
 * Field-verified on iOS 26 (WeChat WKWebView AND Standalone PWA): visualViewport already ends
 * ABOVE the accessory bar, so any extra lift only leaves an empty gap. Kept as a single switch
 * (always false) so the floating code path can be re-enabled if a future iOS regresses.
 */
export function needsIOSAccessoryClearance(
  _isIOS: boolean = isIOSDevice(),
  _isWeChat: boolean = isWeChatBrowser(),
): boolean {
  return false;
}

/**
 * Detects iOS / mobile Standalone PWA mode (added to Home Screen).
 * Note: on iOS 26 Standalone PWA the floating (^ v ✓) accessory capsule DOES overlap
 * visualViewport (see needsIOSAccessoryClearance).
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
 * - Keyboard open on WeChat / Android / Desktop: docked flush with compact padding (no white gap),
 *   because visualViewport already ends above any native accessory bar.
 * - Keyboard open on iOS Standalone PWA / Safari: detached floating card lifted
 *   above the bottom 60px floating-capsule danger zone with compact internal padding (zero occlusion,
 *   zero solid white slab regardless of Apple Keyboard vs WeType).
 */
export function computeComposerViewportPlacement(
  options: ComposerViewportPlacementOptions,
): ComposerViewportPlacement {
  const {
    isKeyboardOpen,
    isIOS = isIOSDevice(),
    isWeChat = isWeChatBrowser(),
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

  if (needsIOSAccessoryClearance(isIOS, isWeChat)) {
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
  isWeChat: boolean = isWeChatBrowser(),
): string {
  return computeComposerViewportPlacement({
    isKeyboardOpen,
    isIOS,
    isWeChat,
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
