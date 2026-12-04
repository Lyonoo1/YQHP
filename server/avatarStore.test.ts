import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AvatarFileStore,
  AvatarUploadRateLimiter,
  inspectAvatarImageBuffer,
} from './avatarStore';
import { AVATAR_MAX_BYTES } from '../src/shared/avatarRules';

function makeMinimalPng(width: number, height: number, extraPadding = 80): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.alloc(4);
  ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA
  const ihdrCrc = Buffer.alloc(4);
  const pad = Buffer.alloc(extraPadding, 0x00);
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, ihdrCrc, pad]);
}

function makeMinimalJpeg(width: number, height: number, extraPadding = 80): Buffer {
  // SOI + APP0 + SOF0 + EOI
  const soi = Buffer.from([0xff, 0xd8]);
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  const sof0 = Buffer.alloc(11);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(9, 2); // length
  sof0[4] = 8; // precision
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3; // components
  sof0[10] = 0x01;
  const eoi = Buffer.from([0xff, 0xd9]);
  const pad = Buffer.alloc(extraPadding, 0x00);
  return Buffer.concat([soi, app0, sof0, pad, eoi]);
}

function makeMinimalWebpVp8x(width: number, height: number, extraPadding = 80): Buffer {
  const body = Buffer.alloc(30 + extraPadding);
  body.write('RIFF', 0, 'ascii');
  body.writeUInt32LE(body.length - 8, 4);
  body.write('WEBP', 8, 'ascii');
  body.write('VP8X', 12, 'ascii');
  body.writeUInt32LE(10, 16);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  body[24] = wMinus1 & 0xff;
  body[25] = (wMinus1 >> 8) & 0xff;
  body[26] = (wMinus1 >> 16) & 0xff;
  body[27] = hMinus1 & 0xff;
  body[28] = (hMinus1 >> 8) & 0xff;
  body[29] = (hMinus1 >> 16) & 0xff;
  return body;
}

test('inspectAvatarImageBuffer validates PNG, JPEG, and WebP headers and dimensions', () => {
  const pngRes = inspectAvatarImageBuffer(makeMinimalPng(256, 256));
  assert.equal(pngRes.ok, true);
  if (pngRes.ok) {
    assert.equal(pngRes.image.ext, 'png');
    assert.equal(pngRes.image.mimeType, 'image/png');
    assert.equal(pngRes.image.width, 256);
    assert.equal(pngRes.image.height, 256);
  }

  const jpgRes = inspectAvatarImageBuffer(makeMinimalJpeg(512, 384));
  assert.equal(jpgRes.ok, true);
  if (jpgRes.ok) {
    assert.equal(jpgRes.image.ext, 'jpg');
    assert.equal(jpgRes.image.mimeType, 'image/jpeg');
    assert.equal(jpgRes.image.width, 512);
    assert.equal(jpgRes.image.height, 384);
  }

  const webpRes = inspectAvatarImageBuffer(makeMinimalWebpVp8x(400, 400));
  assert.equal(webpRes.ok, true);
  if (webpRes.ok) {
    assert.equal(webpRes.image.ext, 'webp');
    assert.equal(webpRes.image.mimeType, 'image/webp');
    assert.equal(webpRes.image.width, 400);
    assert.equal(webpRes.image.height, 400);
  }
});

test('inspectAvatarImageBuffer rejects SVG, text, too-small, oversized, and decompression-bomb images', () => {
  // Reject SVG script payload
  const svgBuf = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><script>alert(1)</script></svg>' +
      ' '.repeat(60),
    'utf8',
  );
  const svgRes = inspectAvatarImageBuffer(svgBuf);
  assert.equal(svgRes.ok, false);

  // Reject tiny buffer (< 100 bytes)
  const tinyRes = inspectAvatarImageBuffer(makeMinimalPng(128, 128, 0));
  assert.equal(tinyRes.ok, false);

  // Reject > 2MB buffer with HTTP 413
  const hugePng = makeMinimalPng(512, 512, AVATAR_MAX_BYTES + 10);
  const hugeRes = inspectAvatarImageBuffer(hugePng);
  assert.equal(hugeRes.ok, false);
  if (!hugeRes.ok) {
    assert.equal(hugeRes.status, 413);
  }

  // Reject low-res (< 32x32)
  const lowRes = inspectAvatarImageBuffer(makeMinimalPng(16, 16));
  assert.equal(lowRes.ok, false);

  // Reject decompression bomb (> 2048x2048)
  const bombRes = inspectAvatarImageBuffer(makeMinimalPng(12000, 12000));
  assert.equal(bombRes.ok, false);
});

