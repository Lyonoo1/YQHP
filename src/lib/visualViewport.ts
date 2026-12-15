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
   * PHPickerViewController, visualViewport stops subtracting the ~60px accessory bar for
   * subsequent keyboard opens in that WebView session.
   */
  filePickerOpened?: boolean;
  /**
   * True if post-picker visualViewport height drop on iOS Standalone PWA matched the pre-picker
   * baseline (meaning WebKit resumed subtracting the (^ v ✓) bar and no extra lift is needed).
   */
  accessoryInsetRecovered?: boolean;
  /**
   * True only when iOS Safari (non-standalone) is detected to be in the "URL pill shown" keyboard
   * state (see `recordSafariKeyboardViewport`): visualViewport already ends ABOVE the floating URL
   * pill + (^ v ✓) bar, so the extra clearance would render as an empty white band. In the other
   * Safari state (no URL pill) the bar overlaps visualViewport and clearance is kept.
   * Standalone PWA / WeChat behaviour is unchanged.
   */
  safariViewportExcludesAccessory?: boolean;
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
   * - Keyboard open without accessory overlap (WeChat, pre-picker PWA, Android, Desktop): `keyboardMinPx`
   * - Keyboard open with iOS 26 (^ v ✓) capsule overlapping visualViewport (Safari, or PWA after
   *   `<input type="file">`): `IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX + keyboardMinPx` so action rows
   *   sit cleanly above the glass capsule while pure white fills seamlessly behind it.
   */
  paddingBottom: string;
}

const KEYBOARD_HEIGHT_THRESHOLD_PX = 120;
const MIN_MODAL_VIEWPORT_HEIGHT_PX = 220;
const KEYBOARD_DROP_RECOVERY_TOLERANCE_PX = 24;

/**
 * Height (px) occupied by the iOS 26 floating Liquid Glass (^ v ✓) accessory capsule above the
 * software keyboard (~59pt measured on iPhone). Added to docked composer `paddingBottom` when
 * visualViewport fails to subtract the capsule (iOS Safari, and Standalone PWA after `<input type="file">`).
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
 * WebKit resumed subtracting the (~60px) accessory bar from `visualViewport.height`.
 */
export function isIOSAccessoryInsetRecovered(): boolean {
  return postPickerAccessoryInsetRecovered;
}

/**
 * Marks that `<input type="file">` was triggered in this page session so iOS Standalone PWA
 * overlays can compensate for WebKit's post-PHPicker visualViewport accessory-bar desync.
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
 * Records observed keyboard viewport height drop (`baselineHeight - visualHeight`) so iOS
 * Standalone PWA can avoid double-padding if WebKit recovers its accessory-bar inset later.
 */
