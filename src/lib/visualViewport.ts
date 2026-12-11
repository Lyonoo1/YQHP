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
  isIPad?: boolean;
  /**
   * True inside WeChat / WeCom WKWebView. WeChat shrinks the WebView above the native (^ v ✓)
   * accessory bar, so no extra clearance is needed there.
   */
  isWeChat?: boolean;
  /**
   * True when running on iOS 26+ Mobile Safari (non-standalone) where the floating Liquid Glass
   * (^ v ✓) capsule overlaps visualViewport without being subtracted from visualViewport.height.
   */
  isSafariFloatingBar?: boolean;
  /**
   * True in iOS / mobile Standalone PWA mode (added to Home Screen).
   */
  isStandalone?: boolean;
  /**
   * True once `<input type="file">` (PHPickerViewController) has been opened in this session.
   * Field-verified on iOS 26 Standalone PWA: before opening the native photo picker,
   * visualViewport already excludes the (^ v ✓) Liquid Glass bar; after presenting & dismissing
   * PHPickerViewController, visualViewport stops subtracting the ~60px accessory bar in some
   * WebKit flows.
   */
  filePickerOpened?: boolean;
  /**
   * True if post-picker visualViewport height drop on iOS Standalone PWA matched full
   * keyboard+accessory inset (meaning WebKit subtracted the (^ v ✓) bar and no extra lift is needed).
   */
  accessoryInsetRecovered?: boolean;
  restingMinPx?: number;
  keyboardMinPx?: number;
  floatingMinPx?: number;
}

export interface ComposerViewportPlacement {
  /**
   * Always false for inline page composers (PlayerDetailSheet / AiChatSheet): composers remain
   * docked in normal flex flow with opaque solid-white `paddingBottom` so scrolled content behind
   * the sheet can never peek through a gap beneath the input or detach into mid-screen.
   */
  floating: boolean;
  /** Always 0 when docked. */
  floatingBottomOffsetPx: number;
  /**
   * Solid bottom padding for the docked composer container:
   * - Keyboard closed: `max(restingMinPx, env(safe-area-inset-bottom, 0px))`
   * - Keyboard open without accessory overlap (WeChat, pre-picker PWA, recovered post-picker PWA,
   *   iOS <=18 Safari, third-party iOS browsers, iPad, Android, Desktop): `keyboardMinPx`
   * - Keyboard open with iOS 26 (^ v ✓) capsule overlapping visualViewport (iPhone iOS 26 Safari,
   *   or Standalone PWA after `<input type="file">` when visualViewport drops the accessory inset):
   *   `IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX + keyboardMinPx` so action rows sit cleanly above the
   *   glass capsule while pure white fills seamlessly behind it.
   */
  paddingBottom: string;
}

export interface SessionBaselineParams {
  layoutWidth: number;
  layoutHeight: number;
  visualHeight: number;
  hasEditableFocus: boolean;
  isIOS?: boolean;
  isIPad?: boolean;
}

const KEYBOARD_HEIGHT_THRESHOLD_PX = 120;
const MIN_MODAL_VIEWPORT_HEIGHT_PX = 220;
const KEYBOARD_DROP_RECOVERY_TOLERANCE_PX = 24;
const STANDALONE_FULL_INSET_DROP_RATIO = 0.432;
const STANDALONE_FULL_INSET_MAX_THRESHOLD_PX = 400;
const TABLET_VIEWPORT_MIN_WIDTH_PX = 744;
const IOS_PWA_STUCK_SHRINK_MAX_PX = 85;

/**
 * Height (px) occupied by the iOS 26 floating Liquid Glass (^ v ✓) accessory capsule above the
 * software keyboard (~59pt measured on iPhone). Added to docked composer `paddingBottom` when
 * visualViewport fails to subtract the capsule (iPhone iOS 26 Safari, and Standalone PWA after
 * `<input type="file">` when accessory inset is missing).
 */
export const IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX = 60;

/**
 * Clearance (px) applied to modal backdrop/panel padding in BottomSheetModal when the iOS 26
 * floating Liquid Glass (^ v ✓) accessory capsule overlaps visualViewport.
 */
export const IOS_FLOATING_ACCESSORY_OFFSET_PX = 64;

let iosFilePickerOpenedInSession = false;
let prePickerKeyboardDrop: { width: number; dropPx: number } | null = null;
let postPickerAccessoryInsetRecovered = false;
let sessionBaseline: { width: number; height: number } | null =
  typeof window !== 'undefined' &&
  Number.isFinite(window.innerWidth) &&
  window.innerWidth > 0 &&
  Number.isFinite(window.innerHeight) &&
  window.innerHeight > 0
    ? { width: window.innerWidth, height: window.innerHeight }
    : null;
const iosAccessoryStateListeners = new Set<() => void>();

