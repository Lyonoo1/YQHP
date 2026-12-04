import {
  AVATAR_CLIENT_MAX_INPUT_BYTES,
  AVATAR_CLIENT_MAX_SOURCE_DIMENSION,
  AVATAR_MAX_BYTES,
  AVATAR_MIN_BYTES,
  buildAvatarCompressionSteps,
  validateAvatarDimensions,
  validateAvatarFileMeta,
} from '../shared/avatarRules';
import type { AvatarCropRect } from './avatarCrop';

export interface LoadedAvatarSource {
  file: File;
  sourceUrl: string;
  naturalWidth: number;
  naturalHeight: number;
}

export interface PreparedAvatarUpload {
  blob: Blob;
  mimeType: string;
  previewUrl: string;
  width: number;
  height: number;
  originalBytes: number;
  processedBytes: number;
  autoCompressed: boolean;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败，请确认文件未损坏后重试'));
    img.src = src;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Validates raw file (<= 5 MB, JPG/PNG/WebP) and decodes its natural dimensions so the
 * interactive cropper can display the image immediately. Caller owns revoking `sourceUrl`.
 */
export async function loadAvatarCropSource(file: File): Promise<LoadedAvatarSource> {
  const metaCheck = validateAvatarFileMeta(
    {
      size: file.size,
      type: file.type,
      name: file.name,
    },
    AVATAR_CLIENT_MAX_INPUT_BYTES,
  );
  if (!metaCheck.valid) {
    throw new Error(metaCheck.error);
  }

  const sourceUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(sourceUrl);
    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;

    const dimCheck = validateAvatarDimensions(
      naturalWidth,
      naturalHeight,
      AVATAR_CLIENT_MAX_SOURCE_DIMENSION,
    );
    if (!dimCheck.valid) {
      URL.revokeObjectURL(sourceUrl);
      throw new Error(dimCheck.error);
    }

    return {
      file,
      sourceUrl,
      naturalWidth,
      naturalHeight,
    };
  } catch (err) {
    URL.revokeObjectURL(sourceUrl);
    throw err;
  }
}

async function encodeCroppedAvatarImage(
  img: HTMLImageElement,
  file: File,
  naturalWidth: number,
  naturalHeight: number,
  customCrop?: AvatarCropRect,
): Promise<PreparedAvatarUpload> {
  const fallbackSize = Math.min(naturalWidth, naturalHeight);
  let sx = Math.floor((naturalWidth - fallbackSize) / 2);
  let sy = Math.floor((naturalHeight - fallbackSize) / 2);
  let cropSize = fallbackSize;

  if (customCrop) {
    const clampedSize = Math.max(
      1,
      Math.min(naturalWidth, naturalHeight, Math.round(customCrop.sSize)),
    );
    sx = Math.min(Math.max(0, Math.round(customCrop.sx)), Math.max(0, naturalWidth - clampedSize));
    sy = Math.min(Math.max(0, Math.round(customCrop.sy)), Math.max(0, naturalHeight - clampedSize));
    cropSize = clampedSize;
  }

  const steps = buildAvatarCompressionSteps(cropSize, file.type, file.size);

  const canvas = document.createElement('canvas');
  let renderedSize = 0;
  let renderedOpaqueBg = false;
  let finalBlob: Blob | null = null;
  let finalSize = Math.min(cropSize, 512);

  for (const step of steps) {
    const needsOpaqueBg = step.mimeType === 'image/jpeg';
    if (renderedSize !== step.size || renderedOpaqueBg !== needsOpaqueBg) {
      canvas.width = step.size;
      canvas.height = step.size;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (needsOpaqueBg) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, step.size, step.size);
      } else {
        ctx.clearRect(0, 0, step.size, step.size);
      }
      ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, step.size, step.size);
      renderedSize = step.size;
      renderedOpaqueBg = needsOpaqueBg;
    }

    const candidate = await canvasToBlob(canvas, step.mimeType, step.quality);
    if (
      candidate &&
      candidate.type === step.mimeType &&
      candidate.size >= AVATAR_MIN_BYTES &&
      candidate.size <= AVATAR_MAX_BYTES
    ) {
      finalBlob = candidate;
      finalSize = step.size;
      break;
    }
  }

  if (!finalBlob) {
    if (
      !customCrop &&
      naturalWidth <= 2048 &&
      naturalHeight <= 2048 &&
      file.size >= AVATAR_MIN_BYTES &&
      file.size <= AVATAR_MAX_BYTES
    ) {
      finalBlob = file;
      finalSize = cropSize;
    } else {
      throw new Error('图片处理失败，请更换一张较小的图片重试');
    }
  }

  const previewUrl = URL.createObjectURL(finalBlob);
  return {
    blob: finalBlob,
    mimeType: finalBlob.type || file.type,
    previewUrl,
    width: finalSize,
    height: finalSize,
    originalBytes: file.size,
    processedBytes: finalBlob.size,
    autoCompressed: file.size > AVATAR_MAX_BYTES,
  };
}

/**
 * Crops an already validated/loaded avatar source to the user-selected square region
 * and silently compresses it into the safe <= 2 MB server upload budget.
 */
export async function renderCroppedAvatarUpload(
  source: LoadedAvatarSource,
  cropRect: AvatarCropRect,
): Promise<PreparedAvatarUpload> {
  const img = await loadImageElement(source.sourceUrl);
  return encodeCroppedAvatarImage(
    img,
    source.file,
    source.naturalWidth,
    source.naturalHeight,
    cropRect,
  );
}

/**
 * Validates raw file up to 5 MB and safe formats (JPG/PNG/WebP),
 * then crops (custom or center-square) and compresses it down to <= 2 MB (<= 512x512).
 */
export async function prepareAvatarUpload(
  file: File,
  customCrop?: AvatarCropRect,
): Promise<PreparedAvatarUpload> {
  const source = await loadAvatarCropSource(file);
  try {
    const img = await loadImageElement(source.sourceUrl);
    return await encodeCroppedAvatarImage(
      img,
      source.file,
      source.naturalWidth,
      source.naturalHeight,
      customCrop,
    );
  } finally {
    URL.revokeObjectURL(source.sourceUrl);
  }
}
