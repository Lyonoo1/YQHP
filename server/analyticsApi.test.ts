import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAppServer } from '../server';
import { AiStore } from './aiStore';
import { AnalyticsStore } from './analyticsStore';
import { createSignedSessionToken, SESSION_TOKEN_HEADER } from './session';
import { ParkHupuStore } from './store';
import type {
  AnalyticsConfigResponse,
  AnalyticsEnvResponse,
  AnalyticsFeaturesResponse,
  AnalyticsMembersResponse,
  AnalyticsOverviewResponse,
  AnalyticsPagesResponse,
  AnalyticsRetentionResponse,
  BootstrapResponse,
} from '../src/shared/types';

function makeMinimalPng(width = 48, height = 48, extraPadding = 80): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.alloc(4);
  ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;
  ihdrData[9] = 6;
  const ihdrCrc = Buffer.alloc(4);
  const pad = Buffer.alloc(extraPadding, 0x00);
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, ihdrCrc, pad]);
}

async function createTestServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-analytics-api-test-'));
  const analyticsStore = new AnalyticsStore({ dataDir: path.join(dir, 'analytics') });
  const store = new ParkHupuStore({
    dataDir: dir,
    enableBackgroundTimer: false,
    analyticsStore,
  });
  const aiStore = new AiStore({
    dataDir: path.join(dir, 'ai'),
    seedMockLogs: false,
  });

  const ctx = await createAppServer({
    store,
    analyticsStore,
    aiStore,
    enableBackgroundServices: false,
    includeFrontendMiddleware: false,
  });

  await new Promise<void>((resolve) => {
    ctx.httpServer.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = ctx.httpServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const cleanup = async () => {
    ctx.stopBackgroundServices();
    await new Promise<void>((resolve) => {
      ctx.httpServer.close(() => resolve());
    });
    fs.rmSync(dir, { recursive: true, force: true });
  };

  return { dir, baseUrl, store, analyticsStore, aiStore, cleanup };
}

describe('Analytics API & Server Wiring', () => {
it('getBootstrap includes deterministic trackingEnabled and keeps ETag JSON stability', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-bootstrap-track-test-'));
  try {
    const analyticsStore = new AnalyticsStore({ dataDir: path.join(dir, 'analytics') });
    const store = new ParkHupuStore({
      dataDir: dir,
      enableBackgroundTimer: false,
      analyticsStore,
    });

    const t1 = new Date('2026-12-02T14:00:00+08:00');
    const t2 = new Date('2026-12-02T14:00:25+08:00');
    const b1 = store.getBootstrap(null, t1);
    const b2 = store.getBootstrap(null, t2);
    assert.equal(b1.trackingEnabled, true);
    assert.equal(b2.trackingEnabled, true);
    assert.equal(JSON.stringify(b1), JSON.stringify(b2));

    analyticsStore.setTrackingEnabled(false);
    const bOff = store.getBootstrap(null, t2);
    assert.equal(bOff.trackingEnabled, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it('HTTP analytics RBAC, query clamping, config toggle, JSON/text-plain beacon /api/track, and presence/sliding-refresh immunity', async () => {
  const { baseUrl, store, cleanup } = await createTestServer();
  try {
    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;

    const playerLogin = store.login('YY01', '123456');
    assert.equal(playerLogin.ok, true);
    if (!playerLogin.ok) return;

    const adminCreate = store.adminCreateUser(superLogin.user, {
      nickname: '普通管理',
      account: 'ADM01',
      password: 'password123',
      role: 'admin',
    });
    assert.equal(adminCreate.ok, true);
    if (!adminCreate.ok) return;
    const adminLogin = store.login('ADM01', 'password123');
    assert.equal(adminLogin.ok, true);
    if (!adminLogin.ok) return;

    const specReg = store.register({
      nickname: '场边观众',
      account: 'SP01',
      password: 'password123',
      registerAs: 'spectator',
    });
    assert.equal(specReg.ok, true);
    if (!specReg.ok) return;

    const adminPaths = [
      '/api/admin/analytics/config',
      '/api/admin/analytics/overview',
      '/api/admin/analytics/pages',
      '/api/admin/analytics/features',
      '/api/admin/analytics/members',
      '/api/admin/analytics/retention',
      '/api/admin/analytics/env',
    ];

    // 1. Unauthenticated -> 401 on GET/PATCH admin analytics
    for (const p of adminPaths) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 401, `anonymous GET ${p} should return 401`);
    }
    const anonPatch = await fetch(`${baseUrl}/api/admin/analytics/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ trackingEnabled: false }),
    });
    assert.equal(anonPatch.status, 401);

    // 2. Non-super_admin (admin, player, spectator) -> 403 on all admin analytics endpoints
    for (const token of [adminLogin.token, playerLogin.token, specReg.token]) {
      for (const p of adminPaths) {
        const res = await fetch(`${baseUrl}${p}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(res.status, 403, `non-super_admin GET ${p} should return 403`);
      }
      const patchRes = await fetch(`${baseUrl}/api/admin/analytics/config`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ trackingEnabled: false }),
      });
      assert.equal(patchRes.status, 403);
    }

    // 3. super_admin -> 200 on config & 5 dimensions, plus query parameter clamping
    const cfgRes = await fetch(`${baseUrl}/api/admin/analytics/config`, {
      headers: { Authorization: `Bearer ${superLogin.token}` },
    });
    assert.equal(cfgRes.status, 200);
    const cfgJson = (await cfgRes.json()) as AnalyticsConfigResponse;
    assert.equal(cfgJson.trackingEnabled, true);
    assert.equal(cfgJson.retentionDays, 365);

    const clampNegRes = await fetch(
      `${baseUrl}/api/admin/analytics/overview?period=weekly&offset=-999&role=admin`,
      { headers: { Authorization: `Bearer ${superLogin.token}` } },
    );
    assert.equal(clampNegRes.status, 200);
    const clampNegJson = (await clampNegRes.json()) as AnalyticsOverviewResponse;
    assert.equal(clampNegJson.period, 'weekly');
    assert.equal(clampNegJson.offset, -120);
    assert.equal(clampNegJson.role, 'admin');

    const clampPosRes = await fetch(
      `${baseUrl}/api/admin/analytics/pages?period=invalid&offset=25&role=bad`,
      { headers: { Authorization: `Bearer ${superLogin.token}` } },
    );
    assert.equal(clampPosRes.status, 200);
    const clampPosJson = (await clampPosRes.json()) as AnalyticsPagesResponse;
    assert.equal(clampPosJson.period, 'daily');
    assert.equal(clampPosJson.offset, 0);
    assert.equal(clampPosJson.role, 'all');

    // 4. POST /api/track CSRF guard
    const csrfRejectNoHeader = await fetch(`${baseUrl}/api/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [] }),
    });
    assert.equal(csrfRejectNoHeader.status, 403);
    const csrfRejectBody = (await csrfRejectNoHeader.json()) as { disabled?: boolean };
    assert.equal(csrfRejectBody.disabled, undefined);

    const csrfRejectCrossOrigin = await fetch(`${baseUrl}/api/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=UTF-8',
        Origin: 'https://evil.example.com',
      },
      body: JSON.stringify({ events: [] }),
    });
    assert.equal(csrfRejectCrossOrigin.status, 403);

    // 5. POST /api/track supports application/json & text/plain beacon without touching presence or sliding refresh
    // Clear presence created during earlier RBAC check so we can assert /api/track does not re-online an offline user
    store.leavePresence(playerLogin.user.id, undefined);
    const onlineBeforeTrack = store.getOnlineCount();
    const staleIssuedAt = Date.now() - 2 * 24 * 60 * 60 * 1000;
    const staleToken = createSignedSessionToken(
      playerLogin.user.id,
      staleIssuedAt,
      undefined,
      7 * 24 * 60 * 60 * 1000,
      0,
    ).token;

    const jsonTrackRes = await fetch(`${baseUrl}/api/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        'X-Client-Id': 'cli_track_no_presence_1',
        Authorization: `Bearer ${staleToken}`,
      },
      body: JSON.stringify({
        events: [
          {
            event: 'page_view',
            device_id: 'dev_http_json_1',
            session_id: 'sess_http_json_1',
            page: 'tab_ratings',
            env: {
              standalone: true,
              os: 'ios',
              browser: 'safari',
              in_wechat: false,
              viewport: '390x844',
            },
          },
          {
            event: 'unregistered_event_ignored',
            device_id: 'dev_http_json_1',
            session_id: 'sess_http_json_1',
          },
        ],
      }),
    });
    assert.equal(jsonTrackRes.status, 200);
    assert.equal(jsonTrackRes.headers.get(SESSION_TOKEN_HEADER), null);
    assert.equal(jsonTrackRes.headers.get('set-cookie'), null);
    assert.equal(store.getOnlineCount(), onlineBeforeTrack);
    const jsonTrackBody = (await jsonTrackRes.json()) as {
      ok: boolean;
      accepted: number;
      dropped: number;
      rateLimited: number;
    };
    assert.deepEqual(jsonTrackBody, {
      ok: true,
      accepted: 1,
      dropped: 1,
      rateLimited: 0,
    });

    // Compare with /api/bootstrap which DOES perform sliding refresh & touchPresence
    const bootRefreshRes = await fetch(`${baseUrl}/api/bootstrap`, {
      headers: {
        'X-Client-Id': 'cli_boot_presence_1',
        Authorization: `Bearer ${staleToken}`,
      },
    });
    assert.equal(bootRefreshRes.status, 200);
    assert.ok(bootRefreshRes.headers.get(SESSION_TOKEN_HEADER));
    assert.ok(store.getOnlineCount() > onlineBeforeTrack);

    // text/plain beacon (same Origin matching Host, no X-Requested-With)
    const beaconRes = await fetch(`${baseUrl}/api/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=UTF-8',
        Origin: baseUrl,
      },
      body: JSON.stringify({
        events: [
          {
            event: 'page_leave',
            device_id: 'dev_http_beacon_1',
            session_id: 'sess_http_beacon_1',
            page: 'tab_rooms',
            props: { duration_ms: 12_500 },
            env: {
              standalone: false,
              os: 'android',
              browser: 'wechat',
              in_wechat: true,
              viewport: '375x812',
            },
          },
        ],
      }),
    });
    assert.equal(beaconRes.status, 200);
    const beaconBody = (await beaconRes.json()) as { ok: boolean; accepted: number };
    assert.equal(beaconBody.ok, true);
    assert.equal(beaconBody.accepted, 1);

    // Invalid JSON in text/plain -> 400
    const badBeaconRes = await fetch(`${baseUrl}/api/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=UTF-8',
        Origin: baseUrl,
      },
      body: '{invalid-json',
    });
    assert.equal(badBeaconRes.status, 400);

    // 6. Toggle trackingEnabled = false -> 400 on invalid payload, 200 on boolean, bootstrap & /api/track react immediately
    const badPatchRes = await fetch(`${baseUrl}/api/admin/analytics/config`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: `Bearer ${superLogin.token}`,
      },
      body: JSON.stringify({ trackingEnabled: 'false' }),
    });
    assert.equal(badPatchRes.status, 400);

    const disableRes = await fetch(`${baseUrl}/api/admin/analytics/config`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: `Bearer ${superLogin.token}`,
      },
      body: JSON.stringify({ trackingEnabled: false }),
    });
    assert.equal(disableRes.status, 200);
    const disableData = (await disableRes.json()) as {
      config: AnalyticsConfigResponse;
      bootstrap: BootstrapResponse;
    };
    assert.equal(disableData.config.trackingEnabled, false);
    assert.equal(disableData.bootstrap.trackingEnabled, false);

    const bootOffRes = await fetch(`${baseUrl}/api/bootstrap`);
    const bootOffJson = (await bootOffRes.json()) as BootstrapResponse;
    assert.equal(bootOffJson.trackingEnabled, false);

    const disabledTrackJsonRes = await fetch(`${baseUrl}/api/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        events: [
          {
            event: 'page_view',
            device_id: 'dev_http_json_1',
            session_id: 'sess_http_json_1',
            page: 'tab_ratings',
          },
        ],
      }),
    });
    assert.equal(disabledTrackJsonRes.status, 403);
    const disabledTrackJsonBody = (await disabledTrackJsonRes.json()) as { disabled?: boolean };
    assert.equal(disabledTrackJsonBody.disabled, true);

    const disabledBeaconRes = await fetch(`${baseUrl}/api/track`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=UTF-8',
        Origin: baseUrl,
      },
      body: JSON.stringify({
        events: [
          {
            event: 'page_view',
            device_id: 'dev_http_beacon_1',
            session_id: 'sess_http_beacon_1',
            page: 'tab_ratings',
          },
        ],
      }),
    });
    assert.equal(disabledBeaconRes.status, 403);
    const disabledBeaconBody = (await disabledBeaconRes.json()) as { disabled?: boolean };
    assert.equal(disabledBeaconBody.disabled, true);
  } finally {
    await cleanup();
  }
});