function notifyIOSAccessoryStateListeners(): void {
  for (const listener of iosAccessoryStateListeners) {
    listener();
  }
}

/**
 * Returns whether an `<input type="file">` native picker has been opened in this page session.
 */
export function hasIOSFilePickerOpenedInSession(): boolean {
  return iosFilePickerOpenedInSession;
}

/**
 * Returns whether post-picker keyboard measurements on iOS Standalone PWA confirmed that
 * WebKit subtracted the (~60px) accessory bar from `visualViewport.height`.
 */
export function isIOSAccessoryInsetRecovered(): boolean {
  return postPickerAccessoryInsetRecovered;
}

/**
 * Marks that `<input type="file">` was triggered in this page session so iOS Standalone PWA
 * overlays can compensate if WebKit enters its post-PHPicker visualViewport accessory-bar desync.
 */
export function markIOSFilePickerOpened(): void {
  let changed = false;
  if (!iosFilePickerOpenedInSession) {
    iosFilePickerOpenedInSession = true;
    changed = true;
  }
  if (postPickerAccessoryInsetRecovered) {
    postPickerAccessoryInsetRecovered = false;
    changed = true;
  }
  if (changed) {
    notifyIOSAccessoryStateListeners();
  }
}

/**
 * Resolves and persists the session's resting viewport baseline height across modal mounts,
 * protecting iPhone Standalone PWAs from WebKit's -59px `innerHeight` shrink quirk and Android
 * `resizes-content` sheets mounted while the keyboard is open, while allowing desktop/iPad window
 * resizes without editable focus.
 */
export function resolveSessionBaselineHeight(params: SessionBaselineParams): number {
  const w = Number.isFinite(params.layoutWidth) && params.layoutWidth > 0 ? params.layoutWidth : 0;
  const h = Number.isFinite(params.layoutHeight) && params.layoutHeight > 0 ? params.layoutHeight : 0;
  const vh =
    Number.isFinite(params.visualHeight) && params.visualHeight > 0 ? params.visualHeight : h;

  if (w <= 0 || h <= 0) {
    return h;
  }

  const isIOS = params.isIOS ?? isIOSDevice();
  const isIPad = params.isIPad ?? isIPadDevice();

  if (!sessionBaseline || Math.abs(w - sessionBaseline.width) > 40) {
    sessionBaseline = { width: w, height: Math.max(h, vh) };
    return sessionBaseline.height;
  }

  if (h > sessionBaseline.height) {
    sessionBaseline = { width: w, height: h };
    return sessionBaseline.height;
  }

  if (!params.hasEditableFocus && Math.abs(vh - h) <= 2) {
    if (isIOS && !isIPad && sessionBaseline.height - h <= IOS_PWA_STUCK_SHRINK_MAX_PX) {
      return sessionBaseline.height;
    }
    sessionBaseline = { width: w, height: h };
  }

  return sessionBaseline.height;
}

/**
 * Records observed keyboard viewport height drop (`baselineHeight - visualHeight`) so iOS
 * Standalone PWA / embedded WebKit views can avoid double-padding whenever WebKit subtracts the
 * (~60px) accessory bar from `visualViewport.height` (both with and without prior keyboard opens).
 */
export function recordIOSKeyboardHeightDrop(
  viewportWidth: number,
  heightDropPx: number,
  isStandalone: boolean = isStandalonePWA(),
  baselineHeight?: number,
): void {
  if (!isStandalone) return;
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return;
  if (!Number.isFinite(heightDropPx) || heightDropPx < KEYBOARD_HEIGHT_THRESHOLD_PX) return;

  const roundedDrop = Math.round(heightDropPx);
  if (!iosFilePickerOpenedInSession) {
    if (
      !prePickerKeyboardDrop ||
      Math.abs(viewportWidth - prePickerKeyboardDrop.width) > 40 ||
      roundedDrop > prePickerKeyboardDrop.dropPx
    ) {
      prePickerKeyboardDrop = { width: viewportWidth, dropPx: roundedDrop };
    }
    return;
  }

  const validBaseline =
    typeof baselineHeight === 'number' && Number.isFinite(baselineHeight) && baselineHeight > 0
      ? Math.round(baselineHeight)
      : null;

  if (
    viewportWidth >= TABLET_VIEWPORT_MIN_WIDTH_PX ||
    (validBaseline !== null && viewportWidth > validBaseline)
  ) {
    if (!postPickerAccessoryInsetRecovered) {
      postPickerAccessoryInsetRecovered = true;
      notifyIOSAccessoryStateListeners();
    }
    return;
  }

  const hasMatchingPre = Boolean(
    prePickerKeyboardDrop && Math.abs(viewportWidth - prePickerKeyboardDrop.width) <= 40,
  );
  const preThreshold = hasMatchingPre
    ? prePickerKeyboardDrop!.dropPx - KEYBOARD_DROP_RECOVERY_TOLERANCE_PX
    : null;
  const geoThreshold =
    validBaseline !== null
      ? Math.min(
          STANDALONE_FULL_INSET_MAX_THRESHOLD_PX,
          Math.round(validBaseline * STANDALONE_FULL_INSET_DROP_RATIO),
        )
      : null;

  let minRecoveredDrop: number | null = null;
  if (preThreshold !== null && geoThreshold !== null) {
    minRecoveredDrop = Math.min(preThreshold, geoThreshold);
  } else if (preThreshold !== null) {
    minRecoveredDrop = preThreshold;
  } else if (geoThreshold !== null) {
    minRecoveredDrop = geoThreshold;
  }

  if (minRecoveredDrop !== null) {
    const recovered = roundedDrop >= minRecoveredDrop;
    if (recovered !== postPickerAccessoryInsetRecovered) {
      postPickerAccessoryInsetRecovered = recovered;
      notifyIOSAccessoryStateListeners();
    }
  }
}

