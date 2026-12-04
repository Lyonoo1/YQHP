import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AVATAR_MAX_BYTES,
  AVATAR_MAX_DIMENSION,
  AVATAR_MIN_BYTES,
  AVATAR_MIN_DIMENSION,
  UPLOADED_AVATAR_FILENAME_RE,
  buildUploadedAvatarPreset,
  extractUploadedAvatarFilename,
  formatAvatarFileSize,
  validateAvatarDimensions,
  type AvatarAllowedMimeType,
} from '../src/shared/avatarRules';

export type AvatarFileExt = 'jpg' | 'png' | 'webp';

export interface InspectedImage {
  ext: AvatarFileExt;
  mimeType: AvatarAllowedMimeType;
  width: number;
  height: number;
  bytes: number;
}

export interface StoredAvatarResult extends InspectedImage {
  filename: string;
  preset: string;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const EXT_TO_MIME: Record<AvatarFileExt, AvatarAllowedMimeType> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  // First chunk must be IHDR at offset 12..16
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
    return null;
  }
  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) {
      return null;
    }
    while (offset < buf.length && buf[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buf.length) return null;
    const marker = buf[offset];
    offset += 1;

    // Standalone markers without length payload (TEM, RST0-RST7, SOI, EOI)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      if (marker === 0xd9) break; // EOI
      continue;
    }

    if (offset + 2 > buf.length) return null;
    const segmentLength = buf.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > buf.length) {
      return null;
    }

    // Start Of Frame markers carrying image dimensions (exclude DHT 0xC4, JPG 0xC8, DAC 0xCC)
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSof) {
      if (segmentLength < 7 || offset + 7 > buf.length) return null;
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      if (width <= 0 || height <= 0) return null;
      return { width, height };
    }

    // Stop scanning if we reached Start of Scan (entropy-coded data)
    if (marker === 0xda) {
      break;
    }

    offset += segmentLength;
  }
  return null;
}

function parseWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunkType = buf.toString('ascii', 12, 16);

  if (chunkType === 'VP8X') {
    // Extended WebP: width-1 (24-bit LE) at offset 24, height-1 (24-bit LE) at offset 27
    if (buf.length < 30) return null;
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { width, height };
  }

  if (chunkType === 'VP8 ') {
    // Lossy WebP bitstream: frame tag (3 bytes) + start code 9D 01 2A at offset 23..26
    if (buf.length < 30) return null;
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    if (width <= 0 || height <= 0) return null;
    return { width, height };
  }

  if (chunkType === 'VP8L') {
    // Lossless WebP: signature 0x2F at offset 20, followed by 4-byte packed (w-1:14, h-1:14)
    if (buf.length < 25) return null;
    if (buf[20] !== 0x2f) return null;
    const b0 = buf[21];
    const b1 = buf[22];
    const b2 = buf[23];
    const b3 = buf[24];
    const width = 1 + (b0 | ((b1 & 0x3f) << 8));
    const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
    return { width, height };
  }

  return null;
}

