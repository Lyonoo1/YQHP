import {
  HIGHLIGHT_MEDIA_MAX_DIMENSION,
  HIGHLIGHT_MEDIA_MIN_BYTES,
  HIGHLIGHT_MEDIA_MIN_DIMENSION,
  formatHighlightBytes,
  getHighlightMaxBytesForKind,
} from '../src/shared/highlightsRules';
import type { HighlightMediaKind, HighlightMediaRecord } from '../src/shared/types';
import { inspectAvatarImageBuffer } from './avatarStore';

export type HighlightMediaExt = 'jpg' | 'png' | 'webp' | 'gif' | 'mp4' | 'mov' | 'webm';

export const HIGHLIGHT_EXT_TO_MIME: Record<HighlightMediaExt, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};

export const HIGHLIGHT_HEADER_READ_BYTES = 64 * 1024;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const EBML_SIGNATURE = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);

const ALLOWED_MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'hev1',
  'hvc1',
  'M4V ',
  '3gp4',
  '3gp5',
  '3gp6',
  'dash',
  'msnv',
  'mp71',
]);

const ALLOWED_MOV_BRANDS = new Set(['qt  ']);

export interface InspectedHighlightHeader {
  kind: HighlightMediaKind;
  ext: HighlightMediaExt;
  mimeType: string;
  width: number | null;
  height: number | null;
}

export interface HighlightMediaDbRow {
  id: string;
  uploader_id: string;
  post_id: string | null;
  status: string;
  kind: HighlightMediaKind;
  filename: string;
  mime_type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  duration_sec: number | null;
  poster_filename: string | null;
  poster_bytes: number | null;
  sort_order: number;
  created_at: string;
}

export function sanitizeOptionalDimension(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  const rounded = Math.round(val);
  if (rounded < HIGHLIGHT_MEDIA_MIN_DIMENSION || rounded > HIGHLIGHT_MEDIA_MAX_DIMENSION) {
    return null;
  }
  return rounded;
}

export function sanitizeOptionalDuration(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  if (val < 0 || val > 3600) return null;
  return Math.round(val * 10) / 10;
}

