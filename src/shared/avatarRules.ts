export const AVATAR_MIN_BYTES = 100;
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024; // 2 MB strict server & stored safe limit
export const AVATAR_CLIENT_MAX_INPUT_BYTES = 5 * 1024 * 1024; // 5 MB max raw file selectable by user (auto-compressed to <= 2 MB)
export const AVATAR_MIN_DIMENSION = 32;
export const AVATAR_MAX_DIMENSION = 2048; // Server-side max dimension (decompression bomb guard)
export const AVATAR_CLIENT_MAX_SOURCE_DIMENSION = 8000; // Client allows phone photos up to 5MB and downscales to <= 512px
export const AVATAR_OUTPUT_SIZE = 512;

export const AVATAR_ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type AvatarAllowedMimeType = (typeof AVATAR_ALLOWED_MIME_TYPES)[number];

export const UPLOADED_AVATAR_PREFIX = 'upload:';
export const UPLOADED_AVATAR_FILENAME_RE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;
export const UPLOADED_AVATAR_PRESET_RE = /^upload:[a-f0-9]{32}\.(jpg|png|webp)$/;

export function isUploadedAvatarPreset(preset?: string | null): boolean {
  if (!preset || typeof preset !== 'string') return false;
  return UPLOADED_AVATAR_PRESET_RE.test(preset.trim().toLowerCase());
}

export function normalizeUploadedAvatarPreset(preset?: string | null): string | undefined {
  if (!preset || typeof preset !== 'string') return undefined;
  const normalized = preset.trim().toLowerCase();
  return UPLOADED_AVATAR_PRESET_RE.test(normalized) ? normalized : undefined;
}

export function extractUploadedAvatarFilename(preset?: string | null): string | null {
  const normalized = normalizeUploadedAvatarPreset(preset);
  if (!normalized) return null;
  const filename = normalized.slice(UPLOADED_AVATAR_PREFIX.length);
  return UPLOADED_AVATAR_FILENAME_RE.test(filename) ? filename : null;
}

export function buildUploadedAvatarPreset(filename: string): string {
  const clean = filename.trim().toLowerCase();
  if (!UPLOADED_AVATAR_FILENAME_RE.test(clean)) {
    throw new Error('无效的头像文件名');
  }
  return `${UPLOADED_AVATAR_PREFIX}${clean}`;
}

export function formatAvatarFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function isAllowedAvatarMimeType(mime: string): mime is AvatarAllowedMimeType {
  const clean = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  return (AVATAR_ALLOWED_MIME_TYPES as readonly string[]).includes(clean);
}

export function validateAvatarFileMeta(
  meta: {
    size: number;
    type: string;
    name?: string;
  },
  maxBytes: number = AVATAR_MAX_BYTES,
): { valid: true } | { valid: false; error: string } {
  const cleanMime = (meta.type ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!isAllowedAvatarMimeType(cleanMime)) {
    return {
      valid: false,
      error: '仅支持 JPG、PNG、WebP 格式图片（不支持 GIF / SVG 等格式）',
    };
  }
  if (!Number.isFinite(meta.size) || meta.size < AVATAR_MIN_BYTES) {
    return {
      valid: false,
      error: '图片文件过小或已损坏，请重新选择有效图片',
    };
  }
  if (meta.size > maxBytes) {
    return {
      valid: false,
      error: `图片大小不能超过 ${formatAvatarFileSize(maxBytes)}（当前 ${formatAvatarFileSize(meta.size)}），请更换较小图片`,
    };
  }
  return { valid: true };
}

export function validateAvatarDimensions(
  width: number,
  height: number,
  maxDimension: number = AVATAR_MAX_DIMENSION,
): { valid: true } | { valid: false; error: string } {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return { valid: false, error: '无法读取图片尺寸，请换一张有效图片' };
  }
  if (width < AVATAR_MIN_DIMENSION || height < AVATAR_MIN_DIMENSION) {
    return {
      valid: false,
      error: `图片分辨率过低（至少需 ${AVATAR_MIN_DIMENSION}×${AVATAR_MIN_DIMENSION} 像素）`,
    };
  }
  if (width > maxDimension || height > maxDimension) {
    return {
      valid: false,
      error: `图片分辨率超出安全范围（宽高不可超过 ${maxDimension}×${maxDimension} 像素）`,
    };
  }
  return { valid: true };
}

export interface AvatarCompressionStep {
  size: number;
  mimeType: AvatarAllowedMimeType;
  quality?: number;
}

/**
 * Generates an ordered compression ladder from highest fidelity to smallest footprint
 * so images up to 5 MB reliably compress under the 2 MB server safety limit.
 */
export function buildAvatarCompressionSteps(
  cropSize: number,
  sourceMimeType: string,
  sourceBytes: number,
): AvatarCompressionStep[] {
  const cleanCrop = Math.max(AVATAR_MIN_DIMENSION, Math.floor(cropSize));
  const candidateSizes = [AVATAR_OUTPUT_SIZE, 384, 256, 192]
    .map((s) => Math.min(cleanCrop, s))
    .filter((s, idx, arr) => s >= AVATAR_MIN_DIMENSION && arr.indexOf(s) === idx);

  const steps: AvatarCompressionStep[] = [];
  const isSmallPng =
    sourceMimeType.split(';')[0]?.trim().toLowerCase() === 'image/png' &&
    sourceBytes <= AVATAR_MAX_BYTES;

  for (let i = 0; i < candidateSizes.length; i += 1) {
    const size = candidateSizes[i];
    if (i === 0 && isSmallPng) {
      steps.push({ size, mimeType: 'image/png' });
    }
    const webpQualities = i === 0 ? [0.88, 0.76, 0.62] : [0.76, 0.58];
    for (const q of webpQualities) {
      steps.push({ size, mimeType: 'image/webp', quality: q });
    }
    const jpegQualities = i === 0 ? [0.88, 0.75, 0.6] : [0.75, 0.55, 0.4];
    for (const q of jpegQualities) {
      steps.push({ size, mimeType: 'image/jpeg', quality: q });
    }
  }
  return steps;
}
