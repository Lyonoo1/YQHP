export interface PosterEnvironmentInput {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  isSecureContext?: boolean;
  isInIframe?: boolean;
}

export interface PosterEnvironment {
  isIOS: boolean;
  isAndroid: boolean;
  isWeChat: boolean;
  isInAppWebView: boolean;
  isMobile: boolean;
  isSecureContext: boolean;
  isInIframe: boolean;
}

export type PosterSaveStrategy = 'native-share' | 'wechat-preview' | 'download' | 'long-press';

export type PosterActionType = 'share' | 'download';

export interface PreparedPosterAsset {
  dataUrl: string;
  fileName: string;
  blob: Blob;
  file: File | null;
}

export interface PosterSaveResult {
  method: PosterSaveStrategy | 'cancelled';
  message: string | null;
  shouldHighlightPoster: boolean;
}

export interface PosterSaveUiCopy {
  primaryAction: PosterActionType;
  primaryLabel: string;
  secondaryAction: PosterActionType | null;
  secondaryLabel: string | null;
  hint: string | null;
}

export interface PosterShareOptions {
  uploadPoster?: (blob: Blob) => Promise<string>;
}

interface WeixinJSBridgeLike {
  invoke?: (
    api: string,
    params: Record<string, unknown>,
    callback?: (res: { err_msg?: string }) => void,
  ) => void;
}

declare global {
  interface Window {
    WeixinJSBridge?: WeixinJSBridgeLike;
  }
}

const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|\r\n\t]+/g;
const uploadedPosterUrlCache = new WeakMap<PreparedPosterAsset, string>();

