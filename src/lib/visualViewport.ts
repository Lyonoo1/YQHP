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
  /**
   * True in iOS / mobile Standalone PWA mode (added to Home Screen).
   */
  isStandalone?: boolean;
  /**
   * True once `<input type="file">` (PHPickerViewController) has been opened in this session.
   * Field-verified on iOS 26 Standalone PWA: before opening the native photo picker,
   * visualViewport already excludes the (^ v ✓) Liquid Glass bar; after presenting & dismissing
   * PHPickerViewController, visualViewport stops subtracting the ~60px accessory bar for all
   * subsequent keyboard opens in that WebView session.
   */
  filePickerOpened?: boolean;
  restingMinPx?: number;
  keyboardMinPx?: number;
  floatingMinPx?: number;
}

export interface ComposerViewportPlacement {
  /**
   * True when the iOS 26 floating Liquid Glass (^ v ✓) accessory bar overlaps the bottom ~60px
   * of visualViewport (specifically iOS Standalone PWA after opening `<input type="file">`).
   * Detaching the composer into a floating rounded card lifted above that zone prevents the
   * native capsule from covering the bottom action row (配图/匿名/发送).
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
 * Vertical clearance (px) for the iOS 26 floating Liquid Glass (^ v ✓) accessory capsule
 * (~59pt from the top of the keyboard to the top of the glass pill on iPhone, plus ~5pt breathing
 * room). Applied as a transparent lift under a floating composer card or modal backdrop padding.
 */
export const IOS_FLOATING_ACCESSORY_OFFSET_PX = 64;

let iosFilePickerOpenedInSession = false;
const iosFilePickerListeners = new Set<() => void>();

/**
 * Returns whether an `<input type="file">` native picker has been opened in this page session.
 */
export function hasIOSFilePickerOpenedInSession(): boolean {
  return iosFilePickerOpenedInSession;
}

/**
 * Marks that `<input type="file">` was triggered in this page session so iOS Standalone PWA
 * overlays can compensate for WebKit's post-PHPicker visualViewport accessory-bar desync.
 */
export function markIOSFilePickerOpened(): void {
  if (iosFilePickerOpenedInSession) return;
  iosFilePickerOpenedInSession = true;
  for (const listener of iosFilePickerListeners) {
    listener();
  }
}

/**
 * Subscribes to `markIOSFilePickerOpened()` transitions (compatible with React `useSyncExternalStore`).
 */
export function subscribeIOSFilePickerOpened(listener: () => void): () => void {
  iosFilePickerListeners.add(listener);
  return () => {
    iosFilePickerListeners.delete(listener);
  };
}

/**
 * Resets session file-picker state (for automated tests only).
 */
export function resetIOSFilePickerOpenedForTest(): void {
  iosFilePickerOpenedInSession = false;
}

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
 * (^ v ✓) keyboard accessory bar — lifting the composer there leaves an empty gap.
 */
export function isWeChatBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /MicroMessenger/i.test(navigator.userAgent || '');
}

/**
 * Detects iOS / mobile Standalone PWA mode (added to Home Screen).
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
 * Whether bottom-anchored UI must be lifted above the iOS keyboard (^ v ✓) accessory capsule.
 * Field-verified on iOS 26:
 * - Normal typing (WeChat WKWebView AND Standalone PWA before `<input type="file">`):
 *   `visualViewport.height` already excludes the accessory bar -> return false (dock flush).
 * - Standalone PWA AFTER opening `<input type="file">` (`PHPickerViewController`):
 *   WebApp.app stops subtracting the ~60px Liquid Glass (^ v ✓) bar from `visualViewport.height`
 *   for every subsequent keyboard open in the session -> return true to lift above it.
 */
export function needsIOSAccessoryClearance(
  isIOS: boolean = isIOSDevice(),
  isWeChat: boolean = isWeChatBrowser(),
  isStandalone: boolean = isStandalonePWA(),
  filePickerOpened: boolean = hasIOSFilePickerOpenedInSession(),
): boolean {
  return isIOS && !isWeChat && isStandalone && filePickerOpened;
}

/**
 * Computes how a sticky/bottom composer should sit relative to the active visualViewport.
 * - Keyboard closed: docked flush at the bottom with safe-area-inset-bottom.
 * - Keyboard open with accurate visualViewport (WeChat, pre-picker PWA, Android, Desktop):
 *   docked flush with compact padding (zero gap).
 * - Keyboard open on iOS Standalone PWA after `<input type="file">`: detached floating card
 *   lifted above the bottom 64px floating-capsule danger zone with compact internal padding.
 */
export function computeComposerViewportPlacement(
  options: ComposerViewportPlacementOptions,
): ComposerViewportPlacement {
  const {
    isKeyboardOpen,
    isIOS = isIOSDevice(),
    isWeChat = isWeChatBrowser(),
    isStandalone = isStandalonePWA(),
    filePickerOpened = hasIOSFilePickerOpenedInSession(),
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

  if (needsIOSAccessoryClearance(isIOS, isWeChat, isStandalone, filePickerOpened)) {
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
  isStandalone: boolean = isStandalonePWA(),
  filePickerOpened: boolean = hasIOSFilePickerOpenedInSession(),
): string {
  return computeComposerViewportPlacement({
    isKeyboardOpen,
    isIOS,
    isWeChat,
    isStandalone,
    filePickerOpened,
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
