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

export type PosterSaveStrategy =
  | 'native-share'
  | 'wechat-preview'
  | 'share-sheet'
  | 'download'
  | 'long-press';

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
  shouldOpenShareSheet: boolean;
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

export interface CopyPosterImageResult {
  status: 'copied' | 'unsupported' | 'failed';
  message: string;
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

export function formatPosterFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb >= 10 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
}

export function buildPosterShareText(params: {
  kind: 'player' | 'comment';
  playerNickname: string;
  jerseyNumber?: string;
  averageScore?: number | null;
  commentContent?: string;
  shareUrl?: string;
}): string {
  const jersey = params.jerseyNumber ? ` #${params.jerseyNumber}` : '';
  const scorePart =
    typeof params.averageScore === 'number' && params.averageScore > 0
      ? ` · 园区评分 ${params.averageScore.toFixed(1)}`
      : '';
  const quote = params.commentContent?.trim();
  const base =
    params.kind === 'comment' && quote
      ? `【园区虎扑亮回复】${params.playerNickname}${jersey}${scorePart}\n「${quote}」`
      : `【园区虎扑评分海报】${params.playerNickname}${jersey}${scorePart}，快来一起打分热评！`;
  const url = params.shareUrl?.trim();
  return url ? `${base}\n${url}` : base;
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

  // Prefer native OS Share Sheet on every platform that supports file sharing
  // (iOS Safari/PWA, Android Chrome/Edge, macOS Safari, Windows Edge/Chrome).
  // The native sheet provides both direct forwarding (WeChat/AirDrop/Messages/etc.)
  // and saving to Photos / Files in one interaction.
  if (canShareFile) {
    return 'native-share';
  }

  // Inside WeChat (iOS & Android), invoke WeChat's native imagePreview viewer
  // so users can forward to chats/Moments or save to phone directly.
  if (env.isWeChat) {
    return 'wechat-preview';
  }

  // On Desktop browsers without Web Share, HTTP contexts, or non-WeChat WebViews,
  // open the in-app "共享图像" share & save sheet (copy image, save PNG, copy caption, full-size preview).
  return 'share-sheet';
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

export function canCopyPosterImage(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  );
}

export async function copyPosterImageToClipboard(
  asset: PreparedPosterAsset,
): Promise<CopyPosterImageResult> {
  if (!canCopyPosterImage()) {
    return {
      status: 'unsupported',
      message: '当前浏览器不支持直接拷贝图像，可点击保存图像或长按转发',
    };
  }
  try {
    const mimeType = asset.blob.type || 'image/png';
    const item = new ClipboardItem({ [mimeType]: asset.blob });
    await navigator.clipboard.write([item]);
    return {
      status: 'copied',
      message: '已拷贝海报图像，可直接粘贴转发给好友',
    };
  } catch {
    return {
      status: 'failed',
      message: '拷贝图像受限，可点击保存图像或长按上方海报转发',
    };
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
  // Always route the unified primary action through sharePosterImage so every platform
  // gets native OS share sheet first, WeChat imagePreview second, and the in-app
  // "共享图像" share & save sheet as graceful fallback.
  void params;
  return {
    primaryAction: 'share',
    primaryLabel: '转发 / 保存图片',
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
 * 1. Web Share API (`navigator.share({ files })`) on iOS/Android/macOS/Windows browsers (HTTPS)
 * 2. WeChat native `WeixinJSBridge.invoke('imagePreview')` inside WeChat (HTTP & HTTPS)
 * 3. In-app "共享图像" share & save fallback sheet (copy image / save PNG / copy caption / full-size long-press)
 *
 * IMPORTANT: Must be invoked directly inside a user click handler without any
 * preceding `await`, so iOS Safari / Android Chrome preserve transient user activation
 * for `navigator.share`.
 */
export async function sharePosterImage(
  asset: PreparedPosterAsset,
  env: PosterEnvironment = detectPosterEnvironment(),
  options: PosterShareOptions = {},
): Promise<PosterSaveResult> {
  const canShare = canNativeShareFile(asset.file);
  const shouldTryNativeShare =
    Boolean(asset.file) &&
    hasNativeShareApi() &&
    (canShare || env.isIOS || env.isAndroid);

  if (shouldTryNativeShare && asset.file) {
    try {
      // Pass ONLY `files` (no `title` or `text`) so iOS/macOS Share Sheet stays in
      // pure "共享图像 · PNG 图像" mode with direct forwarding AND "保存图像" (Photos).
      await navigator.share({ files: [asset.file] });
      return {
        method: 'native-share',
        message: null,
        shouldHighlightPoster: false,
        shouldOpenShareSheet: false,
      };
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        return {
          method: 'cancelled',
          message: null,
          shouldHighlightPoster: false,
          shouldOpenShareSheet: false,
        };
      }
      // Fall through to WeChat preview or in-app share sheet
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
          shouldOpenShareSheet: false,
        };
      }
    } catch {
      // Fall through to in-app share sheet below
    }
  }

  return {
    method: 'share-sheet',
    message: null,
    shouldHighlightPoster: false,
    shouldOpenShareSheet: true,
  };
}

/**
 * Triggers a direct Blob download (`<a download>`), falling back to long-press guidance on iOS/WebView or error.
 */
export function downloadPosterImage(
  asset: PreparedPosterAsset,
  env: PosterEnvironment = detectPosterEnvironment(),
): PosterSaveResult {
  if (env.isIOS || env.isInAppWebView) {
    return {
      method: 'long-press',
      message: getLongPressGuidanceMessage(env),
      shouldHighlightPoster: true,
      shouldOpenShareSheet: false,
    };
  }

  try {
    triggerBlobDownload(asset.blob, asset.fileName, asset.dataUrl);
    return {
      method: 'download',
      message: env.isAndroid ? '海报已保存到相册，请在系统相册查看' : '海报已保存到本地',
      shouldHighlightPoster: false,
      shouldOpenShareSheet: false,
    };
  } catch {
    return {
      method: 'long-press',
      message: getLongPressGuidanceMessage(env),
      shouldHighlightPoster: true,
      shouldOpenShareSheet: false,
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
  return sharePosterImage(asset, env, options);
}
