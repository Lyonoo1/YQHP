import type { HighlightMediaKind } from './types';

export const HIGHLIGHT_MAX_MEDIA_COUNT = 9;
export const HIGHLIGHT_MAX_VIDEO_COUNT = 1;
export const HIGHLIGHT_MEDIA_MIN_BYTES = 64;
export const HIGHLIGHT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const HIGHLIGHT_GIF_MAX_BYTES = 15 * 1024 * 1024;
export const HIGHLIGHT_VIDEO_MAX_BYTES = 50 * 1024 * 1024;
export const HIGHLIGHT_POSTER_MAX_BYTES = 1024 * 1024;
export const HIGHLIGHT_CHUNK_BYTES = 2 * 1024 * 1024;
export const HIGHLIGHT_TOTAL_DISK_QUOTA_BYTES = 20 * 1024 * 1024 * 1024;
export const HIGHLIGHT_MAX_CONCURRENT_UPLOADS_PER_USER = 3;
export const HIGHLIGHT_MEDIA_MIN_DIMENSION = 16;
export const HIGHLIGHT_MEDIA_MAX_DIMENSION = 4096;
export const HIGHLIGHT_IMAGE_CLIENT_MAX_EDGE = 2400;

export const HIGHLIGHT_TITLE_MAX_LEN = 60;
export const HIGHLIGHT_CONTENT_MAX_LEN = 1000;
export const HIGHLIGHT_COMMENT_MAX_LEN = 400;
export const HIGHLIGHT_MAX_LINKED_PLAYERS = 5;

export const HIGHLIGHT_MEDIA_FILENAME_RE = /^[a-f0-9]{32}\.(jpg|png|webp|gif|mp4|mov|webm)$/;
export const HIGHLIGHT_POST_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

export function isValidHighlightMediaFilename(filename: string): boolean {
  return HIGHLIGHT_MEDIA_FILENAME_RE.test(filename.trim().toLowerCase());
}

/**
 * 判断一条集锦是否应进入「小红书黑底视频流」：
 * - 新发帖严格视频/图片互斥；
 * - 历史存量混发帖若首项媒体为 video（或仅含视频）则归为视频贴，其余走白底图文贴。
 */
export function isVideoHighlightPost(post: {
  media?: ReadonlyArray<{ kind: HighlightMediaKind }>;
} | null | undefined): boolean {
  const media = post?.media ?? [];
  if (media.length === 0) return false;
  if (media[0]?.kind === 'video') return true;
  return media.every((m) => m.kind === 'video');
}

export function getHighlightMaxBytesForKind(kind: HighlightMediaKind): number {
  switch (kind) {
    case 'image':
      return HIGHLIGHT_IMAGE_MAX_BYTES;
    case 'gif':
      return HIGHLIGHT_GIF_MAX_BYTES;
    case 'video':
      return HIGHLIGHT_VIDEO_MAX_BYTES;
  }
}

export function buildHighlightMediaUrl(filename: string | null | undefined, basePath = ''): string {
  if (!filename) return '';
  const clean = filename.trim().toLowerCase();
  if (!HIGHLIGHT_MEDIA_FILENAME_RE.test(clean)) return '';
  const normalizedBase = basePath.replace(/\/$/, '');
  return `${normalizedBase}/api/highlights/media/${encodeURIComponent(clean)}`;
}

export function parseHighlightPostSearch(search: string): string | null {
  if (!search) return null;
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const raw = params.get('post')?.trim() ?? '';
    if (!raw || !HIGHLIGHT_POST_ID_RE.test(raw)) return null;
    return raw;
  } catch {
    return null;
  }
}

export function buildHighlightPostShareUrl(
  postId: string,
  origin: string,
  basePath = '',
): string {
  const cleanId = postId.trim();
  const normalizedOrigin = origin.replace(/\/$/, '');
  const normalizedBase = basePath.replace(/\/$/, '');
  const pathPart = normalizedBase ? `${normalizedBase}/` : '/';
  return `${normalizedOrigin}${pathPart}?post=${encodeURIComponent(cleanId)}`;
}

export interface HighlightShareTextInput {
  authorNickname: string;
  title?: string;
  content: string;
  likeCount?: number;
  commentCount?: number;
  media?: ReadonlyArray<{ kind: HighlightMediaKind }>;
}

export function buildHighlightPostShareText(
  post: HighlightShareTextInput,
  shareUrl: string,
): string {
  const cleanTitle = (post.title ?? '').trim();
  const cleanContent = (post.content ?? '').replace(/\s+/g, ' ').trim();
  const excerpt =
    cleanContent.length > 60 ? `${cleanContent.slice(0, 60)}…` : cleanContent;

  const media = post.media ?? [];
  const videoCount = media.filter((m) => m.kind === 'video').length;
  const gifCount = media.filter((m) => m.kind === 'gif').length;
  const imgCount = media.filter((m) => m.kind === 'image').length;
  const mediaParts: string[] = [];
  if (videoCount > 0) mediaParts.push(`${videoCount}个视频`);
  if (gifCount > 0) mediaParts.push(`${gifCount}张动图`);
  if (imgCount > 0) mediaParts.push(`${imgCount}张图`);
  const mediaSuffix = mediaParts.length > 0 ? `（含${mediaParts.join('、')}）` : '';

  const lines: string[] = ['🏀 园区虎扑 · 集锦锐评'];
  if (cleanTitle) {
    lines.push(`「${cleanTitle}」`);
  }
  if (excerpt) {
    lines.push(`${excerpt}${mediaSuffix}`);
  } else if (mediaSuffix) {
    lines.push(`${post.authorNickname || '球友'} 发了一条球场集锦${mediaSuffix}`);
  }

  const statParts: string[] = [`来自 ${post.authorNickname || '球友'}`];
  if ((post.likeCount ?? 0) > 0) statParts.push(`${post.likeCount} 亮了`);
  if ((post.commentCount ?? 0) > 0) statParts.push(`${post.commentCount} 锐评`);
  lines.push(statParts.join(' · '));
  lines.push(`👉 点击直达：${shareUrl}`);

  return lines.join('\n');
}

export interface HighlightHotScoreInput {
  likeCount: number;
  commentCount: number;
  shareCount: number;
  createdAtMs: number;
  nowMs?: number;
}

export function computeHighlightHotScore({
  likeCount,
  commentCount,
  shareCount,
  createdAtMs,
  nowMs = Date.now(),
}: HighlightHotScoreInput): number {
  const safeLikes = Math.max(0, Number.isFinite(likeCount) ? likeCount : 0);
  const safeComments = Math.max(0, Number.isFinite(commentCount) ? commentCount : 0);
  const safeShares = Math.max(0, Number.isFinite(shareCount) ? shareCount : 0);
  const ageHours = Math.max(0, (nowMs - createdAtMs) / 3_600_000);
  const numerator = safeLikes * 2 + safeComments * 3 + safeShares * 1.5 + 1;
  const denominator = Math.pow(ageHours + 2, 1.35);
  return numerator / denominator;
}

export function formatHighlightDuration(durationSec: number | null | undefined): string {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec < 0) {
    return '0:00';
  }
  const rounded = Math.max(0, Math.round(durationSec));
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatHighlightBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${Math.round(bytes)} B`;
}

export function formatUploadSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '';
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  }
  if (bytesPerSec >= 1024) {
    return `${Math.round(bytesPerSec / 1024)} KB/s`;
  }
  return `${Math.round(bytesPerSec)} B/s`;
}
