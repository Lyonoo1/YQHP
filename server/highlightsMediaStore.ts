import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import {
  HIGHLIGHT_CHUNK_BYTES,
  HIGHLIGHT_MAX_CONCURRENT_UPLOADS_PER_USER,
  HIGHLIGHT_MEDIA_FILENAME_RE,
  HIGHLIGHT_MEDIA_MAX_DIMENSION,
  HIGHLIGHT_MEDIA_MIN_BYTES,
  HIGHLIGHT_MEDIA_MIN_DIMENSION,
  HIGHLIGHT_POSTER_MAX_BYTES,
  HIGHLIGHT_TOTAL_DISK_QUOTA_BYTES,
  formatHighlightBytes,
  getHighlightMaxBytesForKind,
} from '../src/shared/highlightsRules';
import type {
  HighlightMediaKind,
  HighlightMediaRecord,
  HighlightStorageCleanupResult,
  HighlightStorageStats,
  HighlightUploadInitResponse,
} from '../src/shared/types';
import { inspectAvatarImageBuffer } from './avatarStore';
import { toPlainRow, withImmediateTransaction, type SqliteDb } from './db/sqlite';
import {
  HIGHLIGHT_EXT_TO_MIME,
  HIGHLIGHT_HEADER_READ_BYTES,
  inspectHighlightMediaHeader,
  mapMediaRowToRecord,
  sanitizeOptionalDimension,
  sanitizeOptionalDuration,
  type HighlightMediaDbRow,
  type HighlightMediaExt,
} from './highlightsMediaHeader';

export { inspectHighlightMediaHeader, mapMediaRowToRecord } from './highlightsMediaHeader';
export type { HighlightMediaExt, InspectedHighlightHeader } from './highlightsMediaHeader';

const STREAM_HIGH_WATER_MARK = 64 * 1024;
const DEFAULT_TMP_TTL_MS = 2 * 60 * 60 * 1000;
const DEFAULT_PENDING_TTL_MS = 24 * 60 * 60 * 1000;

