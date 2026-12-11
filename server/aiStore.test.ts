import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AiStore } from './aiStore';
import type { PublicPlayer } from '../src/shared/types';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-ai-test-'));
}

const samplePlayer: PublicPlayer = {
  id: 'player_yy01',
  account: 'YY01',
  nickname: '假多夫',
  jerseyNumber: '01',
  role: 'player',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const sampleSuperAdmin: PublicPlayer = {
  id: 'system_super_admin',
  account: 'YADMIN',
  nickname: '系统超管',
  jerseyNumber: '00',
  role: 'super_admin',
  hiddenFromRoster: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

test('AiStore starts unconfigured, encrypts API key across reloads, and controls global bubbleEnabled independently', () => {
  const dir = createTempDir();
  try {
    const store1 = new AiStore({ dataDir: dir, seedMockLogs: false });
    assert.equal(store1.isConfigured(), false);
    assert.equal(store1.getPublicStatus(samplePlayer.id).configured, false);
    assert.equal(store1.getPublicStatus(samplePlayer.id).bubbleEnabled, true);
    assert.equal(store1.checkUserCanChat(samplePlayer).ok, false);

    // Super admin can toggle global bubble OFF even without an API key
    const toggleOff = store1.updateAdminConfig({ bubbleEnabled: false });
    assert.equal(toggleOff.ok, true);
    assert.equal(store1.getPublicStatus(samplePlayer.id).bubbleEnabled, false);

    // Save API key (does NOT override global bubbleEnabled)
    const saveRes = store1.updateAdminConfig({
      apiKey: 'sk-ws-H.SuperSecretKeyValue9999x1Dg',
      baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
      model: 'qwen3.7-flash',
    });
    assert.equal(saveRes.ok, true);
    if (!saveRes.ok) return;
    assert.equal(saveRes.config.configured, true);
    assert.equal(saveRes.config.bubbleEnabled, false);
    assert.equal(saveRes.config.apiKeyMask, 'sk-ws-H****x1Dg');

    // Regular user cannot chat while global bubble switch is OFF
    const blockedByGlobal = store1.checkUserCanChat(samplePlayer);
    assert.equal(blockedByGlobal.ok, false);
    if (!blockedByGlobal.ok) assert.equal(blockedByGlobal.status, 403);

    // Turn global bubble back ON
    const toggleOn = store1.updateAdminConfig({ bubbleEnabled: true });
    assert.equal(toggleOn.ok, true);
    assert.equal(store1.getPublicStatus(samplePlayer.id).bubbleEnabled, true);
    assert.equal(store1.checkUserCanChat(samplePlayer).ok, true);

    // SQLite DB file must NOT contain plaintext API key
    store1.flushSync();
    const rawDbBuf = fs.readFileSync(path.join(dir, 'yqhp.db'));
    assert.equal(rawDbBuf.includes('SuperSecretKeyValue9999'), false);

    // Reload from disk and verify decryption & bubbleEnabled persist
    const store2 = new AiStore({ dataDir: dir, seedMockLogs: false });
    assert.equal(store2.isConfigured(), true);
    assert.equal(store2.getPublicStatus(samplePlayer.id).bubbleEnabled, true);
    const creds = store2.getRuntimeCredentials();
    assert.equal(creds?.apiKey, 'sk-ws-H.SuperSecretKeyValue9999x1Dg');

    // Clearing key does NOT hide global bubbleEnabled switch
    const clearRes = store2.updateAdminConfig({ clearApiKey: true });
    assert.equal(clearRes.ok, true);
    assert.equal(store2.isConfigured(), false);
    assert.equal(store2.getPublicStatus(samplePlayer.id).configured, false);
    assert.equal(store2.getPublicStatus(samplePlayer.id).bubbleEnabled, true);
    assert.equal(store2.checkUserCanChat(samplePlayer).ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AiStore enforces user disable, concurrent stream guard, daily quotas, and protects super_admin', () => {
  const dir = createTempDir();
  try {
    const store = new AiStore({ dataDir: dir, seedMockLogs: false });
    store.updateAdminConfig({
      apiKey: 'sk-ws-valid-test-key-123456',
      dailyRequestLimitPerUser: 1,
      dailyTokenLimitPerUser: 5000,
    });

    // Cannot disable super_admin
    const blockSelf = store.setUserAiDisabled(sampleSuperAdmin.id, 'super_admin', true);
    assert.equal(blockSelf.ok, false);

    // Disable regular user -> 403
    const disableRes = store.setUserAiDisabled(samplePlayer.id, 'player', true);
    assert.equal(disableRes.ok, true);
    if (disableRes.ok) {
      assert.deepEqual(disableRes.disabledUserIds, [samplePlayer.id]);
    }
    const checkDisabled = store.checkUserCanChat(samplePlayer);
    assert.equal(checkDisabled.ok, false);
    if (!checkDisabled.ok) assert.equal(checkDisabled.status, 403);

    // Re-enable user
    const enableRes = store.setUserAiDisabled(samplePlayer.id, 'player', false);
    assert.equal(enableRes.ok, true);
    if (enableRes.ok) {
      assert.deepEqual(enableRes.disabledUserIds, []);
    }
    assert.equal(store.checkUserCanChat(samplePlayer).ok, true);

    // Batch disable ignores super_admin and updates regular players atomically
    const batchOff = store.setUsersAiDisabledBatch(
      [
        { userId: sampleSuperAdmin.id, role: 'super_admin' },
        { userId: samplePlayer.id, role: 'player' },
        { userId: 'player_yy02', role: 'player' },
      ],
      true,
    );
    assert.equal(batchOff.ok, true);
    assert.equal(batchOff.updatedCount, 2);
    assert.equal(batchOff.disabledUserIds.includes(sampleSuperAdmin.id), false);
    assert.equal(batchOff.disabledUserIds.includes(samplePlayer.id), true);
    assert.equal(batchOff.disabledUserIds.includes('player_yy02'), true);
    assert.equal(store.getPublicStatus(samplePlayer.id).userDisabled, true);

    const batchOn = store.setUsersAiDisabledBatch(
      [
        { userId: samplePlayer.id, role: 'player' },
        { userId: 'player_yy02', role: 'player' },
      ],
      false,
    );
    assert.equal(batchOn.ok, true);
    assert.equal(batchOn.updatedCount, 2);
    assert.deepEqual(batchOn.disabledUserIds, []);
    assert.equal(store.getPublicStatus(samplePlayer.id).userDisabled, false);

    // Concurrent stream guard
    store.beginStream(samplePlayer.id);
    const concurrentCheck = store.checkUserCanChat(samplePlayer);
    assert.equal(concurrentCheck.ok, false);
    if (!concurrentCheck.ok) assert.equal(concurrentCheck.status, 429);
    store.endStream(samplePlayer.id);

    // Record 1 usage -> hits daily limit of 1 for regular player, super_admin stays exempt
    store.recordUsage({
      user: samplePlayer,
      model: 'qwen3.7-flash',
      enableThinking: true,
      promptTokens: 500,
      completionTokens: 400,
      reasoningTokens: 150,
      usageSource: 'exact',
      ttftMs: 320,
      durationMs: 1800,
      status: 'completed',
      presetTag: '榜单分析',
    });

    const quotaCheck = store.checkUserCanChat(samplePlayer);
    assert.equal(quotaCheck.ok, false);
    if (!quotaCheck.ok) assert.equal(quotaCheck.status, 429);

    assert.equal(store.checkUserCanChat(sampleSuperAdmin).ok, true);

    // Analytics & user detail reflect recorded usage
    const analytics = store.getAnalytics({ period: 'daily', offset: 0 });
    assert.equal(analytics.summary.totalCalls, 1);
    assert.equal(analytics.summary.totalTokens, 900);

    const detail = store.getUserDetail(samplePlayer.id, samplePlayer);
    assert.equal(detail?.allTime.totalCalls, 1);
    assert.equal(detail?.periods.daily.totalTokens, 900);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AiStore seeds realistic multi-period mock logs and supports clearing them', () => {
  const dir = createTempDir();
  try {
    const store = new AiStore({ dataDir: dir, seedMockLogs: true });
    const cfg = store.getAdminConfig();
    assert.ok(cfg.mockLogCount > 20);

    const daily = store.getAnalytics({ period: 'daily', offset: 0, includeMock: true });
    assert.ok(daily.summary.totalCalls > 0);

    const cleared = store.clearMockLogs();
    assert.equal(cleared.removedCount, cfg.mockLogCount);
    assert.equal(store.getAdminConfig().mockLogCount, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AiStore never stores user prompt content and scrubs legacy promptPreview fields on load', () => {
  const dir = createTempDir();
  try {
    const legacyStorePath = path.join(dir, 'ai-store.json');
    fs.writeFileSync(
      legacyStorePath,
      JSON.stringify(
        {
          version: 1,
          config: {
            encryptedApiKey: null,
            apiKeyMask: null,
            baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
            model: 'qwen3.7-flash',
            updatedAt: null,
            governance: {
              dailyRequestLimitPerUser: 50,
              dailyTokenLimitPerUser: 0,
              inputPricePerMillionCny: 0.5,
              outputPricePerMillionCny: 2.0,
            },
            disabledUserIds: [],
          },
          logs: [
            {
              id: 'legacy_1',
              userId: samplePlayer.id,
              nickname: samplePlayer.nickname,
              account: samplePlayer.account,
              jerseyNumber: samplePlayer.jerseyNumber,
              role: 'player',
              model: 'qwen3.7-flash',
              enableThinking: true,
              promptTokens: 320,
              completionTokens: 480,
              reasoningTokens: 160,
              totalTokens: 800,
              usageSource: 'exact',
              ttftMs: 410,
              durationMs: 2200,
              status: 'completed',
              promptPreview: '这是一段敏感私密对话内容不应该被超管看到',
              presetTag: '个人球探',
              estimatedCostCny: 0.0011,
              createdAt: '2026-12-01T08:00:00.000Z',
            },
          ],
        },
        null,
        2,
      ),
      'utf8',
    );

    const store = new AiStore({ dataDir: dir, seedMockLogs: false });
    const { logs } = store.getLogs({ includeMock: true });
    assert.equal(logs.length, 1);
    assert.equal('promptPreview' in logs[0], false);
    assert.equal(logs[0].promptTokens, 320);
    assert.equal(logs[0].completionTokens, 480);
    assert.equal(logs[0].reasoningTokens, 160);
    assert.equal(logs[0].totalTokens, 800);

    // SQLite DB must NOT contain legacy promptPreview or sensitive prompt content (legacy JSON stays untouched cold backup)
    store.flushSync();
    const dbRaw = fs.readFileSync(path.join(dir, 'yqhp.db'));
    assert.equal(dbRaw.includes('promptPreview'), false);
    assert.equal(dbRaw.includes('敏感私密对话'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