it('Server business event hooks record account, rating, room, dining, and AI events and never leak personal trajectories', async () => {
  const { baseUrl, store, aiStore, cleanup } = await createTestServer();

  // Local mock OpenAI SSE server for /api/ai/chat streaming verification
  const mockAiServer = http.createServer((_req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
    res.write(
      `data: ${JSON.stringify({
        choices: [{ delta: { content: '测试球探报告' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      })}\n\n`,
    );
    res.write('data: [DONE]\n\n');
    res.end();
  });
  await new Promise<void>((resolve) => {
    mockAiServer.listen(0, '127.0.0.1', () => resolve());
  });
  const mockAiAddr = mockAiServer.address() as AddressInfo;

  try {
    const aiCfgRes = aiStore.updateAdminConfig({ apiKey: 'sk-mock-local-test-key' });
    assert.equal(aiCfgRes.ok, true);
    aiStore.getRuntimeCredentials = () => ({
      apiKey: 'sk-mock-local-test-key',
      baseUrl: `http://127.0.0.1:${mockAiAddr.port}/v1`,
      model: 'mock-scout-model',
    });

    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;

    const p2Login = store.login('YY02', '123456'); // YY02 has canCreateDining: true
    assert.equal(p2Login.ok, true);
    if (!p2Login.ok) return;

    const iosWechatHeaders = {
      'User-Agent':
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.40',
      'X-Device-Id': 'dev_biz_ios_1',
      'X-Session-Id': 'sess_biz_ios_1',
      'X-Track-Page': 'tab_ratings',
      'X-Requested-With': 'XMLHttpRequest',
    };

    // 1. Register -> auth_register
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { ...iosWechatHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nickname: '埋点新秀',
        account: 'TRK01',
        password: 'password123',
        registerAs: 'player',
      }),
    });
    assert.equal(regRes.status, 201);
    const regData = (await regRes.json()) as { token: string; user: { id: string } };

    // 2. Password login + dev-quick-login -> auth_login (x2)
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { ...iosWechatHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: 'TRK01', password: 'password123' }),
    });
    assert.equal(loginRes.status, 200);
    const loginData = (await loginRes.json()) as { token: string };

    const quickLoginRes = await fetch(`${baseUrl}/api/auth/dev-quick-login`, {
      method: 'POST',
      headers: { ...iosWechatHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'player' }),
    });
    assert.equal(quickLoginRes.status, 200);

    // 3. Profile edit + avatar upload -> profile_edit, avatar_upload
    const profileRes = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginData.token}`,
      },
      body: JSON.stringify({ nickname: '埋点新星' }),
    });
    assert.equal(profileRes.status, 200);

    const avatarRes = await fetch(`${baseUrl}/api/auth/avatar`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'image/png',
        Authorization: `Bearer ${loginData.token}`,
      },
      body: new Uint8Array(makeMinimalPng()),
    });
    assert.equal(avatarRes.status, 201);

    // 4. Logout when logged out (no event) vs logged in (auth_logout)
    const anonLogout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { ...iosWechatHeaders, 'Content-Type': 'application/json' },
    });
    assert.equal(anonLogout.status, 200);

    const authedLogout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regData.token}`,
      },
    });
    assert.equal(authedLogout.status, 200);

    // 5. Create full_5v5 room -> room_create, join -> room_join, captain -> room_captain_set, invite -> room_invite_send, accept -> room_join, leave -> room_leave
    const futureIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const createRoomRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginData.token}`,
      },
      body: JSON.stringify({
        title: '埋点测试5v5',
        mode: 'full_5v5',
        scheduledAt: futureIso,
      }),
    });
    assert.equal(createRoomRes.status, 201);
    const createRoomBoot = (await createRoomRes.json()) as BootstrapResponse;
    const room5v5 = createRoomBoot.rooms.find((r) => r.title === '埋点测试5v5')!;
    assert.ok(room5v5);

    const joinRes = await fetch(`${baseUrl}/api/rooms/${room5v5.id}/join`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${p2Login.token}`,
      },
      body: JSON.stringify({ team: 'blue', slotIndex: 0 }),
    });
    assert.equal(joinRes.status, 200);

    const captainRes = await fetch(`${baseUrl}/api/rooms/${room5v5.id}/captain`, {
      method: 'PATCH',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginData.token}`,
      },
      body: JSON.stringify({ side: 'blue', userId: p2Login.user.id }),
    });
    assert.equal(captainRes.status, 200);

    const inviteRes = await fetch(`${baseUrl}/api/rooms/${room5v5.id}/invite`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginData.token}`,
      },
      body: JSON.stringify({ targetPlayerId: 'player_yy08', team: 'red' }),
    });
    assert.equal(inviteRes.status, 201);
    const inviteJson = (await inviteRes.json()) as { inviteId: string };

    const yy08Login = store.login('YY08', '123456');
    assert.equal(yy08Login.ok, true);
    if (!yy08Login.ok) return;

    const acceptInviteRes = await fetch(
      `${baseUrl}/api/rooms/${room5v5.id}/invites/${inviteJson.inviteId}/respond`,
      {
        method: 'POST',
        headers: {
          ...iosWechatHeaders,
          'Content-Type': 'application/json',
          Authorization: `Bearer ${yy08Login.token}`,
        },
        body: JSON.stringify({ action: 'accept' }),
      },
    );
    assert.equal(acceptInviteRes.status, 200);

    const leaveRes = await fetch(`${baseUrl}/api/rooms/${room5v5.id}/leave`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${yy08Login.token}`,
      },
    });
    assert.equal(leaveRes.status, 200);

    // 6. Rating with roomId & comment -> rating_star_submit, room_postmatch_rate, rating_comment_submit
    const rateRes = await fetch(`${baseUrl}/api/players/${p2Login.user.id}/rate`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginData.token}`,
      },
      body: JSON.stringify({
        stars: 4.5,
        comment: '传球很稳！',
        roomId: room5v5.id,
      }),
    });
    assert.equal(rateRes.status, 200);
    const rateBoot = (await rateRes.json()) as BootstrapResponse;
    const commentId = rateBoot.commentsByPlayer[p2Login.user.id]?.[0]?.id;
    assert.ok(commentId);

    // Standalone comment, comment like, reply, reply like, revoke rating
    const commentRes = await fetch(`${baseUrl}/api/players/${p2Login.user.id}/comments`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${yy08Login.token}`,
      },
      body: JSON.stringify({ content: '防守积极' }),
    });
    assert.equal(commentRes.status, 201);

    const likeCommentRes = await fetch(`${baseUrl}/api/comments/${commentId}/like`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${p2Login.token}`,
      },
    });
    assert.equal(likeCommentRes.status, 200);

    const replyRes = await fetch(`${baseUrl}/api/comments/${commentId}/replies`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${p2Login.token}`,
      },
      body: JSON.stringify({ content: '谢谢老铁！' }),
    });
    assert.equal(replyRes.status, 201);
    const replyBoot = (await replyRes.json()) as BootstrapResponse;
    const replyId = replyBoot.commentsByPlayer[p2Login.user.id]
      ?.find((c) => c.id === commentId)
      ?.replies[0]?.id;
    assert.ok(replyId);

    const likeReplyRes = await fetch(`${baseUrl}/api/replies/${replyId}/like`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginData.token}`,
      },
    });
    assert.equal(likeReplyRes.status, 200);

    const revokeRes = await fetch(
      `${baseUrl}/api/players/${p2Login.user.id}/rate?roomId=${encodeURIComponent(room5v5.id)}`,
      {
        method: 'DELETE',
        headers: {
          ...iosWechatHeaders,
          Authorization: `Bearer ${loginData.token}`,
        },
      },
    );
    assert.equal(revokeRes.status, 200);

    // Second idempotent revoke should not emit a second event
    const revokeAgainRes = await fetch(
      `${baseUrl}/api/players/${p2Login.user.id}/rate?roomId=${encodeURIComponent(room5v5.id)}`,
      {
        method: 'DELETE',
        headers: {
          ...iosWechatHeaders,
          Authorization: `Bearer ${loginData.token}`,
        },
      },
    );
    assert.equal(revokeAgainRes.status, 200);

    // 7. Room status -> playing -> ended with score, and explicit score PATCH -> room_score_update (x2)
    const startRoomRes = await fetch(`${baseUrl}/api/rooms/${room5v5.id}/status`, {
      method: 'PATCH',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginData.token}`,
      },
      body: JSON.stringify({ status: 'playing' }),
    });
    assert.equal(startRoomRes.status, 200);

    const endWithScoreRes = await fetch(`${baseUrl}/api/rooms/${room5v5.id}/status`, {
      method: 'PATCH',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginData.token}`,
      },
      body: JSON.stringify({ status: 'ended', scoreRed: 21, scoreBlue: 17 }),
    });
    assert.equal(endWithScoreRes.status, 200);

    const patchScoreRes = await fetch(`${baseUrl}/api/rooms/${room5v5.id}/score`, {
      method: 'PATCH',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginData.token}`,
      },
      body: JSON.stringify({ scoreRed: 25, scoreBlue: 20 }),
    });
    assert.equal(patchScoreRes.status, 200);

    // 8. Dining room: dining_create + dining_join (invite accept + join-request approve + open invite link accept)
    const createDiningRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${p2Login.token}`,
      },
      body: JSON.stringify({
        title: '赛后烧烤局',
        mode: 'dining',
        scheduledAt: futureIso,
        diningCapacity: 8,
      }),
    });
    assert.equal(createDiningRes.status, 201);
    const diningBoot = (await createDiningRes.json()) as BootstrapResponse;
    const diningRoom = diningBoot.rooms.find((r) => r.title === '赛后烧烤局')!;
    assert.ok(diningRoom);

    // Dining invite -> accept
    const diningInvRes = await fetch(`${baseUrl}/api/rooms/${diningRoom.id}/invite`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${p2Login.token}`,
      },
      body: JSON.stringify({ targetPlayerId: regData.user.id, team: 'dining' }),
    });
    assert.equal(diningInvRes.status, 201);
    const diningInvBody = (await diningInvRes.json()) as { inviteId: string };

    const acceptDiningInvRes = await fetch(
      `${baseUrl}/api/rooms/${diningRoom.id}/invites/${diningInvBody.inviteId}/respond`,
      {
        method: 'POST',
        headers: {
          ...iosWechatHeaders,
          'Content-Type': 'application/json',
          Authorization: `Bearer ${loginData.token}`,
        },
        body: JSON.stringify({ action: 'accept' }),
      },
    );
    assert.equal(acceptDiningInvRes.status, 200);

    // Dining join request -> approve
    const reqJoinRes = await fetch(`${baseUrl}/api/rooms/${diningRoom.id}/join-requests`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${yy08Login.token}`,
      },
      body: JSON.stringify({ note: '加我一个' }),
    });
    assert.equal(reqJoinRes.status, 201);
    const reqJoinBoot = (await reqJoinRes.json()) as BootstrapResponse;
    const joinRequestId = reqJoinBoot.rooms.find((r) => r.id === diningRoom.id)?.joinRequests?.[0]?.id;
    assert.ok(joinRequestId);

    const approveReqRes = await fetch(
      `${baseUrl}/api/rooms/${diningRoom.id}/join-requests/${joinRequestId}/respond`,
      {
        method: 'POST',
        headers: {
          ...iosWechatHeaders,
          'Content-Type': 'application/json',
          Authorization: `Bearer ${p2Login.token}`,
        },
        body: JSON.stringify({ action: 'approve' }),
      },
    );
    assert.equal(approveReqRes.status, 200);

    // Dining open invite link -> respond accept
    const openLinkRes = await fetch(`${baseUrl}/api/rooms/${diningRoom.id}/dining-open-link`, {
      headers: { Authorization: `Bearer ${p2Login.token}` },
    });
    assert.equal(openLinkRes.status, 200);
    const openLinkBody = (await openLinkRes.json()) as { token: string };

    const yy07Login = store.login('YY07', '123456');
    assert.equal(yy07Login.ok, true);
    if (!yy07Login.ok) return;

    const linkAcceptRes = await fetch(`${baseUrl}/api/dining-invites/respond`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${yy07Login.token}`,
      },
      body: JSON.stringify({ token: openLinkBody.token, action: 'accept' }),
    });
    assert.equal(linkAcceptRes.status, 200);

    // 9. AI Scout entry click (from tab_rooms) + admin page exclusion + AI chat streaming -> ai_message_send
    const aiTrackRes = await fetch(`${baseUrl}/api/track`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginData.token}`,
      },
      body: JSON.stringify({
        events: [
          {
            event: 'ai_bubble_click',
            device_id: 'dev_biz_ios_1',
            session_id: 'sess_biz_ios_1',
            page: 'tab_rooms',
            props: { source_page: 'tab_rooms', entry: 'rooms_fab' },
          },
          {
            event: 'ai_chat_open',
            device_id: 'dev_biz_ios_1',
            session_id: 'sess_biz_ios_1',
            page: 'sheet_ai_chat',
            props: { source_page: 'tab_rooms' },
          },
          {
            event: 'page_view',
            device_id: 'dev_biz_ios_1',
            session_id: 'sess_biz_ios_1',
            page: 'admin_analytics_overview',
          },
        ],
      }),
    });
    assert.equal(aiTrackRes.status, 200);
    const aiTrackJson = (await aiTrackRes.json()) as { accepted: number; dropped: number };
    assert.equal(aiTrackJson.accepted, 2);
    assert.equal(aiTrackJson.dropped, 1);

    const aiChatRes = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        ...iosWechatHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginData.token}`,
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: '分析一下今天表现' }],
        enableThinking: false,
        presetTag: '榜单分析',
        sourcePage: 'tab_rooms',
      }),
    });
    assert.equal(aiChatRes.status, 200);
    await aiChatRes.text();

    // 10. Query all 6 admin analytics dimensions as super_admin and assert expected event counts + zero raw device/session/secret leakage
    const [overviewRes, pagesRes, featuresRes, membersRes, retentionRes, envRes] = await Promise.all([
      fetch(`${baseUrl}/api/admin/analytics/overview?period=daily&offset=0&role=all`, {
        headers: { Authorization: `Bearer ${superLogin.token}` },
      }),
      fetch(`${baseUrl}/api/admin/analytics/pages?period=daily&offset=0&role=all`, {
        headers: { Authorization: `Bearer ${superLogin.token}` },
      }),
      fetch(`${baseUrl}/api/admin/analytics/features?period=daily&offset=0&role=all`, {
        headers: { Authorization: `Bearer ${superLogin.token}` },
      }),
      fetch(`${baseUrl}/api/admin/analytics/members?period=daily&offset=0&role=all`, {
        headers: { Authorization: `Bearer ${superLogin.token}` },
      }),
      fetch(`${baseUrl}/api/admin/analytics/retention?period=daily&offset=0&role=all`, {
        headers: { Authorization: `Bearer ${superLogin.token}` },
      }),
      fetch(`${baseUrl}/api/admin/analytics/env?period=daily&offset=0&role=all`, {
        headers: { Authorization: `Bearer ${superLogin.token}` },
      }),
    ]);

    assert.equal(overviewRes.status, 200);
    assert.equal(pagesRes.status, 200);
    assert.equal(featuresRes.status, 200);
    assert.equal(membersRes.status, 200);
    assert.equal(retentionRes.status, 200);
    assert.equal(envRes.status, 200);

    const overview = (await overviewRes.json()) as AnalyticsOverviewResponse;
    const pages = (await pagesRes.json()) as AnalyticsPagesResponse;
    const features = (await featuresRes.json()) as AnalyticsFeaturesResponse;
    const members = (await membersRes.json()) as AnalyticsMembersResponse;
    const retention = (await retentionRes.json()) as AnalyticsRetentionResponse;
    const env = (await envRes.json()) as AnalyticsEnvResponse;

    const getFeatureCount = (name: string) =>
      features.features.find((f) => f.event === name)?.count ?? 0;

    assert.equal(getFeatureCount('auth_register'), 1);
    assert.equal(getFeatureCount('auth_login'), 2);
    assert.equal(getFeatureCount('profile_edit'), 1);
    assert.equal(getFeatureCount('avatar_upload'), 1);
    assert.equal(getFeatureCount('auth_logout'), 1);
    assert.equal(getFeatureCount('rating_star_submit'), 1);
    assert.equal(getFeatureCount('room_postmatch_rate'), 1);
    assert.equal(getFeatureCount('rating_comment_submit'), 2);
    assert.equal(getFeatureCount('rating_comment_like'), 2);
    assert.equal(getFeatureCount('rating_reply_submit'), 1);
    assert.equal(getFeatureCount('rating_star_revoke'), 1);
    assert.equal(getFeatureCount('room_create'), 1);
    assert.equal(getFeatureCount('room_join'), 2);
    assert.equal(getFeatureCount('room_leave'), 1);
    assert.equal(getFeatureCount('room_captain_set'), 1);
    assert.equal(getFeatureCount('room_invite_send'), 2);
    assert.equal(getFeatureCount('room_score_update'), 2);
    assert.equal(getFeatureCount('dining_create'), 1);
    assert.equal(getFeatureCount('dining_join'), 3);
    assert.equal(getFeatureCount('ai_message_send'), 1);

    // Admin pages must never appear in pages analytics
    assert.equal(
      pages.pages.some((p) => p.page.startsWith('admin_')),
      false,
    );

    // AI Scout source-page & member breakdown assertions
    assert.equal(features.aiScout.summary.clicks, 1);
    assert.equal(features.aiScout.summary.opens, 1);
    assert.equal(features.aiScout.summary.messages, 1);
    const roomsAiSource = features.aiScout.bySourcePage.find((p) => p.page === 'tab_rooms');
    assert.ok(roomsAiSource);
    assert.equal(roomsAiSource.clicks, 1);
    assert.equal(roomsAiSource.opens, 1);
    assert.equal(roomsAiSource.messages, 1);
    const aiMember = features.aiScout.members.find((m) => m.userId === regData.user.id);
    assert.ok(aiMember);
    assert.equal(aiMember.nickname, '埋点新星');
    assert.equal(aiMember.byPage[0].page, 'tab_rooms');

    // Full-site member dimension assertions
    assert.equal(members.summary.loggedInUsers >= 3, true);
    assert.equal(members.summary.aiActiveUsers, 1);
    const activeMember = members.members.find((m) => m.userId === regData.user.id);
    assert.ok(activeMember);
    assert.equal(activeMember.nickname, '埋点新星');
    assert.equal(activeMember.aiClicks, 1);
    assert.equal(activeMember.aiMessages, 1);

    assert.equal(env.totalDevices >= 1, true);
    assert.equal(env.os.find((o) => o.key === 'ios')?.count, 1);
    assert.equal(env.wechat.find((w) => w.key === 'wechat')?.count, 1);

    // Ensure non-member endpoints never leak user IDs, and NO endpoint ever leaks raw device/session/secret fields
    const nonMemberJson = JSON.stringify([overview, pages, retention, env]);
    for (const forbidden of [regData.user.id, p2Login.user.id, yy08Login.user.id, yy07Login.user.id, 'TRK01']) {
      assert.equal(nonMemberJson.includes(forbidden), false, `non-member endpoint must not leak ${forbidden}`);
    }
    const allJson = JSON.stringify([overview, pages, features, members, retention, env]);
    for (const forbidden of [
      'dev_biz_ios_1',
      'sess_biz_ios_1',
      'deviceIds',
      'userIds',
      'actorIds',
      'deviceEnvs',
      'passwordHash',
    ]) {
      assert.equal(allJson.includes(forbidden), false, `must not leak ${forbidden}`);
    }
  } finally {
    await new Promise<void>((resolve) => {
      mockAiServer.close(() => resolve());
    });
    await cleanup();
  }
});
});
