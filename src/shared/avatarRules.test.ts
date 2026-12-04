import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AVATAR_CLIENT_MAX_INPUT_BYTES,
  AVATAR_MAX_BYTES,
  AVATAR_MAX_DIMENSION,
  AVATAR_MIN_BYTES,
  AVATAR_MIN_DIMENSION,
  buildAvatarCompressionSteps,
  buildUploadedAvatarPreset,
  extractUploadedAvatarFilename,
  formatAvatarFileSize,
  isUploadedAvatarPreset,
  normalizeUploadedAvatarPreset,
  validateAvatarDimensions,
  validateAvatarFileMeta,
} from './avatarRules';

test('uploaded avatar preset validation accepts strict hex filenames and blocks traversal/schemes', () => {
  const validFilename = '0123456789abcdef0123456789abcdef.webp';
  const preset = buildUploadedAvatarPreset(validFilename);
  assert.equal(preset, `upload:${validFilename}`);
  assert.equal(isUploadedAvatarPreset(preset), true);
  assert.equal(normalizeUploadedAvatarPreset(`  UPLOAD:${validFilename.toUpperCase()} `), preset);
  assert.equal(extractUploadedAvatarFilename(preset), validFilename);

  // Reject dangerous or malformed values
  const invalidValues = [
    '',
    'crow_plane',
    'upload:../etc/passwd.png',
    'upload:0123456789abcdef0123456789abcdef.svg',
    'upload:0123456789abcdef0123456789abcdef.gif',
    'upload:short.png',
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
    'https://evil.example/a.png',
  ];
  for (const bad of invalidValues) {
    assert.equal(isUploadedAvatarPreset(bad), false, `should reject ${bad}`);
    assert.equal(extractUploadedAvatarFilename(bad), null, `should return null for ${bad}`);
  }
});

test('validateAvatarFileMeta enforces MIME whitelist and safe byte range', () => {
  assert.equal(
    validateAvatarFileMeta({ size: 120 * 1024, type: 'image/jpeg' }).valid,
    true,
  );
  assert.equal(
    validateAvatarFileMeta({ size: AVATAR_MIN_BYTES, type: 'image/png' }).valid,
    true,
  );
  assert.equal(
    validateAvatarFileMeta({ size: AVATAR_MAX_BYTES, type: 'image/webp' }).valid,
    true,
  );

  // Reject SVG / GIF / arbitrary files
  const svgRes = validateAvatarFileMeta({ size: 2048, type: 'image/svg+xml' });
  assert.equal(svgRes.valid, false);
  const gifRes = validateAvatarFileMeta({ size: 2048, type: 'image/gif' });
  assert.equal(gifRes.valid, false);
  const txtRes = validateAvatarFileMeta({ size: 2048, type: 'text/plain' });
  assert.equal(txtRes.valid, false);

  // Reject too small / empty
  const tinyRes = validateAvatarFileMeta({ size: AVATAR_MIN_BYTES - 1, type: 'image/png' });
  assert.equal(tinyRes.valid, false);
  const emptyRes = validateAvatarFileMeta({ size: 0, type: 'image/png' });
  assert.equal(emptyRes.valid, false);

  // Reject oversized (> 2MB)
  const hugeRes = validateAvatarFileMeta({ size: AVATAR_MAX_BYTES + 1, type: 'image/jpeg' });
  assert.equal(hugeRes.valid, false);
  if (!hugeRes.valid) {
    assert.match(hugeRes.error, /2\.00 MB/);
  }
});

test('validateAvatarDimensions enforces min/max pixel bounds', () => {
  assert.equal(validateAvatarDimensions(AVATAR_MIN_DIMENSION, AVATAR_MIN_DIMENSION).valid, true);
  assert.equal(validateAvatarDimensions(512, 512).valid, true);
  assert.equal(validateAvatarDimensions(AVATAR_MAX_DIMENSION, AVATAR_MAX_DIMENSION).valid, true);

  assert.equal(validateAvatarDimensions(31, 64).valid, false);
  assert.equal(validateAvatarDimensions(64, 16).valid, false);
  assert.equal(validateAvatarDimensions(AVATAR_MAX_DIMENSION + 1, 512).valid, false);
  assert.equal(validateAvatarDimensions(0, 0).valid, false);
});

test('formatAvatarFileSize formats B, KB, and MB cleanly', () => {
  assert.equal(formatAvatarFileSize(512), '512 B');
  assert.equal(formatAvatarFileSize(1536), '1.5 KB');
  assert.equal(formatAvatarFileSize(2 * 1024 * 1024), '2.00 MB');
  assert.equal(formatAvatarFileSize(5 * 1024 * 1024), '5.00 MB');
});

test('validateAvatarFileMeta accepts up to 5MB when using client input limit and rejects >5MB', () => {
  const threeMb = 3 * 1024 * 1024;
  assert.equal(
    validateAvatarFileMeta({ size: threeMb, type: 'image/jpeg' }, AVATAR_CLIENT_MAX_INPUT_BYTES).valid,
    true,
  );
  assert.equal(
    validateAvatarFileMeta(
      { size: AVATAR_CLIENT_MAX_INPUT_BYTES, type: 'image/png' },
      AVATAR_CLIENT_MAX_INPUT_BYTES,
    ).valid,
    true,
  );
  const overFive = validateAvatarFileMeta(
    { size: AVATAR_CLIENT_MAX_INPUT_BYTES + 1, type: 'image/jpeg' },
    AVATAR_CLIENT_MAX_INPUT_BYTES,
  );
  assert.equal(overFive.valid, false);
  if (!overFive.valid) {
    assert.match(overFive.error, /5\.00 MB/);
  }
});

test('buildAvatarCompressionSteps skips lossless PNG for oversized >2MB files and steps down size/quality', () => {
  // Large 3.5MB PNG skips PNG re-export and compresses directly via WebP/JPEG
  const largeSteps = buildAvatarCompressionSteps(2000, 'image/png', 3.5 * 1024 * 1024);
  assert.equal(largeSteps[0]?.size, 512);
  assert.equal(largeSteps[0]?.mimeType, 'image/webp');
  assert.equal(largeSteps.some((s) => s.mimeType === 'image/png'), false);
  assert.equal(largeSteps.some((s) => s.size === 256 && s.mimeType === 'image/jpeg'), true);

  // Small 100KB PNG tries PNG first at native/capped size
  const smallSteps = buildAvatarCompressionSteps(240, 'image/png', 100 * 1024);
  assert.equal(smallSteps[0]?.size, 240);
  assert.equal(smallSteps[0]?.mimeType, 'image/png');
});
