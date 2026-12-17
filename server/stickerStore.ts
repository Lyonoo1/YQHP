import {
  isValidCommentImageFilename,
  type CommentImageAllowedMimeType,
} from '../src/shared/commentImageRules';
import {
  TRENDING_STICKER_DEFAULT_LIMIT,
  TRENDING_STICKER_WINDOW_DAYS,
  USER_FAVORITE_STICKER_LIMIT,
  type FavoriteStickerRecord,
  type TrendingStickerRecord,
} from '../src/shared/stickerTypes';
import type { CommentImageRecord } from '../src/shared/types';
import type { CommentImageFileStore } from './commentImageStore';
import { toPlainRow, toPlainRows, withImmediateTransaction, type SqliteDb } from './db/sqlite';

interface FavoriteDbRow {
  user_id: string;
  filename: string;
  width: number;
  height: number;
  mime_type: string;
  bytes: number;
  created_at: string;
}

interface TrendingAggRow {
  filename: string;
  width: number;
  height: number;
  mime_type: string;
  bytes: number;
  usage_count: number;
  last_used_at: string;
}

function normalizeMimeType(raw: string | undefined, filename: string): CommentImageAllowedMimeType {
  if (raw === 'image/gif' || raw === 'image/png' || raw === 'image/webp' || raw === 'image/jpeg') {
    return raw;
  }
  const lower = filename.toLowerCase();
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function extractFilenamesFromImagesJson(raw: string | null | undefined, out: Set<string>): void {
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (item && typeof item.filename === 'string') {
        const clean = item.filename.trim().toLowerCase();
        if (clean) out.add(clean);
      }
    }
  } catch {
    // ignore corrupted json
  }
}

/**
 * 扫描全库 5 张引用表，收集所有仍在使用的评论图/表情包文件名集合。
 * 供超管全站存储统计、孤儿清理与 SHA-256 安全删图共用。
 */
export function collectReferencedCommentImageFilenames(db: SqliteDb): {
  referenced: Set<string>;
  favoriteLinkCount: number;
} {
  const referenced = new Set<string>();
  const jsonTables = ['comments', 'replies', 'highlight_comments', 'highlight_replies'] as const;
  for (const table of jsonTables) {
    const rows = toPlainRows<{ images_json: string | null }>(
      db.prepare(`SELECT images_json FROM ${table} WHERE images_json IS NOT NULL`).all(),
    );
    for (const row of rows) {
      extractFilenamesFromImagesJson(row.images_json, referenced);
    }
  }

  const favRows = toPlainRows<{ filename: string }>(
    db.prepare('SELECT filename FROM user_favorite_stickers').all(),
  );
  for (const row of favRows) {
    const clean = row.filename.trim().toLowerCase();
    if (clean) referenced.add(clean);
  }

  return { referenced, favoriteLinkCount: favRows.length };
}

/**
 * 检查单个评论图/表情包文件是否仍被 5 张业务表中的任意一条记录引用。
 * 用于 SHA-256 去重后的引用计数安全物理删除。
 */
export function isCommentImageReferenced(db: SqliteDb, filename: string): boolean {
  const clean = filename.trim().toLowerCase();
  if (!clean) return false;

  const favHit = db
    .prepare('SELECT 1 FROM user_favorite_stickers WHERE filename = ? LIMIT 1')
    .get(clean);
  if (favHit) return true;

  const likePattern = `%${clean}%`;
  const jsonTables = ['comments', 'replies', 'highlight_comments', 'highlight_replies'] as const;
  for (const table of jsonTables) {
    const rows = toPlainRows<{ images_json: string | null }>(
      db
        .prepare(`SELECT images_json FROM ${table} WHERE images_json LIKE ?`)
        .all(likePattern),
    );
    for (const row of rows) {
      const set = new Set<string>();
      extractFilenamesFromImagesJson(row.images_json, set);
      if (set.has(clean)) return true;
    }
  }
  return false;
}

/**
 * 在评论/回复落库事务内记录表情图/配图使用流水（供近 30 天热榜聚合）。
 */
