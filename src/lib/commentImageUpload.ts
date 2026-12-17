import {
  COMMENT_IMAGE_ALLOWED_MIME_TYPES,
  COMMENT_IMAGE_CLIENT_MAX_EDGE,
  COMMENT_IMAGE_GIF_MAX_BYTES,
  COMMENT_IMAGE_MAX_COUNT,
  COMMENT_IMAGE_STATIC_MAX_BYTES,
  formatCommentImageSize,
} from '../shared/commentImageRules';
import type { CommentImageRecord } from '../shared/types';
import { api } from './api';

const ALLOWED_SET = new Set<string>(COMMENT_IMAGE_ALLOWED_MIME_TYPES);

async function isGifFileByHeaderOrMime(file: File): Promise<boolean> {
  const mime = (file.type || '').toLowerCase();
  if (mime === 'image/gif') return true;
  if (file.name.toLowerCase().endsWith('.gif')) {
    try {
      const head = new Uint8Array(await file.slice(0, 6).arrayBuffer());
      const sig = String.fromCharCode(...head);
      if (sig === 'GIF87a' || sig === 'GIF89a') return true;
    } catch {
      return false;
    }
  }
  try {
    const head = new Uint8Array(await file.slice(0, 6).arrayBuffer());
    if (head.length === 6) {
      const sig = String.fromCharCode(...head);
      return sig === 'GIF87a' || sig === 'GIF89a';
    }
  } catch {
    // ignore slice errors
  }
  return false;
}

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
      reject(new Error('无法读取该图片，请更换 JPG、PNG、WebP 或 GIF 图片'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * 上传前客户端预处理：
 * - GIF 动图：跳过 Canvas 重绘，校验合法尺寸与 <= 3MB 体积后原文件直传，100% 保留动画帧；
 * - 静态图（JPG/PNG/WebP）：缩放最长边 <= 1440px，压至 WebP/JPEG 且 <= 2MB。
 */
export async function compressCommentImageFile(file: File): Promise<Blob> {
  const mime = (file.type || '').toLowerCase();
  const isGif = await isGifFileByHeaderOrMime(file);

  if (!isGif && mime && !ALLOWED_SET.has(mime) && !mime.startsWith('image/')) {
    throw new Error('仅支持上传 JPG、PNG、WebP 或 GIF 格式的图片');
  }

  if (isGif) {
    if (file.size > COMMENT_IMAGE_GIF_MAX_BYTES) {
      throw new Error(
        `GIF 动图不能超过 ${formatCommentImageSize(COMMENT_IMAGE_GIF_MAX_BYTES)}，请压缩或裁剪后再上传`,
      );
    }
    const img = await loadFileToImage(file);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      throw new Error('GIF 尺寸无效，请更换动图');
    }
    if (mime === 'image/gif') return file;
    return new Blob([file], { type: 'image/gif' });
  }

  if (file.size > COMMENT_IMAGE_STATIC_MAX_BYTES * 8) {
    throw new Error('原始图片过大，请选择 16MB 以内的图片');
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

  // 小静态图直接上传，避免二次有损压缩
  if (scale === 1 && file.size <= 450 * 1024 && ALLOWED_SET.has(mime)) {
    return file;
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if (file.size <= COMMENT_IMAGE_STATIC_MAX_BYTES && ALLOWED_SET.has(mime)) {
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
  if (blob && blob.size > COMMENT_IMAGE_STATIC_MAX_BYTES) {
    blob = await canvasToBlob(canvas, 'image/jpeg', 0.7);
  }
  if (!blob) {
    throw new Error('图片压缩失败，请重试');
  }
  if (blob.size > COMMENT_IMAGE_STATIC_MAX_BYTES) {
    throw new Error(
      `图片压缩后仍超过 ${formatCommentImageSize(COMMENT_IMAGE_STATIC_MAX_BYTES)}，请更换较小图片`,
    );
  }
  return blob;
}

export async function uploadSingleCommentImageFile(file: File): Promise<CommentImageRecord> {
  const prepared = await compressCommentImageFile(file);
  const res = await api.uploadCommentImage(prepared);
  return res.image;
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
      const image = await uploadSingleCommentImageFile(file);
      uploaded.push(image);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : '图片上传失败');
    }
  }

  return { uploaded, errors };
}
