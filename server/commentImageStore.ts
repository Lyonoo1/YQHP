import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import {
  COMMENT_IMAGE_GIF_MAX_BYTES,
  COMMENT_IMAGE_MAX_DIMENSION,
  COMMENT_IMAGE_MIN_BYTES,
  COMMENT_IMAGE_MIN_DIMENSION,
  COMMENT_IMAGE_STATIC_MAX_BYTES,
  UPLOADED_COMMENT_IMAGE_FILENAME_RE,
  formatCommentImageSize,
  type CommentImageAllowedMimeType,
} from '../src/shared/commentImageRules';
import type { CommentImageRecord } from '../src/shared/types';
import { inspectAvatarImageBuffer } from './avatarStore';

export type CommentImageFileExt = 'jpg' | 'png' | 'webp' | 'gif';

const EXT_TO_MIME: Record<CommentImageFileExt, CommentImageAllowedMimeType> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

const STREAM_HIGH_WATER_MARK = 64 * 1024;

function parseGifDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 10) return null;
  const sig = buf.toString('ascii', 0, 6);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return null;
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

export function inspectCommentImageBuffer(
  buffer: Buffer,
):
  | {
      ok: true;
      image: {
        ext: CommentImageFileExt;
        mimeType: CommentImageAllowedMimeType;
        width: number;
        height: number;
        bytes: number;
      };
    }
  | { ok: false; status: number; error: string } {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, status: 400, error: '请上传有效的图片文件' };
  }
  if (buffer.length < COMMENT_IMAGE_MIN_BYTES) {
    return { ok: false, status: 400, error: '图片文件过小或内容损坏，请重新选择' };
  }

  const gifDims = parseGifDimensions(buffer);
  if (gifDims) {
    if (buffer.length > COMMENT_IMAGE_GIF_MAX_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `GIF 动图不能超过 ${formatCommentImageSize(COMMENT_IMAGE_GIF_MAX_BYTES)}`,
      };
    }
    if (
      gifDims.width < COMMENT_IMAGE_MIN_DIMENSION ||
      gifDims.height < COMMENT_IMAGE_MIN_DIMENSION
    ) {
      return {
        ok: false,
        status: 400,
        error: `GIF 分辨率过低（至少需 ${COMMENT_IMAGE_MIN_DIMENSION}×${COMMENT_IMAGE_MIN_DIMENSION} 像素）`,
      };
    }
    if (
      gifDims.width > COMMENT_IMAGE_MAX_DIMENSION ||
      gifDims.height > COMMENT_IMAGE_MAX_DIMENSION
    ) {
      return {
        ok: false,
        status: 400,
        error: `GIF 分辨率超出上限（最大 ${COMMENT_IMAGE_MAX_DIMENSION}×${COMMENT_IMAGE_MAX_DIMENSION} 像素）`,
      };
    }
    return {
      ok: true,
      image: {
        ext: 'gif',
        mimeType: 'image/gif',
        width: gifDims.width,
        height: gifDims.height,
        bytes: buffer.length,
      },
    };
  }

  if (buffer.length > COMMENT_IMAGE_STATIC_MAX_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `单张静态图片不能超过 ${formatCommentImageSize(COMMENT_IMAGE_STATIC_MAX_BYTES)}`,
    };
  }

  const inspected = inspectAvatarImageBuffer(buffer, {
    minBytes: COMMENT_IMAGE_MIN_BYTES,
    maxBytes: COMMENT_IMAGE_STATIC_MAX_BYTES,
    minDimension: COMMENT_IMAGE_MIN_DIMENSION,
    maxDimension: COMMENT_IMAGE_MAX_DIMENSION,
  });
  if (!inspected.ok) {
    return {
      ok: false,
      status: inspected.status,
      error: inspected.error.replace(/头像/g, '图片'),
    };
  }

  return {
    ok: true,
    image: {
      ext: inspected.image.ext,
      mimeType: inspected.image.mimeType,
      width: inspected.image.width,
      height: inspected.image.height,
      bytes: inspected.image.bytes,
    },
  };
}

export class CommentImageFileStore {
  private readonly imagesDir: string;

  constructor(imagesDir: string) {
    this.imagesDir = path.resolve(imagesDir);
  }

  public getImagesDir(): string {
    return this.imagesDir;
  }

  public resolveSafePath(filename: string): string | null {
    const clean = filename.trim().toLowerCase();
    if (!UPLOADED_COMMENT_IMAGE_FILENAME_RE.test(clean)) {
      return null;
    }
    const resolved = path.resolve(this.imagesDir, clean);
    if (!resolved.startsWith(this.imagesDir + path.sep)) {
      return null;
    }
    return resolved;
  }

