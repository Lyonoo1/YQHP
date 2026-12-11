import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  COMMENT_IMAGE_MAX_BYTES,
  COMMENT_IMAGE_MAX_DIMENSION,
  COMMENT_IMAGE_MIN_BYTES,
  COMMENT_IMAGE_MIN_DIMENSION,
  UPLOADED_COMMENT_IMAGE_FILENAME_RE,
  formatCommentImageSize,
  type CommentImageAllowedMimeType,
} from '../src/shared/commentImageRules';
import type { CommentImageRecord } from '../src/shared/types';
import { inspectAvatarImageBuffer, type AvatarFileExt } from './avatarStore';

const EXT_TO_MIME: Record<AvatarFileExt, CommentImageAllowedMimeType> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export class CommentImageFileStore {
  private readonly imagesDir: string;

  constructor(imagesDir: string) {
    this.imagesDir = path.resolve(imagesDir);
  }

  private resolveSafePath(filename: string): string | null {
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

  public save(
    buffer: Buffer,
  ): { ok: true; image: CommentImageRecord } | { ok: false; status: number; error: string } {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      return { ok: false, status: 400, error: '请上传有效的图片文件' };
    }
    if (buffer.length > COMMENT_IMAGE_MAX_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `单张图片不能超过 ${formatCommentImageSize(COMMENT_IMAGE_MAX_BYTES)}`,
      };
    }

    const inspected = inspectAvatarImageBuffer(buffer, {
      minBytes: COMMENT_IMAGE_MIN_BYTES,
      maxBytes: COMMENT_IMAGE_MAX_BYTES,
      minDimension: COMMENT_IMAGE_MIN_DIMENSION,
      maxDimension: COMMENT_IMAGE_MAX_DIMENSION,
    });
    if (!inspected.ok) {
      return inspected;
    }

    const filename = `${crypto.randomBytes(16).toString('hex')}.${inspected.image.ext}`;
    const targetPath = this.resolveSafePath(filename);
    if (!targetPath) {
      return { ok: false, status: 500, error: '生成图片路径失败' };
    }

    fs.mkdirSync(this.imagesDir, { recursive: true });
    const tmpPath = `${targetPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, targetPath);

    return {
      ok: true,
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
    const ext = filename.trim().toLowerCase().split('.').pop() as AvatarFileExt;
    const mimeType = EXT_TO_MIME[ext];
    if (!mimeType) return null;
    try {
      const buffer = fs.readFileSync(targetPath);
      return { buffer, mimeType };
    } catch {
      return null;
    }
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