export function sanitizePosterFileName(rawName: string): string {
  const cleaned = rawName
    .replace(ILLEGAL_FILENAME_CHARS, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  const base = cleaned || 'poster';
  return /\.png$/i.test(base) ? base : `${base}.png`;
}

function detectIsInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function detectPosterEnvironment(
  input?: Partial<PosterEnvironmentInput>,
): PosterEnvironment {
  const ua =
    input?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const platform =
    input?.platform ?? (typeof navigator !== 'undefined' ? navigator.platform : '');
  const maxTouchPoints =
    input?.maxTouchPoints ??
    (typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0);
  const isSecureContext =
    input?.isSecureContext ??
    (typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true);
  const isInIframe = input?.isInIframe ?? detectIsInIframe();

  const isIOS =
    /iphone|ipad|ipod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
  const isAndroid = /android/i.test(ua);
  const isWeChat = /micromessenger|wxwork/i.test(ua);
  const isInAppWebView =
    isWeChat ||
    /\bqq\/\d|weibo|dingtalk|alipayclient|bytedancewebview|aweme|lark|feishu|xhs/i.test(ua);
  const isMobile = isIOS || isAndroid || /mobile/i.test(ua);

  return {
    isIOS,
    isAndroid,
    isWeChat,
    isInAppWebView,
    isMobile,
    isSecureContext,
    isInIframe,
  };
}

export function resolvePosterSaveStrategy(params: {
  env: PosterEnvironment;
  canShareFile: boolean;
}): PosterSaveStrategy {
  const { env, canShareFile } = params;

  // Prefer the OS native Share Sheet on every platform that supports file sharing
  // (iOS Safari/PWA, iPadOS Safari, macOS Safari, Android Chrome/Edge, Windows Edge/Chrome).
  if (canShareFile) {
    return 'native-share';
  }

  // Inside WeChat (iOS & Android), invoke WeChat's native imagePreview viewer
  // so users can forward to chats/Moments or save to phone directly.
  if (env.isWeChat) {
    return 'wechat-preview';
  }

  // iOS and non-WeChat in-app WebViews cannot use <a download> to save to Photos.
  if (env.isIOS || env.isInAppWebView) {
    return 'long-press';
  }

  // Desktop browsers without Web Share and Android system browsers fall back to direct download.
  return 'download';
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid data URL');
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = /data:([^;]+)/i.exec(header);
  const mimeType = mimeMatch?.[1] || 'image/png';
  const isBase64 = /;base64$/i.test(header);

  if (!isBase64) {
    return new Blob([decodeURIComponent(body)], { type: mimeType });
  }

  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function preparePosterAsset(
  dataUrl: string,
  rawFileName: string,
): PreparedPosterAsset {
  const fileName = sanitizePosterFileName(rawFileName);
  const blob = dataUrlToBlob(dataUrl);
  let file: File | null = null;
  if (typeof File !== 'undefined') {
    try {
      file = new File([blob], fileName, { type: blob.type || 'image/png' });
    } catch {
      file = null;
    }
  }
  return { dataUrl, fileName, blob, file };
}

export function hasNativeShareApi(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

export function canNativeShareFile(file: File | null): boolean {
  if (!hasNativeShareApi()) return false;
  if (typeof navigator.canShare !== 'function') return Boolean(file);
  if (!file) return true;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export function getLongPressGuidanceMessage(
  env: PosterEnvironment,
  reason?: 'iframe-blocked' | 'insecure-http',
): string {
  if (env.isWeChat) {
    return '请长按上方海报，选择「发送给朋友」或「保存到手机」';
  }
  if (env.isIOS) {
    if (reason === 'iframe-blocked') {
      return '当前内嵌预览限制了苹果原生共享，请在新窗口打开，或长按上方海报选择「共享」';
    }
    if (reason === 'insecure-http' || !env.isSecureContext) {
      return 'HTTPS 环境下可直接调起苹果原生共享，当前请长按上方海报选择「共享」或「存储到“照片”」';
    }
    return '请长按上方海报，选择「共享」转发或「存储到“照片”」';
  }
  return '请长按上方海报转发或保存到相册';
}

export function getPosterSaveUiCopy(params: {
  env: PosterEnvironment;
  canShareFile: boolean;
}): PosterSaveUiCopy {
  const { env, canShareFile } = params;
  const strategy = resolvePosterSaveStrategy({ env, canShareFile });

  const primaryAction: PosterActionType =
    strategy === 'native-share' ||
    strategy === 'wechat-preview' ||
    strategy === 'long-press' ||
    hasNativeShareApi()
      ? 'share'
      : 'download';

  return {
    primaryAction,
    primaryLabel: '保存图片',
    secondaryAction: null,
    secondaryLabel: null,
    hint: null,
  };
}

function triggerBlobDownload(blob: Blob, fileName: string, fallbackDataUrl: string): void {
  const link = document.createElement('a');
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';

  let objectUrl: string | null = null;
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
  } else {
    link.href = fallbackDataUrl;
  }

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  if (objectUrl) {
    // Keep the Blob URL alive long enough for mobile download managers to finish reading it.
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl!);
    }, 60_000);
  }
}

function waitForWeixinJSBridge(timeoutMs = 1500): Promise<WeixinJSBridgeLike | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.WeixinJSBridge && typeof window.WeixinJSBridge.invoke === 'function') {
    return Promise.resolve(window.WeixinJSBridge);
  }
  if (typeof document === 'undefined') return Promise.resolve(null);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (bridge: WeixinJSBridgeLike | null) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('WeixinJSBridgeReady', onReady);
      window.clearTimeout(timer);
      resolve(bridge);
    };
    const onReady = () => {
      const bridge = window.WeixinJSBridge;
      finish(bridge && typeof bridge.invoke === 'function' ? bridge : null);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    document.addEventListener('WeixinJSBridgeReady', onReady, false);
  });
}

async function openWeChatImagePreview(
  asset: PreparedPosterAsset,
  uploadPoster?: (blob: Blob) => Promise<string>,
): Promise<boolean> {
  if (!uploadPoster) return false;

  const bridge = await waitForWeixinJSBridge();
  if (!bridge || typeof bridge.invoke !== 'function') {
    return false;
  }

  let imageUrl = uploadedPosterUrlCache.get(asset);
  if (!imageUrl) {
    imageUrl = await uploadPoster(asset.blob);
    uploadedPosterUrlCache.set(asset, imageUrl);
  }

  bridge.invoke('imagePreview', {
    current: imageUrl,
    urls: [imageUrl],
  });
  return true;
}