/**
 * Subscribes to iOS accessory clearance state transitions (compatible with React `useSyncExternalStore`).
 */
export function subscribeIOSFilePickerOpened(listener: () => void): () => void {
  iosAccessoryStateListeners.add(listener);
  return () => {
    iosAccessoryStateListeners.delete(listener);
  };
}

/**
 * Resets session file-picker and baseline state (for automated tests only).
 */
export function resetIOSFilePickerOpenedForTest(): void {
  iosFilePickerOpenedInSession = false;
  prePickerKeyboardDrop = null;
  postPickerAccessoryInsetRecovered = false;
  sessionBaseline = null;
}

/**
 * Detects iOS / iPadOS mobile browsers & Standalone PWAs where WebKit renders
 * a keyboard accessory toolbar above the software keyboard.
 */
export function isIOSDevice(
  ua: string = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '',
  maxTouchPoints: number =
    typeof navigator !== 'undefined' && typeof navigator.maxTouchPoints === 'number'
      ? navigator.maxTouchPoints
      : 0,
): boolean {
  if (!ua) return false;
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return /Macintosh/i.test(ua) && maxTouchPoints > 1;
}

/**
 * Detects iPadOS devices (which use a full-width docked toolbar or Stage Manager viewport
 * instead of the iPhone floating (^ v ✓) Liquid Glass capsule).
 */
export function isIPadDevice(
  ua: string = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '',
  maxTouchPoints: number =
    typeof navigator !== 'undefined' && typeof navigator.maxTouchPoints === 'number'
      ? navigator.maxTouchPoints
      : 0,
  minScreenDim: number =
    typeof window !== 'undefined' && window.screen
      ? Math.min(window.screen.width || 0, window.screen.height || 0)
      : 0,
): boolean {
  if (!ua) return false;
  if (/iPad/i.test(ua)) return true;
  if (/Macintosh/i.test(ua) && maxTouchPoints > 1) {
    return minScreenDim <= 0 || minScreenDim >= 700;
  }
  return false;
}

/**
 * Detects WeChat / WeCom in-app browsers (WKWebView on iOS).
 * Field-verified on iOS 26: WeChat resizes its WebView so visualViewport ends ABOVE the native
 * (^ v ✓) keyboard accessory bar — adding extra clearance there leaves an empty gap.
 */
export function isWeChatBrowser(
  ua: string = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '',
): boolean {
  if (!ua) return false;
  return /MicroMessenger|wxwork/i.test(ua);
}

/**
 * Detects whether the current browser is iOS 26+ Mobile Safari (non-standalone), where WebKit's
 * floating Liquid Glass (^ v ✓) capsule overlaps `visualViewport` without being subtracted from
 * `visualViewport.height`. Returns false for third-party iOS browsers, embedded WKWebViews, and
 * iOS 15-18 classic Safari.
 */
