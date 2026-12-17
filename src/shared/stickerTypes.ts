import type { CommentImageAllowedMimeType } from './commentImageRules';
import type { HighlightStorageStats } from './types';

export const USER_FAVORITE_STICKER_LIMIT = 100;
export const TRENDING_STICKER_WINDOW_DAYS = 30;
export const TRENDING_STICKER_DEFAULT_LIMIT = 40;

export interface FavoriteStickerRecord {
  filename: string;
  width: number;
  height: number;
  mimeType: CommentImageAllowedMimeType;
  bytes: number;
  createdAt: string;
}

export interface TrendingStickerRecord {
  filename: string;
  width: number;
  height: number;
  mimeType: CommentImageAllowedMimeType;
  bytes: number;
  usageCount: number;
  lastUsedAt: string;
  favoritedByMe: boolean;
}

export interface FavoriteStickersResponse {
  stickers: FavoriteStickerRecord[];
  limit: number;
}

export interface TrendingStickersResponse {
  stickers: TrendingStickerRecord[];
  windowDays: number;
}

export interface CommentImagesStorageBreakdown {
  totalBytes: number;
  totalFiles: number;
  referencedBytes: number;
  referencedFiles: number;
  gifFiles: number;
  favoriteStickerLinks: number;
  orphanBytes: number;
  orphanFiles: number;
}

export interface AvatarsStorageBreakdown {
  totalBytes: number;
  totalFiles: number;
  referencedBytes: number;
  referencedFiles: number;
  orphanBytes: number;
  orphanFiles: number;
}

export interface DatabaseStorageBreakdown {
  totalBytes: number;
  mainDbBytes: number;
  analyticsDbBytes: number;
  archivesBytes: number;
  archiveCount: number;
}

export interface SiteStorageOverview {
  totalUsedBytes: number;
  quotaBytes: number;
  usagePercent: number;
  reclaimableBytes: number;
  reclaimableCount: number;
  highlights: HighlightStorageStats;
  commentImages: CommentImagesStorageBreakdown;
  avatars: AvatarsStorageBreakdown;
  database: DatabaseStorageBreakdown;
  scannedAt: string;
}

export interface SiteStorageCleanupResult {
  removedHighlightTmp: number;
  removedHighlightPending: number;
  removedHighlightUntracked: number;
  removedOrphanCommentImages: number;
  removedOrphanAvatars: number;
  totalRemoved: number;
  freedBytes: number;
  overview: SiteStorageOverview;
}
