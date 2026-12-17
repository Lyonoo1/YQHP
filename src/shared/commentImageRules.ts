export const COMMENT_IMAGE_ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export type CommentImageAllowedMimeType = (typeof COMMENT_IMAGE_ALLOWED_MIME_TYPES)[number];

export const COMMENT_IMAGE_MAX_COUNT = 3;
export const COMMENT_IMAGE_MIN_BYTES = 64;
/** 静态评论图单张上限（前端默认压至 <=1440px，实测均值 ~150KB） */
export const COMMENT_IMAGE_STATIC_MAX_BYTES = 2 * 1024 * 1024;
/** GIF 动图/表情包单张上限（原文件直传保动效，防止打满单机公网出口带宽） */
export const COMMENT_IMAGE_GIF_MAX_BYTES = 3 * 1024 * 1024;
/** 评论图片接口允许的最大体积上限 */
export const COMMENT_IMAGE_MAX_BYTES = COMMENT_IMAGE_GIF_MAX_BYTES;
export const COMMENT_IMAGE_MIN_DIMENSION = 16;
export const COMMENT_IMAGE_MAX_DIMENSION = 4096;
export const COMMENT_IMAGE_CLIENT_MAX_EDGE = 1440;

/** 兼容历史 32 位随机 hex 与新版 64 位 SHA-256 内容寻址文件名 */
export const UPLOADED_COMMENT_IMAGE_FILENAME_RE = /^[a-f0-9]{32,64}\.(jpg|png|webp|gif)$/;

export function isValidCommentImageFilename(filename: string): boolean {
  return UPLOADED_COMMENT_IMAGE_FILENAME_RE.test(filename.trim().toLowerCase());
}

export function isGifCommentImage(
  target: string | { filename?: string; mimeType?: string } | null | undefined,
): boolean {
  if (!target) return false;
  if (typeof target === 'string') {
    return target.trim().toLowerCase().endsWith('.gif');
  }
  if (target.mimeType?.toLowerCase() === 'image/gif') return true;
  return Boolean(target.filename?.trim().toLowerCase().endsWith('.gif'));
}

export function buildCommentImageUrl(filename: string, basePath = ''): string {
  const clean = filename.trim().toLowerCase();
  if (!UPLOADED_COMMENT_IMAGE_FILENAME_RE.test(clean)) return '';
  const normalizedBase = basePath.replace(/\/$/, '');
  return `${normalizedBase}/api/comment-images/${encodeURIComponent(clean)}`;
}

export function formatCommentImageSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(bytes % (1024 * 1024) === 0 ? 0 : 1)}MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)}KB`;
  }
  return `${Math.round(bytes)}B`;
}