export function isIOSSafariFloatingAccessoryBrowser(
  ua: string = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '',
): boolean {
  if (
    /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|Brave|MQQBrowser|UCBrowser|Quark|baiduboxapp|MicroMessenger|wxwork|Lark|Feishu|DingTalk|QQ\/|Weibo|AlipayClient|BytedanceWebview|Aweme|NewsArticle/i.test(
      ua,
    )
  ) {
    return false;
  }
  if (/AppleWebKit/i.test(ua) && !/Safari\//i.test(ua)) {
    return false;
  }
  const versionMatch = /Version\/(\d+)\./i.exec(ua);
  if (versionMatch) {
    const major = Number.parseInt(versionMatch[1], 10);
    if (Number.isFinite(major) && major > 0 && major < 26) {
      return false;
    }
  }
  return true;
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
 * Whether bottom-anchored UI must reserve clearance above the iOS 26 (^ v ✓) Liquid Glass
 * keyboard accessory capsule.
 * - Non-iOS, iPadOS, and WeChat/WeCom WKWebView -> false.
 * - iPhone iOS 26+ Mobile Safari (non-standalone) -> true.
 * - Other non-standalone iOS browsers/WKWebViews & iOS Standalone PWA -> false unless a native
 *   `<input type="file">` opened PHPickerViewController and `visualViewport` stopped subtracting the bar.
 */
export function needsIOSAccessoryClearance(
  isIOS: boolean = isIOSDevice(),
  isWeChat: boolean = isWeChatBrowser(),
  isStandalone: boolean = isStandalonePWA(),
  filePickerOpened: boolean = hasIOSFilePickerOpenedInSession(),
  accessoryInsetRecovered: boolean = isIOSAccessoryInsetRecovered(),
  isIPad: boolean = isIPadDevice(),
  isSafariFloatingBar: boolean = isIOSSafariFloatingAccessoryBrowser(),
): boolean {
  if (!isIOS || isIPad || isWeChat) return false;
  if (!isStandalone) {
    if (isSafariFloatingBar) return true;
    return filePickerOpened && !accessoryInsetRecovered;
  }
  return filePickerOpened && !accessoryInsetRecovered;
}

/**
 * Computes how a sticky/bottom composer should sit relative to the active visualViewport.
 * Always keeps inline composers docked in flex flow (solid opaque background, zero gap where
 * scrolled content can peek through or detach mid-screen):
 * - Keyboard closed: `max(restingMinPx, env(safe-area-inset-bottom, 0px))`
 * - Keyboard open without accessory overlap: compact `keyboardMinPx`
 * - Keyboard open with iOS 26 (^ v ✓) overlap: `IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX + keyboardMinPx`
 *   so the action row sits cleanly above the floating glass capsule while solid white fills
 *   seamlessly underneath it.
 */
export function computeComposerViewportPlacement(
  options: ComposerViewportPlacementOptions,
): ComposerViewportPlacement {
  const {
    isKeyboardOpen,
    isIOS = isIOSDevice(),
    isIPad = isIPadDevice(),
    isWeChat = isWeChatBrowser(),
    isSafariFloatingBar = isIOSSafariFloatingAccessoryBrowser(),
    isStandalone = isStandalonePWA(),
    filePickerOpened = hasIOSFilePickerOpenedInSession(),
    accessoryInsetRecovered = isIOSAccessoryInsetRecovered(),
    restingMinPx = 8,
    keyboardMinPx = restingMinPx,
  } = options;

  if (!isKeyboardOpen) {
    return {
      floating: false,
      floatingBottomOffsetPx: 0,
      paddingBottom: `max(${restingMinPx}px, env(safe-area-inset-bottom, 0px))`,
    };
  }

  if (
    needsIOSAccessoryClearance(
      isIOS,
      isWeChat,
      isStandalone,
      filePickerOpened,
      accessoryInsetRecovered,
      isIPad,
      isSafariFloatingBar,
    )
  ) {
    return {
      floating: false,
      floatingBottomOffsetPx: 0,
      paddingBottom: `${IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX + keyboardMinPx}px`,
    };
  }

  return {
    floating: false,
    floatingBottomOffsetPx: 0,
    paddingBottom: `${keyboardMinPx}px`,
  };
}

/**
 * Bottom padding helper for docked composers (delegates to computeComposerViewportPlacement).
 */
export function getComposerKeyboardPaddingBottom(
  isKeyboardOpen: boolean,
  isIOS: boolean = isIOSDevice(),
  restingMinPx = 8,
  isWeChat: boolean = isWeChatBrowser(),
  isStandalone: boolean = isStandalonePWA(),
  filePickerOpened: boolean = hasIOSFilePickerOpenedInSession(),
  accessoryInsetRecovered: boolean = isIOSAccessoryInsetRecovered(),
  isIPad: boolean = isIPadDevice(),
  isSafariFloatingBar: boolean = isIOSSafariFloatingAccessoryBrowser(),
): string {
  return computeComposerViewportPlacement({
    isKeyboardOpen,
    isIOS,
    isIPad,
    isWeChat,
    isSafariFloatingBar,
    isStandalone,
    filePickerOpened,
    accessoryInsetRecovered,
    restingMinPx,
    keyboardMinPx: restingMinPx,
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
  const lockedHeight = Math.max(MIN_MODAL_VIEWPORT_HEIGHT_PX, Math.round(visualHeight));
  const maxTop = Math.max(0, Math.round(Math.max(layoutHeight, baselineHeight) - lockedHeight));
  const clampedTop = Math.min(Math.max(0, Math.round(visualOffsetTop)), maxTop);

  return {
    isKeyboardOpen,
    shouldLockViewport,
    top: shouldLockViewport ? clampedTop : 0,
    height: shouldLockViewport ? lockedHeight : Math.round(layoutHeight),
  };
}
