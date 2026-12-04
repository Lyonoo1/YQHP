import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustOffsetForZoom,
  AVATAR_CROP_MAX_ZOOM,
  AVATAR_CROP_MIN_ZOOM,
  clampAvatarZoom,
  clampCropOffset,
  computeBaseImageSize,
  computeSourceCropRect,
} from './avatarCrop';

test('computeBaseImageSize fits landscape, portrait, and square images with cover semantics', () => {
  // 1200x600 landscape inside 300x300 -> height=300, width=600
  assert.deepEqual(computeBaseImageSize(1200, 600, 300), { width: 600, height: 300 });
  // 600x1200 portrait inside 300x300 -> width=300, height=600
  assert.deepEqual(computeBaseImageSize(600, 1200, 300), { width: 300, height: 600 });
  // 800x800 square inside 280x280 -> 280x280
  assert.deepEqual(computeBaseImageSize(800, 800, 280), { width: 280, height: 280 });
});

test('clampCropOffset prevents exposing empty gaps around the crop frame', () => {
  // 1200x600 in 300x300 at zoom=1 -> scaled is 600x300 -> maxOffsetX = 150, maxOffsetY = 0
  assert.deepEqual(clampCropOffset(500, 80, 1200, 600, 300, 1), { x: 150, y: 0 });
  assert.deepEqual(clampCropOffset(-500, -80, 1200, 600, 300, 1), { x: -150, y: 0 });

  // At zoom=2 -> scaled is 1200x600 -> maxOffsetX = 450, maxOffsetY = 150
  assert.deepEqual(clampCropOffset(999, 999, 1200, 600, 300, 2), { x: 450, y: 150 });
  assert.deepEqual(clampCropOffset(-999, -999, 1200, 600, 300, 2), { x: -450, y: -150 });
});

test('computeSourceCropRect accurately maps center, left/right pan, and zoom to source pixels', () => {
  // 1200x600 landscape at zoom=1, center (0,0) -> sx=300, sy=0, sSize=600
  assert.deepEqual(computeSourceCropRect(1200, 600, 300, 1, 0, 0), {
    sx: 300,
    sy: 0,
    sSize: 600,
  });

  // Drag image right (+150px) -> reveals left half of image (sx=0..600)
  assert.deepEqual(computeSourceCropRect(1200, 600, 300, 1, 150, 0), {
    sx: 0,
    sy: 0,
    sSize: 600,
  });

  // Drag image left (-150px) -> reveals right half of image (sx=600..1200)
  assert.deepEqual(computeSourceCropRect(1200, 600, 300, 1, -150, 0), {
    sx: 600,
    sy: 0,
    sSize: 600,
  });

  // Zoom=2 on 1000x1000 square at center -> sSize=500, sx=250, sy=250
  assert.deepEqual(computeSourceCropRect(1000, 1000, 300, 2, 0, 0), {
    sx: 250,
    sy: 250,
    sSize: 500,
  });

  // Zoom=2 dragged to bottom-right corner (+150, +150) -> top-left quadrant (sx=0, sy=0, sSize=500)
  assert.deepEqual(computeSourceCropRect(1000, 1000, 300, 2, 150, 150), {
    sx: 0,
    sy: 0,
    sSize: 500,
  });
});

test('adjustOffsetForZoom preserves focus point and clamps cleanly when zooming out', () => {
  assert.equal(clampAvatarZoom(0.2), AVATAR_CROP_MIN_ZOOM);
  assert.equal(clampAvatarZoom(9), AVATAR_CROP_MAX_ZOOM);

  // Square 1000x1000 in 300x300: zoomed to 2 with offset (150, 150), zoom back to 1 -> must clamp to (0, 0)
  assert.deepEqual(adjustOffsetForZoom({ x: 150, y: 150 }, 2, 1, 1000, 1000, 300), {
    x: 0,
    y: 0,
  });

  // Zooming in from 1 to 2 on 1200x600 at offset (100, 0) scales offset to (200, 0)
  assert.deepEqual(adjustOffsetForZoom({ x: 100, y: 0 }, 1, 2, 1200, 600, 300), {
    x: 200,
    y: 0,
  });
});