interface UploadSession {
  uploadId: string;
  userId: string;
  kind: HighlightMediaKind;
  totalBytes: number;
  chunkSize: number;
  totalChunks: number;
  tmpPath: string;
  receivedChunks: Set<number>;
  clientWidth: number | null;
  clientHeight: number | null;
  clientDurationSec: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface HighlightUploadInitInput {
  kind: HighlightMediaKind;
  totalBytes: number;
  width?: number | null;
  height?: number | null;
  durationSec?: number | null;
}

export interface HighlightsMediaStoreOptions {
  totalQuotaBytes?: number;
  chunkBytes?: number;
  maxConcurrentPerUser?: number;
  tmpTtlMs?: number;
  pendingTtlMs?: number;
}

class ByteLimitError extends Error {
  public readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class HighlightsMediaStore {
  private readonly db: SqliteDb;
  private readonly mediaDir: string;
  private readonly tmpDir: string;
  private readonly totalQuotaBytes: number;
  private readonly chunkBytes: number;
  private readonly maxConcurrentPerUser: number;
  private readonly tmpTtlMs: number;
  private readonly pendingTtlMs: number;
  private readonly sessions = new Map<string, UploadSession>();
  private usedDiskBytes = 0;

  constructor(db: SqliteDb, dataDir: string, options?: HighlightsMediaStoreOptions) {
    this.db = db;
    const baseDir = path.join(path.resolve(dataDir), 'highlights');
    this.mediaDir = path.join(baseDir, 'media');
    this.tmpDir = path.join(baseDir, 'tmp');
    this.totalQuotaBytes = options?.totalQuotaBytes ?? HIGHLIGHT_TOTAL_DISK_QUOTA_BYTES;
    this.chunkBytes = options?.chunkBytes ?? HIGHLIGHT_CHUNK_BYTES;
    this.maxConcurrentPerUser =
      options?.maxConcurrentPerUser ?? HIGHLIGHT_MAX_CONCURRENT_UPLOADS_PER_USER;
    this.tmpTtlMs = options?.tmpTtlMs ?? DEFAULT_TMP_TTL_MS;
    this.pendingTtlMs = options?.pendingTtlMs ?? DEFAULT_PENDING_TTL_MS;
    this.recalculateDiskUsage();
  }

  public getMediaDir(): string {
    return this.mediaDir;
  }

  public getTmpDir(): string {
    return this.tmpDir;
  }

  public getDiskUsageBytes(): number {
    return this.usedDiskBytes;
  }

  public getReservedBytes(): number {
    let total = 0;
    for (const s of this.sessions.values()) total += s.totalBytes;
    return total;
  }

  public recalculateDiskUsage(): number {
    const row = toPlainRow<{ total?: number | null }>(
      this.db
        .prepare(
          'SELECT COALESCE(SUM(bytes + COALESCE(poster_bytes, 0)), 0) AS total FROM highlight_media',
        )
        .get(),
    );
    let total = Number(row?.total ?? 0);
    if (fs.existsSync(this.tmpDir)) {
      try {
        for (const name of fs.readdirSync(this.tmpDir)) {
          if (!name.endsWith('.part')) continue;
          if (this.sessions.has(name.slice(0, -5))) continue;
          try {
            const st = fs.statSync(path.join(this.tmpDir, name));
            if (st.isFile()) total += st.size;
          } catch {
            // ignore vanished tmp file
          }
        }
      } catch {
        // ignore scan errors
      }
    }
    this.usedDiskBytes = Math.max(0, total);
    return this.usedDiskBytes;
  }

  private resolveSafeMediaPath(filename: string): string | null {
    const clean = filename.trim().toLowerCase();
    if (!HIGHLIGHT_MEDIA_FILENAME_RE.test(clean)) return null;
    const resolved = path.resolve(this.mediaDir, clean);
    return resolved.startsWith(this.mediaDir + path.sep) ? resolved : null;
  }

  public initUpload(
    userId: string,
    input: HighlightUploadInitInput,
  ): { ok: true; data: HighlightUploadInitResponse } | { ok: false; status: number; error: string } {
    const kind = input.kind;
    if (kind !== 'image' && kind !== 'gif' && kind !== 'video') {
      return { ok: false, status: 400, error: '无效的媒体类型' };
    }
    const totalBytes = Math.floor(Number(input.totalBytes));
    if (!Number.isFinite(totalBytes) || totalBytes < HIGHLIGHT_MEDIA_MIN_BYTES) {
      return { ok: false, status: 400, error: '文件大小无效或文件为空' };
    }
    const maxForKind = getHighlightMaxBytesForKind(kind);
    if (totalBytes > maxForKind) {
      const label = kind === 'video' ? '视频' : kind === 'gif' ? 'GIF 动图' : '图片';
      return { ok: false, status: 413, error: `${label}不能超过 ${formatHighlightBytes(maxForKind)}` };
    }

    let userActive = 0;
    for (const s of this.sessions.values()) {
      if (s.userId === userId) userActive += 1;
    }
    if (userActive >= this.maxConcurrentPerUser) {
      return { ok: false, status: 429, error: '同时上传的媒体数量过多，请稍候或取消部分任务' };
    }
    if (this.usedDiskBytes + this.getReservedBytes() + totalBytes > this.totalQuotaBytes) {
      return {
        ok: false,
        status: 507,
        error: `集锦媒体存储空间已达 ${formatHighlightBytes(this.totalQuotaBytes)} 上限，请联系管理员清理历史媒体后再试`,
      };
    }

    fs.mkdirSync(this.tmpDir, { recursive: true });
    const uploadId = `hu_${crypto.randomBytes(12).toString('hex')}`;
    const tmpPath = path.join(this.tmpDir, `${uploadId}.part`);
    fs.closeSync(fs.openSync(tmpPath, 'w'));

    const totalChunks = Math.max(1, Math.ceil(totalBytes / this.chunkBytes));
    const now = Date.now();
    this.sessions.set(uploadId, {
      uploadId,
      userId,
      kind,
      totalBytes,
      chunkSize: this.chunkBytes,
      totalChunks,
      tmpPath,
      receivedChunks: new Set<number>(),
      clientWidth: sanitizeOptionalDimension(input.width),
      clientHeight: sanitizeOptionalDimension(input.height),
      clientDurationSec: sanitizeOptionalDuration(input.durationSec),
      createdAtMs: now,
      updatedAtMs: now,
    });

    return { ok: true, data: { uploadId, chunkSize: this.chunkBytes, totalChunks } };
  }

  public async writeChunkStream(
    uploadId: string,
    userId: string,
    chunkIndex: number,
    readableStream: Readable,
  ): Promise<
    | { ok: true; data: { receivedChunks: number; totalChunks: number; progress: number } }
    | { ok: false; status: number; error: string }
  > {
    const session = this.sessions.get(uploadId);
    if (!session || session.userId !== userId) {
      return { ok: false, status: 404, error: '上传会话不存在或已过期，请重试' };
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= session.totalChunks) {
      return { ok: false, status: 400, error: '分片序号无效' };
    }

    const offset = chunkIndex * session.chunkSize;
    const expectedBytes =
      chunkIndex === session.totalChunks - 1 ? session.totalBytes - offset : session.chunkSize;

    let received = 0;
    const limiter = new Transform({
      highWaterMark: STREAM_HIGH_WATER_MARK,
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (received > expectedBytes) {
          callback(new ByteLimitError(413, '分片体积超出约定大小，已拦截'));
          return;
        }
        callback(null, chunk);
      },
    });
    const writer = fs.createWriteStream(session.tmpPath, {
      flags: 'r+',
      start: offset,
      highWaterMark: STREAM_HIGH_WATER_MARK,
    });

    try {
      await pipeline(readableStream, limiter, writer);
    } catch (err) {
      if (err instanceof ByteLimitError) {
        return { ok: false, status: err.status, error: err.message };
      }
      return { ok: false, status: 400, error: '分片写入失败，请重试' };
    }

    if (received !== expectedBytes) {
      return {
        ok: false,
        status: 400,
        error: `分片不完整（期望 ${expectedBytes} 字节，实际 ${received} 字节）`,
      };
    }

    session.receivedChunks.add(chunkIndex);
    session.updatedAtMs = Date.now();
    return {
      ok: true,
      data: {
        receivedChunks: session.receivedChunks.size,
        totalChunks: session.totalChunks,
        progress: Math.min(100, Math.round((session.receivedChunks.size / session.totalChunks) * 100)),
      },
    };
  }

