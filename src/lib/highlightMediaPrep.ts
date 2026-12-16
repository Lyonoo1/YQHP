import {
  HIGHLIGHT_GIF_MAX_BYTES,
  HIGHLIGHT_IMAGE_CLIENT_MAX_EDGE,
  HIGHLIGHT_IMAGE_MAX_BYTES,
  HIGHLIGHT_POSTER_MAX_BYTES,
  HIGHLIGHT_VIDEO_MAX_BYTES,
  formatHighlightBytes,
} from '../shared/highlightsRules';
import type { HighlightMediaKind } from '../shared/types';

export interface PreparedHighlightMedia {
  kind: HighlightMediaKind;
  blob: Blob;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  posterBlob: Blob | null;
  previewUrl: string;
  posterPreviewUrl: string | null;
}

const STATIC_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VIDEO_EXT_RE = /\.(mp4|mov|m4v|webm)$/i;
const GIF_EXT_RE = /\.gif$/i;

export function detectHighlightFileKind(file: File): HighlightMediaKind | null {
  const mime = (file.type || '').toLowerCase();
  const name = file.name || '';
  if (mime === 'image/gif' || GIF_EXT_RE.test(name)) {
    return 'gif';
  }
  if (mime.startsWith('video/') || VIDEO_EXT_RE.test(name)) {
    return 'video';
  }
  if (mime.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|bmp)$/i.test(name)) {
    return 'image';
  }
  return null;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法读取该图片，请更换 JPG、PNG、WebP 或 GIF'));
    img.src = src;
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

async function prepareStaticImage(file: File): Promise<PreparedHighlightMedia> {
  if (file.size > HIGHLIGHT_IMAGE_MAX_BYTES * 5) {
    throw new Error('原图体积过大，请选择 25MB 以内的图片');
  }

  const rawUrl = URL.createObjectURL(file);
  let img: HTMLImageElement;
  try {
    img = await loadImageElement(rawUrl);
  } finally {
    URL.revokeObjectURL(rawUrl);
  }

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) {
    throw new Error('图片尺寸无效，请重新选择');
  }

  const maxEdge = Math.max(srcW, srcH);
  const scale = maxEdge > HIGHLIGHT_IMAGE_CLIENT_MAX_EDGE ? HIGHLIGHT_IMAGE_CLIENT_MAX_EDGE / maxEdge : 1;
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));
  const mime = (file.type || '').toLowerCase();

  // Already within size & dimension limits and valid format -> upload original untouched (zero quality loss)
  if (scale === 1 && file.size <= 2 * 1024 * 1024 && STATIC_IMAGE_MIMES.has(mime)) {
    return {
      kind: 'image',
      blob: file,
      width: srcW,
      height: srcH,
      durationSec: null,
      posterBlob: null,
      previewUrl: URL.createObjectURL(file),
      posterPreviewUrl: null,
    };
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    if (file.size <= HIGHLIGHT_IMAGE_MAX_BYTES && STATIC_IMAGE_MIMES.has(mime)) {
      return {
        kind: 'image',
        blob: file,
        width: srcW,
        height: srcH,
        durationSec: null,
        posterBlob: null,
        previewUrl: URL.createObjectURL(file),
        posterPreviewUrl: null,
      };
    }
    throw new Error('当前浏览器不支持图片压缩，请更换较小图片');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  let blob = await canvasToBlob(canvas, 'image/webp', 0.9);
  if (!blob || blob.type !== 'image/webp') {
    blob = await canvasToBlob(canvas, 'image/jpeg', 0.92);
  }
  if (blob && blob.size > HIGHLIGHT_IMAGE_MAX_BYTES) {
    blob = await canvasToBlob(canvas, 'image/jpeg', 0.78);
  }
  if (!blob) {
    throw new Error('图片压缩失败，请重试');
  }
  if (blob.size > HIGHLIGHT_IMAGE_MAX_BYTES) {
    throw new Error(`图片压缩后仍超过 ${formatHighlightBytes(HIGHLIGHT_IMAGE_MAX_BYTES)}`);
  }

  return {
    kind: 'image',
    blob,
    width: targetW,
    height: targetH,
    durationSec: null,
    posterBlob: null,
    previewUrl: URL.createObjectURL(blob),
    posterPreviewUrl: null,
  };
}

async function prepareGif(file: File): Promise<PreparedHighlightMedia> {
  if (file.size > HIGHLIGHT_GIF_MAX_BYTES) {
    throw new Error(`GIF 动图不能超过 ${formatHighlightBytes(HIGHLIGHT_GIF_MAX_BYTES)}`);
  }
  const previewUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(previewUrl);
    return {
      kind: 'gif',
      blob: file,
      width: img.naturalWidth || null,
      height: img.naturalHeight || null,
      durationSec: null,
      posterBlob: null,
      previewUrl,
      posterPreviewUrl: null,
    };
  } catch (err) {
    URL.revokeObjectURL(previewUrl);
    throw err;
  }
}

