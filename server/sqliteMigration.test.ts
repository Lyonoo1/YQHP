import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AiStore } from './aiStore';
import { AnalyticsStore } from './analyticsStore';
import { DailyCommentPromptService } from './dailyCommentPrompts';
import { exportSqliteToLegacyJson } from './db/legacyExport';
import {
  migrateAllLegacyData,
  verifyLegacyMigrationParity,
} from './db/legacyMigration';
import {
  openSqliteDatabase,
  vacuumBackupDatabase,
  verifySqliteFile,
} from './db/sqlite';
import { ParkHupuStore } from './store';
import {
  getShanghaiDateKey,
  getShanghaiWeekKeyFromDateKey,
} from '../src/shared/scoring';
import { DAILY_SNAPSHOT_VERSION } from '../src/shared/trackAnalytics';
import type { PublicPlayer, WeeklyArchive } from '../src/shared/types';

function makeTempDir(prefix = 'yqhp-sqlite-mig-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function hashScrypt(password: string, salt = crypto.randomBytes(16).toString('hex')) {
  return {
    salt,
    hash: crypto.scryptSync(password, salt, 64).toString('hex'),
  };
}

function encryptWithMasterKey(masterKey: Buffer, plaintext: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('hex'),
    authTag: cipher.getAuthTag().toString('hex'),
    ciphertext: encrypted.toString('hex'),
  };
}