  public completeUpload(
    uploadId: string,
    userId: string,
  ): { ok: true; media: HighlightMediaRecord } | { ok: false; status: number; error: string } {
    const session = this.sessions.get(uploadId);
    if (!session || session.userId !== userId) {
      return { ok: false, status: 404, error: '上传会话不存在或已过期' };
    }
    if (session.receivedChunks.size !== session.totalChunks) {
      return {
        ok: false,
        status: 400,
        error: `分片尚未全部上传（${session.receivedChunks.size}/${session.totalChunks}）`,
      };
    }

    let fileSize = 0;
    try {
      fileSize = fs.statSync(session.tmpPath).size;
    } catch {
      this.cleanupSessionFile(session);
      return { ok: false, status: 400, error: '临时文件丢失，请重新上传' };
    }
    if (fileSize !== session.totalBytes) {
      this.cleanupSessionFile(session);
      return { ok: false, status: 400, error: '文件大小校验失败，请重新上传' };
    }

    const readLen = Math.min(HIGHLIGHT_HEADER_READ_BYTES, fileSize);
    const headerBuf = Buffer.allocUnsafe(readLen);
    let fd: number | null = null;
    try {
      fd = fs.openSync(session.tmpPath, 'r');
      const bytesRead = fs.readSync(fd, headerBuf, 0, readLen, 0);
      fs.closeSync(fd);
      fd = null;
      if (bytesRead < Math.min(12, readLen)) {
        this.cleanupSessionFile(session);
        return { ok: false, status: 400, error: '读取文件头失败，请重新上传' };
      }
    } catch {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
      this.cleanupSessionFile(session);
      return { ok: false, status: 400, error: '校验文件失败，请重新上传' };
    }

    const inspected = inspectHighlightMediaHeader(headerBuf, session.kind, fileSize, {
      width: session.clientWidth,
      height: session.clientHeight,
    });
    if (!inspected.ok) {
      this.cleanupSessionFile(session);
      return inspected;
    }

    const filename = `${crypto.randomBytes(16).toString('hex')}.${inspected.media.ext}`;
    const targetPath = this.resolveSafeMediaPath(filename);
    if (!targetPath) {
      this.cleanupSessionFile(session);
      return { ok: false, status: 500, error: '生成媒体文件路径失败' };
    }

    fs.mkdirSync(this.mediaDir, { recursive: true });
    try {
      fs.renameSync(session.tmpPath, targetPath);
    } catch {
      this.cleanupSessionFile(session);
      return { ok: false, status: 500, error: '保存媒体文件失败' };
    }
    this.sessions.delete(uploadId);

    const id = `hmed_${crypto.randomBytes(8).toString('hex')}`;
    const createdAt = new Date().toISOString();
    const width = inspected.media.width ?? session.clientWidth;
    const height = inspected.media.height ?? session.clientHeight;
    const durationSec = inspected.media.kind === 'video' ? session.clientDurationSec : null;

    withImmediateTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO highlight_media (
            id, uploader_id, post_id, status, kind, filename, mime_type,
            bytes, width, height, duration_sec, poster_filename, poster_bytes, sort_order, created_at
          ) VALUES (?, ?, NULL, 'pending', ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, ?)`,
        )
        .run(
          id,
          userId,
          inspected.media.kind,
          filename,
          inspected.media.mimeType,
          fileSize,
          width,
          height,
          durationSec,
          createdAt,
        );
    });
    this.usedDiskBytes += fileSize;

    return {
      ok: true,
      media: {
        id,
        kind: inspected.media.kind,
        filename,
        mimeType: inspected.media.mimeType,
        bytes: fileSize,
        width,
        height,
        durationSec,
        posterFilename: null,
        posterBytes: 0,
        sortOrder: 0,
        createdAt,
      },
    };
  }

  public saveVideoPoster(
    mediaId: string,
    userId: string,
    buffer: Buffer,
  ): { ok: true; media: HighlightMediaRecord } | { ok: false; status: number; error: string } {
    const row = toPlainRow<HighlightMediaDbRow>(
      this.db.prepare('SELECT * FROM highlight_media WHERE id = ?').get(mediaId),
    );
    if (!row || row.uploader_id !== userId) {
      return { ok: false, status: 404, error: '视频记录不存在或无权操作' };
    }
    if (row.kind !== 'video') {
      return { ok: false, status: 400, error: '仅视频媒体支持上传封面' };
    }
    const inspected = inspectAvatarImageBuffer(buffer, {
      minBytes: HIGHLIGHT_MEDIA_MIN_BYTES,
      maxBytes: HIGHLIGHT_POSTER_MAX_BYTES,
      minDimension: HIGHLIGHT_MEDIA_MIN_DIMENSION,
      maxDimension: HIGHLIGHT_MEDIA_MAX_DIMENSION,
    });
    if (!inspected.ok) return inspected;

    const oldPosterBytes = row.poster_bytes ?? 0;
    const deltaBytes = Math.max(0, inspected.image.bytes - oldPosterBytes);
    if (this.usedDiskBytes + this.getReservedBytes() + deltaBytes > this.totalQuotaBytes) {
      return { ok: false, status: 507, error: '存储空间不足，无法保存视频封面' };
    }

    const posterFilename = `${crypto.randomBytes(16).toString('hex')}.${inspected.image.ext}`;
    const targetPath = this.resolveSafeMediaPath(posterFilename);
    if (!targetPath) return { ok: false, status: 500, error: '生成封面路径失败' };

    fs.mkdirSync(this.mediaDir, { recursive: true });
    const tmpPath = `${targetPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, targetPath);

    withImmediateTransaction(this.db, () => {
      this.db
        .prepare('UPDATE highlight_media SET poster_filename = ?, poster_bytes = ? WHERE id = ?')
        .run(posterFilename, inspected.image.bytes, mediaId);
    });
    if (row.poster_filename) this.unlinkMediaFile(row.poster_filename);
    this.usedDiskBytes = Math.max(0, this.usedDiskBytes - oldPosterBytes + inspected.image.bytes);

    return {
      ok: true,
      media: mapMediaRowToRecord({
        ...row,
        poster_filename: posterFilename,
        poster_bytes: inspected.image.bytes,
      }),
    };
  }

