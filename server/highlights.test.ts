import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAppServer } from '../server';
import { ParkHupuStore } from './store';
import { AnalyticsStore } from './analyticsStore';
import { AiStore } from './aiStore';
import { HighlightsMediaStore } from './highlightsMediaStore';
import { ANONYMOUS_DISPLAY_NAME } from '../src/shared/scoring';

function makeValidMp4(totalSize = 3072): Buffer {
  const buf = Buffer.alloc(totalSize, 0x33);
  buf.writeUInt32BE(24, 0);
  buf.write('ftyp', 4, 'ascii');
  buf.write('isom', 8, 'ascii');
  buf.writeUInt32BE(512, 12);
  buf.write('iso2', 16, 'ascii');
  buf.write('mp41', 20, 'ascii');
  // Put deterministic pattern at bytes 64..127 to verify Range slicing
  for (let i = 0; i < 64; i += 1) {
    buf[64 + i] = i;
  }
  return buf;
}

function makeValidPng(width = 64, height = 64, totalSize = 512): Buffer {
  const buf = Buffer.alloc(totalSize, 0x55);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

async function startTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-hl-api-'));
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
    highlightsMediaStore,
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
  const data = (await res.json()) as { token: string; user: { id: string; nickname: string } };
  return data;
}

test('end-to-end highlights community API: chunked upload, Range 206, feed, 2-level comments, notifications, pin & physical cleanup', async () => {
  const { baseUrl, store, highlightsMediaStore, close } = await startTestServer();
  try {
    const u1 = await registerUser(baseUrl, '扣篮王', 'HL01');
    const u2 = await registerUser(baseUrl, '三分神射手', 'HL02');
    const u3 = await registerUser(baseUrl, '防守大闸', 'HL03');

    // Promote u3 to admin via store DB for pin test
    store.getSqliteDb().prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(u3.user.id);

    const authHeaders = (token: string) => ({
      Authorization: `Bearer ${token}`,
      'X-Requested-With': 'XMLHttpRequest',
    });

    // 1. Chunked video upload + poster
    const mp4 = makeValidMp4(2500);
    const initRes = await fetch(`${baseUrl}/api/highlights/uploads/init`, {
      method: 'POST',
      headers: { ...authHeaders(u1.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'video',
        totalBytes: mp4.length,
        width: 1280,
        height: 720,
        durationSec: 8.5,
      }),
    });
    assert.equal(initRes.status, 201);
    const { uploadId, totalChunks } = (await initRes.json()) as {
      uploadId: string;
      chunkSize: number;
      totalChunks: number;
    };
    assert.equal(totalChunks, 3);

    // Upload chunks out of order (2, 0, 1)
    for (const idx of [2, 0, 1]) {
      const slice = mp4.subarray(idx * 1024, Math.min(mp4.length, (idx + 1) * 1024));
      const putRes = await fetch(`${baseUrl}/api/highlights/uploads/${uploadId}/chunks/${idx}`, {
        method: 'PUT',
        headers: { ...authHeaders(u1.token), 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(slice),
      });
      assert.equal(putRes.status, 200);
    }

    const completeRes = await fetch(`${baseUrl}/api/highlights/uploads/${uploadId}/complete`, {
      method: 'POST',
      headers: authHeaders(u1.token),
    });
    assert.equal(completeRes.status, 201);
    const { media } = (await completeRes.json()) as {
      media: { id: string; filename: string; kind: string };
    };
    assert.equal(media.kind, 'video');

    const posterBuf = makeValidPng(320, 180, 512);
    const posterRes = await fetch(`${baseUrl}/api/highlights/media/${media.id}/poster`, {
      method: 'POST',
      headers: { ...authHeaders(u1.token), 'Content-Type': 'image/png' },
      body: new Uint8Array(posterBuf),
    });
    assert.equal(posterRes.status, 200);
    const { media: mediaWithPoster } = (await posterRes.json()) as {
      media: { id: string; filename: string; posterFilename: string };
    };
    assert.ok(mediaWithPoster.posterFilename);

    // 2. HTTP Range 206 streaming + 416 invalid range
    const rangeRes = await fetch(`${baseUrl}/api/highlights/media/${media.filename}`, {
      headers: { Range: 'bytes=64-127' },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(rangeRes.headers.get('content-range'), `bytes 64-127/${mp4.length}`);
    const rangeBody = Buffer.from(await rangeRes.arrayBuffer());
    assert.equal(rangeBody.length, 64);
    assert.equal(rangeBody[0], 0);
    assert.equal(rangeBody[63], 63);

    const badRangeRes = await fetch(`${baseUrl}/api/highlights/media/${media.filename}`, {
      headers: { Range: 'bytes=99999-100000' },
    });
    assert.equal(badRangeRes.status, 416);

    // 3. Create post mentioning u2 + anonymous post by u2
    const createRes = await fetch(`${baseUrl}/api/highlights/posts`, {
      method: 'POST',
      headers: { ...authHeaders(u1.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '今晚最后 3 秒超远绝杀',
        content: '这一球直接把球馆掀翻了！',
        linkedPlayerIds: [u2.user.id],
        mediaIds: [media.id],
      }),
    });
    assert.equal(createRes.status, 201);
    const { post: post1 } = (await createRes.json()) as {
      post: {
        id: string;
        canEdit?: boolean;
        linkedPlayers: Array<{ id: string }>;
        media: Array<{ id: string }>;
      };
    };
    assert.equal(post1.canEdit, true);
    assert.equal(post1.linkedPlayers.length, 1);
    assert.equal(post1.media.length, 1);

    // Verify u2 received highlight_mention notification
    const u2BootAfterMention = store.getBootstrap(store.getPublicUserSnapshot(u2.user.id));
    assert.ok(
      (u2BootAfterMention.notifications ?? []).some(
        (n) => n.kind === 'highlight_mention' && n.postId === post1.id,
      ),
    );

    // Create an anonymous text post
    const anonRes = await fetch(`${baseUrl}/api/highlights/posts`, {
      method: 'POST',
      headers: { ...authHeaders(u2.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: '今晚裁判吹罚太离谱了',
        anonymous: true,
      }),
    });
    assert.equal(anonRes.status, 201);
    const { post: anonPost } = (await anonRes.json()) as {
      post: { id: string; authorId: string; authorNickname: string; anonymous: boolean };
    };
    assert.equal(anonPost.authorId, 'anonymous');
    assert.equal(anonPost.authorNickname, ANONYMOUS_DISPLAY_NAME);

    // 4. Like post1 by u2 & u3 -> verify highlight_like notification aggregates count = 2, then un-like by u3 -> count = 1
    const likeU2 = await fetch(`${baseUrl}/api/highlights/posts/${post1.id}/like`, {
      method: 'POST',
      headers: authHeaders(u2.token),
    });
    assert.equal(likeU2.status, 200);
    assert.deepEqual(await likeU2.json(), { ok: true, liked: true, likeCount: 1 });

    const likeU3 = await fetch(`${baseUrl}/api/highlights/posts/${post1.id}/like`, {
      method: 'POST',
      headers: authHeaders(u3.token),
    });
    assert.equal(likeU3.status, 200);
    assert.deepEqual(await likeU3.json(), { ok: true, liked: true, likeCount: 2 });

    let u1Notifs = store.getBootstrap(store.getPublicUserSnapshot(u1.user.id)).notifications ?? [];
    let likeNotif = u1Notifs.find((n) => n.kind === 'highlight_like' && n.postId === post1.id);
    assert.ok(likeNotif);
    assert.equal(likeNotif.likeCount, 2);

    // Un-like by u3 -> aggregated notification drops to 1
    await fetch(`${baseUrl}/api/highlights/posts/${post1.id}/like`, {
      method: 'POST',
      headers: authHeaders(u3.token),
    });
    u1Notifs = store.getBootstrap(store.getPublicUserSnapshot(u1.user.id)).notifications ?? [];
    likeNotif = u1Notifs.find((n) => n.kind === 'highlight_like' && n.postId === post1.id);
    assert.equal(likeNotif?.likeCount, 1);

    // 5. 2-level comment + reply + comment like + notifications
    const commentRes = await fetch(`${baseUrl}/api/highlights/posts/${post1.id}/comments`, {
      method: 'POST',
      headers: { ...authHeaders(u2.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '这球确实离谱，教科书级绝杀！' }),
    });
    assert.equal(commentRes.status, 201);
    const { comment } = (await commentRes.json()) as { comment: { id: string } };

    const replyRes = await fetch(`${baseUrl}/api/highlights/comments/${comment.id}/replies`, {
      method: 'POST',
      headers: { ...authHeaders(u3.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: '我在底角看呆了',
        replyToUserId: u2.user.id,
        replyToNickname: u2.user.nickname,
      }),
    });
    assert.equal(replyRes.status, 201);
    const { reply, commentCount } = (await replyRes.json()) as {
      reply: { id: string };
      commentCount: number;
    };
    assert.equal(commentCount, 2);

    // Verify u1 received highlight_comment and u2 received highlight_reply
    u1Notifs = store.getBootstrap(store.getPublicUserSnapshot(u1.user.id)).notifications ?? [];
    assert.ok(u1Notifs.some((n) => n.kind === 'highlight_comment' && n.commentId === comment.id));
    const u2Notifs = store.getBootstrap(store.getPublicUserSnapshot(u2.user.id)).notifications ?? [];
    assert.ok(u2Notifs.some((n) => n.kind === 'highlight_reply' && n.replyId === reply.id));

    // Verify permanent highlight notifications survive Monday 00:00 rollover
    const farNextMonday = new Date(Date.now() + 14 * 24 * 3_600_000);
    const u1AfterRollover =
      store.getBootstrap(store.getPublicUserSnapshot(u1.user.id), farNextMonday).notifications ?? [];
    assert.ok(
      u1AfterRollover.some((n) => n.kind === 'highlight_comment' && n.commentId === comment.id),
    );

    // 6. Author-only post editing (PATCH) + Admin Pin
    // Non-author (even admin u3) cannot edit u1's post -> 403
    const forbiddenEdit = await fetch(`${baseUrl}/api/highlights/posts/${post1.id}`, {
      method: 'PATCH',
      headers: { ...authHeaders(u3.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '试图篡改' }),
    });
    assert.equal(forbiddenEdit.status, 403);

    // Author u1 uploads an extra PNG and edits post1: updates title/content, adds u3 mention, appends new PNG while keeping video
    const extraPng = makeValidPng(80, 80, 512);
    const extraInit = await fetch(`${baseUrl}/api/highlights/uploads/init`, {
      method: 'POST',
      headers: { ...authHeaders(u1.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'image', totalBytes: extraPng.length }),
    });
    const { uploadId: extraUploadId } = (await extraInit.json()) as { uploadId: string };
    await fetch(`${baseUrl}/api/highlights/uploads/${extraUploadId}/chunks/0`, {
      method: 'PUT',
      headers: { ...authHeaders(u1.token), 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(extraPng),
    });
    const extraComp = await fetch(`${baseUrl}/api/highlights/uploads/${extraUploadId}/complete`, {
      method: 'POST',
      headers: authHeaders(u1.token),
    });
    const { media: extraMedia } = (await extraComp.json()) as {
      media: { id: string; filename: string };
    };

    // Mixing video + image in one post must be rejected (400 mutual exclusivity)
    const mixedEditRes = await fetch(`${baseUrl}/api/highlights/posts/${post1.id}`, {
      method: 'PATCH',
      headers: { ...authHeaders(u1.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mediaIds: [media.id, extraMedia.id],
      }),
    });
    assert.equal(mixedEditRes.status, 400);

    // Valid edit on video post (keeps single video, updates title/content & adds u3)
    const editRes = await fetch(`${baseUrl}/api/highlights/posts/${post1.id}`, {
      method: 'PATCH',
      headers: { ...authHeaders(u1.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '今晚最后 3 秒超远绝杀（修订版）',
        content: '补充一下，这球是顶着两人防守进的！',
        linkedPlayerIds: [u2.user.id, u3.user.id],
        mediaIds: [media.id],
      }),
    });
    assert.equal(editRes.status, 200);
    const { post: editedPost } = (await editRes.json()) as {
      post: {
        title: string;
        content: string;
        media: Array<{ id: string }>;
        linkedPlayers: Array<{ id: string }>;
      };
    };
    assert.equal(editedPost.title, '今晚最后 3 秒超远绝杀（修订版）');
    assert.equal(editedPost.media.length, 1);
    assert.equal(editedPost.linkedPlayers.length, 2);

    // Newly mentioned u3 received highlight_mention; previously mentioned u2 was NOT notified twice
    const u3Notifs = store.getBootstrap(store.getPublicUserSnapshot(u3.user.id)).notifications ?? [];
    assert.ok(u3Notifs.some((n) => n.kind === 'highlight_mention' && n.postId === post1.id));
    const u2MentionCount = (
      store.getBootstrap(store.getPublicUserSnapshot(u2.user.id)).notifications ?? []
    ).filter((n) => n.kind === 'highlight_mention' && n.postId === post1.id).length;
    assert.equal(u2MentionCount, 1);

    // Create an image-only post with extraMedia, then remove extraMedia via PATCH -> physical file removed immediately
    const imgPostRes = await fetch(`${baseUrl}/api/highlights/posts`, {
      method: 'POST',
      headers: { ...authHeaders(u1.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '纯图测试贴', mediaIds: [extraMedia.id] }),
    });
    assert.equal(imgPostRes.status, 201);
    const imgPostId = ((await imgPostRes.json()) as { post: { id: string } }).post.id;
    const extraFilePath = path.join(highlightsMediaStore.getMediaDir(), extraMedia.filename);
    assert.equal(fs.existsSync(extraFilePath), true);
    const removeMediaEdit = await fetch(`${baseUrl}/api/highlights/posts/${imgPostId}`, {
      method: 'PATCH',
      headers: { ...authHeaders(u1.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '纯图测试贴（已移除图片）', mediaIds: [] }),
    });
    assert.equal(removeMediaEdit.status, 200);
    assert.equal(fs.existsSync(extraFilePath), false);
    await fetch(`${baseUrl}/api/highlights/posts/${imgPostId}`, {
      method: 'DELETE',
      headers: authHeaders(u1.token),
    });

    // Non-admin pin rejected with 403
    const nonAdminPin = await fetch(`${baseUrl}/api/highlights/posts/${post1.id}/pin`, {
      method: 'POST',
      headers: authHeaders(u2.token),
    });
    assert.equal(nonAdminPin.status, 403);

    // Admin pin puts post1 at top even in latest feed
    const adminPin = await fetch(`${baseUrl}/api/highlights/posts/${post1.id}/pin`, {
      method: 'POST',
      headers: authHeaders(u3.token),
    });
    assert.equal(adminPin.status, 200);
    const latestFeed = (await (await fetch(`${baseUrl}/api/highlights/posts?sort=latest`)).json()) as {
      posts: Array<{ id: string; pinned: boolean }>;
    };
    assert.equal(latestFeed.posts[0].id, post1.id);
    assert.equal(latestFeed.posts[0].pinned, true);

    // 7. Delete post -> cascades DB, removes notifications, physically deletes video & poster files
    const videoPath = path.join(highlightsMediaStore.getMediaDir(), media.filename);
    const posterPath = path.join(highlightsMediaStore.getMediaDir(), mediaWithPoster.posterFilename);
    assert.equal(fs.existsSync(videoPath), true);
    assert.equal(fs.existsSync(posterPath), true);

    const delRes = await fetch(`${baseUrl}/api/highlights/posts/${post1.id}`, {
      method: 'DELETE',
      headers: authHeaders(u1.token),
    });
    assert.equal(delRes.status, 200);

    assert.equal(fs.existsSync(videoPath), false);
    assert.equal(fs.existsSync(posterPath), false);

    const detailAfterDel = await fetch(`${baseUrl}/api/highlights/posts/${post1.id}`);
    assert.equal(detailAfterDel.status, 404);
  } finally {
    await close();
  }
});

test('super_admin highlight storage stats & one-click cleanup API enforces RBAC and cleans only orphans', async () => {
  const { baseUrl, highlightsMediaStore, close } = await startTestServer();
  try {
    const regularUser = await registerUser(baseUrl, '普通球友', 'ST01');
    const superLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ account: 'yadmin', password: 'yqhp' }),
    });
    assert.equal(superLoginRes.status, 200);
    const superAdmin = (await superLoginRes.json()) as { token: string };

    const authHeaders = (token: string) => ({
      Authorization: `Bearer ${token}`,
      'X-Requested-With': 'XMLHttpRequest',
    });

    // Non-super-admin rejected with 403
    const forbiddenStats = await fetch(`${baseUrl}/api/admin/highlights/storage`, {
      headers: authHeaders(regularUser.token),
    });
    assert.equal(forbiddenStats.status, 403);
    const forbiddenClean = await fetch(`${baseUrl}/api/admin/highlights/storage/cleanup`, {
      method: 'POST',
      headers: authHeaders(regularUser.token),
    });
    assert.equal(forbiddenClean.status, 403);

    // Upload 2 PNGs: attach 1 to a post, leave 1 pending; plus plant 1 untracked orphan file on disk
    const uploadPng = async () => {
      const png = makeValidPng(64, 64, 600);
      const initRes = await fetch(`${baseUrl}/api/highlights/uploads/init`, {
        method: 'POST',
        headers: { ...authHeaders(regularUser.token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'image', totalBytes: png.length }),
      });
      const { uploadId } = (await initRes.json()) as { uploadId: string };
      await fetch(`${baseUrl}/api/highlights/uploads/${uploadId}/chunks/0`, {
        method: 'PUT',
        headers: { ...authHeaders(regularUser.token), 'Content-Type': 'application/octet-stream' },
        body: new Uint8Array(png),
      });
      const comp = await fetch(`${baseUrl}/api/highlights/uploads/${uploadId}/complete`, {
        method: 'POST',
        headers: authHeaders(regularUser.token),
      });
      return ((await comp.json()) as { media: { id: string; filename: string } }).media;
    };

    const attachedMedia = await uploadPng();
    const pendingMedia = await uploadPng();

    await fetch(`${baseUrl}/api/highlights/posts`, {
      method: 'POST',
      headers: { ...authHeaders(regularUser.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '已发布集锦', mediaIds: [attachedMedia.id] }),
    });

    const untrackedName = 'deadbeefdeadbeefdeadbeefdeadbeef.png';
    const untrackedPath = path.join(highlightsMediaStore.getMediaDir(), untrackedName);
    fs.writeFileSync(untrackedPath, makeValidPng(64, 64, 400));

    // Check stats as super_admin
    const statsRes = await fetch(`${baseUrl}/api/admin/highlights/storage`, {
      headers: authHeaders(superAdmin.token),
    });
    assert.equal(statsRes.status, 200);
    const stats = (await statsRes.json()) as {
      postCount: number;
      attachedMediaCount: number;
      pendingMediaCount: number;
      untrackedMediaFileCount: number;
      usedBytes: number;
    };
    assert.equal(stats.postCount, 1);
    assert.equal(stats.attachedMediaCount, 1);
    assert.equal(stats.pendingMediaCount, 1);
    assert.equal(stats.untrackedMediaFileCount, 1);
    assert.equal(stats.usedBytes, 1600);

    // Run one-click cleanup
    const cleanRes = await fetch(`${baseUrl}/api/admin/highlights/storage/cleanup`, {
      method: 'POST',
      headers: { ...authHeaders(superAdmin.token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceAllPending: true }),
    });
    assert.equal(cleanRes.status, 200);
    const cleaned = (await cleanRes.json()) as {
      removedPending: number;
      removedUntracked: number;
      freedBytes: number;
      stats: { attachedMediaCount: number; pendingMediaCount: number; untrackedMediaFileCount: number; usedBytes: number };
    };
    assert.equal(cleaned.removedPending, 1);
    assert.equal(cleaned.removedUntracked, 1);
    assert.equal(cleaned.freedBytes, 1000);
    assert.equal(cleaned.stats.attachedMediaCount, 1);
    assert.equal(cleaned.stats.pendingMediaCount, 0);
    assert.equal(cleaned.stats.untrackedMediaFileCount, 0);
    assert.equal(cleaned.stats.usedBytes, 600);

    // Attached media file MUST still exist on disk; pending & untracked MUST be gone
    assert.equal(
      fs.existsSync(path.join(highlightsMediaStore.getMediaDir(), attachedMedia.filename)),
      true,
    );
    assert.equal(
      fs.existsSync(path.join(highlightsMediaStore.getMediaDir(), pendingMedia.filename)),
      false,
    );
    assert.equal(fs.existsSync(untrackedPath), false);
  } finally {
    await close();
  }
});
