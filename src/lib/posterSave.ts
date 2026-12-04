export interface PosterEnvironmentInput {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  isSecureContext?: boolean;
}

export interface PosterEnvironment {
  isIOS: boolean;
  isAndroid: boolean;
  isWeChat: boolean;
  isInAppWebView: boolean;
  isMobile: boolean;
  isSecureContext: boolean;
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
  };
}

export function resolvePosterSaveStrategy(params: {
  env: PosterEnvironment;
  canShareFile: boolean;
}): PosterSaveStrategy {
  const { env, canShareFile } = params;

  // iOS / iPadOS: prefer native Share Sheet (supports forwarding to WeChat/AirDrop
  // AND "存储图像" -> Apple Photos). Inside WeChat WebView, fall back to WeChat's
  // native imagePreview bridge so users can forward/save directly.
  if (env.isIOS) {
    if (canShareFile) return 'native-share';
    if (env.isWeChat) return 'wechat-preview';
    return 'long-press';
  }

  // WeChat on Android / other platforms: invoke native WeChat image viewer for
  // direct forwarding to chats/Moments and saving to phone.
  if (env.isWeChat) {
    return 'wechat-preview';
  }

  // Other in-app WebViews (QQ, DingTalk, Douyin, Xiaohongshu, etc.) block <a download>.
  if (env.isInAppWebView) {
    return canShareFile ? 'native-share' : 'long-press';
  }

  // Android system browsers and Desktop: <a download> works reliably;
  // mobile browsers with Web Share also surface a dedicated "转发海报" action.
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
  if (typeof navigator.canShare !== 'function') return false;
  if (!file) return true;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export function getLongPressGuidanceMessage(env: PosterEnvironment): string {
  if (env.isWeChat) {
    return '请长按上方海报，选择「发送给朋友」或「保存到手机」';
  }
  if (env.isIOS) {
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

  if (strategy === 'native-share') {
    return {
      primaryAction: 'share',
      primaryLabel: '转发 / 保存海报',
      secondaryAction: null,
      secondaryLabel: null,
      hint: env.isIOS
        ? '点击调起系统转发给微信好友，也可点「存储图像」存照片'
        : '点击调起系统转发或保存海报',
    };
  }

  if (strategy === 'wechat-preview') {
    return {
      primaryAction: 'share',
      primaryLabel: '转发 / 保存海报',
      secondaryAction: null,
      secondaryLabel: null,
      hint: '点击调起微信大图，可直接转发给好友或保存到手机',
    };
  }

  if (strategy === 'long-press') {
    return {
      primaryAction: 'share',
      primaryLabel: '转发 / 保存海报',
      secondaryAction: null,
      secondaryLabel: null,
      hint: env.isIOS
        ? '请长按上方海报 → 选择「共享」转发或「存储到“照片”」'
        : '请长按上方海报转发或保存到相册',
    };
  }

  if (env.isAndroid) {
    if (canShareFile) {
      return {
        primaryAction: 'share',
        primaryLabel: '转发海报',
        secondaryAction: 'download',
        secondaryLabel: '保存相册',
        hint: '点击「转发海报」调起系统分享给好友，或一键保存到相册',
      };
    }
    return {
      primaryAction: 'download',
      primaryLabel: '保存到相册',
      secondaryAction: null,
      secondaryLabel: null,
      hint: '点击一键保存到手机相册，也可长按海报保存',
    };
  }

  if (canShareFile) {
    return {
      primaryAction: 'download',
      primaryLabel: '保存图片',
      secondaryAction: 'share',
      secondaryLabel: '转发',
      hint: null,
    };
  }

  return {
    primaryAction: 'download',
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
 * Invokes native sharing/forwarding for the poster image:
 * - Web Share API (`navigator.share({ files })`) on iOS/Android/macOS Safari (HTTPS)
 * - WeChat native `WeixinJSBridge.invoke('imagePreview')` inside WeChat (HTTP & HTTPS)
 * - Graceful long-press fallback otherwise
 *
 * IMPORTANT: Must be invoked directly inside a user click handler without any
 * preceding `await`, so iOS Safari preserves transient user activation for `navigator.share`.
 */
export async function sharePosterImage(
  asset: PreparedPosterAsset,
  env: PosterEnvironment = detectPosterEnvironment(),
  options: PosterShareOptions = {},
): Promise<PosterSaveResult> {
  const canShare = canNativeShareFile(asset.file);

  if (canShare && asset.file) {
    try {
      // Pass ONLY `files` (no `title` or `text`) so iOS Share Sheet keeps both
      // direct image forwarding (WeChat/QQ/AirDrop) and "存储图像" (Apple Photos).
      await navigator.share({ files: [asset.file] });
      return {
        method: 'native-share',
        message: null,
        shouldHighlightPoster: false,
      };
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return {
          method: 'cancelled',
          message: null,
          shouldHighlightPoster: false,
        };
      }
      // Fall through to WeChat preview or long-press guidance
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
      // Fall through to long-press guidance
    }
  }

  return {
    method: 'long-press',
    message: getLongPressGuidanceMessage(env),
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
 * Executes the default primary action for the current device/browser.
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

  if (strategy === 'native-share' || strategy === 'wechat-preview') {
    return sharePosterImage(asset, env, options);
  }

  if (strategy === 'download') {
    return downloadPosterImage(asset, env);
  }

  return {
    method: 'long-press',
    message: getLongPressGuidanceMessage(env),
    shouldHighlightPoster: true,
  };
}
