import fs from 'node:fs';
import path from 'node:path';
import {
  extractUploadedAvatarFilename,
  UPLOADED_AVATAR_FILENAME_RE,
} from '../src/shared/avatarRules';
import {
  isGifCommentImage,
  UPLOADED_COMMENT_IMAGE_FILENAME_RE,
} from '../src/shared/commentImageRules';
import { HIGHLIGHT_TOTAL_DISK_QUOTA_BYTES } from '../src/shared/highlightsRules';
import type {
  AvatarsStorageBreakdown,
  CommentImagesStorageBreakdown,
  DatabaseStorageBreakdown,
  SiteStorageCleanupResult,
  SiteStorageOverview,
} from '../src/shared/stickerTypes';
import { toPlainRows, type SqliteDb } from './db/sqlite';
import type { HighlightsMediaStore } from './highlightsMediaStore';
import { collectReferencedCommentImageFilenames } from './stickerStore';

const DEFAULT_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
const FORCE_CLEANUP_INFLIGHT_GUARD_MS = 5 * 60 * 1000;

function safeFileSize(filePath: string): number {
  try {
    const st = fs.statSync(filePath);
    return st.isFile() ? st.size : 0;
  } catch {
    return 0;
  }
}

export class SiteStorageService {
  private readonly db: SqliteDb;
  private readonly dataDir: string;
  private readonly highlightsMediaStore: HighlightsMediaStore;
  private readonly quotaBytes: number;

  constructor(
    db: SqliteDb,
    dataDir: string,
    highlightsMediaStore: HighlightsMediaStore,
    options?: { quotaBytes?: number },
  ) {
    this.db = db;
    this.dataDir = path.resolve(dataDir);
    this.highlightsMediaStore = highlightsMediaStore;
    this.quotaBytes = options?.quotaBytes ?? HIGHLIGHT_TOTAL_DISK_QUOTA_BYTES;
  }

  private collectReferencedAvatars(): Set<string> {
    const referenced = new Set<string>();
    const rows = toPlainRows<{ avatar_preset: string | null }>(
      this.db.prepare('SELECT avatar_preset FROM users WHERE avatar_preset IS NOT NULL').all(),
    );
    for (const row of rows) {
      const fn = extractUploadedAvatarFilename(row.avatar_preset);
      if (fn) referenced.add(fn.toLowerCase());
    }
    return referenced;
  }

  private scanCommentImages(nowMs: number, orphanGraceMs: number): {
    breakdown: CommentImagesStorageBreakdown;
    orphanPaths: Array<{ path: string; size: number }>;
  } {
    const dir = path.join(this.dataDir, 'comment-images');
    const { referenced, favoriteLinkCount } = collectReferencedCommentImageFilenames(this.db);
    let totalBytes = 0;
    let totalFiles = 0;
    let referencedBytes = 0;
    let referencedFiles = 0;
    let gifFiles = 0;
    let orphanBytes = 0;
    let orphanFiles = 0;
    const orphanPaths: Array<{ path: string; size: number }> = [];

    if (fs.existsSync(dir)) {
      try {
        for (const name of fs.readdirSync(dir)) {
          const lower = name.toLowerCase();
          if (!UPLOADED_COMMENT_IMAGE_FILENAME_RE.test(lower)) continue;
          const full = path.join(dir, name);
          try {
            const st = fs.statSync(full);
            if (!st.isFile()) continue;
            totalBytes += st.size;
            totalFiles += 1;
            if (isGifCommentImage(lower)) gifFiles += 1;

            if (referenced.has(lower)) {
              referencedBytes += st.size;
              referencedFiles += 1;
            } else if (nowMs - st.mtimeMs >= orphanGraceMs) {
              orphanBytes += st.size;
              orphanFiles += 1;
              orphanPaths.push({ path: full, size: st.size });
            } else {
              // 刚上传尚未发出的图片暂归入在用统计，避免误判
              referencedBytes += st.size;
              referencedFiles += 1;
            }
          } catch {
            // ignore vanished file
          }
        }
      } catch {
        // ignore scan error
      }
    }

    return {
      breakdown: {
        totalBytes,
        totalFiles,
        referencedBytes,
        referencedFiles,
        gifFiles,
        favoriteStickerLinks: favoriteLinkCount,
        orphanBytes,
        orphanFiles,
      },
      orphanPaths,
    };
  }

  private scanAvatars(nowMs: number, orphanGraceMs: number): {
    breakdown: AvatarsStorageBreakdown;
    orphanPaths: Array<{ path: string; size: number }>;
  } {
    const dir = path.join(this.dataDir, 'avatars');
    const referenced = this.collectReferencedAvatars();
    let totalBytes = 0;
    let totalFiles = 0;
    let referencedBytes = 0;
    let referencedFiles = 0;
    let orphanBytes = 0;
    let orphanFiles = 0;
    const orphanPaths: Array<{ path: string; size: number }> = [];

    if (fs.existsSync(dir)) {
      try {
        for (const name of fs.readdirSync(dir)) {
          const lower = name.toLowerCase();
          if (!UPLOADED_AVATAR_FILENAME_RE.test(lower)) continue;
          const full = path.join(dir, name);
          try {
            const st = fs.statSync(full);
            if (!st.isFile()) continue;
            totalBytes += st.size;
            totalFiles += 1;
            if (referenced.has(lower)) {
              referencedBytes += st.size;
              referencedFiles += 1;
            } else if (nowMs - st.mtimeMs >= orphanGraceMs) {
              orphanBytes += st.size;
              orphanFiles += 1;
              orphanPaths.push({ path: full, size: st.size });
            } else {
              referencedBytes += st.size;
              referencedFiles += 1;
            }
          } catch {
            // ignore vanished file
          }
        }
      } catch {
        // ignore scan error
      }
    }

    return {
      breakdown: {
        totalBytes,
        totalFiles,
        referencedBytes,
        referencedFiles,
        orphanBytes,
        orphanFiles,
      },
      orphanPaths,
    };
  }

