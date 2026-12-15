/**
 * Field-verified via `?debugViewport=1` on iOS 26 WeChat WKWebView (393x852, baseline 754pt):
 * - When WeChat/WebKit already subtracts the floating (~58-67pt) `^ v ✓` Liquid Glass capsule
 *   from `visualViewport.height` (e.g. WeType: vv 338pt, drop 416pt = 55.2% of WebView baseline),
 *   adding another 60px clearance creates an empty white wall above the capsule.
 * - When WeChat/WebKit does NOT subtract the capsule (e.g. Apple 9-key: vv 381pt, drop 373pt =
 *   49.5% of WebView baseline), clearance is needed so bottom controls are never obscured.
 *
 * Ambiguous / non-portrait / unknown -> false (keep clearance): never obscure controls.
 */
export const WECHAT_ACCESSORY_EXCLUDED_MIN_DROP_PX = 315;
export const WECHAT_ACCESSORY_EXCLUDED_MIN_RATIO = 0.515;
const WECHAT_MAX_PORTRAIT_WIDTH_PX = 500;

let weChatViewportExcludesAccessoryNow = false;
const weChatKbListeners = new Set<() => void>();

function setWeChatViewportExcludesAccessory(next: boolean): void {
  if (next === weChatViewportExcludesAccessoryNow) return;
  weChatViewportExcludesAccessoryNow = next;
  for (const listener of weChatKbListeners) listener();
}

/**
 * Pure classifier for portrait iPhone WeChat WKWebView: returns true only when the keyboard-open
 * height drop relative to the resting WebView height (`baselineHeight`) is large enough that
 * WebKit/WeChat has already subtracted both the software keyboard and the floating `^ v ✓` bar.
 */
export function classifyWeChatViewportExcludesAccessory(
  baselineHeight: number,
  visualHeight: number,
  viewportWidth: number,
): boolean {
  if (
    !Number.isFinite(baselineHeight) ||
    !Number.isFinite(visualHeight) ||
    !Number.isFinite(viewportWidth) ||
    baselineHeight <= 0 ||
    visualHeight <= 0 ||
    viewportWidth <= 0
  ) {
    return false;
  }
  if (viewportWidth > WECHAT_MAX_PORTRAIT_WIDTH_PX || baselineHeight <= viewportWidth) {
    return false;
  }
  const drop = baselineHeight - visualHeight;
  return (
    drop >= WECHAT_ACCESSORY_EXCLUDED_MIN_DROP_PX &&
    drop / baselineHeight >= WECHAT_ACCESSORY_EXCLUDED_MIN_RATIO
  );
}

/**
 * Feeds a keyboard-open visualViewport sample for iOS 26+ WeChat / WeCom.
 */
export function recordWeChatKeyboardViewport(
  viewportWidth: number,
  baselineHeight: number,
  visualHeight: number,
): void {
  setWeChatViewportExcludesAccessory(
    classifyWeChatViewportExcludesAccessory(baselineHeight, visualHeight, viewportWidth),
  );
}

/** Keyboard closed: reset back to safe default (keep clearance) for the next open. */
export function clearWeChatKeyboardViewportState(): void {
  setWeChatViewportExcludesAccessory(false);
}

export function isWeChatViewportExcludingAccessory(): boolean {
  return weChatViewportExcludesAccessoryNow;
}

export function subscribeWeChatViewportExcludesAccessory(listener: () => void): () => void {
  weChatKbListeners.add(listener);
  return () => {
    weChatKbListeners.delete(listener);
  };
}

/** For automated tests only. */
export function resetWeChatKeyboardViewportForTest(): void {
  weChatViewportExcludesAccessoryNow = false;
}