export function recordCommentImagesUsageInTx(
  db: SqliteDb,
  userId: string,
  images: ReadonlyArray<CommentImageRecord> | undefined,
  usedAtIso = new Date().toISOString(),
): void {
  if (!userId || !images || images.length === 0) return;
  const stmt = db.prepare(
    `INSERT INTO sticker_usage_events (user_id, filename, width, height, mime_type, bytes, used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const img of images) {
    const clean = (img?.filename ?? '').trim().toLowerCase();
    if (!isValidCommentImageFilename(clean)) continue;
    stmt.run(
      userId,
      clean,
      Number.isFinite(img.width) ? Math.max(0, Math.round(img.width)) : 0,
      Number.isFinite(img.height) ? Math.max(0, Math.round(img.height)) : 0,
      normalizeMimeType(img.mimeType, clean),
      typeof img.bytes === 'number' && Number.isFinite(img.bytes) ? Math.max(0, Math.round(img.bytes)) : 0,
      usedAtIso,
    );
  }
}

export class StickerStore {
  private readonly db: SqliteDb;
  private readonly commentImages: CommentImageFileStore;

  constructor(db: SqliteDb, commentImages: CommentImageFileStore) {
    this.db = db;
    this.commentImages = commentImages;
  }

  public listFavorites(userId: string): FavoriteStickerRecord[] {
    const rows = toPlainRows<FavoriteDbRow>(
      this.db
        .prepare(
          `SELECT user_id, filename, width, height, mime_type, bytes, created_at
           FROM user_favorite_stickers
           WHERE user_id = ?
           ORDER BY created_at DESC`,
        )
        .all(userId),
    );

    const out: FavoriteStickerRecord[] = [];
    for (const row of rows) {
      const clean = row.filename.trim().toLowerCase();
      if (!this.commentImages.exists(clean)) continue;
      out.push({
        filename: clean,
        width: Number(row.width ?? 0),
        height: Number(row.height ?? 0),
        mimeType: normalizeMimeType(row.mime_type, clean),
        bytes: Number(row.bytes ?? 0),
        createdAt: row.created_at,
      });
    }
    return out;
  }

  public addFavorite(
    userId: string,
    input: {
      filename?: string;
      width?: number;
      height?: number;
      mimeType?: string;
      bytes?: number;
    },
  ):
    | { ok: true; sticker: FavoriteStickerRecord; alreadyExisted: boolean }
    | { ok: false; status: number; error: string } {
    const clean = typeof input.filename === 'string' ? input.filename.trim().toLowerCase() : '';
    if (!isValidCommentImageFilename(clean)) {
      return { ok: false, status: 400, error: '无效的表情文件名' };
    }
    if (!this.commentImages.exists(clean)) {
      return { ok: false, status: 404, error: '该图片文件不存在或已被清理，无法收藏' };
    }

    const existing = toPlainRow<FavoriteDbRow>(
      this.db
        .prepare(
          'SELECT user_id, filename, width, height, mime_type, bytes, created_at FROM user_favorite_stickers WHERE user_id = ? AND filename = ?',
        )
        .get(userId, clean),
    );
    if (existing) {
      return {
        ok: true,
        alreadyExisted: true,
        sticker: {
          filename: clean,
          width: Number(existing.width ?? 0),
          height: Number(existing.height ?? 0),
          mimeType: normalizeMimeType(existing.mime_type, clean),
          bytes: Number(existing.bytes ?? 0),
          createdAt: existing.created_at,
        },
      };
    }

    const cntRow = toPlainRow<{ cnt: number }>(
      this.db
        .prepare('SELECT COUNT(*) AS cnt FROM user_favorite_stickers WHERE user_id = ?')
        .get(userId),
    );
    if (Number(cntRow?.cnt ?? 0) >= USER_FAVORITE_STICKER_LIMIT) {
      return {
        ok: false,
        status: 400,
        error: `收藏表情已达上限（最多 ${USER_FAVORITE_STICKER_LIMIT} 张），请先长按删除旧表情`,
      };
    }

    const inspected = this.commentImages.inspectExisting(clean);
    const width =
      Number.isFinite(input.width) && (input.width ?? 0) > 0
        ? Math.round(input.width!)
        : (inspected?.width ?? 0);
    const height =
      Number.isFinite(input.height) && (input.height ?? 0) > 0
        ? Math.round(input.height!)
        : (inspected?.height ?? 0);
    const mimeType = normalizeMimeType(input.mimeType ?? inspected?.mimeType, clean);
    const bytes =
      Number.isFinite(input.bytes) && (input.bytes ?? 0) > 0
        ? Math.round(input.bytes!)
        : (inspected?.bytes ?? 0);
    const nowIso = new Date().toISOString();

    withImmediateTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO user_favorite_stickers (user_id, filename, width, height, mime_type, bytes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(userId, clean, width, height, mimeType, bytes, nowIso);
    });

    return {
      ok: true,
      alreadyExisted: false,
      sticker: {
        filename: clean,
        width,
        height,
        mimeType,
        bytes,
        createdAt: nowIso,
      },
    };
  }

  public removeFavorite(
    userId: string,
    filename: string,
  ): { ok: true; removed: boolean } | { ok: false; status: number; error: string } {
    const clean = filename.trim().toLowerCase();
    if (!isValidCommentImageFilename(clean)) {
      return { ok: false, status: 400, error: '无效的表情文件名' };
    }

    let removed = false;
    withImmediateTransaction(this.db, () => {
      const info = this.db
        .prepare('DELETE FROM user_favorite_stickers WHERE user_id = ? AND filename = ?')
        .run(userId, clean);
      removed = Number(info.changes ?? 0) > 0;
    });

    if (removed && !isCommentImageReferenced(this.db, clean)) {
      this.commentImages.remove(clean);
    }

    return { ok: true, removed };
  }

  public listTrendingStickers(
    viewerId: string | null,
    options?: { windowDays?: number; limit?: number; nowMs?: number },
  ): TrendingStickerRecord[] {
    const windowDays = Math.max(1, Math.min(365, options?.windowDays ?? TRENDING_STICKER_WINDOW_DAYS));
    const limit = Math.max(1, Math.min(80, options?.limit ?? TRENDING_STICKER_DEFAULT_LIMIT));
    const nowMs = options?.nowMs ?? Date.now();
    const cutoffIso = new Date(nowMs - windowDays * 24 * 60 * 60 * 1000).toISOString();

    const favSet = new Set<string>();
    if (viewerId) {
      const myFavs = toPlainRows<{ filename: string }>(
        this.db
          .prepare('SELECT filename FROM user_favorite_stickers WHERE user_id = ?')
          .all(viewerId),
      );
      for (const r of myFavs) favSet.add(r.filename.trim().toLowerCase());
    }

    const recentRows = toPlainRows<TrendingAggRow>(
      this.db
        .prepare(
          `SELECT filename,
                  MAX(width) AS width,
                  MAX(height) AS height,
                  MAX(mime_type) AS mime_type,
                  MAX(bytes) AS bytes,
                  COUNT(*) AS usage_count,
                  MAX(used_at) AS last_used_at
           FROM sticker_usage_events
           WHERE used_at >= ?
           GROUP BY filename
           ORDER BY usage_count DESC, last_used_at DESC
           LIMIT ?`,
        )
        .all(cutoffIso, limit * 2),
    );

    const results: TrendingStickerRecord[] = [];
    const seen = new Set<string>();

    const appendRow = (row: TrendingAggRow) => {
      if (results.length >= limit) return;
      const clean = row.filename.trim().toLowerCase();
      if (!clean || seen.has(clean) || !this.commentImages.exists(clean)) return;
      seen.add(clean);
      results.push({
        filename: clean,
        width: Number(row.width ?? 0),
        height: Number(row.height ?? 0),
        mimeType: normalizeMimeType(row.mime_type, clean),
        bytes: Number(row.bytes ?? 0),
        usageCount: Number(row.usage_count ?? 0),
        lastUsedAt: row.last_used_at,
        favoritedByMe: favSet.has(clean),
      });
    };

    for (const row of recentRows) appendRow(row);

    // 初期不足 limit 张时，以近期收藏表情兜底补齐，避免热榜冷启动空白
    if (results.length < limit) {
      const backfillRows = toPlainRows<TrendingAggRow>(
        this.db
          .prepare(
            `SELECT filename,
                    MAX(width) AS width,
                    MAX(height) AS height,
                    MAX(mime_type) AS mime_type,
                    MAX(bytes) AS bytes,
                    COUNT(*) AS usage_count,
                    MAX(created_at) AS last_used_at
             FROM user_favorite_stickers
             GROUP BY filename
             ORDER BY usage_count DESC, last_used_at DESC
             LIMIT ?`,
          )
          .all(limit * 2),
      );
      for (const row of backfillRows) appendRow(row);
    }

    return results;
  }
}