  private scanDatabaseAndArchives(): DatabaseStorageBreakdown {
    const mainDbBytes =
      safeFileSize(path.join(this.dataDir, 'yqhp.db')) +
      safeFileSize(path.join(this.dataDir, 'yqhp.db-wal')) +
      safeFileSize(path.join(this.dataDir, 'yqhp.db-shm'));

    const analyticsDbBytes =
      safeFileSize(path.join(this.dataDir, 'analytics', 'analytics.db')) +
      safeFileSize(path.join(this.dataDir, 'analytics', 'analytics.db-wal')) +
      safeFileSize(path.join(this.dataDir, 'analytics', 'analytics.db-shm'));

    let archivesBytes = 0;
    let archiveCount = 0;
    const archivesDir = path.join(this.dataDir, 'archives');
    if (fs.existsSync(archivesDir)) {
      try {
        for (const name of fs.readdirSync(archivesDir)) {
          if (!name.endsWith('.json')) continue;
          const sz = safeFileSize(path.join(archivesDir, name));
          if (sz > 0) {
            archivesBytes += sz;
            archiveCount += 1;
          }
        }
      } catch {
        // ignore
      }
    }

    return {
      totalBytes: mainDbBytes + analyticsDbBytes + archivesBytes,
      mainDbBytes,
      analyticsDbBytes,
      archivesBytes,
      archiveCount,
    };
  }

  public getOverview(options?: { nowMs?: number; orphanGraceMs?: number }): SiteStorageOverview {
    const nowMs = options?.nowMs ?? Date.now();
    const orphanGraceMs = options?.orphanGraceMs ?? DEFAULT_ORPHAN_GRACE_MS;

    const highlights = this.highlightsMediaStore.getStorageStats();
    const commentImages = this.scanCommentImages(nowMs, orphanGraceMs).breakdown;
    const avatars = this.scanAvatars(nowMs, orphanGraceMs).breakdown;
    const database = this.scanDatabaseAndArchives();

    const totalUsedBytes =
      highlights.usedBytes + commentImages.totalBytes + avatars.totalBytes + database.totalBytes;
    const usagePercent =
      this.quotaBytes > 0
        ? Math.min(100, Math.round((totalUsedBytes / this.quotaBytes) * 1000) / 10)
        : 0;

    const reclaimableBytes =
      highlights.pendingBytes +
      highlights.tmpBytes +
      commentImages.orphanBytes +
      avatars.orphanBytes;
    const reclaimableCount =
      highlights.pendingMediaCount +
      highlights.tmpFileCount +
      highlights.untrackedMediaFileCount +
      commentImages.orphanFiles +
      avatars.orphanFiles;

    return {
      totalUsedBytes,
      quotaBytes: this.quotaBytes,
      usagePercent,
      reclaimableBytes,
      reclaimableCount,
      highlights,
      commentImages,
      avatars,
      database,
      scannedAt: new Date(nowMs).toISOString(),
    };
  }

  public cleanupAllOrphans(options?: {
    forceAll?: boolean;
    nowMs?: number;
    orphanGraceMs?: number;
  }): SiteStorageCleanupResult {
    const nowMs = options?.nowMs ?? Date.now();
    const forceAll = options?.forceAll !== false;
    const graceMs =
      options?.orphanGraceMs ?? (forceAll ? FORCE_CLEANUP_INFLIGHT_GUARD_MS : DEFAULT_ORPHAN_GRACE_MS);

    const hlRes = this.highlightsMediaStore.cleanupStorageNow({
      forceAllPending: forceAll,
      nowMs,
    });

    const commentScan = this.scanCommentImages(nowMs, graceMs);
    let removedOrphanCommentImages = 0;
    let freedCommentBytes = 0;
    for (const item of commentScan.orphanPaths) {
      try {
        fs.unlinkSync(item.path);
        removedOrphanCommentImages += 1;
        freedCommentBytes += item.size;
      } catch {
        // ignore
      }
    }

    const avatarScan = this.scanAvatars(nowMs, graceMs);
    let removedOrphanAvatars = 0;
    let freedAvatarBytes = 0;
    for (const item of avatarScan.orphanPaths) {
      try {
        fs.unlinkSync(item.path);
        removedOrphanAvatars += 1;
        freedAvatarBytes += item.size;
      } catch {
        // ignore
      }
    }

    const overview = this.getOverview({ nowMs, orphanGraceMs: graceMs });
    const totalRemoved =
      hlRes.removedTmp +
      hlRes.removedPending +
      hlRes.removedUntracked +
      removedOrphanCommentImages +
      removedOrphanAvatars;
    const freedBytes = hlRes.freedBytes + freedCommentBytes + freedAvatarBytes;

    return {
      removedHighlightTmp: hlRes.removedTmp,
      removedHighlightPending: hlRes.removedPending,
      removedHighlightUntracked: hlRes.removedUntracked,
      removedOrphanCommentImages,
      removedOrphanAvatars,
      totalRemoved,
      freedBytes,
      overview,
    };
  }
}