  public cancelUpload(uploadId: string, userId: string): boolean {
    const session = this.sessions.get(uploadId);
    if (!session || session.userId !== userId) return false;
    this.cleanupSessionFile(session);
    return true;
  }

  private cleanupSessionFile(session: UploadSession): void {
    this.sessions.delete(session.uploadId);
    try {
      if (fs.existsSync(session.tmpPath)) fs.unlinkSync(session.tmpPath);
    } catch {
      // ignore
    }
  }

  private unlinkMediaFile(filename: string): boolean {
    const safePath = this.resolveSafeMediaPath(filename);
    if (!safePath) return false;
    try {
      if (fs.existsSync(safePath)) {
        fs.unlinkSync(safePath);
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  }

  public removeMediaFiles(filenames: Array<string | null | undefined>): number {
    let removed = 0;
    for (const name of filenames) {
      if (name && this.unlinkMediaFile(name)) removed += 1;
    }
    this.recalculateDiskUsage();
    return removed;
  }

  public streamMediaFile(filename: string, req: Request, res: Response): void {
    const safePath = this.resolveSafeMediaPath(filename);
    if (!safePath) {
      res.status(404).end();
      return;
    }
    let stat: fs.Stats;
    try {
      stat = fs.statSync(safePath);
      if (!stat.isFile()) {
        res.status(404).end();
        return;
      }
    } catch {
      res.status(404).end();
      return;
    }

    const ext = filename.trim().toLowerCase().split('.').pop() as HighlightMediaExt;
    const mimeType = HIGHLIGHT_EXT_TO_MIME[ext];
    if (!mimeType) {
      res.status(404).end();
      return;
    }

    const fileSize = stat.size;
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

    const rangeHeader = req.headers.range;
    let start = 0;
    let end = fileSize - 1;
    let isPartial = false;

    if (typeof rangeHeader === 'string' && rangeHeader.trim()) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (!match || (match[1] === '' && match[2] === '')) {
        res.setHeader('Content-Range', `bytes */${fileSize}`);
        res.status(416).end();
        return;
      }
      if (match[1] === '') {
        const suffix = Number.parseInt(match[2], 10);
        if (!Number.isFinite(suffix) || suffix <= 0) {
          res.setHeader('Content-Range', `bytes */${fileSize}`);
          res.status(416).end();
          return;
        }
        start = Math.max(0, fileSize - suffix);
      } else {
        start = Number.parseInt(match[1], 10);
        end = match[2] ? Number.parseInt(match[2], 10) : fileSize - 1;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || end < start) {
          res.setHeader('Content-Range', `bytes */${fileSize}`);
          res.status(416).end();
          return;
        }
        end = Math.min(end, fileSize - 1);
      }
      isPartial = true;
    }

    res.status(isPartial ? 206 : 200);
    if (isPartial) {
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    }
    res.setHeader('Content-Length', String(end - start + 1));
    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(safePath, {
      ...(isPartial ? { start, end } : {}),
      highWaterMark: STREAM_HIGH_WATER_MARK,
    });
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    stream.pipe(res);
  }

