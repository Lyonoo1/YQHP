export type ViewportContainerKind =
  | 'non-ios'
  | 'ipad'
  | 'ios-legacy'
  | 'ios26-safari'
  | 'ios26-pwa'
  | 'ios26-wechat'
  | 'ios26-webview';

export interface ViewportEnvDetectOptions {
  userAgent?: string;
  maxTouchPoints?: number;
  isIOS?: boolean;
  isIPad?: boolean;
  isWeChat?: boolean;
  isStandalone?: boolean;
  isMobileSafari?: boolean;
  isIOSLiquidGlass?: boolean;
  supportsLiquidGlassCSS?: boolean;
}

export interface StandaloneDetectOptions {
  userAgent?: string;
  isWeChat?: boolean;
  isStandalone?: boolean;
}

export interface ViewportEnvironment {
  isIOS: boolean;
  isIPad: boolean;
  isWeChat: boolean;
  isStandalone: boolean;
  isMobileSafari: boolean;
  isIOSLiquidGlass: boolean;
  container: ViewportContainerKind;
}

const WECHAT_UA_RE = /MicroMessenger|wxwork/i;

const NON_SAFARI_IOS_BROWSER_RE =
  /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|MQQBrowser|UCBrowser|UCWeb|Quark|baiduboxapp|BaiduBrowser|MicroMessenger|wxwork|Lark|Feishu|DingTalk|QQ\/|Weibo|AlipayClient|AliApp|BytedanceWebview|Aweme|NewsArticle|GSA\/|XHS|xiaohongshu|BiliApp|Zhihu|Kwai|DuckDuckGo|SogouMobileBrowser|FBAN|FBAV|Instagram|Line\/|YaBrowser/i;

function resolveUserAgent(ua?: string): string {
  if (typeof ua === 'string') return ua;
  return typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
}

function resolveMaxTouchPoints(uaProvided: boolean, maxTouchPoints?: number): number {
  if (typeof maxTouchPoints === 'number') return maxTouchPoints;
  if (uaProvided) return 0;
  return typeof navigator !== 'undefined' && typeof navigator.maxTouchPoints === 'number'
    ? navigator.maxTouchPoints
    : 0;
}

/**
 * Detects iPadOS devices, including desktop-class Safari UA masquerading as Macintosh with touch.
 */
export function isIPadDevice(ua?: string, maxTouchPoints?: number): boolean {
  const resolvedUA = resolveUserAgent(ua);
  if (/iPad/i.test(resolvedUA)) return true;
  const resolvedTouchPoints = resolveMaxTouchPoints(ua !== undefined, maxTouchPoints);
  return /Macintosh/i.test(resolvedUA) && resolvedTouchPoints > 1;
}

/**
 * Detects iOS / iPadOS devices (iPhone, iPad, iPod, and desktop-UA iPadOS).
 */
export function isIOSDevice(ua?: string, maxTouchPoints?: number): boolean {
  const resolvedUA = resolveUserAgent(ua);
  if (/iPhone|iPad|iPod/i.test(resolvedUA)) return true;
  const resolvedTouchPoints = resolveMaxTouchPoints(ua !== undefined, maxTouchPoints);
  return /Macintosh/i.test(resolvedUA) && resolvedTouchPoints > 1;
}

/**
 * Detects WeChat and WeCom (Enterprise WeChat) built-in browsers.
 */
export function isWeChatBrowser(ua?: string): boolean {
  return WECHAT_UA_RE.test(resolveUserAgent(ua));
}

/**
 * Detects Standalone PWA mode (added to Home Screen).
 * Guards against WeChat / WeCom WebView occasionally misreporting `standalone`.
 */
export function isStandalonePWA(opts?: StandaloneDetectOptions): boolean {
  const inWeChat = opts?.isWeChat ?? isWeChatBrowser(opts?.userAgent);
  if (inWeChat) return false;
  if (typeof opts?.isStandalone === 'boolean') return opts.isStandalone;
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as (Navigator & { standalone?: boolean }) | undefined;
  if (nav?.standalone === true) return true;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(display-mode: standalone)').matches;
  }
  return false;
}

/**
 * Detects genuine iOS / iPadOS Mobile Safari, excluding Chrome iOS, Firefox iOS, Edge iOS,
 * QQ, WeChat, WeCom, Lark/Feishu, DingTalk, and other third-party WKWebView containers.
 */
export function isIOSSafariBrowser(ua?: string, maxTouchPoints?: number): boolean {
  if (!isIOSDevice(ua, maxTouchPoints)) return false;
  const resolvedUA = resolveUserAgent(ua);
  if (NON_SAFARI_IOS_BROWSER_RE.test(resolvedUA)) return false;
  return /Safari\//i.test(resolvedUA) && /Version\//i.test(resolvedUA);
}

/**
 * Detects WebKit 26+ (iOS 26+ Liquid Glass) where WKWebView freezes the UA OS token at
 * `CPU iPhone OS 18_6/18_7`. Uses CSS feature detection for features shipped in WebKit 26.0
 * (`anchor-name` / `text-wrap: pretty`), falling back to UA major version >= 26 in non-CSS runtimes.
 */