/**
 * Invokes native OS sharing/forwarding for the poster image:
 * 1. Web Share API (`navigator.share({ files })`) on iOS / iPadOS / macOS Safari / Android / Windows (HTTPS)
 *    — opens the real Apple / system native Share Sheet ("共享图像 · PNG 图像") with forwarding & "保存图像"
 * 2. WeChat native `WeixinJSBridge.invoke('imagePreview')` inside WeChat (HTTP & HTTPS)
 * 3. Direct Blob download on Desktop/Android browsers without Web Share, or long-press guidance on iOS HTTP/WebView
 *
 * IMPORTANT: Must be invoked synchronously inside a user click handler without any
 * preceding `await` or React state update, so iOS Safari / standalone PWA preserves
 * transient user activation for `navigator.share({ files })`.
 */
export async function sharePosterImage(
  asset: PreparedPosterAsset,
  env: PosterEnvironment = detectPosterEnvironment(),
  options: PosterShareOptions = {},
): Promise<PosterSaveResult> {
  let blockedByIframe = false;

  if (asset.file && hasNativeShareApi()) {
    try {
      // Pass ONLY `files` (no `title`, `text`, or `url`) so Apple's native Share Sheet
      // stays in pure "共享图像 · PNG 图像" mode with direct forwarding AND "保存图像" (Photos).
      await navigator.share({ files: [asset.file] });
      return {
        method: 'native-share',
        message: null,
        shouldHighlightPoster: false,
      };
    } catch (err) {
      const errorName = (err as Error)?.name;
      if (errorName === 'AbortError') {
        return {
          method: 'cancelled',
          message: null,
          shouldHighlightPoster: false,
        };
      }
      if (errorName === 'NotAllowedError' && env.isInIframe) {
        blockedByIframe = true;
      }
      // Fall through to WeChat preview, download, or long-press guidance
    }
  }

  if (env.isWeChat) {
    try {
      const opened = await openWeChatImagePreview(asset, options.uploadPoster);
      if (opened) {
        return {
          method: 'wechat-preview',
          message: null,
          shouldHighlightPoster: false,
        };
      }
    } catch {
      // Fall through to fallback below
    }
  }

  // On Android system browsers and Desktop without Web Share, fall back directly to PNG download.
  if (!env.isIOS && !env.isInAppWebView) {
    return downloadPosterImage(asset, env);
  }

  const reason = blockedByIframe
    ? 'iframe-blocked'
    : !env.isSecureContext
      ? 'insecure-http'
      : undefined;

  return {
    method: 'long-press',
    message: getLongPressGuidanceMessage(env, reason),
    shouldHighlightPoster: true,
  };
}

/**
 * Triggers a direct Blob download (`<a download>`), falling back to long-press guidance on error.
 */
export function downloadPosterImage(
  asset: PreparedPosterAsset,
  env: PosterEnvironment = detectPosterEnvironment(),
): PosterSaveResult {
  try {
    triggerBlobDownload(asset.blob, asset.fileName, asset.dataUrl);
    return {
      method: 'download',
      message: env.isAndroid ? '已保存到相册，请在系统相册查看' : '海报已保存',
      shouldHighlightPoster: false,
    };
  } catch {
    return {
      method: 'long-press',
      message: getLongPressGuidanceMessage(env),
      shouldHighlightPoster: true,
    };
  }
}

/**
 * Executes the unified primary action for the current device/browser.
 * IMPORTANT: Call synchronously inside a click handler so iOS Safari preserves
 * transient user activation for `navigator.share`.
 */
export async function savePosterImage(
  asset: PreparedPosterAsset,
  env: PosterEnvironment = detectPosterEnvironment(),
  options: PosterShareOptions = {},
): Promise<PosterSaveResult> {
  const canShare = canNativeShareFile(asset.file);
  const strategy = resolvePosterSaveStrategy({ env, canShareFile: canShare });

  if (strategy === 'native-share' || strategy === 'wechat-preview' || hasNativeShareApi()) {
    return sharePosterImage(asset, env, options);
  }

  if (strategy === 'download') {
    return downloadPosterImage(asset, env);
  }

  return {
    method: 'long-press',
    message: getLongPressGuidanceMessage(env, !env.isSecureContext ? 'insecure-http' : undefined),
    shouldHighlightPoster: true,
  };
}
