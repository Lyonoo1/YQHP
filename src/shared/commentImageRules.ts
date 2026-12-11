export const COMMENT_IMAGE_ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type CommentImageAllowedMimeType = (typeof COMMENT_IMAGE_ALLOWED_MIME_TYPES)[number];

export const COMMENT_IMAGE_MAX_COUNT = 3;
export const COMMENT_IMAGE_MIN_BYTES = 64;
export const COMMENT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const COMMENT_IMAGE_MIN_DIMENSION = 16;
export const COMMENT_IMAGE_MAX_DIMENSION = 4096;
export const COMMENT_IMAGE_CLIENT_MAX_EDGE = 1440;

export const UPLOADED_COMMENT_IMAGE_FILENAME_RE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;

export function isValidCommentImageFilename(filename: string): boolean {
  return UPLOADED_COMMENT_IMAGE_FILENAME_RE.test(filename.trim().toLowerCase());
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