export function isIOSLiquidGlassWebKit(opts?: ViewportEnvDetectOptions): boolean {
  const uaProvided = opts?.userAgent !== undefined;
  const ua = resolveUserAgent(opts?.userAgent);
  const maxTouchPoints = resolveMaxTouchPoints(uaProvided, opts?.maxTouchPoints);
  const isIPad = opts?.isIPad ?? isIPadDevice(ua, maxTouchPoints);
  const isIOS = opts?.isIOS ?? (isIPad || isIOSDevice(ua, maxTouchPoints));
  if (!isIOS) return false;

  if (typeof opts?.supportsLiquidGlassCSS === 'boolean') {
    return opts.supportsLiquidGlassCSS;
  }

  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
    try {
      return CSS.supports('anchor-name', '--a') || CSS.supports('text-wrap', 'pretty');
    } catch {
      // Ignore restricted or non-standard CSS.supports implementations
    }
  }

  const versionMatch = ua.match(/Version\/(\d+)(?:\.|\b)/i);
  if (versionMatch && Number.parseInt(versionMatch[1], 10) >= 26) {
    return true;
  }
  const osMatch = ua.match(/\b(?:CPU (?:iPhone )?OS|iPhone OS|CPU OS) (\d+)(?:_|\b)/i);
  if (osMatch && Number.parseInt(osMatch[1], 10) >= 26) {
    return true;
  }
  return false;
}

/**
 * Maps runtime environment flags into the 4-way isolation container matrix so iOS 26 WeChat,
 * iOS 26 Safari, iOS 26 Standalone PWA, iOS 26 third-party WebViews, legacy iOS 15-18, iPadOS,
 * and non-iOS platforms never interfere with one another.
 */
export function resolveViewportContainer(flags: {
  isIOS: boolean;
  isIPad: boolean;
  isWeChat: boolean;
  isStandalone: boolean;
  isMobileSafari: boolean;
  isIOSLiquidGlass: boolean;
}): ViewportContainerKind {
  if (!flags.isIOS) return 'non-ios';
  if (flags.isIPad) return 'ipad';
  if (!flags.isIOSLiquidGlass) return 'ios-legacy';
  if (flags.isWeChat) return 'ios26-wechat';
  if (flags.isStandalone) return 'ios26-pwa';
  if (flags.isMobileSafari) return 'ios26-safari';
  return 'ios26-webview';
}

/**
 * Evaluates the full viewport environment snapshot in one pass.
 */
export function detectViewportEnvironment(opts?: ViewportEnvDetectOptions): ViewportEnvironment {
  const uaProvided = opts?.userAgent !== undefined;
  const ua = resolveUserAgent(opts?.userAgent);
  const maxTouchPoints = resolveMaxTouchPoints(uaProvided, opts?.maxTouchPoints);
  const isIPad = opts?.isIPad ?? isIPadDevice(ua, maxTouchPoints);
  const isIOS = opts?.isIOS ?? (isIPad || isIOSDevice(ua, maxTouchPoints));
  const isWeChat = opts?.isWeChat ?? isWeChatBrowser(ua);
  const isStandalone = isStandalonePWA({
    userAgent: ua,
    isWeChat,
    isStandalone: opts?.isStandalone,
  });
  const isIOSLiquidGlass = isIOS
    ? (opts?.isIOSLiquidGlass ??
      isIOSLiquidGlassWebKit({
        userAgent: ua,
        maxTouchPoints,
        isIOS,
        isIPad,
        supportsLiquidGlassCSS: opts?.supportsLiquidGlassCSS,
      }))
    : false;
  const isMobileSafari =
    !isIOS || isWeChat || isStandalone
      ? false
      : (opts?.isMobileSafari ?? isIOSSafariBrowser(ua, maxTouchPoints));

  const container = resolveViewportContainer({
    isIOS,
    isIPad,
    isWeChat,
    isStandalone,
    isMobileSafari,
    isIOSLiquidGlass,
  });

  return {
    isIOS,
    isIPad,
    isWeChat,
    isStandalone,
    isMobileSafari,
    isIOSLiquidGlass,
    container,
  };
}

/**
 * Determines whether overlay back-guard should push a sentinel `window.history` entry.
 *
 * - iOS WeChat / WeCom WKWebView reveals a persistent native bottom `< >` navigation bar as soon as
 *   `WKWebView.canGoBack || canGoForward` becomes true.
 * - iOS Standalone PWA has no browser Back button; pushing a sentinel history entry activates
 *   iOS system left-edge interactive back (`popstate`), which collides with our native horizontal
 *   scroll-snap stack and causes a single back-swipe to pop two frames at once.
 *
 * Skipping the history sentinel on iOS WeChat / WeCom and iOS Standalone PWA eliminates both issues
 * while keeping custom edge-swipe (for non-native overlays), `<` back button, drag handle, and
 * backdrop close fully functional. Android (including Android WeChat), iOS Safari tabs, and desktop
 * keep the sentinel.
 */
export function shouldUseHistorySentinel(env?: ViewportEnvDetectOptions): boolean {
  const uaProvided = env?.userAgent !== undefined;
  const ua = resolveUserAgent(env?.userAgent);
  const maxTouchPoints = resolveMaxTouchPoints(uaProvided, env?.maxTouchPoints);
  const isIPad = env?.isIPad ?? isIPadDevice(ua, maxTouchPoints);
  const isIOS = env?.isIOS ?? (isIPad || isIOSDevice(ua, maxTouchPoints));
  const isWeChat = env?.isWeChat ?? isWeChatBrowser(ua);
  const isStandalone = isStandalonePWA({
    userAgent: ua,
    isWeChat,
    isStandalone: env?.isStandalone,
  });
  return !(isIOS && (isWeChat || isStandalone));
}