export function mapMediaRowToRecord(row: HighlightMediaDbRow): HighlightMediaRecord {
  return {
    id: row.id,
    kind: row.kind,
    filename: row.filename,
    mimeType: row.mime_type,
    bytes: row.bytes,
    width: row.width ?? null,
    height: row.height ?? null,
    durationSec: row.duration_sec ?? null,
    posterFilename: row.poster_filename ?? null,
    posterBytes: row.poster_bytes ?? 0,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

function parseGifDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 10) return null;
  const header = buf.toString('ascii', 0, 6);
  if (header !== 'GIF87a' && header !== 'GIF89a') return null;
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

function detectIsoBmffVideo(buf: Buffer): { ext: 'mp4' | 'mov'; mimeType: string } | null {
  if (buf.length < 16) return null;
  let offset = 0;
  let scannedBoxes = 0;
  while (offset + 12 <= buf.length && scannedBoxes < 8) {
    let boxSize = buf.readUInt32BE(offset);
    const boxType = buf.toString('ascii', offset + 4, offset + 8);
    if (boxSize === 1 && offset + 16 <= buf.length) {
      const hi = buf.readUInt32BE(offset + 8);
      const lo = buf.readUInt32BE(offset + 12);
      boxSize = hi * 0x100000000 + lo;
    }
    if (boxType === 'ftyp') {
      const end = Math.min(buf.length, offset + Math.max(16, Math.min(boxSize || 64, 512)));
      const majorBrand = buf.toString('ascii', offset + 8, offset + 12);
      const brands = [majorBrand];
      for (let pos = offset + 16; pos + 4 <= end; pos += 4) {
        brands.push(buf.toString('ascii', pos, pos + 4));
      }
      if (brands.some((b) => ALLOWED_MOV_BRANDS.has(b))) {
        return { ext: 'mov', mimeType: HIGHLIGHT_EXT_TO_MIME.mov };
      }
      if (brands.some((b) => ALLOWED_MP4_BRANDS.has(b))) {
        return { ext: 'mp4', mimeType: HIGHLIGHT_EXT_TO_MIME.mp4 };
      }
      return null;
    }
    if (boxSize < 8) break;
    offset += boxSize;
    scannedBoxes += 1;
  }
  return null;
}

function detectWebmVideo(buf: Buffer): { ext: 'webm'; mimeType: string } | null {
  if (buf.length < 16) return null;
  if (!buf.subarray(0, 4).equals(EBML_SIGNATURE)) return null;
  const snippet = buf.subarray(0, Math.min(buf.length, 128)).toString('latin1');
  if (snippet.includes('webm') || snippet.includes('matroska')) {
    return { ext: 'webm', mimeType: HIGHLIGHT_EXT_TO_MIME.webm };
  }
  return null;
}

function isPlausibleJpegHeader(buf: Buffer): boolean {
  if (buf.length < 6 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
    return false;
  }
  const marker = buf[3];
  return (
    (marker >= 0xe0 && marker <= 0xef) ||
    marker === 0xdb ||
    marker === 0xc0 ||
    marker === 0xc2 ||
    marker === 0xfe
  );
}

export function inspectHighlightMediaHeader(
  headerBuf: Buffer,
  expectedKind: HighlightMediaKind,
  totalBytes: number,
  fallbackDims?: { width: number | null; height: number | null },
): { ok: true; media: InspectedHighlightHeader } | { ok: false; status: number; error: string } {
  if (!Buffer.isBuffer(headerBuf) || headerBuf.length < 12) {
    return { ok: false, status: 400, error: '媒体文件头不完整或已损坏' };
  }

  const maxBytes = getHighlightMaxBytesForKind(expectedKind);
  if (totalBytes < HIGHLIGHT_MEDIA_MIN_BYTES) {
    return { ok: false, status: 400, error: '文件过小或内容损坏' };
  }
  if (totalBytes > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `文件大小超过上限（最大 ${formatHighlightBytes(maxBytes)}）`,
    };
  }

  const gifDims = parseGifDimensions(headerBuf);
  if (gifDims) {
    if (expectedKind !== 'gif' && expectedKind !== 'image') {
      return { ok: false, status: 400, error: '文件内容与声明的媒体类型不匹配' };
    }
    if (
      gifDims.width < HIGHLIGHT_MEDIA_MIN_DIMENSION ||
      gifDims.height < HIGHLIGHT_MEDIA_MIN_DIMENSION ||
      gifDims.width > HIGHLIGHT_MEDIA_MAX_DIMENSION ||
      gifDims.height > HIGHLIGHT_MEDIA_MAX_DIMENSION
    ) {
      return { ok: false, status: 400, error: 'GIF 尺寸超出允许范围' };
    }
    return {
      ok: true,
      media: {
        kind: 'gif',
        ext: 'gif',
        mimeType: HIGHLIGHT_EXT_TO_MIME.gif,
        width: gifDims.width,
        height: gifDims.height,
      },
    };
  }

  const isPng = headerBuf.length >= 8 && headerBuf.subarray(0, 8).equals(PNG_SIGNATURE);
  const isWebp =
    headerBuf.length >= 12 &&
    headerBuf.toString('ascii', 0, 4) === 'RIFF' &&
    headerBuf.toString('ascii', 8, 12) === 'WEBP';
  const isJpeg = isPlausibleJpegHeader(headerBuf);

  if (isPng || isWebp || isJpeg) {
    if (expectedKind !== 'image') {
      return { ok: false, status: 400, error: '文件内容与声明的媒体类型不匹配' };
    }
    const inspected = inspectAvatarImageBuffer(headerBuf, {
      minBytes: HIGHLIGHT_MEDIA_MIN_BYTES,
      maxBytes: Math.max(HIGHLIGHT_HEADER_READ_BYTES, maxBytes),
      minDimension: HIGHLIGHT_MEDIA_MIN_DIMENSION,
      maxDimension: HIGHLIGHT_MEDIA_MAX_DIMENSION,
    });
    if (inspected.ok) {
      return {
        ok: true,
        media: {
          kind: 'image',
          ext: inspected.image.ext,
          mimeType: inspected.image.mimeType,
          width: inspected.image.width,
          height: inspected.image.height,
        },
      };
    }
    if (isJpeg && totalBytes > HIGHLIGHT_HEADER_READ_BYTES) {
      return {
        ok: true,
        media: {
          kind: 'image',
          ext: 'jpg',
          mimeType: HIGHLIGHT_EXT_TO_MIME.jpg,
          width: fallbackDims?.width ?? null,
          height: fallbackDims?.height ?? null,
        },
      };
    }
    return { ok: false, status: 400, error: inspected.error };
  }

  const isoVideo = detectIsoBmffVideo(headerBuf);
  if (isoVideo) {
    if (expectedKind !== 'video') {
      return { ok: false, status: 400, error: '文件内容与声明的媒体类型不匹配' };
    }
    return {
      ok: true,
      media: {
        kind: 'video',
        ext: isoVideo.ext,
        mimeType: isoVideo.mimeType,
        width: fallbackDims?.width ?? null,
        height: fallbackDims?.height ?? null,
      },
    };
  }

  const webmVideo = detectWebmVideo(headerBuf);
  if (webmVideo) {
    if (expectedKind !== 'video') {
      return { ok: false, status: 400, error: '文件内容与声明的媒体类型不匹配' };
    }
    return {
      ok: true,
      media: {
        kind: 'video',
        ext: webmVideo.ext,
        mimeType: webmVideo.mimeType,
        width: fallbackDims?.width ?? null,
        height: fallbackDims?.height ?? null,
      },
    };
  }

  return {
    ok: false,
    status: 400,
    error: '不支持或伪装的文件格式，仅支持 JPG/PNG/WebP/GIF 图片与 MP4/MOV/WebM 视频',
  };
}
