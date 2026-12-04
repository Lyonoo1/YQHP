export const AVATAR_CROP_MIN_ZOOM = 1;
export const AVATAR_CROP_MAX_ZOOM = 3;

export interface AvatarCropRect {
  sx: number;
  sy: number;
  sSize: number;
}

export interface AvatarCropOffset {
  x: number;
  y: number;
}

export interface AvatarBaseDisplaySize {
  width: number;
  height: number;
}

export function clampAvatarZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return AVATAR_CROP_MIN_ZOOM;
  return Math.min(AVATAR_CROP_MAX_ZOOM, Math.max(AVATAR_CROP_MIN_ZOOM, zoom));
}

/**
 * Computes the base CSS pixel dimensions of an image fitted with "cover" semantics
 * inside a square crop frame of `frameSize × frameSize` at zoom = 1.
 */
export function computeBaseImageSize(
  naturalWidth: number,
  naturalHeight: number,
  frameSize: number,
): AvatarBaseDisplaySize {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    !Number.isFinite(frameSize) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    frameSize <= 0
  ) {
    return { width: Math.max(1, frameSize || 1), height: Math.max(1, frameSize || 1) };
  }
  const coverScale = Math.max(frameSize / naturalWidth, frameSize / naturalHeight);
  return {
    width: naturalWidth * coverScale,
    height: naturalHeight * coverScale,
  };
}

/**
 * Clamps pan offsets (in CSS pixels from the center of the crop frame) so the scaled image
 * always completely covers the square crop frame with no empty border gaps.
 */
export function clampCropOffset(
  offsetX: number,
  offsetY: number,
  naturalWidth: number,
  naturalHeight: number,
  frameSize: number,
  zoom: number,
): AvatarCropOffset {
  const safeZoom = clampAvatarZoom(zoom);
  const base = computeBaseImageSize(naturalWidth, naturalHeight, frameSize);
  const scaledWidth = base.width * safeZoom;
  const scaledHeight = base.height * safeZoom;
  const maxOffsetX = Math.max(0, (scaledWidth - frameSize) / 2);
  const maxOffsetY = Math.max(0, (scaledHeight - frameSize) / 2);

  const safeX = Number.isFinite(offsetX) ? offsetX : 0;
  const safeY = Number.isFinite(offsetY) ? offsetY : 0;

  const x = Math.min(maxOffsetX, Math.max(-maxOffsetX, safeX));
  const y = Math.min(maxOffsetY, Math.max(-maxOffsetY, safeY));

  return {
    x: x === 0 ? 0 : x,
    y: y === 0 ? 0 : y,
  };
}

/**
 * Adjusts pan offset proportionally when changing zoom so the currently framed center stays anchored.
 */
export function adjustOffsetForZoom(
  offset: AvatarCropOffset,
  fromZoom: number,
  toZoom: number,
  naturalWidth: number,
  naturalHeight: number,
  frameSize: number,
): AvatarCropOffset {
  const safeFrom = clampAvatarZoom(fromZoom);
  const safeTo = clampAvatarZoom(toZoom);
  const ratio = safeTo / safeFrom;
  return clampCropOffset(
    offset.x * ratio,
    offset.y * ratio,
    naturalWidth,
    naturalHeight,
    frameSize,
    safeTo,
  );
}

/**
 * Maps the visible square crop frame back to exact source-image pixel coordinates
 * `{ sx, sy, sSize }` ready for `ctx.drawImage(img, sx, sy, sSize, sSize, ...)`.
 */
export function computeSourceCropRect(
  naturalWidth: number,
  naturalHeight: number,
  frameSize: number,
  zoom: number,
  offsetX: number,
  offsetY: number,
): AvatarCropRect {
  const safeZoom = clampAvatarZoom(zoom);
  const clamped = clampCropOffset(
    offsetX,
    offsetY,
    naturalWidth,
    naturalHeight,
    frameSize,
    safeZoom,
  );
  const base = computeBaseImageSize(naturalWidth, naturalHeight, frameSize);
  const scaledWidth = base.width * safeZoom;
  const scaledHeight = base.height * safeZoom;

  // Displayed image top-left relative to the crop frame's top-left (0, 0)
  const imgLeft = frameSize / 2 + clamped.x - scaledWidth / 2;
  const imgTop = frameSize / 2 + clamped.y - scaledHeight / 2;

  const pxPerDisplayX = naturalWidth / scaledWidth;
  const pxPerDisplayY = naturalHeight / scaledHeight;

  const rawSize = Math.min(naturalWidth, naturalHeight) / safeZoom;
  const sSize = Math.max(1, Math.min(naturalWidth, naturalHeight, rawSize));

  const rawSx = -imgLeft * pxPerDisplayX;
  const rawSy = -imgTop * pxPerDisplayY;

  const sx = Math.min(Math.max(0, rawSx), Math.max(0, naturalWidth - sSize));
  const sy = Math.min(Math.max(0, rawSy), Math.max(0, naturalHeight - sSize));

  return {
    sx: Math.round(sx),
    sy: Math.round(sy),
    sSize: Math.max(1, Math.round(sSize)),
  };
}