export function recordIOSKeyboardHeightDrop(
  viewportWidth: number,
  heightDropPx: number,
  isStandalone: boolean = isStandalonePWA(),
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

  if (
    prePickerKeyboardDrop &&
    Math.abs(viewportWidth - prePickerKeyboardDrop.width) <= 40
  ) {
    const recovered =
      roundedDrop >= prePickerKeyboardDrop.dropPx - KEYBOARD_DROP_RECOVERY_TOLERANCE_PX;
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
}

/*
 * iOS 26 Safari (non-standalone tab) has TWO keyboard-open states, field-verified by screenshots:
 *  A) Floating URL pill shown above the keyboard -> visualViewport ends ABOVE pill + (^ v ✓) bar.
 *     Extra clearance here only renders as an empty white band.
 *  B) No URL pill -> visualViewport reaches the keyboard top and the (^ v ✓) bar overlaps its
 *     bottom ~60px. Clearance is REQUIRED or the action row is hidden.
 * With the same keyboard, state A's visualViewport is ~100pt shorter than state B's. We remember
 * the largest *settled* keyboard-open visualViewport height per viewport width (state B, or the
 * smallest keyboard) and treat the current state as A only when it is clearly shorter.
 * Unknown / ambiguous -> state B (keep clearance): worst case is a blank band, never a hidden button.
 */
export const SAFARI_URL_PILL_DROP_THRESHOLD_PX = 80;
/**
 * Cold-start portrait thresholds for iOS 26 Safari when no non-pill (State B) reference has ever
 * been observed yet (e.g. first visit or Private Browsing). Across all portrait iPhones (SE to
 * Pro Max), State B keyboard drop is <= 46% of screen height while State A (floating URL pill +
 * ^ v ✓ bar + keyboard) is >= 50% (and >= 360pt).
 */
export const SAFARI_URL_PILL_COLD_START_MIN_DROP_PX = 360;
export const SAFARI_URL_PILL_COLD_START_MIN_RATIO = 0.495;
const SAFARI_COLD_START_MAX_PORTRAIT_WIDTH_PX = 500;
const SAFARI_PROVEN_NO_PILL_MAX_RATIO = 0.47;
const SAFARI_KB_STORAGE_KEY = 'yqhp:safari-kb-vv-max:v1';
let safariKbMaxByWidth: Record<string, number> | null = null;
let safariViewportExcludesAccessoryNow = false;
const safariKbListeners = new Set<() => void>();

function loadSafariKbMax(): Record<string, number> {
  if (safariKbMaxByWidth) return safariKbMaxByWidth;
  safariKbMaxByWidth = {};
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SAFARI_KB_STORAGE_KEY) : null;
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) safariKbMaxByWidth[k] = v;
      }
    }
  } catch {
    // ignore storage errors (private mode etc.)
  }
  return safariKbMaxByWidth;
}

function setSafariViewportExcludesAccessory(next: boolean): void {
  if (next === safariViewportExcludesAccessoryNow) return;
  safariViewportExcludesAccessoryNow = next;
  for (const listener of safariKbListeners) listener();
}

export interface SafariViewportClassifyContext {
  viewportWidth?: number;
  fullHeight?: number;
}

/**
 * Pure classifier: true (state A, URL pill shown, no clearance needed) when either:
 * 1) A taller settled keyboard-open reference exists and currentHeight is clearly shorter; or
 * 2) On cold start (no proven State B reference yet) on a portrait iPhone, the total height drop
 *    relative to full screen height is large enough that Safari must be showing the URL pill.
 */