async function extractVideoMetaAndPoster(file: File): Promise<{
  width: number | null;
  height: number | null;
  durationSec: number | null;
  posterBlob: Blob | null;
}> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';

  try {
    const result = await new Promise<{
      width: number | null;
      height: number | null;
      durationSec: number | null;
      posterBlob: Blob | null;
    }>((resolve) => {
      let settled = false;
      const finish = (data: {
        width: number | null;
        height: number | null;
        durationSec: number | null;
        posterBlob: Blob | null;
      }) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(data);
      };

      const timer = window.setTimeout(() => {
        finish({
          width: video.videoWidth || null,
          height: video.videoHeight || null,
          durationSec: Number.isFinite(video.duration) ? Math.round(video.duration * 10) / 10 : null,
          posterBlob: null,
        });
      }, 4000);

      const captureFrame = async () => {
        const vw = video.videoWidth || 0;
        const vh = video.videoHeight || 0;
        const dur = Number.isFinite(video.duration) ? Math.round(video.duration * 10) / 10 : null;
        if (!vw || !vh) {
          finish({ width: null, height: null, durationSec: dur, posterBlob: null });
          return;
        }
        try {
          const maxEdge = Math.max(vw, vh);
          const scale = maxEdge > 960 ? 960 / maxEdge : 1;
          const cw = Math.max(1, Math.round(vw * scale));
          const ch = Math.max(1, Math.round(vh * scale));
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          let posterBlob: Blob | null = null;
          if (ctx) {
            ctx.drawImage(video, 0, 0, cw, ch);
            posterBlob = await canvasToBlob(canvas, 'image/webp', 0.8);
            if (!posterBlob || posterBlob.type !== 'image/webp') {
              posterBlob = await canvasToBlob(canvas, 'image/jpeg', 0.82);
            }
            if (posterBlob && posterBlob.size > HIGHLIGHT_POSTER_MAX_BYTES) {
              posterBlob = await canvasToBlob(canvas, 'image/jpeg', 0.62);
            }
            if (posterBlob && posterBlob.size > HIGHLIGHT_POSTER_MAX_BYTES) {
              posterBlob = null;
            }
          }
          finish({ width: vw, height: vh, durationSec: dur, posterBlob });
        } catch {
          finish({ width: vw, height: vh, durationSec: dur, posterBlob: null });
        }
      };

      video.onloadedmetadata = () => {
        const dur = Number.isFinite(video.duration) ? video.duration : 0;
        const seekTo = dur > 0.3 ? Math.min(0.2, dur * 0.1) : 0;
        if (seekTo > 0) {
          video.onseeked = () => {
            void captureFrame();
          };
          try {
            video.currentTime = seekTo;
          } catch {
            void captureFrame();
          }
        } else {
          video.onloadeddata = () => {
            void captureFrame();
          };
          if (video.readyState >= 2) {
            void captureFrame();
          }
        }
      };

      video.onerror = () => {
        // Graceful degradation: still allow upload even if browser cannot decode codec (e.g. HEVC MOV)
        finish({ width: null, height: null, durationSec: null, posterBlob: null });
      };

      video.src = objectUrl;
      video.load();
    });
    return result;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

async function prepareVideo(file: File): Promise<PreparedHighlightMedia> {
  if (file.size > HIGHLIGHT_VIDEO_MAX_BYTES) {
    throw new Error(`单个视频不能超过 ${formatHighlightBytes(HIGHLIGHT_VIDEO_MAX_BYTES)}`);
  }
  const { width, height, durationSec, posterBlob } = await extractVideoMetaAndPoster(file);
  const posterPreviewUrl = posterBlob ? URL.createObjectURL(posterBlob) : null;
  return {
    kind: 'video',
    blob: file,
    width,
    height,
    durationSec,
    posterBlob,
    previewUrl: posterPreviewUrl ?? '',
    posterPreviewUrl,
  };
}

export async function prepareHighlightFile(file: File): Promise<PreparedHighlightMedia> {
  const kind = detectHighlightFileKind(file);
  if (!kind) {
    throw new Error('仅支持图片（JPG/PNG/WebP）、GIF 动图和视频（MP4/MOV/WebM）');
  }
  if (kind === 'gif') return prepareGif(file);
  if (kind === 'video') return prepareVideo(file);
  return prepareStaticImage(file);
}
