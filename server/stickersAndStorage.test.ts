import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAppServer } from '../server';
import { AiStore } from './aiStore';
import { AnalyticsStore } from './analyticsStore';
import { HighlightsMediaStore } from './highlightsMediaStore';
import { ParkHupuStore } from './store';
import {
  COMMENT_IMAGE_GIF_MAX_BYTES,
  COMMENT_IMAGE_STATIC_MAX_BYTES,
} from '../src/shared/commentImageRules';
import { HIGHLIGHT_TOTAL_DISK_QUOTA_BYTES } from '../src/shared/highlightsRules';
import type {
  FavoriteStickersResponse,
  SiteStorageCleanupResult,
  SiteStorageOverview,
  TrendingStickersResponse,
} from '../src/shared/stickerTypes';

function makeValidGif(width = 64, height = 64, totalSize = 512, seedByte = 0x2a): Buffer {
  const buf = Buffer.alloc(totalSize, seedByte);
  buf.write('GIF89a', 0, 'ascii');
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  buf[totalSize - 1] = 0x3b; // GIF trailer
  return buf;
}

function makeValidPng(width = 64, height = 64, totalSize = 512, seedByte = 0x44): Buffer {
  const buf = Buffer.alloc(totalSize, seedByte);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

async function startTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-stickers-'));
  const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
  const analyticsStore = new AnalyticsStore({ dataDir: dir });
  const aiStore = new AiStore({ dataDir: dir });
  const highlightsMediaStore = new HighlightsMediaStore(store.getSqliteDb(), dir, {
    chunkBytes: 1024,
  });

  const srv = await createAppServer({
    store,
    analyticsStore,
    aiStore,
    highlightsMediaStore,
    enableBackgroundServices: false,
    includeFrontendMiddleware: false,
  });

  await new Promise<void>((resolve) => {
    srv.httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (srv.httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    dir,
    baseUrl,
    store,
    close: async () => {
      await new Promise<void>((resolve) => srv.httpServer.close(() => resolve()));
      srv.closeAllStores();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function registerUser(baseUrl: string, nickname: string, account: string) {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify({ nickname, account, password: 'password123' }),
  });
  assert.equal(res.status, 201);
  return (await res.json()) as { token: string; user: { id: string; nickname: string } };
}

test('GIF upload, 2MB/3MB size caps, SHA-256 dedup, ETag/304 streaming, ref-count safe delete, trending & 20GB site storage', async () => {
  const { dir, baseUrl, store, close } = await startTestServer();
  try {
    const u1 = await registerUser(baseUrl, '表情帝', 'ST01');
    const u2 = await registerUser(baseUrl, '斗图王', 'ST02');
    const admin = await registerUser(baseUrl, '超管大大', 'ST00');
    store
      .getSqliteDb()
      .prepare("UPDATE users SET role = 'super_admin' WHERE id = ?")
      .run(admin.user.id);

    const authHeaders = (token: string, extra?: Record<string, string>) => ({
      Authorization: `Bearer ${token}`,
      'X-Requested-With': 'XMLHttpRequest',
      ...(extra ?? {}),
    });

    // 1. Static image > 2MB rejected, GIF 2.4MB accepted, GIF > 3MB rejected
    const oversizedPng = makeValidPng(64, 64, COMMENT_IMAGE_STATIC_MAX_BYTES + 1024);
    const pngOverRes = await fetch(`${baseUrl}/api/comments/images`, {
      method: 'POST',
      headers: authHeaders(u1.token, { 'Content-Type': 'image/png' }),
      body: new Uint8Array(oversizedPng),
    });
    assert.equal(pngOverRes.status, 413);

    const validBigGif = makeValidGif(96, 96, 2_400_000, 0x11);
    const gifOkRes = await fetch(`${baseUrl}/api/comments/images`, {
      method: 'POST',
      headers: authHeaders(u1.token, { 'Content-Type': 'image/gif' }),
      body: new Uint8Array(validBigGif),
    });
    assert.equal(gifOkRes.status, 201);
    const gifOkBody = (await gifOkRes.json()) as {
      image: { filename: string; mimeType: string; width: number; height: number; bytes: number };
    };
    assert.match(gifOkBody.image.filename, /^[a-f0-9]{64}\.gif$/);
    assert.equal(gifOkBody.image.mimeType, 'image/gif');
    assert.equal(gifOkBody.image.width, 96);

    const oversizedGif = makeValidGif(96, 96, COMMENT_IMAGE_GIF_MAX_BYTES + 1024, 0x22);
    const gifOverRes = await fetch(`${baseUrl}/api/comments/images`, {
      method: 'POST',
      headers: authHeaders(u1.token, { 'Content-Type': 'image/gif' }),
      body: new Uint8Array(oversizedGif),
    });
    assert.equal(gifOverRes.status, 413);

    // 2. SHA-256 physical dedup across different users
    const gif2Res = await fetch(`${baseUrl}/api/comments/images`, {
      method: 'POST',
      headers: authHeaders(u2.token, { 'Content-Type': 'image/gif' }),
      body: new Uint8Array(validBigGif),
    });
    assert.equal(gif2Res.status, 201);
    const gif2Body = (await gif2Res.json()) as { image: { filename: string } };
    assert.equal(gif2Body.image.filename, gifOkBody.image.filename);

    // 3. Streaming GET + ETag / 304 Not Modified
    const imgUrl = `${baseUrl}/api/comment-images/${gifOkBody.image.filename}`;
    const streamRes = await fetch(imgUrl);
    assert.equal(streamRes.status, 200);
    assert.equal(streamRes.headers.get('content-type'), 'image/gif');
    const etag = streamRes.headers.get('etag');
    assert.ok(etag && etag.length > 0);
    assert.match(streamRes.headers.get('cache-control') ?? '', /immutable/);
    const bodyBuf = Buffer.from(await streamRes.arrayBuffer());
    assert.equal(bodyBuf.length, validBigGif.length);

    const notModRes = await fetch(imgUrl, { headers: { 'If-None-Match': etag } });
    assert.equal(notModRes.status, 304);

    // 4. u2 favorites the GIF; u1 posts a comment with the same GIF + @斗图王 mention
    const favAddRes = await fetch(`${baseUrl}/api/stickers/favorites`, {
      method: 'POST',
      headers: authHeaders(u2.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(gifOkBody.image),
    });
    assert.equal(favAddRes.status, 201);

    const favListRes = await fetch(`${baseUrl}/api/stickers/favorites`, {
      headers: authHeaders(u2.token),
    });
    assert.equal(favListRes.status, 200);
    const favList = (await favListRes.json()) as FavoriteStickersResponse;
    assert.equal(favList.stickers.length, 1);
    assert.equal(favList.stickers[0].filename, gifOkBody.image.filename);

    const cmtRes = await fetch(`${baseUrl}/api/players/${u2.user.id}/comments`, {
      method: 'POST',
      headers: authHeaders(u1.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        content: '笑死 [狗头] @表情帝',
        images: [gifOkBody.image],
      }),
    });
    assert.equal(cmtRes.status, 201);
    const cmtData = (await cmtRes.json()) as {
      commentsByPlayer: Record<string, Array<{ id: string }>>;
    };
    const createdCommentId = cmtData.commentsByPlayer[u2.user.id][0].id;

    // 5. Trending stickers includes the sent GIF with usageCount >= 1
    const trendRes = await fetch(`${baseUrl}/api/stickers/trending`, {
      headers: authHeaders(u2.token),
    });
    assert.equal(trendRes.status, 200);
    const trendBody = (await trendRes.json()) as TrendingStickersResponse;
    assert.equal(trendBody.stickers.length, 1);
    assert.equal(trendBody.stickers[0].filename, gifOkBody.image.filename);
    assert.equal(trendBody.stickers[0].usageCount, 1);
    assert.equal(trendBody.stickers[0].favoritedByMe, true);

    // 6. SHA-256 ref-count safe delete: u1 deletes comment -> physical file MUST stay because u2 still favorites it
    const delCmtRes = await fetch(`${baseUrl}/api/comments/${createdCommentId}`, {
      method: 'DELETE',
      headers: authHeaders(u1.token),
    });
    assert.equal(delCmtRes.status, 200);
    const diskPath = path.join(dir, 'comment-images', gifOkBody.image.filename);
    assert.equal(fs.existsSync(diskPath), true, 'shared SHA-256 sticker must survive comment deletion');

    // Now u2 removes favorite -> ref count reaches 0 -> physical file deleted!
    const delFavRes = await fetch(
      `${baseUrl}/api/stickers/favorites/${gifOkBody.image.filename}`,
      { method: 'DELETE', headers: authHeaders(u2.token) },
    );
    assert.equal(delFavRes.status, 200);
    assert.equal(fs.existsSync(diskPath), false, 'unreferenced sticker file should be cleaned up');

    // 7. Site storage overview (20GB quota) & safe orphan cleanup
    const orphanPng = makeValidPng(64, 64, 2048, 0x99);
    const upOrphan = await fetch(`${baseUrl}/api/comments/images`, {
      method: 'POST',
      headers: authHeaders(u1.token, { 'Content-Type': 'image/png' }),
      body: new Uint8Array(orphanPng),
    });
    assert.equal(upOrphan.status, 201);
    const orphanFn = ((await upOrphan.json()) as { image: { filename: string } }).image.filename;
    const orphanPath = path.join(dir, 'comment-images', orphanFn);
    // Backdate mtime by 2 days so it qualifies as an orphan
    const pastTime = new Date(Date.now() - 48 * 60 * 60 * 1000);
    fs.utimesSync(orphanPath, pastTime, pastTime);

    const overviewRes = await fetch(`${baseUrl}/api/admin/storage/overview`, {
      headers: authHeaders(admin.token),
    });
    assert.equal(overviewRes.status, 200);
    const overview = (await overviewRes.json()) as SiteStorageOverview;
    assert.equal(overview.quotaBytes, HIGHLIGHT_TOTAL_DISK_QUOTA_BYTES);
    assert.equal(overview.quotaBytes, 20 * 1024 * 1024 * 1024);
    assert.equal(overview.commentImages.orphanFiles, 1);
    assert.ok(overview.database.mainDbBytes > 0);

    const cleanRes = await fetch(`${baseUrl}/api/admin/storage/cleanup`, {
      method: 'POST',
      headers: authHeaders(admin.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ forceAll: true }),
    });
    assert.equal(cleanRes.status, 200);
    const cleanBody = (await cleanRes.json()) as SiteStorageCleanupResult;
    assert.equal(cleanBody.removedOrphanCommentImages, 1);
    assert.equal(fs.existsSync(orphanPath), false);
    assert.equal(cleanBody.overview.commentImages.orphanFiles, 0);
  } finally {
    await close();
  }
});

test('mention notifications fire for player comments and highlight comments without duplicate spam', async () => {
  const { baseUrl, close } = await startTestServer();
  try {
    const alice = await registerUser(baseUrl, '阿强', 'MN01');
    const bob = await registerUser(baseUrl, '小明', 'MN02');
    const charlie = await registerUser(baseUrl, '小明同学', 'MN03');

    const authHeaders = (token: string) => ({
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    });

    // Alice creates a highlight post mentioning @小明同学 (longest match must notify charlie, not bob)
    const postRes = await fetch(`${baseUrl}/api/highlights/posts`, {
      method: 'POST',
      headers: authHeaders(alice.token),
      body: JSON.stringify({
        title: '今晚绝杀',
        content: '刚才这球 @小明同学 传得太帅了 [狗头]',
      }),
    });
    assert.equal(postRes.status, 201);
    const postId = ((await postRes.json()) as { post: { id: string } }).post.id;

    // Bob comments on Alice's post and mentions @小明同学
    const cmtRes = await fetch(`${baseUrl}/api/highlights/posts/${postId}/comments`, {
      method: 'POST',
      headers: authHeaders(bob.token),
      body: JSON.stringify({
        content: '确实炸裂 @小明同学 快来认领',
      }),
    });
    assert.equal(cmtRes.status, 201);

    // Check Charlie's notifications: should have 2 highlight_mention (one from post, one from comment)
    const charlieBoot = await fetch(`${baseUrl}/api/bootstrap`, {
      headers: { Authorization: `Bearer ${charlie.token}` },
    });
    assert.equal(charlieBoot.status, 200);
    const charlieData = (await charlieBoot.json()) as {
      notifications: Array<{ kind: string; postId?: string; commentId?: string }>;
    };
    const mentions = charlieData.notifications.filter((n) => n.kind === 'highlight_mention');
    assert.equal(mentions.length, 2);
    assert.ok(mentions.some((m) => m.postId === postId && !m.commentId));
    assert.ok(mentions.some((m) => m.postId === postId && Boolean(m.commentId)));

    // Check Bob's notifications: should NOT be falsely notified by `@小明同学`
    const bobBoot = await fetch(`${baseUrl}/api/bootstrap`, {
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    const bobData = (await bobBoot.json()) as {
      notifications: Array<{ kind: string }>;
    };
    assert.equal(
      bobData.notifications.filter((n) => n.kind === 'highlight_mention').length,
      0,
    );

    // Alice comments on Bob's player profile and mentions @小明同学 -> Charlie gets player comment mention
    const playerCmtRes = await fetch(`${baseUrl}/api/players/${bob.user.id}/comments`, {
      method: 'POST',
      headers: authHeaders(alice.token),
      body: JSON.stringify({ content: '这场防守靠 @小明同学 补位' }),
    });
    assert.equal(playerCmtRes.status, 201);

    const charlieBoot2 = await fetch(`${baseUrl}/api/bootstrap`, {
      headers: { Authorization: `Bearer ${charlie.token}` },
    });
    const charlieData2 = (await charlieBoot2.json()) as {
      notifications: Array<{ kind: string; playerId?: string; commentId?: string }>;
    };
    assert.ok(
      charlieData2.notifications.some(
        (n) => n.kind === 'comment' && n.playerId === bob.user.id && Boolean(n.commentId),
      ),
    );
  } finally {
    await close();
  }
});