  public exists(filename: string): boolean {
    const targetPath = this.resolveSafePath(filename);
    return Boolean(targetPath && fs.existsSync(targetPath));
  }

  /**
   * 检查本地已有评论图的元数据（供表情包收藏等场景回填宽高/MIME/大小）。
   */
  public inspectExisting(filename: string): CommentImageRecord | null {
    const clean = filename.trim().toLowerCase();
    const targetPath = this.resolveSafePath(clean);
    if (!targetPath || !fs.existsSync(targetPath)) return null;
    try {
      const buf = fs.readFileSync(targetPath);
      const inspected = inspectCommentImageBuffer(buf);
      if (inspected.ok) {
        return {
          filename: clean,
          width: inspected.image.width,
          height: inspected.image.height,
          mimeType: inspected.image.mimeType,
          bytes: inspected.image.bytes,
        };
      }
      const ext = clean.split('.').pop() as CommentImageFileExt;
      const mimeType = EXT_TO_MIME[ext];
      if (!mimeType) return null;
      return { filename: clean, width: 0, height: 0, mimeType, bytes: buf.length };
    } catch {
      return null;
    }
  }

  /**
   * 按内容计算 SHA-256 生成文件名 `<sha256>.<ext>`：
   * 若磁盘已存在同内容文件则直接复用返回，实现全站零冗余物理去重。
   */
  public save(
    buffer: Buffer,
  ):
    | { ok: true; image: CommentImageRecord; deduplicated?: boolean }
    | { ok: false; status: number; error: string } {
    const inspected = inspectCommentImageBuffer(buffer);
    if (!inspected.ok) {
      return inspected;
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const filename = `${sha256}.${inspected.image.ext}`;
    const targetPath = this.resolveSafePath(filename);
    if (!targetPath) {
      return { ok: false, status: 500, error: '生成图片路径失败' };
    }

    fs.mkdirSync(this.imagesDir, { recursive: true });
    let deduplicated = false;
    if (fs.existsSync(targetPath)) {
      deduplicated = true;
    } else {
      const tmpPath = `${targetPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, buffer);
      fs.renameSync(tmpPath, targetPath);
    }

    return {
      ok: true,
      deduplicated,
      image: {
        filename,
        width: inspected.image.width,
        height: inspected.image.height,
        mimeType: inspected.image.mimeType,
        bytes: inspected.image.bytes,
      },
    };
  }

  public read(filename: string): { buffer: Buffer; mimeType: CommentImageAllowedMimeType } | null {
    const targetPath = this.resolveSafePath(filename);
    if (!targetPath || !fs.existsSync(targetPath)) {
      return null;
    }
    const ext = filename.trim().toLowerCase().split('.').pop() as CommentImageFileExt;
    const mimeType = EXT_TO_MIME[ext];
    if (!mimeType) return null;
    try {
      const buffer = fs.readFileSync(targetPath);
      return { buffer, mimeType };
    } catch {
      return null;
    }
  }

  /**
   * 流式输出评论图/表情包，支持 ETag / If-None-Match 304 与 immutable 强缓存，
   * 避免同步 readFileSync 阻塞单进程 Node 事件循环与造成大 Buffer 内存尖峰。
   */
  public streamToResponse(filename: string, req: Request, res: Response): boolean {
    const clean = filename.trim().toLowerCase();
    const targetPath = this.resolveSafePath(clean);
    if (!targetPath) {
      res.status(404).send('Not Found');
      return false;
    }
    let stat: fs.Stats;
    try {
      stat = fs.statSync(targetPath);
      if (!stat.isFile()) {
        res.status(404).send('Not Found');
        return false;
      }
    } catch {
      res.status(404).send('Not Found');
      return false;
    }

    const ext = clean.split('.').pop() as CommentImageFileExt;
    const mimeType = EXT_TO_MIME[ext];
    if (!mimeType) {
      res.status(404).send('Not Found');
      return false;
    }

    const etag = `"${clean}-${stat.size.toString(16)}"`;
    res.setHeader('Content-Type', mimeType);
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

    const ifNoneMatch = req.headers['if-none-match'];
    if (typeof ifNoneMatch === 'string' && ifNoneMatch.includes(etag)) {
      res.status(304).end();
      return true;
    }

    res.setHeader('Content-Length', String(stat.size));
    if (req.method === 'HEAD') {
      res.status(200).end();
      return true;
    }

    const stream = fs.createReadStream(targetPath, { highWaterMark: STREAM_HIGH_WATER_MARK });
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    stream.pipe(res);
    return true;
  }

  public remove(filename?: string | null): boolean {
    if (!filename) return false;
    const targetPath = this.resolveSafePath(filename);
    if (!targetPath) return false;
    try {
      if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
        return true;
      }
    } catch {
      // Ignore cleanup errors
    }
    return false;
  }
}
