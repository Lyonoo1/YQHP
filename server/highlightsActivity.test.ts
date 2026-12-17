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
import { computeHighlightsUnreadCount } from '../src/lib/highlightsUnread';
import type { BootstrapResponse } from '../src/shared/types';

async function startTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-hl-activity-'));
  const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
  const analyticsStore = new AnalyticsStore({ dataDir: dir });
  const aiStore = new AiStore({ dataDir: dir });
  const highlightsMediaStore = new HighlightsMediaStore(store.getSqliteDb(), dir);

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
    baseUrl,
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

async function fetchBootstrap(baseUrl: string, token?: string): Promise<BootstrapResponse> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}/api/bootstrap`, { headers });
  assert.equal(res.status, 200);
  return (await res.json()) as BootstrapResponse;
}

test('highlights activity metadata in bootstrap tracks new posts, respects anonymity, and clears on markSeen', async () => {
  const { baseUrl, close } = await startTestServer();
  try {
    const author = await registerUser(baseUrl, '集锦大神', 'HLA1');
    const reader = await registerUser(baseUrl, '围观群众', 'HLA2');

    // Reader establishes initial seen cursor when there are 0 posts
    const seenInitRes = await fetch(`${baseUrl}/api/highlights/seen`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: `Bearer ${reader.token}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(seenInitRes.status, 200);

    // Wait slightly so post timestamps are strictly newer than initial seen cursor
    await new Promise((r) => setTimeout(r, 15));

    // Author publishes 2 highlight posts (one regular, one anonymous)
    const createPost = async (content: string, anonymous = false) => {
      const res = await fetch(`${baseUrl}/api/highlights/posts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Authorization: `Bearer ${author.token}`,
        },
        body: JSON.stringify({ content, anonymous }),
      });
      assert.equal(res.status, 201);
      return (await res.json()) as { post: { id: string; createdAt: string } };
    };

    await createPost('刚才底角那记干拔三分太帅了');
    await createPost('匿名锐评一下今晚五大囧', true);

    // Author sees 0 unread (own posts excluded and cursor updated on post creation)
    const authorBoot = await fetchBootstrap(baseUrl, author.token);
    assert.ok(authorBoot.highlightsActivity);
    assert.equal(authorBoot.highlightsActivity.recentPosts.length, 2);
    assert.equal(authorBoot.highlightsActivity.recentPosts.every((p) => p.isMine === true), true);
    assert.equal(computeHighlightsUnreadCount(authorBoot.highlightsActivity, null), 0);

    // Reader sees 2 unread posts, and never receives author identity for anonymous or non-mine posts
    const readerBoot = await fetchBootstrap(baseUrl, reader.token);
    assert.ok(readerBoot.highlightsActivity);
    assert.equal(readerBoot.highlightsActivity.recentPosts.length, 2);
    for (const item of readerBoot.highlightsActivity.recentPosts) {
      assert.equal(item.isMine, undefined);
      assert.equal('authorId' in item, false);
    }
    assert.equal(computeHighlightsUnreadCount(readerBoot.highlightsActivity, null), 2);

    // Reader marks seen -> unread drops to 0
    const seenRes = await fetch(`${baseUrl}/api/highlights/seen`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: `Bearer ${reader.token}`,
      },
      body: JSON.stringify({ seenAt: readerBoot.highlightsActivity.latestPostAt }),
    });
    assert.equal(seenRes.status, 200);
    const seenJson = (await seenRes.json()) as { ok: true; lastSeenAt: string };
    assert.ok(seenJson.lastSeenAt);

    const readerBootAfter = await fetchBootstrap(baseUrl, reader.token);
    assert.equal(computeHighlightsUnreadCount(readerBootAfter.highlightsActivity, null), 0);

    // Monotonicity: trying to move cursor backwards does not resurrect unread count
    await fetch(`${baseUrl}/api/highlights/seen`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: `Bearer ${reader.token}`,
      },
      body: JSON.stringify({ seenAt: '2020-01-01T00:00:00.000Z' }),
    });
    const readerBootAfterBackwards = await fetchBootstrap(baseUrl, reader.token);
    assert.equal(computeHighlightsUnreadCount(readerBootAfterBackwards.highlightsActivity, null), 0);

    // Unauthenticated POST /api/highlights/seen returns 401
    const unauthRes = await fetch(`${baseUrl}/api/highlights/seen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({}),
    });
    assert.equal(unauthRes.status, 401);
  } finally {
    await close();
  }
});
