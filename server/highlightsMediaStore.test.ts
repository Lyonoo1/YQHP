import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { openSqliteDatabase } from './db/sqlite';
import { initMainSchema } from './db/mainSchema';
import {
  HighlightsMediaStore,
  inspectHighlightMediaHeader,
} from './highlightsMediaStore';

function makeValidPngBuffer(width = 64, height = 64, totalSize = 1024): Buffer {
  const buf = Buffer.alloc(Math.max(totalSize, 64), 0x11);
  // PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8); // IHDR length
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeValidGifBuffer(width = 120, height = 90, totalSize = 512): Buffer {
  const buf = Buffer.alloc(Math.max(totalSize, 64), 0x00);
  buf.write('GIF89a', 0, 'ascii');
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return buf;
}

function makeValidMp4Buffer(totalSize = 3000): Buffer {
  const buf = Buffer.alloc(Math.max(totalSize, 64), 0x22);
  buf.writeUInt32BE(24, 0); // ftyp box size
  buf.write('ftyp', 4, 'ascii');
  buf.write('isom', 8, 'ascii');
  buf.writeUInt32BE(512, 12);
  buf.write('iso2', 16, 'ascii');
  buf.write('mp41', 20, 'ascii');
  return buf;
}

function makeValidWebmBuffer(totalSize = 1024): Buffer {
  const buf = Buffer.alloc(Math.max(totalSize, 64), 0x00);
  Buffer.from([0x1a, 0x45, 0xdf, 0xa3]).copy(buf, 0);
  buf.write('webm', 24, 'ascii');
  return buf;
}

function createTempMediaStore(options?: {
  totalQuotaBytes?: number;
  chunkBytes?: number;
  tmpTtlMs?: number;
  pendingTtlMs?: number;
}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-hl-media-'));
  const db = openSqliteDatabase(path.join(dir, 'test.db'));
  initMainSchema(db);
  const store = new HighlightsMediaStore(db, dir, options);
  return {
    dir,
    db,
    store,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('header magic inspection accepts valid PNG/GIF/MP4/WebM and rejects disguised HTML/text', () => {
  const png = makeValidPngBuffer(320, 240, 2048);
  const resPng = inspectHighlightMediaHeader(png, 'image', png.length);
  assert.equal(resPng.ok, true);
  if (resPng.ok) {
    assert.equal(resPng.media.ext, 'png');
    assert.equal(resPng.media.width, 320);
    assert.equal(resPng.media.height, 240);
  }

  const gif = makeValidGifBuffer(200, 150, 1024);
  const resGif = inspectHighlightMediaHeader(gif, 'gif', gif.length);
  assert.equal(resGif.ok, true);
  if (resGif.ok) {
    assert.equal(resGif.media.kind, 'gif');
    assert.equal(resGif.media.width, 200);
  }

  const mp4 = makeValidMp4Buffer(4096);
  const resMp4 = inspectHighlightMediaHeader(mp4, 'video', mp4.length);
  assert.equal(resMp4.ok, true);
  if (resMp4.ok) {
    assert.equal(resMp4.media.ext, 'mp4');
    assert.equal(resMp4.media.mimeType, 'video/mp4');
  }

  const webm = makeValidWebmBuffer(2048);
  const resWebm = inspectHighlightMediaHeader(webm, 'video', webm.length);
  assert.equal(resWebm.ok, true);
  if (resWebm.ok) {
    assert.equal(resWebm.media.ext, 'webm');
  }

  // Disguised HTML pretending to be video or image must fail with 400
  const fakeHtml = Buffer.from('<!doctype html><html><script>alert(1)</script></html>'.repeat(4));
  const resFakeVideo = inspectHighlightMediaHeader(fakeHtml, 'video', fakeHtml.length);
  assert.equal(resFakeVideo.ok, false);
  if (!resFakeVideo.ok) assert.equal(resFakeVideo.status, 400);

  const resFakeImage = inspectHighlightMediaHeader(fakeHtml, 'image', fakeHtml.length);
  assert.equal(resFakeImage.ok, false);
  if (!resFakeImage.ok) assert.equal(resFakeImage.status, 400);
});

test('supports out-of-order chunk upload, chunk retry idempotency, oversized 413 guard, and atomic finalize', async () => {
  const { store, cleanup } = createTempMediaStore({ chunkBytes: 1024 });
  try {
    const mp4 = makeValidMp4Buffer(2600); // 3 chunks: 1024, 1024, 552
    const init = store.initUpload('u_1', {
      kind: 'video',
      totalBytes: mp4.length,
      width: 1280,
      height: 720,
      durationSec: 12.5,
    });
    assert.equal(init.ok, true);
    if (!init.ok) return;
    assert.equal(init.data.totalChunks, 3);

    // Oversized chunk triggers 413
    const tooBig = await store.writeChunkStream(
      init.data.uploadId,
      'u_1',
      2,
      Readable.from([Buffer.alloc(900)]),
    );
    assert.equal(tooBig.ok, false);
    if (!tooBig.ok) assert.equal(tooBig.status, 413);

    // Upload out of order: chunk 2 -> chunk 0 -> chunk 1
    const c2 = await store.writeChunkStream(
      init.data.uploadId,
      'u_1',
      2,
      Readable.from([mp4.subarray(2048)]),
    );
    assert.equal(c2.ok, true);

    const c0 = await store.writeChunkStream(
      init.data.uploadId,
      'u_1',
      0,
      Readable.from([mp4.subarray(0, 1024)]),
    );
    assert.equal(c0.ok, true);

    // Re-upload chunk 0 idempotently
    const c0Retry = await store.writeChunkStream(
      init.data.uploadId,
      'u_1',
      0,
      Readable.from([mp4.subarray(0, 1024)]),
    );
    assert.equal(c0Retry.ok, true);

    // Complete before chunk 1 fails with 400
    const premature = store.completeUpload(init.data.uploadId, 'u_1');
    assert.equal(premature.ok, false);

    // Upload chunk 1
    const c1 = await store.writeChunkStream(
      init.data.uploadId,
      'u_1',
      1,
      Readable.from([mp4.subarray(1024, 2048)]),
    );
    assert.equal(c1.ok, true);

    // Complete succeeds
    const done = store.completeUpload(init.data.uploadId, 'u_1');
    assert.equal(done.ok, true);
    if (!done.ok) return;
    assert.equal(done.media.kind, 'video');
    assert.equal(done.media.bytes, mp4.length);
    assert.equal(done.media.durationSec, 12.5);

    const savedBytes = fs.readFileSync(path.join(store.getMediaDir(), done.media.filename));
    assert.equal(savedBytes.equals(mp4), true);

    // Save video poster
    const posterPng = makeValidPngBuffer(320, 180, 512);
    const posterRes = store.saveVideoPoster(done.media.id, 'u_1', posterPng);
    assert.equal(posterRes.ok, true);
    if (posterRes.ok) {
      assert.ok(posterRes.media.posterFilename);
      assert.equal(
        fs.existsSync(path.join(store.getMediaDir(), posterRes.media.posterFilename!)),
        true,
      );
    }
  } finally {
    cleanup();
  }
});

test('enforces disk quota cap (507), immediate cancel cleanup, and orphan sweep', async () => {
  const { store, db, cleanup } = createTempMediaStore({
    chunkBytes: 1024,
    totalQuotaBytes: 3000,
    tmpTtlMs: 1000,
    pendingTtlMs: 1000,
  });
  try {
    // 1. Cancel upload immediately deletes .part and frees quota
    const initA = store.initUpload('u_1', { kind: 'image', totalBytes: 2500 });
    assert.equal(initA.ok, true);
    if (!initA.ok) return;

    // Second upload would exceed 3000B quota -> 507
    const initB = store.initUpload('u_1', { kind: 'image', totalBytes: 1000 });
    assert.equal(initB.ok, false);
    if (!initB.ok) assert.equal(initB.status, 507);

    const partPath = path.join(store.getTmpDir(), `${initA.data.uploadId}.part`);
    assert.equal(fs.existsSync(partPath), true);
    assert.equal(store.cancelUpload(initA.data.uploadId, 'u_1'), true);
    assert.equal(fs.existsSync(partPath), false);

    // Now upload succeeds and becomes pending
    const png = makeValidPngBuffer(64, 64, 1500);
    const initC = store.initUpload('u_1', { kind: 'image', totalBytes: png.length });
    assert.equal(initC.ok, true);
    if (!initC.ok) return;
    await store.writeChunkStream(initC.data.uploadId, 'u_1', 0, Readable.from([png.subarray(0, 1024)]));
    await store.writeChunkStream(initC.data.uploadId, 'u_1', 1, Readable.from([png.subarray(1024)]));
    const doneC = store.completeUpload(initC.data.uploadId, 'u_1');
    assert.equal(doneC.ok, true);
    if (!doneC.ok) return;
    const mediaPath = path.join(store.getMediaDir(), doneC.media.filename);
    assert.equal(fs.existsSync(mediaPath), true);
    assert.equal(store.getDiskUsageBytes(), png.length);

    // Backdate created_at so orphan cleanup sweeps the unattached pending media
    const oldIso = new Date(Date.now() - 10_000).toISOString();
    db.prepare('UPDATE highlight_media SET created_at = ? WHERE id = ?').run(oldIso, doneC.media.id);

    const sweep = store.cleanupOrphans(Date.now());
    assert.equal(sweep.removedPending, 1);
    assert.equal(fs.existsSync(mediaPath), false);
    assert.equal(store.getDiskUsageBytes(), 0);
  } finally {
    cleanup();
  }
});