export function classifySafariViewportExcludesAccessory(
  referenceMaxHeight: number | undefined,
  currentHeight: number,
  context?: SafariViewportClassifyContext,
): boolean {
  if (!Number.isFinite(currentHeight) || currentHeight <= 0) return false;
  const hasRef = typeof referenceMaxHeight === 'number' && Number.isFinite(referenceMaxHeight);
  if (hasRef && currentHeight <= referenceMaxHeight - SAFARI_URL_PILL_DROP_THRESHOLD_PX) {
    return true;
  }

  const viewportWidth = context?.viewportWidth;
  const fullHeight = context?.fullHeight;
  if (
    typeof viewportWidth === 'number' &&
    typeof fullHeight === 'number' &&
    Number.isFinite(viewportWidth) &&
    Number.isFinite(fullHeight) &&
    viewportWidth > 0 &&
    viewportWidth <= SAFARI_COLD_START_MAX_PORTRAIT_WIDTH_PX &&
    fullHeight > viewportWidth
  ) {
    const refDropRatio = hasRef ? (fullHeight - referenceMaxHeight) / fullHeight : 1;
    const hasProvenNoPillRef = hasRef && refDropRatio < SAFARI_PROVEN_NO_PILL_MAX_RATIO;
    if (!hasProvenNoPillRef) {
      const drop = fullHeight - currentHeight;
      if (
        drop >= SAFARI_URL_PILL_COLD_START_MIN_DROP_PX &&
        drop / fullHeight >= SAFARI_URL_PILL_COLD_START_MIN_RATIO
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Feeds a keyboard-open visualViewport sample (iOS Safari tab only). Only `settled` samples
 * (unchanged for a while) update the reference, so keyboard open/close animation frames can't
 * inflate it.
 */
export function recordSafariKeyboardViewport(
  viewportWidth: number,
  visualHeight: number,
  settled: boolean,
  fullHeight?: number,
): void {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return;
  if (!Number.isFinite(visualHeight) || visualHeight <= 0) return;
  const store = loadSafariKbMax();
  const key = String(Math.round(viewportWidth));
  const rounded = Math.round(visualHeight);
  if (settled && (store[key] === undefined || rounded > store[key])) {
    store[key] = rounded;
    try {
      localStorage.setItem(SAFARI_KB_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // ignore storage errors
    }
  }
  setSafariViewportExcludesAccessory(
    classifySafariViewportExcludesAccessory(store[key], rounded, {
      viewportWidth,
      fullHeight,
    }),
  );
}

/** Keyboard closed: drop back to the safe default (keep clearance) for the next open. */
export function clearSafariKeyboardViewportState(): void {
  setSafariViewportExcludesAccessory(false);
}

export function isSafariViewportExcludingAccessory(): boolean {
  return safariViewportExcludesAccessoryNow;
}

export function subscribeSafariViewportExcludesAccessory(listener: () => void): () => void {
  safariKbListeners.add(listener);
  return () => {
    safariKbListeners.delete(listener);
  };
}

/** For automated tests only. */
export function resetSafariKeyboardViewportForTest(): void {
  safariKbMaxByWidth = {};
  safariViewportExcludesAccessoryNow = false;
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
 * (^ v ✓) keyboard accessory bar — adding extra clearance there leaves an empty gap.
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
 * Whether bottom-anchored UI must reserve clearance above the iOS 26 (^ v ✓) Liquid Glass
 * keyboard accessory capsule.
 * Field-verified on iOS 26:
 * - WeChat WKWebView / Android / Desktop: `visualViewport.height` already excludes the bar -> false.
 * - iOS Safari (non-standalone): floating (^ v ✓) capsule ALWAYS overlaps visualViewport -> true.
 * - iOS Standalone PWA: `visualViewport.height` excludes the bar initially (false), but stops
 *   subtracting it after `<input type="file">` opens PHPickerViewController (true, unless a
 *   subsequent keyboard measurement confirms the pre-picker inset recovered).
 */
export function needsIOSAccessoryClearance(
  isIOS: boolean = isIOSDevice(),
  isWeChat: boolean = isWeChatBrowser(),
  isStandalone: boolean = isStandalonePWA(),
  filePickerOpened: boolean = hasIOSFilePickerOpenedInSession(),
  accessoryInsetRecovered: boolean = isIOSAccessoryInsetRecovered(),
  safariViewportExcludesAccessory: boolean = false,
): boolean {
  if (!isIOS || isWeChat) return false;
  if (!isStandalone) return !safariViewportExcludesAccessory;
  return filePickerOpened && !accessoryInsetRecovered;
}

/**
 * Computes how a sticky/bottom composer should sit relative to the active visualViewport.
 * Always keeps inline composers docked in flex flow (solid opaque background, zero gap where
 * scrolled content can peek through or detach mid-screen):
 * - Keyboard closed: `max(restingMinPx, env(safe-area-inset-bottom, 0px))`
 * - Keyboard open without accessory overlap: compact `keyboardMinPx`
 * - Keyboard open with iOS 26 (^ v ✓) overlap (Safari, or Standalone PWA after `<input type="file">`):
 *   `IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX + keyboardMinPx` so the action row sits cleanly above
 *   the floating glass capsule while solid white fills seamlessly underneath it.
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
    accessoryInsetRecovered = isIOSAccessoryInsetRecovered(),
    safariViewportExcludesAccessory = false,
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
      safariViewportExcludesAccessory,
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
): string {
  return computeComposerViewportPlacement({
    isKeyboardOpen,
    isIOS,
    isWeChat,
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
