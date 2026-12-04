export interface PosterEnvironmentInput {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
}

export interface PosterEnvironment {
  isIOS: boolean;
  isAndroid: boolean;
  isWeChat: boolean;
  isInAppWebView: boolean;
  isMobile: boolean;
}

export type PosterSaveStrategy = 'ios-share' | 'download' | 'long-press';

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
  buttonLabel: string;
  hint: string | null;
}

const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|\r\n\t]+/g;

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
  };
}

export function resolvePosterSaveStrategy(params: {
  env: PosterEnvironment;
  canShareFile: boolean;
}): PosterSaveStrategy {
  const { env, canShareFile } = params;

  // iOS / iPadOS: <a download> saves into the Files app instead of Photos.
  // Calling Web Share API with { files: [file] } synchronously opens the iOS
  // Share Sheet with "存储图像" (Save Image -> Apple Photos) at the top.
  if (env.isIOS) {
    return canShareFile ? 'ios-share' : 'long-press';
  }

  // In-app WebViews (WeChat, QQ, DingTalk, Douyin, etc.) block or ignore <a download>
  // for data:/blob: URLs; long-pressing the rendered <img> saves directly to Photos.
  if (env.isInAppWebView) {
    return 'long-press';
  }

  // Android system browsers (Chrome, Edge, Samsung, Mi, Huawei, etc.) and Desktop:
  // Blob URL <a download> saves in one tap—on Android it lands in /Download and
  // MediaStore indexes it straight into the system Gallery / Photos app.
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
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  );
}

export function canNativeShareFile(file: File | null): boolean {
  if (!hasNativeShareApi()) return false;
  if (!file) return true;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export function getLongPressGuidanceMessage(env: PosterEnvironment): string {
  if (env.isWeChat) {
    return '请长按上方海报，选择「保存到手机」';
  }
  if (env.isIOS) {
    return '请长按上方海报，选择「存储到“照片”」';
  }
  return '请长按上方海报保存到相册';
}

export function getPosterSaveUiCopy(params: {
  env: PosterEnvironment;
  canShareFile: boolean;
}): PosterSaveUiCopy {
  const { env, canShareFile } = params;
  const strategy = resolvePosterSaveStrategy({ env, canShareFile });

  if (strategy === 'ios-share') {
    return {
      buttonLabel: '保存到照片',
      hint: '点击后选择「存储图像」即可存入照片，也可直接长按海报保存',
    };
  }

  if (strategy === 'long-press') {
    return {
      buttonLabel: env.isWeChat ? '长按海报保存到相册' : '保存到照片',
      hint: env.isWeChat
        ? '微信内请直接长按上方海报 → 选择「保存到手机」'
        : env.isIOS
          ? '请直接长按上方海报 → 选择「存储到“照片”」'
          : '当前浏览器限制自动保存，请长按上方海报保存到相册',
    };
  }

  if (env.isAndroid) {
    return {
      buttonLabel: '保存到相册',
      hint: '点击一键保存到手机相册，也可长按海报保存',
    };
  }

  return {
    buttonLabel: '保存图片',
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

/**
 * Executes the optimal cross-device poster save flow.
 * IMPORTANT: Must be invoked directly inside a user click handler without any
 * preceding `await`, so iOS Safari preserves transient user activation for `navigator.share`.
 */
export async function savePosterImage(
  asset: PreparedPosterAsset,
  env: PosterEnvironment = detectPosterEnvironment(),
): Promise<PosterSaveResult> {
  const canShare = canNativeShareFile(asset.file);
  const strategy = resolvePosterSaveStrategy({ env, canShareFile: canShare });

  if (strategy === 'ios-share' && asset.file) {
    try {
      // Pass ONLY `files` (no `title` or `text`) so iOS Share Sheet keeps
      // "存储图像" (Save Image -> Apple Photos) at the top of the action list.
      await navigator.share({ files: [asset.file] });
      return {
        method: 'ios-share',
        message: '已保存到照片',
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
      return {
        method: 'long-press',
        message: getLongPressGuidanceMessage(env),
        shouldHighlightPoster: true,
      };
    }
  }

  if (strategy === 'download') {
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

  return {
    method: 'long-press',
    message: getLongPressGuidanceMessage(env),
    shouldHighlightPoster: true,
  };
}
