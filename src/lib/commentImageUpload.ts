import {
  COMMENT_IMAGE_ALLOWED_MIME_TYPES,
  COMMENT_IMAGE_CLIENT_MAX_EDGE,
  COMMENT_IMAGE_MAX_BYTES,
  COMMENT_IMAGE_MAX_COUNT,
  formatCommentImageSize,
} from '../shared/commentImageRules';
import type { CommentImageRecord } from '../shared/types';
import { api } from './api';

const ALLOWED_SET = new Set<string>(COMMENT_IMAGE_ALLOWED_MIME_TYPES);

function loadFileToImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('无法读取该图片，请更换 JPG、PNG 或 WebP 图片'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Compress an image file client-side before uploading:
 * - Scales down longest edge to <= 1440px
 * - Prefers WebP / JPEG compression to keep comment images fast on mobile
 */
export async function compressCommentImageFile(file: File): Promise<Blob> {
  const mime = (file.type || '').toLowerCase();
  if (mime && !ALLOWED_SET.has(mime) && !mime.startsWith('image/')) {
    throw new Error('仅支持上传 JPG、PNG 或 WebP 格式的图片');
  }
  if (file.size > COMMENT_IMAGE_MAX_BYTES * 3) {
    throw new Error('原始图片过大，请选择 15MB 以内的图片');
  }

  const img = await loadFileToImage(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) {
    throw new Error('图片尺寸无效，请更换图片');
  }

  const maxEdge = Math.max(srcW, srcH);
  const scale = maxEdge > COMMENT_IMAGE_CLIENT_MAX_EDGE ? COMMENT_IMAGE_CLIENT_MAX_EDGE / maxEdge : 1;
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  // If original file is already small, within target dimensions, and an allowed format, upload directly
  if (scale === 1 && file.size <= 450 * 1024 && ALLOWED_SET.has(mime)) {
    return file;
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if (file.size <= COMMENT_IMAGE_MAX_BYTES && ALLOWED_SET.has(mime)) {
      return file;
    }
    throw new Error('当前浏览器不支持图片压缩，请更换较小图片');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  let blob = await canvasToBlob(canvas, 'image/webp', 0.84);
  if (!blob || blob.type !== 'image/webp') {
    blob = await canvasToBlob(canvas, 'image/jpeg', 0.86);
  }
  if (blob && blob.size > COMMENT_IMAGE_MAX_BYTES) {
    blob = await canvasToBlob(canvas, 'image/jpeg', 0.7);
  }
  if (!blob) {
    throw new Error('图片压缩失败，请重试');
  }
  if (blob.size > COMMENT_IMAGE_MAX_BYTES) {
    throw new Error(`图片压缩后仍超过 ${formatCommentImageSize(COMMENT_IMAGE_MAX_BYTES)}，请更换图片`);
  }
  return blob;
}

export async function uploadCommentImageFiles(
  files: FileList | File[],
  existingCount: number,
): Promise<{ uploaded: CommentImageRecord[]; errors: string[] }> {
  const remaining = Math.max(0, COMMENT_IMAGE_MAX_COUNT - existingCount);
  const list = Array.from(files).slice(0, remaining);
  const uploaded: CommentImageRecord[] = [];
  const errors: string[] = [];

  for (const file of list) {
    try {
      const compressed = await compressCommentImageFile(file);
      const res = await api.uploadCommentImage(compressed);
      uploaded.push(res.image);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : '图片上传失败');
    }
  }

  return { uploaded, errors };
}