test('AvatarFileStore saves, reads, enforces path confinement, and deletes files safely', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avatar-store-test-'));
  try {
    const fileStore = new AvatarFileStore(tmpDir);
    const pngBuf = makeMinimalPng(128, 128);
    const saved = fileStore.save(pngBuf);
    assert.equal(saved.ok, true);
    if (!saved.ok) return;

    assert.match(saved.avatar.filename, /^[a-f0-9]{32}\.png$/);
    assert.equal(saved.avatar.preset, `upload:${saved.avatar.filename}`);

    const readBack = fileStore.read(saved.avatar.filename);
    assert.ok(readBack);
    assert.equal(readBack.mimeType, 'image/png');
    assert.equal(readBack.buffer.equals(pngBuf), true);

    // Path traversal attempts must return null
    assert.equal(fileStore.read('../package.json'), null);
    assert.equal(fileStore.read('../../etc/passwd'), null);
    assert.equal(fileStore.read('not-valid.png'), null);

    // Remove by preset deletes file from disk
    assert.equal(fileStore.remove(saved.avatar.preset), true);
    assert.equal(fileStore.read(saved.avatar.filename), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AvatarUploadRateLimiter throttles excessive uploads per window', () => {
  const limiter = new AvatarUploadRateLimiter({ maxPerWindow: 2, windowMs: 60_000 });
  assert.equal(limiter.checkAndRecord('u1', 1000).allowed, true);
  assert.equal(limiter.checkAndRecord('u1', 2000).allowed, true);
  const blocked = limiter.checkAndRecord('u1', 3000);
  assert.equal(blocked.allowed, false);
  // Window expiry restores access
  assert.equal(limiter.checkAndRecord('u1', 62_000).allowed, true);
});

test('ParkHupuStore avatar upload lifecycle, forgery guard, and disk cleanup', async () => {
  const { ParkHupuStore } = await import('./store');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'park-avatar-lifecycle-'));
  try {
    const store = new ParkHupuStore({ dataDir: tmpDir, enableBackgroundTimer: false });
    const reg = store.register({
      nickname: '头像测试员',
      account: 'AVTR01',
      password: 'password123',
      registerAs: 'player',
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;

    // 1. Upload valid PNG avatar
    const png1 = makeMinimalPng(256, 256);
    const up1 = store.uploadUserAvatar(reg.user, png1);
    assert.equal(up1.ok, true);
    if (!up1.ok) return;
    const file1 = up1.avatar.filename;
    assert.ok(store.readUploadedAvatar(file1));

    // Propagates to bootstrap and public activity
    const boot = store.getBootstrap(up1.user);
    assert.equal(boot.currentUser?.avatarPreset, up1.avatar.preset);
    const playerInList = boot.players.find((p) => p.id === up1.user.id);
    assert.equal(playerInList?.avatarPreset, up1.avatar.preset);
    const activity = store.getPublicPlayerActivity(up1.user.id);
    assert.equal(activity.ok, true);
    if (activity.ok) {
      assert.equal(activity.activity.user.avatarPreset, up1.avatar.preset);
    }

    // 2. Updating nickname while preserving own uploaded avatar keeps file intact
    const keepRes = store.updateProfile(up1.user, {
      nickname: '头像测试员2',
      avatarPreset: up1.avatar.preset,
    });
    assert.equal(keepRes.ok, true);
    if (keepRes.ok) {
      assert.equal(keepRes.user.avatarPreset, up1.avatar.preset);
    }
    assert.ok(store.readUploadedAvatar(file1));

    // 3. Forging another upload:... string in updateProfile is rejected
    const forgeRes = store.updateProfile(up1.user, {
      avatarPreset: 'upload:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png',
    });
    assert.equal(forgeRes.ok, false);

    // 4. Uploading a second avatar replaces and deletes the first file
    const png2 = makeMinimalPng(512, 512);
    const up2 = store.uploadUserAvatar(up1.user, png2);
    assert.equal(up2.ok, true);
    if (!up2.ok) return;
    assert.equal(store.readUploadedAvatar(file1), null);
    assert.ok(store.readUploadedAvatar(up2.avatar.filename));

    // 5. Switching back to default jersey deletes uploaded avatar file
    const resetRes = store.updateProfile(up2.user, { avatarPreset: '' });
    assert.equal(resetRes.ok, true);
    if (resetRes.ok) {
      assert.equal(resetRes.user.avatarPreset, undefined);
    }
    assert.equal(store.readUploadedAvatar(up2.avatar.filename), null);

    // 6. Re-upload then delete user via super_admin cleans up avatar file on disk
    const up3 = store.uploadUserAvatar(up2.user, makeMinimalPng(128, 128));
    assert.equal(up3.ok, true);
    if (!up3.ok) return;
    assert.ok(store.readUploadedAvatar(up3.avatar.filename));

    const adminLogin = store.devQuickLogin('super_admin');
    assert.equal(adminLogin.ok, true);
    if (!adminLogin.ok) return;

    // Admin updating user nickname while preserving uploaded avatar keeps file intact
    const adminEdit = store.adminUpdateUser(adminLogin.user, up3.user.id, {
      nickname: '头像测试员3',
      avatarPreset: up3.avatar.preset,
    });
    assert.equal(adminEdit.ok, true);
    if (adminEdit.ok) {
      assert.equal(adminEdit.user.avatarPreset, up3.avatar.preset);
    }
    assert.ok(store.readUploadedAvatar(up3.avatar.filename));

    // Admin deleting user removes file from disk
    const delRes = store.adminDeleteUser(adminLogin.user, up3.user.id);
    assert.equal(delRes.ok, true);
    assert.equal(store.readUploadedAvatar(up3.avatar.filename), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