function seedFullLegacyDataDir(dir: string): {
  currentDate: string;
  currentWeekKey: string;
  apiKeyPlaintext: string;
} {
  const now = new Date();
  const currentDate = getShanghaiDateKey(now);
  const currentWeekKey = getShanghaiWeekKeyFromDateKey(currentDate);
  const nowIso = now.toISOString();

  const pwdAdmin = hashScrypt('adminpass123');
  const pwdP1 = hashScrypt('player1pass');
  const pwdP2 = hashScrypt('player2pass');
  const pwdSpec = hashScrypt('specpass123');

  const legacyMain = {
    currentDate,
    jerseySeedVersion: 3,
    adminMigrationVersion: 2,
    installBannerEnabled: false,
    users: [
      {
        id: 'system_super_admin',
        account: 'YADMIN',
        nickname: '超级管理员',
        jerseyNumber: '00',
        avatarBg: '#C60100',
        role: 'super_admin',
        hiddenFromRoster: true,
        isDefaultPassword: false,
        tokenVersion: 1,
        createdAt: '2026-11-01T00:00:00.000Z',
        passwordSalt: pwdAdmin.salt,
        passwordHash: pwdAdmin.hash,
      },
      {
        id: 'player_mig1',
        account: 'MIG01',
        nickname: '迁移一号',
        jerseyNumber: '07',
        avatarBg: '#1D4ED8',
        role: 'player',
        hiddenFromRoster: false,
        canCreateDining: true,
        isDefaultPassword: false,
        tokenVersion: 2,
        createdAt: '2026-11-02T00:00:00.000Z',
        passwordSalt: pwdP1.salt,
        passwordHash: pwdP1.hash,
      },
      {
        id: 'player_mig2',
        account: 'MIG02',
        nickname: '迁移二号',
        jerseyNumber: '23',
        avatarBg: '#15803D',
        role: 'admin',
        hiddenFromRoster: false,
        canCreateDining: false,
        isDefaultPassword: false,
        tokenVersion: 0,
        createdAt: '2026-11-03T00:00:00.000Z',
        passwordSalt: pwdP2.salt,
        passwordHash: pwdP2.hash,
      },
      {
        id: 'player_spec1',
        account: 'SPEC01',
        nickname: '场边观众',
        jerseyNumber: '--',
        avatarPreset: 'spec_cat',
        role: 'spectator',
        hiddenFromRoster: false,
        canCreateDining: false,
        isDefaultPassword: false,
        tokenVersion: 0,
        createdAt: '2026-11-04T00:00:00.000Z',
        passwordSalt: pwdSpec.salt,
        passwordHash: pwdSpec.hash,
      },
    ],
    ratings: [
      {
        id: 'rat_m1',
        playerId: 'player_mig1',
        authorId: 'player_mig2',
        stars: 4.5,
        anonymous: false,
        ratingDate: currentDate,
        roomId: 'room_hist_1',
        updatedAt: nowIso,
      },
      {
        id: 'rat_m2',
        playerId: 'player_mig2',
        authorId: 'player_mig1',
        stars: 3.5,
        anonymous: false,
        ratingDate: currentDate,
        updatedAt: nowIso,
      },
    ],
    comments: [
      {
        id: 'cmt_m1',
        playerId: 'player_mig1',
        authorId: 'player_mig2',
        authorNickname: '迁移二号',
        anonymous: false,
        authorStars: 4.5,
        content: '底角三分稳如老狗',
        likedBy: ['player_mig1', 'player_spec1'],
        replies: [
          {
            id: 'rep_m1',
            commentId: 'cmt_m1',
            playerId: 'player_mig1',
            authorId: 'player_mig1',
            authorNickname: '迁移一号',
            anonymous: false,
            replyToUserId: 'player_mig2',
            replyToNickname: '迁移二号',
            content: '多谢喂饼！',
            likedBy: ['player_mig2'],
            createdAt: nowIso,
          },
        ],
        createdAt: nowIso,
      },
      {
        id: 'cmt_m2',
        playerId: 'player_mig2',
        authorId: 'player_mig1',
        authorNickname: '匿名球友',
        anonymous: true,
        authorStars: null,
        content: '匿名锐评防守拉满',
        likedBy: ['player_mig2'],
        replies: [],
        createdAt: nowIso,
      },
    ],
    rooms: [
      {
        id: 'room_active_1',
        roomKind: 'basketball',
        title: '今晚园区5v5',
        courtNote: '东门主球场',
        courtType: 'full',
        mode: 'full_5v5',
        teamSize: 5,
        teamCount: 2,
        benchLimit: 4,
        status: 'recruiting',
        creatorId: 'player_mig1',
        creatorNickname: '迁移一号',
        redTeam: [
          {
            userId: 'player_mig1',
            nickname: '迁移一号',
            jerseyNumber: '07',
            avatarBg: '#1D4ED8',
            joinedAt: nowIso,
          },
          null,
          null,
          null,
          null,
        ],
        blueTeam: [null, null, null, null, null],
        bench: [],
        invites: [],
        scheduledAt: new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString(),
        createdAt: nowIso,
      },
    ],
    roomHistory: [
      {
        id: 'room_hist_1',
        roomKind: 'basketball',
        title: '历史半场2v2',
        courtNote: '西区球场',
        courtType: 'half',
        mode: 'half_2v2',
        teamSize: 2,
        teamCount: 2,
        benchLimit: 0,
        status: 'ended',
        creatorId: 'player_mig1',
        creatorNickname: '迁移一号',
        redTeam: [
          {
            userId: 'player_mig1',
            nickname: '迁移一号',
            jerseyNumber: '07',
            joinedAt: nowIso,
          },
          null,
        ],
        blueTeam: [
          {
            userId: 'player_mig2',
            nickname: '迁移二号',
            jerseyNumber: '23',
            joinedAt: nowIso,
          },
          null,
        ],
        bench: [],
        invites: [],
        matchRatings: {
          player_mig2: {
            player_mig1: { stars: 4.5, updatedAt: nowIso },
          },
        },
        scheduledAt: new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString(),
        startedAt: new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString(),
        endedAt: new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(),
        createdAt: new Date(now.getTime() - 5 * 60 * 60 * 1000).toISOString(),
      },
    ],
    notifications: [
      {
        id: 'ntf_m1',
        recipientId: 'player_mig1',
        kind: 'rating',
        actorId: 'player_mig2',
        actorNickname: '迁移二号',
        playerId: 'player_mig1',
        playerNickname: '迁移一号',
        stars: 4.5,
        read: false,
        createdAt: nowIso,
      },
      {
        id: 'ntf_m2',
        recipientId: 'player_mig2',
        kind: 'comment',
        actorId: 'anonymous',
        actorNickname: '匿名球友',
        anonymous: true,
        playerId: 'player_mig2',
        playerNickname: '迁移二号',
        commentId: 'cmt_m2',
        content: '匿名锐评防守拉满',
        read: true,
        createdAt: nowIso,
      },
    ],
  };

  fs.writeFileSync(path.join(dir, 'park-hupu-db.json'), JSON.stringify(legacyMain, null, 2), 'utf8');

  // Weekly archive fixture
  fs.mkdirSync(path.join(dir, 'archives'), { recursive: true });
  const archiveFixture: WeeklyArchive = {
    weekKey: '2026-11-30',
    range: { start: '2026-11-30', end: '2026-12-06' },
    raterCount: 5,
    ratingCount: 18,
    players: [],
    topComments: [],
  };
  fs.writeFileSync(
    path.join(dir, 'archives', '2026-11-30.json'),
    JSON.stringify(archiveFixture),
    'utf8',
  );

  // AI store & master key fixture
  const masterKey = crypto.randomBytes(32);
  fs.writeFileSync(path.join(dir, '.ai-master.key'), masterKey.toString('hex'), {
    encoding: 'utf8',
    mode: 0o600,
  });
  const apiKeyPlaintext = 'sk-migration-secret-key-987654321';
  const encryptedApiKey = encryptWithMasterKey(masterKey, apiKeyPlaintext);
  const legacyAi = {
    version: 1,
    mockSeedVersion: 1,
    bubbleEnabled: true,
    dailyCommentPromptsEnabled: true,
    encryptedApiKey,
    apiKeyMask: 'sk-mi****4321',
    baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
    model: 'qwen3.7-flash',
    updatedAt: nowIso,
    governance: {
      dailyRequestLimitPerUser: 30,
      dailyTokenLimitPerUser: 20000,
      inputPricePerMillionCny: 0.5,
      outputPricePerMillionCny: 2.0,
      disabledUserIds: ['player_spec1'],
    },
    logs: [
      {
        id: 'ailog_m1',
        userId: 'player_mig1',
        nickname: '迁移一号',
        account: 'MIG01',
        jerseyNumber: '07',
        role: 'player',
        model: 'qwen3.7-flash',
        enableThinking: false,
        promptTokens: 200,
        completionTokens: 300,
        reasoningTokens: 0,
        totalTokens: 500,
        usageSource: 'exact',
        ttftMs: 250,
        durationMs: 1100,
        status: 'completed',
        presetTag: '榜单分析',
        promptPreview: '不应落盘的敏感历史字段',
        estimatedCostCny: 0.0007,
        isMock: false,
        createdAt: nowIso,
      },
    ],
  };
  fs.writeFileSync(path.join(dir, 'ai-store.json'), JSON.stringify(legacyAi, null, 2), 'utf8');

  // Daily comment prompts fixture
  const legacyPrompts = {
    version: 4,
    generatedDateKey: currentDate,
    generatedAt: nowIso,
    lastAttemptDateKey: currentDate,
    lastAttemptAt: nowIso,
    lastStatus: 'completed',
    lastError: null,
    model: 'qwen3.7-flash',
    praise: ['稳如磐石', '底角高炮台', '防守大闸', '球商拉满'],
    roast: ['铁王降临', '传球太随缘', '眼神防守', '今天打铁匠'],
    neutral: ['正常发挥', '节奏稳定'],
    unratedPrompts: ['快来首评', '给TA打个分', '今天手感如何', '评价一下球风'],
    styleTitles: {
      elite: ['园区乔丹', '关键先生', '全能战士'],
      roast: ['铁王本王', '打铁匠', '手感冰凉'],
      meme: ['整活大师', '球场喜剧人', '快乐篮球'],
    },
  };
  fs.writeFileSync(
    path.join(dir, 'ai-comment-prompts.json'),
    JSON.stringify(legacyPrompts, null, 2),
    'utf8',
  );

  // Analytics legacy fixture
  const anaDir = path.join(dir, 'analytics');
  fs.mkdirSync(path.join(anaDir, 'daily'), { recursive: true });
  fs.writeFileSync(
    path.join(anaDir, 'config.json'),
    JSON.stringify({ trackingEnabled: true, updatedAt: nowIso }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(anaDir, 'device-first-seen.json'),
    JSON.stringify({ version: 1, devices: { dev_legacy_1: '2026-12-01' } }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(anaDir, 'daily', '2026-12-01.json'),
    JSON.stringify({
      version: DAILY_SNAPSHOT_VERSION,
      dateKey: '2026-12-01',
      updatedAt: nowIso,
      byRole: {},
    }),
    'utf8',
  );
  const validEvt1 = {
    event: 'page_view',
    ts: Date.parse(`${currentDate}T04:00:00.000Z`),
    device_id: 'dev_legacy_1',
    user_id: 'player_mig1',
    role: 'player',
    session_id: 'sess_legacy_1',
    page: 'tab_ratings',
    env: { standalone: false, os: 'ios', browser: 'safari', in_wechat: false, viewport: '390x844' },
    source: 'client',
  };
  const validEvt2 = {
    event: 'click_player_card',
    ts: Date.parse(`${currentDate}T04:05:00.000Z`),
    device_id: 'dev_legacy_2',
    user_id: 'player_mig2',
    role: 'admin',
    session_id: 'sess_legacy_2',
    page: 'tab_ratings',
    env: { standalone: true, os: 'android', browser: 'chrome', in_wechat: false, viewport: '412x915' },
    source: 'client',
  };
  fs.writeFileSync(
    path.join(anaDir, `events-${currentDate}.jsonl`),
    `${JSON.stringify(validEvt1)}\n\n{"broken_json":\n${JSON.stringify(validEvt2)}\n`,
    'utf8',
  );

  return { currentDate, currentWeekKey, apiKeyPlaintext };
}

test('Full legacy JSON/JSONL -> SQLite migration passes strict parity, stays idempotent, preserves cold backups, and loads cleanly in all 4 stores', () => {
  const dir = makeTempDir('yqhp-mig-full-');
  try {
    const { currentDate, apiKeyPlaintext } = seedFullLegacyDataDir(dir);
    const originalMainRaw = fs.readFileSync(path.join(dir, 'park-hupu-db.json'), 'utf8');

    const res1 = migrateAllLegacyData(dir);
    assert.equal(res1.main.migratedMain, true);
    assert.equal(res1.main.migratedArchives, true);
    assert.equal(res1.main.users, 4);
    assert.equal(res1.main.ratings, 2);
    assert.equal(res1.main.comments, 2);
    assert.equal(res1.main.replies, 1);
    assert.equal(res1.main.rooms, 1);
    assert.equal(res1.main.roomHistory, 1);
    assert.equal(res1.main.notifications, 2);
    assert.equal(res1.main.weeklyArchives, 1);
    assert.equal(res1.ai.migrated, true);
    assert.equal(res1.ai.logs, 1);
    assert.equal(res1.dailyPrompts, true);
    assert.equal(res1.analytics.migrated, true);
    assert.equal(res1.analytics.eventsCount, 2);

    const parity1 = verifyLegacyMigrationParity(dir);
    assert.equal(parity1.ok, true, `Parity errors: ${parity1.errors.join('; ')}`);
    assert.ok(parity1.checks.length >= 15);

    // Cold backup JSON file untouched
    assert.equal(fs.readFileSync(path.join(dir, 'park-hupu-db.json'), 'utf8'), originalMainRaw);

    // Second run is strictly idempotent
    const res2 = migrateAllLegacyData(dir);
    assert.equal(res2.main.migratedMain, false);
    assert.equal(res2.main.migratedArchives, false);
    assert.equal(res2.ai.migrated, false);
    assert.equal(res2.dailyPrompts, false);
    assert.equal(res2.analytics.migrated, false);

    const parity2 = verifyLegacyMigrationParity(dir);
    assert.equal(parity2.ok, true, `Second parity errors: ${parity2.errors.join('; ')}`);

    // All 4 stores boot cleanly from the migrated SQLite DBs
    const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    const ai = new AiStore({ dataDir: dir, seedMockLogs: false });
    const prompts = new DailyCommentPromptService({ aiStore: ai, dataDir: dir });
    const ana = new AnalyticsStore({
      dataDir: path.join(dir, 'analytics'),
      nowFn: () => Date.parse(`${currentDate}T08:00:00.000Z`),
    });

    try {
      const loginRes = store.login('MIG01', 'player1pass');
      assert.equal(loginRes.ok, true);
      if (!loginRes.ok) return;
      assert.equal(loginRes.user.canCreateDining, true);
      assert.equal(store.isInstallBannerEnabled(), false);

      const boot = store.getBootstrap(loginRes.user);
      assert.equal(boot.rooms.length, 1);
      assert.equal(boot.roomHistory.length, 1);
      assert.ok(boot.weeklyArchives);
      assert.equal(boot.weeklyArchives.length, 1);
      assert.equal(boot.weeklyArchives[0].weekKey, '2026-11-30');
      assert.equal(boot.unreadNotificationCount, 1);

      // AI key decrypted losslessly & promptPreview scrubbed
      assert.equal(ai.getRuntimeCredentials()?.apiKey, apiKeyPlaintext);
      assert.deepEqual(ai.getAdminConfig().governance.disabledUserIds, ['player_spec1']);
      const { logs } = ai.getLogs({ includeMock: true });
      assert.equal(logs.length, 1);
      assert.equal('promptPreview' in logs[0], false);

      // Daily comment prompts loaded
      const pack = prompts.getPublicPack();
      assert.equal(pack.dateKey, currentDate);
      assert.equal(pack.source, 'ai');
      assert.ok(pack.praise.includes('稳如磐石'));

      // Analytics loaded with 2 events & 2 devices
      const overview = ana.getOverview({
        period: 'daily',
        offset: 0,
        role: 'all',
        nowMs: Date.parse(`${currentDate}T08:00:00.000Z`),
      });
      assert.equal(overview.summary.pv, 1);
      assert.equal(overview.summary.uv, 2);
    } finally {
      prompts.close();
      ai.close();
      ana.close();
      store.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Monday rollover archives previous week WITHOUT deleting raw ratings/comments/replies/likes from SQLite', () => {
  const dir = makeTempDir('yqhp-mig-crossweek-');
  try {
    const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    try {
      const now = new Date();
      // Place Week 1 strictly in the previous calendar week, then roll forward to real `now` (Week 2)
      const prevWeekDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const week1Key = getShanghaiWeekKeyFromDateKey(getShanghaiDateKey(prevWeekDate));

      const p1 = store.register({ nickname: '跨周球手甲', account: 'CW01', password: 'password123' });
      const p2 = store.register({ nickname: '跨周球手乙', account: 'CW02', password: 'password123' });
      assert.equal(p1.ok && p2.ok, true);
      if (!p1.ok || !p2.ok) return;

      store.ensureDailyFreshness(prevWeekDate);
      assert.equal(store.ratePlayer(p1.user, p2.user.id, 4.5, '第一周硬核点评', false, prevWeekDate).ok, true);
      const midBoot = store.getBootstrap(p1.user, prevWeekDate);
      const cmt = midBoot.commentsByPlayer[p2.user.id].find((c) => c.content === '第一周硬核点评');
      assert.ok(cmt);

      // Attach a like, reply, and reply_like inside Week 1 directly via SQLite (matching Week 1 week_key)
      const seedDb = new DatabaseSync(path.join(dir, 'yqhp.db'));
      const repId = 'rep_week1_persist';
      try {
        seedDb
          .prepare('INSERT INTO comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)')
          .run(cmt.id, p2.user.id, prevWeekDate.toISOString());
        seedDb
          .prepare(
            `INSERT INTO replies (
              id, comment_id, week_key, player_id, author_id, author_nickname, anonymous,
              reply_to_user_id, reply_to_nickname, content, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
          )
          .run(
            repId,
            cmt.id,
            week1Key,
            p2.user.id,
            p2.user.id,
            p2.user.nickname,
            p1.user.id,
            p1.user.nickname,
            '收到鼓励！',
            prevWeekDate.toISOString(),
          );
        seedDb
          .prepare('INSERT INTO reply_likes (reply_id, user_id, created_at) VALUES (?, ?, ?)')
          .run(repId, p1.user.id, prevWeekDate.toISOString());
      } finally {
        seedDb.close();
      }

      // Trigger Monday rollover forward into current real week (`now`)
      assert.equal(store.ensureDailyFreshness(now), true);

      // Week 2 bootstrap sees clean current week
      const week2Boot = store.getBootstrap(p1.user, now);
      assert.equal(week2Boot.players.find((p) => p.id === p2.user.id)?.ratingCount, 0);
      assert.equal(week2Boot.commentsByPlayer[p2.user.id].length, 0);
      assert.ok(store.getWeeklyArchive(week1Key));

      // Mutating last week's comment via current-week API is blocked without mutating archived Week 1 rows
      assert.equal(store.toggleCommentLike(p1.user, cmt.id).ok, false);
      assert.equal(store.addReply(p1.user, cmt.id, '跨周回复应拒绝').ok, false);
      assert.equal(store.deleteComment(p1.user, cmt.id).ok, false);

      // Raw Week 1 records MUST still exist permanently in SQLite under week_key = week1Key
      const rawDb = new DatabaseSync(path.join(dir, 'yqhp.db'), { readOnly: true });
      try {
        const ratRow = rawDb
          .prepare('SELECT COUNT(*) AS cnt FROM ratings WHERE week_key = ? AND player_id = ?')
          .get(week1Key, p2.user.id) as { cnt: number };
        const cmtRow = rawDb
          .prepare('SELECT COUNT(*) AS cnt FROM comments WHERE id = ? AND week_key = ?')
          .get(cmt.id, week1Key) as { cnt: number };
        const repRow = rawDb
          .prepare('SELECT COUNT(*) AS cnt FROM replies WHERE id = ? AND week_key = ?')
          .get(repId, week1Key) as { cnt: number };
        const cLikeRow = rawDb
          .prepare('SELECT COUNT(*) AS cnt FROM comment_likes WHERE comment_id = ?')
          .get(cmt.id) as { cnt: number };
        const rLikeRow = rawDb
          .prepare('SELECT COUNT(*) AS cnt FROM reply_likes WHERE reply_id = ?')
          .get(repId) as { cnt: number };

        assert.equal(Number(ratRow.cnt), 1);
        assert.equal(Number(cmtRow.cnt), 1);
        assert.equal(Number(repRow.cnt), 1);
        assert.equal(Number(cLikeRow.cnt), 1);
        assert.equal(Number(rLikeRow.cnt), 1);
      } finally {
        rawDb.close();
      }
    } finally {
      store.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('No truncation: preserves >85 ended rooms (bootstrap capped at 80) and >5050 AI usage logs', () => {
  const dir = makeTempDir('yqhp-mig-notrunc-');
  try {
    const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    const ai = new AiStore({ dataDir: dir, seedMockLogs: false });
    try {
      const host = store.register({ nickname: '铁人房主', account: 'IRON1', password: 'password123' });
      assert.equal(host.ok, true);
      if (!host.ok) return;

      // Create and end 85 rooms (no 60/80 storage truncation!)
      for (let i = 0; i < 85; i += 1) {
        const created = store.createRoom(host.user, {
          title: `持久球局#${i + 1}`,
          mode: 'half_3v3',
          scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        });
        assert.equal(created.ok, true);
        if (!created.ok) return;
        assert.equal(store.updateRoomStatus(host.user, created.room.id, 'playing').ok, true);
        assert.equal(store.updateRoomStatus(host.user, created.room.id, 'ended').ok, true);
      }

      const boot = store.getBootstrap(host.user);
      assert.equal(boot.roomHistory.length, 80);

      const act = store.getPublicPlayerActivity(host.user.id);
      assert.equal(act.ok, true);
      if (act.ok) {
        assert.ok(act.activity.joinedRooms.length >= 85);
      }

      // Insert 5050 AI logs (no 5000 truncation!)
      const rawDb = new DatabaseSync(path.join(dir, 'yqhp.db'));
      try {
        rawDb.exec('BEGIN IMMEDIATE');
        const stmt = rawDb.prepare(
          `INSERT INTO ai_usage_logs (
            id, user_id, nickname, account, jersey_number, avatar_bg, avatar_preset, role,
            model, enable_thinking, prompt_tokens, completion_tokens, reasoning_tokens, total_tokens,
            usage_source, ttft_ms, duration_ms, status, error_message, preset_tag,
            estimated_cost_cny, is_mock, created_at, created_date_key
          ) VALUES (?, ?, ?, ?, ?, NULL, NULL, 'player', 'qwen3.7-flash', 0, 10, 20, 0, 30, 'exact', 100, 300, 'completed', NULL, NULL, 0.0001, 0, ?, '2026-12-10')`,
        );
        const baseMs = Date.parse('2026-12-10T01:00:00.000Z');
        for (let i = 0; i < 5049; i += 1) {
          stmt.run(
            `bulk_ai_${i}`,
            host.user.id,
            host.user.nickname,
            host.user.account,
            host.user.jerseyNumber,
            new Date(baseMs + i * 1000).toISOString(),
          );
        }
        rawDb.exec('COMMIT');
      } finally {
        rawDb.close();
      }

      // Record one more via AiStore.recordUsage -> must NOT truncate down to 5000!
      ai.recordUsage({
        user: host.user as PublicPlayer,
        model: 'qwen3.7-flash',
        enableThinking: false,
        promptTokens: 100,
        completionTokens: 200,
        reasoningTokens: 0,
        usageSource: 'exact',
        ttftMs: 120,
        durationMs: 400,
        status: 'completed',
      });

      const pageLast = ai.getLogs({ page: 101, pageSize: 50, includeMock: false });
      assert.equal(pageLast.total, 5050);
      assert.equal(pageLast.logs.length, 50);
    } finally {
      ai.close();
      store.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Revoked session tokens persist across ParkHupuStore restarts', () => {
  const dir = makeTempDir('yqhp-mig-revoke-');
  try {
    const store1 = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    const reg = store1.register({ nickname: '登出测试', account: 'LOGOUT1', password: 'password123' });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;
    assert.ok(store1.getUserByToken(reg.token));

    store1.deleteSession(reg.token);
    assert.equal(store1.getUserByToken(reg.token), null);
    store1.close();

    // Restart store -> revoked token MUST remain invalid
    const store2 = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    try {
      assert.equal(store2.getUserByToken(reg.token), null);
      assert.equal(store2.resolveSession(reg.token), null);
    } finally {
      store2.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Fail-Fast protection: corrupted yqhp.db and analytics.db throw on startup without overwriting file', () => {
  const dir = makeTempDir('yqhp-mig-corrupt-');
  try {
    const mainDbPath = path.join(dir, 'yqhp.db');
    const garbage = Buffer.from('CORRUPTED_SQLITE_BYTES_DO_NOT_OVERWRITE_1234567890');
    fs.writeFileSync(mainDbPath, garbage);

    assert.throws(() => new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false }));
    assert.throws(() => new AiStore({ dataDir: dir, seedMockLogs: false }));
    // File bytes must remain untouched (NOT overwritten with mock seed!)
    assert.deepEqual(fs.readFileSync(mainDbPath), garbage);

    const anaDir = path.join(dir, 'analytics');
    fs.mkdirSync(anaDir, { recursive: true });
    const anaDbPath = path.join(anaDir, 'analytics.db');
    fs.writeFileSync(anaDbPath, garbage);

    assert.throws(() => new AnalyticsStore({ dataDir: anaDir }));
    assert.deepEqual(fs.readFileSync(anaDbPath), garbage);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Online WAL-safe hot backup (vacuumBackupDatabase + ops/backup-sqlite.sh) succeeds under active writes', () => {
  const dir = makeTempDir('yqhp-mig-backup-');
  const backupDir = makeTempDir('yqhp-mig-bakout-');
  try {
    const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    const ai = new AiStore({ dataDir: dir, seedMockLogs: false });
    const ana = new AnalyticsStore({ dataDir: path.join(dir, 'analytics') });
    try {
      ai.updateAdminConfig({ apiKey: 'sk-backup-test-secret-888888' });
      const reg = store.register({ nickname: '热备球友', account: 'BAK01', password: 'password123' });
      assert.equal(reg.ok, true);
      if (!reg.ok) return;
      ana.recordServerEvent({ event: 'auth_register', user: reg.user });

      // Direct helper hot backup while store connection stays open in WAL mode
      const directBak = path.join(backupDir, 'direct-yqhp.sqlite');
      const liveConn = openSqliteDatabase(path.join(dir, 'yqhp.db'));
      try {
        vacuumBackupDatabase(liveConn, directBak);
      } finally {
        liveConn.close();
      }
      verifySqliteFile(directBak);

      // Verify ops/backup-sqlite.sh in both deploy and daily modes while DBs remain actively open
      const repoRoot = path.resolve(process.cwd());
      execFileSync(
        'bash',
        [
          path.join(repoRoot, 'ops', 'backup-sqlite.sh'),
          '--mode',
          'deploy',
          '--data-dir',
          dir,
          '--backup-dir',
          backupDir,
        ],
        { stdio: 'pipe' },
      );
      execFileSync(
        'bash',
        [
          path.join(repoRoot, 'ops', 'backup-sqlite.sh'),
          '--mode',
          'daily',
          '--data-dir',
          dir,
          '--backup-dir',
          backupDir,
        ],
        { stdio: 'pipe' },
      );

      const deployFiles = fs.readdirSync(backupDir);
      const mainBakFile = deployFiles.find((f) => f.startsWith('yqhp-db-') && f.endsWith('.sqlite'));
      const anaBakFile = deployFiles.find((f) => f.startsWith('analytics-db-') && f.endsWith('.sqlite'));
      const keyBakFile = deployFiles.find((f) => f.startsWith('ai-master-key-') && f.endsWith('.key'));
      assert.ok(mainBakFile);
      assert.ok(anaBakFile);
      assert.ok(keyBakFile);

      verifySqliteFile(path.join(backupDir, mainBakFile));
      verifySqliteFile(path.join(backupDir, anaBakFile));

      // Verify freshly registered WAL user is present in the hot backup
      const checkBak = new DatabaseSync(path.join(backupDir, mainBakFile), { readOnly: true });
      try {
        const found = checkBak
          .prepare("SELECT account FROM users WHERE account_norm = 'BAK01'")
          .get() as { account?: string } | undefined;
        assert.equal(found?.account, 'BAK01');
      } finally {
        checkBak.close();
      }

      // Daily backup dir also populated
      const dailyFiles = fs.readdirSync(path.join(backupDir, 'daily'));
      assert.ok(dailyFiles.some((f) => f.startsWith('yqhp-db-') && f.endsWith('.sqlite')));
      assert.ok(dailyFiles.some((f) => f.startsWith('analytics-db-') && f.endsWith('.sqlite')));

      // Cron installer dry-run
      const cronOut = execFileSync(
        'bash',
        [
          path.join(repoRoot, 'ops', 'install-backup-cron.sh'),
          '--app-dir',
          repoRoot,
          '--backup-dir',
          backupDir,
          '--dry-run',
        ],
        { encoding: 'utf8' },
      );
      assert.match(cronOut, /30 3 \* \* \*/);
      assert.match(cronOut, /yqhp-sqlite-daily-backup/);
    } finally {
      ana.close();
      ai.close();
      store.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
});

test('Lossless rollback round-trip: SQLite post-upgrade writes -> reverse export JSON -> re-migrate SQLite with PARITY_OK', () => {
  const prodDir = makeTempDir('yqhp-mig-rb-prod-');
  const rollbackDir = makeTempDir('yqhp-mig-rb-out-');
  try {
    const { apiKeyPlaintext } = seedFullLegacyDataDir(prodDir);
    assert.equal(verifyLegacyMigrationParity(prodDir).ok, false); // Not migrated yet

    // Step 1: Migrate legacy -> SQLite
    migrateAllLegacyData(prodDir);
    assert.equal(verifyLegacyMigrationParity(prodDir).ok, true);

    // Step 2: Simulate new production writes occurring AFTER upgrading to SQLite
    const store = new ParkHupuStore({ dataDir: prodDir, enableBackgroundTimer: false });
    const ai = new AiStore({ dataDir: prodDir, seedMockLogs: false });
    const ana = new AnalyticsStore({ dataDir: path.join(prodDir, 'analytics') });
    let newUserId = '';
    try {
      const newReg = store.register({
        nickname: '上线后新用户',
        account: 'POST01',
        password: 'postpassword123',
      });
      assert.equal(newReg.ok, true);
      if (!newReg.ok) return;
      newUserId = newReg.user.id;

      assert.equal(store.ratePlayer(newReg.user, 'player_mig1', 5, '上线后新评论', false).ok, true);
      ai.recordUsage({
        user: newReg.user,
        model: 'qwen3.7-flash',
        enableThinking: false,
        promptTokens: 120,
        completionTokens: 180,
        reasoningTokens: 0,
        usageSource: 'exact',
        ttftMs: 150,
        durationMs: 600,
        status: 'completed',
      });
      ana.recordServerEvent({ event: 'auth_register', user: newReg.user });
    } finally {
      ana.close();
      ai.close();
      store.close();
    }

    // Step 3: Reverse export SQLite -> JSON (simulating rollback to pre-SQLite version)
    const exp = exportSqliteToLegacyJson(prodDir, rollbackDir);
    assert.equal(exp.mainExported, true);
    assert.equal(exp.users, 5); // 4 original + 1 post-upgrade user!
    assert.equal(exp.ratings, 3); // 2 original + 1 post-upgrade rating!
    assert.equal(exp.comments, 3); // 2 original + 1 post-upgrade comment!
    assert.equal(exp.weeklyArchives, 1);
    assert.equal(exp.aiExported, true);
    assert.equal(exp.aiLogs, 2); // 1 original + 1 post-upgrade AI log!
    assert.equal(exp.dailyPromptsExported, true);
    assert.equal(exp.analyticsExported, true);
    assert.equal(exp.analyticsEvents, 3); // 2 original + 1 post-upgrade event!

    // Copy .ai-master.key into rollbackDir (in production it stays untouched in DATA_DIR)
    fs.copyFileSync(path.join(prodDir, '.ai-master.key'), path.join(rollbackDir, '.ai-master.key'));

    // Step 4: Verify re-upgrading rollbackDir back to SQLite via CLI script yields PARITY_OK & preserves post-upgrade writes!
    const repoRoot = path.resolve(process.cwd());
    const tsxBin = path.join(repoRoot, 'node_modules', '.bin', 'tsx');
    const migOut = execFileSync(
      tsxBin,
      [path.join(repoRoot, 'scripts', 'migrate-json-to-sqlite.ts'), '--data-dir', rollbackDir],
      {
        encoding: 'utf8',
        env: { ...process.env, NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
      },
    );
    assert.match(migOut, /PARITY_OK/);

    const reupgradedStore = new ParkHupuStore({ dataDir: rollbackDir, enableBackgroundTimer: false });
    const reupgradedAi = new AiStore({ dataDir: rollbackDir, seedMockLogs: false });
    try {
      const postLogin = reupgradedStore.login('POST01', 'postpassword123');
      assert.equal(postLogin.ok, true);
      if (postLogin.ok) {
        assert.equal(postLogin.user.id, newUserId);
      }
      assert.equal(reupgradedAi.getRuntimeCredentials()?.apiKey, apiKeyPlaintext);
      assert.equal(reupgradedAi.getLogs({ includeMock: true }).total, 2);
    } finally {
      reupgradedAi.close();
      reupgradedStore.close();
    }
  } finally {
    fs.rmSync(prodDir, { recursive: true, force: true });
    fs.rmSync(rollbackDir, { recursive: true, force: true });
  }
});

test('Stale legacy JSON export never clobbers or duplicates populated SQLite stores on restart', () => {
  const dir = makeTempDir('yqhp-mig-noclobb-');
  try {
    const nowMs = Date.parse('2026-12-11T04:00:00.000Z');
    const anaDir = path.join(dir, 'analytics');

    const s1 = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    const ai1 = new AiStore({ dataDir: dir, seedMockLogs: false });
    const p1 = new DailyCommentPromptService({ aiStore: ai1, dataDir: dir });
    const a1 = new AnalyticsStore({ dataDir: anaDir, nowFn: () => nowMs });

    let userId = '';
    try {
      const reg = s1.register({
        nickname: '旧昵称防覆盖',
        account: 'CLB01',
        password: 'oldpassword123',
      });
      assert.equal(reg.ok, true);
      if (!reg.ok) return;
      userId = reg.user.id;

      ai1.updateAdminConfig({ apiKey: 'sk-old-key-1234567890', model: 'qwen-old' });
      a1.ingestClientBatch(
        [
          {
            event: 'page_view',
            device_id: 'dev_clobber_1',
            session_id: 'sess_clobber_1',
            page: 'tab_ratings',
            env: { standalone: false, os: 'ios', browser: 'safari', in_wechat: false, viewport: '390x844' },
          },
        ],
        { user: null },
        nowMs,
      );

      // Export snapshot directly into DATA_DIR (creates park-hupu-db.json, ai-store.json, analytics/events-*.jsonl)
      exportSqliteToLegacyJson(dir, dir);

      // Perform new SQLite writes AFTER the JSON snapshot
      const upd = s1.updateProfile(reg.user, {
        nickname: '新昵称不回退',
        currentPassword: 'oldpassword123',
        password: 'newpassword456',
      });
      assert.equal(upd.ok, true);
      ai1.updateAdminConfig({ apiKey: 'sk-new-key-9876543210', model: 'qwen-new' });
    } finally {
      p1.close();
      a1.close();
      ai1.close();
      s1.close();
    }

    // Restart all 4 stores with stale JSON/JSONL still sitting in DATA_DIR
    const s2 = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    const ai2 = new AiStore({ dataDir: dir, seedMockLogs: false });
    const p2 = new DailyCommentPromptService({ aiStore: ai2, dataDir: dir });
    const a2 = new AnalyticsStore({ dataDir: anaDir, nowFn: () => nowMs });
    try {
      assert.equal(s2.login('CLB01', 'newpassword456').ok, true);
      assert.equal(s2.login('CLB01', 'oldpassword123').ok, false);
      assert.equal(s2.getUserPublicById(userId)?.nickname, '新昵称不回退');
      assert.equal(ai2.getRuntimeCredentials()?.apiKey, 'sk-new-key-9876543210');
      assert.equal(ai2.getRuntimeCredentials()?.model, 'qwen-new');
      // Analytics events MUST NOT be duplicated by re-importing events-*.jsonl
      assert.equal(
        a2.getOverview({ period: 'daily', offset: 0, role: 'all', nowMs }).summary.pv,
        1,
      );
    } finally {
      p2.close();
      a2.close();
      ai2.close();
      s2.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('exportSqliteToLegacyJson is atomic across both DBs: corrupted analytics.db leaves existing park-hupu-db.json untouched', () => {
  const dir = makeTempDir('yqhp-mig-atomic-exp-');
  try {
    const s = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    s.register({ nickname: '原子导出测试', account: 'ATM01', password: 'password123' });
    s.close();

    const sentinelJson = '{"sentinel":"do-not-overwrite-on-partial-failure"}';
    fs.writeFileSync(path.join(dir, 'park-hupu-db.json'), sentinelJson, 'utf8');

    // Corrupt analytics.db so second half of export fails
    const anaDir = path.join(dir, 'analytics');
    fs.mkdirSync(anaDir, { recursive: true });
    fs.writeFileSync(path.join(anaDir, 'analytics.db'), 'CORRUPT_ANALYTICS_BYTES');

    assert.throws(() => exportSqliteToLegacyJson(dir, dir));

    // Existing park-hupu-db.json must remain 100% intact and no staging dir left behind
    assert.equal(fs.readFileSync(path.join(dir, 'park-hupu-db.json'), 'utf8'), sentinelJson);
    assert.equal(
      fs.readdirSync(dir).some((name) => name.startsWith('.yqhp-export-stage-')),
      false,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AnalyticsStore invalidates frozen daily_snapshots when backdated events arrive', () => {
  const dir = makeTempDir('yqhp-mig-backdate-');
  try {
    const day1Ms = Date.parse('2026-12-09T04:00:00.000Z');
    const day2Ms = Date.parse('2026-12-10T04:00:00.000Z');
    let clock = day1Ms;
    const ana = new AnalyticsStore({ dataDir: dir, nowFn: () => clock });
    try {
      ana.ingestClientBatch(
        [
          {
            event: 'page_view',
            device_id: 'dev_bd_1',
            session_id: 'sess_bd_1',
            page: 'tab_ratings',
            env: { standalone: false, os: 'ios', browser: 'safari', in_wechat: false, viewport: '390x844' },
          },
        ],
        { user: null },
        day1Ms,
      );

      // Advance to Day 2 and freeze Day 1 snapshot
      clock = day2Ms;
      const maint = ana.runMaintenance(day2Ms);
      assert.ok(maint.aggregatedDates.includes('2026-12-09'));
      assert.equal(
        ana.getOverview({ period: 'daily', offset: -1, role: 'all', nowMs: day2Ms }).summary.pv,
        1,
      );

      // Late event arrives for Day 1 after Day 1 snapshot was frozen
      ana.ingestClientBatch(
        [
          {
            event: 'page_view',
            device_id: 'dev_bd_2',
            session_id: 'sess_bd_2',
            page: 'tab_ratings',
            env: { standalone: false, os: 'android', browser: 'chrome', in_wechat: false, viewport: '412x915' },
          },
        ],
        { user: null },
        day1Ms + 60_000,
      );

      // Must re-aggregate and reflect PV=2
      assert.equal(
        ana.getOverview({ period: 'daily', offset: -1, role: 'all', nowMs: day2Ms }).summary.pv,
        2,
      );
    } finally {
      ana.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ecosystem.config.cjs suppresses Node 22 SQLite ExperimentalWarning under tsx via env.NODE_OPTIONS', () => {
  const repoRoot = path.resolve(process.cwd());
  const req = createRequire(import.meta.url);
  const eco = req(path.join(repoRoot, 'ecosystem.config.cjs')) as {
    apps: Array<{ name: string; script: string; env?: Record<string, string> }>;
  };
  const app = eco.apps.find((a) => a.name === 'yqhp');
  assert.ok(app);
  assert.match(app.env?.NODE_OPTIONS ?? '', /--disable-warning=ExperimentalWarning/);

  const res = spawnSync(
    process.execPath,
    [
      path.join(repoRoot, app.script),
      '-e',
      "import { DatabaseSync } from 'node:sqlite'; const d = new DatabaseSync(':memory:'); d.close(); console.log('CLEAN_OK');",
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, ...app.env },
    },
  );
  assert.equal(res.status, 0);
  assert.match(res.stdout, /CLEAN_OK/);
  assert.equal(res.stderr.includes('ExperimentalWarning'), false, `Unexpected stderr: ${res.stderr}`);
});