export function inspectAvatarImageBuffer(
  buf: Buffer,
  options?: {
    minBytes?: number;
    maxBytes?: number;
    minDimension?: number;
    maxDimension?: number;
  },
): { ok: true; image: InspectedImage } | { ok: false; status: number; error: string } {
  const minBytes = options?.minBytes ?? AVATAR_MIN_BYTES;
  const maxBytes = options?.maxBytes ?? AVATAR_MAX_BYTES;
  const minDim = options?.minDimension ?? AVATAR_MIN_DIMENSION;
  const maxDim = options?.maxDimension ?? AVATAR_MAX_DIMENSION;

  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return { ok: false, status: 400, error: '请上传有效的图片文件' };
  }
  if (buf.length < minBytes) {
    return { ok: false, status: 400, error: '图片文件过小或内容损坏，请重新选择' };
  }
  if (buf.length > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `头像大小不能超过 ${formatAvatarFileSize(maxBytes)}，请压缩或更换图片后重试`,
    };
  }

  let ext: AvatarFileExt | null = null;
  let dims: { width: number; height: number } | null = null;

  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    ext = 'png';
    dims = parsePngDimensions(buf);
  } else if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    ext = 'jpg';
    dims = parseJpegDimensions(buf);
  } else if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    ext = 'webp';
    dims = parseWebpDimensions(buf);
  }

  if (!ext || !dims) {
    return {
      ok: false,
      status: 400,
      error: '仅支持有效的 JPG、PNG、WebP 图片文件',
    };
  }

  if (dims.width < minDim || dims.height < minDim) {
    return {
      ok: false,
      status: 400,
      error: `头像分辨率过低（至少需 ${minDim}×${minDim} 像素）`,
    };
  }

  const dimCheck = validateAvatarDimensions(dims.width, dims.height, maxDim);
  if (!dimCheck.valid) {
    return { ok: false, status: 400, error: dimCheck.error };
  }

  return {
    ok: true,
    image: {
      ext,
      mimeType: EXT_TO_MIME[ext],
      width: dims.width,
      height: dims.height,
      bytes: buf.length,
    },
  };
}

export class AvatarFileStore {
  private readonly avatarsDir: string;

  constructor(avatarsDir: string) {
    this.avatarsDir = path.resolve(avatarsDir);
  }

  private resolveSafePath(filename: string): string | null {
    const clean = filename.trim().toLowerCase();
    if (!UPLOADED_AVATAR_FILENAME_RE.test(clean)) {
      return null;
    }
    const resolved = path.resolve(this.avatarsDir, clean);
    if (!resolved.startsWith(this.avatarsDir + path.sep)) {
      return null;
    }
    return resolved;
  }

  public save(
    buffer: Buffer,
  ): { ok: true; avatar: StoredAvatarResult } | { ok: false; status: number; error: string } {
    const inspected = inspectAvatarImageBuffer(buffer);
    if (!inspected.ok) {
      return inspected;
    }

    const filename = `${crypto.randomBytes(16).toString('hex')}.${inspected.image.ext}`;
    const targetPath = this.resolveSafePath(filename);
    if (!targetPath) {
      return { ok: false, status: 500, error: '生成头像文件路径失败' };
    }

    fs.mkdirSync(this.avatarsDir, { recursive: true });
    const tmpPath = `${targetPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, targetPath);

    return {
      ok: true,
      avatar: {
        ...inspected.image,
        filename,
        preset: buildUploadedAvatarPreset(filename),
      },
    };
  }

  public read(filename: string): { buffer: Buffer; mimeType: AvatarAllowedMimeType } | null {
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

  public remove(filenameOrPreset?: string | null): boolean {
    if (!filenameOrPreset) return false;
    const filename =
      extractUploadedAvatarFilename(filenameOrPreset) ??
      (UPLOADED_AVATAR_FILENAME_RE.test(filenameOrPreset.trim().toLowerCase())
        ? filenameOrPreset.trim().toLowerCase()
        : null);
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

export class AvatarUploadRateLimiter {
  private readonly records = new Map<string, number[]>();
  private readonly maxPerWindow: number;
  private readonly windowMs: number;

  constructor(options?: { maxPerWindow?: number; windowMs?: number }) {
    this.maxPerWindow = options?.maxPerWindow ?? 15;
    this.windowMs = options?.windowMs ?? 10 * 60 * 1000;
  }

  public checkAndRecord(key: string, now = Date.now()): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
    const cutoff = now - this.windowMs;
    const recent = (this.records.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= this.maxPerWindow) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.records.set(key, recent);
      return { allowed: false, retryAfterSeconds };
    }
    recent.push(now);
    this.records.set(key, recent);
    return { allowed: true };
  }

  public prune(now = Date.now()): void {
    const cutoff = now - this.windowMs;
    for (const [key, list] of this.records.entries()) {
      const recent = list.filter((ts) => ts > cutoff);
      if (recent.length === 0) {
        this.records.delete(key);
      } else {
        this.records.set(key, recent);
      }
    }
  }
}