  public cleanupOrphans(nowMs = Date.now()): { removedTmp: number; removedPending: number } {
    let removedTmp = 0;
    let removedPending = 0;
    for (const session of Array.from(this.sessions.values())) {
      if (nowMs - session.updatedAtMs > this.tmpTtlMs) {
        this.cleanupSessionFile(session);
        removedTmp += 1;
      }
    }
    if (fs.existsSync(this.tmpDir)) {
      try {
        for (const name of fs.readdirSync(this.tmpDir)) {
          if (!name.endsWith('.part') || this.sessions.has(name.slice(0, -5))) continue;
          const full = path.join(this.tmpDir, name);
          try {
            if (nowMs - fs.statSync(full).mtimeMs > this.tmpTtlMs) {
              fs.unlinkSync(full);
              removedTmp += 1;
            }
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore
      }
    }
    const cutoffIso = new Date(nowMs - this.pendingTtlMs).toISOString();
    const staleRows = this.db
      .prepare(
        "SELECT id, filename, poster_filename FROM highlight_media WHERE status = 'pending' AND created_at < ?",
      )
      .all(cutoffIso) as Array<{ id: string; filename: string; poster_filename: string | null }>;
    if (staleRows.length > 0) {
      withImmediateTransaction(this.db, () => {
        const delStmt = this.db.prepare('DELETE FROM highlight_media WHERE id = ?');
        for (const row of staleRows) delStmt.run(row.id);
      });
      for (const row of staleRows) {
        this.unlinkMediaFile(row.filename);
        if (row.poster_filename) this.unlinkMediaFile(row.poster_filename);
        removedPending += 1;
      }
    }
    this.recalculateDiskUsage();
    return { removedTmp, removedPending };
  }

  public getStorageStats(): HighlightStorageStats {
    const postRow = toPlainRow<{ cnt: number }>(
      this.db.prepare('SELECT COUNT(*) AS cnt FROM highlight_posts').get(),
    );
    const mediaRows = this.db
      .prepare('SELECT status, kind, filename, poster_filename, bytes, poster_bytes FROM highlight_media')
      .all() as Array<{
      status: string;
      kind: string;
      filename: string;
      poster_filename: string | null;
      bytes: number;
      poster_bytes: number | null;
    }>;

    let attachedBytes = 0;
    let pendingBytes = 0;
    let attachedMediaCount = 0;
    let imageCount = 0;
    let gifCount = 0;
    let videoCount = 0;
    let pendingMediaCount = 0;
    const trackedFilenames = new Set<string>();

    for (const row of mediaRows) {
      trackedFilenames.add(row.filename.toLowerCase());
      if (row.poster_filename) trackedFilenames.add(row.poster_filename.toLowerCase());
      const rowTotal = Number(row.bytes ?? 0) + Number(row.poster_bytes ?? 0);
      if (row.status === 'attached') {
        attachedBytes += rowTotal;
        attachedMediaCount += 1;
        if (row.kind === 'video') videoCount += 1;
        else if (row.kind === 'gif') gifCount += 1;
        else imageCount += 1;
      } else {
        pendingBytes += rowTotal;
        pendingMediaCount += 1;
      }
    }

    let tmpBytes = 0;
    let tmpFileCount = 0;
    if (fs.existsSync(this.tmpDir)) {
      try {
        for (const name of fs.readdirSync(this.tmpDir)) {
          if (!name.endsWith('.part')) continue;
          try {
            const st = fs.statSync(path.join(this.tmpDir, name));
            if (st.isFile()) {
              tmpBytes += st.size;
              tmpFileCount += 1;
            }
          } catch {
            // ignore vanished tmp file
          }
        }
      } catch {
        // ignore scan errors
      }
    }

    let untrackedMediaBytes = 0;
    let untrackedMediaFileCount = 0;
    if (fs.existsSync(this.mediaDir)) {
      try {
        for (const name of fs.readdirSync(this.mediaDir)) {
          const lower = name.toLowerCase();
          if (!HIGHLIGHT_MEDIA_FILENAME_RE.test(lower) || trackedFilenames.has(lower)) continue;
          try {
            const st = fs.statSync(path.join(this.mediaDir, name));
            if (st.isFile()) {
              untrackedMediaBytes += st.size;
              untrackedMediaFileCount += 1;
            }
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore
      }
    }

    const usedBytes = attachedBytes + pendingBytes + tmpBytes + untrackedMediaBytes;
    this.usedDiskBytes = Math.max(0, attachedBytes + pendingBytes + tmpBytes);
    const usagePercent =
      this.totalQuotaBytes > 0
        ? Math.min(100, Math.round((usedBytes / this.totalQuotaBytes) * 1000) / 10)
        : 0;

    return {
      usedBytes,
      attachedBytes,
      pendingBytes: pendingBytes + untrackedMediaBytes,
      tmpBytes,
      quotaBytes: this.totalQuotaBytes,
      usagePercent,
      postCount: Number(postRow?.cnt ?? 0),
      attachedMediaCount,
      imageCount,
      gifCount,
      videoCount,
      pendingMediaCount,
      tmpFileCount,
      untrackedMediaFileCount,
      activeUploadSessions: this.sessions.size,
    };
  }

  public cleanupStorageNow(options?: {
    forceAllPending?: boolean;
    nowMs?: number;
  }): HighlightStorageCleanupResult {
    const nowMs = options?.nowMs ?? Date.now();
    const forceAllPending = Boolean(options?.forceAllPending);
    const before = this.getStorageStats();

    let removedTmp = 0;
    let removedPending = 0;
    let removedUntracked = 0;

    // 1. Clean expired sessions & stale/orphaned .part files
    const tmpGraceMs = forceAllPending ? 0 : this.tmpTtlMs;
    for (const session of Array.from(this.sessions.values())) {
      if (nowMs - session.updatedAtMs > this.tmpTtlMs) {
        this.cleanupSessionFile(session);
        removedTmp += 1;
      }
    }
    if (fs.existsSync(this.tmpDir)) {
      try {
        for (const name of fs.readdirSync(this.tmpDir)) {
          if (!name.endsWith('.part')) continue;
          if (this.sessions.has(name.slice(0, -5))) continue;
          const full = path.join(this.tmpDir, name);
          try {
            const st = fs.statSync(full);
            if (nowMs - st.mtimeMs >= tmpGraceMs) {
              fs.unlinkSync(full);
              removedTmp += 1;
            }
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore
      }
    }

    // 2. Clean pending (unattached) media rows
    const pendingCutoffIso = new Date(
      nowMs - (forceAllPending ? 0 : this.pendingTtlMs),
    ).toISOString();
    const staleRows = this.db
      .prepare(
        "SELECT id, filename, poster_filename FROM highlight_media WHERE status = 'pending' AND created_at <= ?",
      )
      .all(pendingCutoffIso) as Array<{
      id: string;
      filename: string;
      poster_filename: string | null;
    }>;

    if (staleRows.length > 0) {
      withImmediateTransaction(this.db, () => {
        const delStmt = this.db.prepare('DELETE FROM highlight_media WHERE id = ?');
        for (const row of staleRows) delStmt.run(row.id);
      });
      for (const row of staleRows) {
        this.unlinkMediaFile(row.filename);
        if (row.poster_filename) this.unlinkMediaFile(row.poster_filename);
        removedPending += 1;
      }
    }

    // 3. Clean untracked orphan files in media/ that have no DB record
    const trackedRows = this.db
      .prepare('SELECT filename, poster_filename FROM highlight_media')
      .all() as Array<{ filename: string; poster_filename: string | null }>;
    const tracked = new Set<string>();
    for (const r of trackedRows) {
      tracked.add(r.filename.toLowerCase());
      if (r.poster_filename) tracked.add(r.poster_filename.toLowerCase());
    }
    const untrackedGraceMs = forceAllPending ? 0 : 5 * 60 * 1000;
    if (fs.existsSync(this.mediaDir)) {
      try {
        for (const name of fs.readdirSync(this.mediaDir)) {
          const lower = name.toLowerCase();
          if (!HIGHLIGHT_MEDIA_FILENAME_RE.test(lower) || tracked.has(lower)) continue;
          const full = path.join(this.mediaDir, name);
          try {
            const st = fs.statSync(full);
            if (st.isFile() && nowMs - st.mtimeMs >= untrackedGraceMs) {
              fs.unlinkSync(full);
              removedUntracked += 1;
            }
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore
      }
    }

    const after = this.getStorageStats();
    return {
      removedTmp,
      removedPending,
      removedUntracked,
      freedBytes: Math.max(0, before.usedBytes - after.usedBytes),
      stats: after,
    };
  }
}
