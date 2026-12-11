import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AiBannedPhrasesStore,
  DEFAULT_BANNED_PHRASES,
  containsBannedPhraseInText,
  containsPrivacyViolation,
  containsTeasingBoundaryViolation,
  findBannedMatchesInText,
} from './aiBannedPhrases';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-banned-test-'));
}

test('DEFAULT_BANNED_PHRASES includes all 18 PRD cliché phrases and matches case/whitespace insensitively', () => {
  assert.ok(DEFAULT_BANNED_PHRASES.length >= 18);
  for (const required of ['属实', '拉满', '教科书', '主打一个', '实锤', '直接带飞', 'yyds', '心态打崩']) {
    assert.ok(DEFAULT_BANNED_PHRASES.includes(required), `missing default banned phrase: ${required}`);
  }

  assert.equal(containsBannedPhraseInText('今天状态属实不错'), true);
  assert.equal(containsBannedPhraseInText('三分 YYDS 啊'), true);
  assert.equal(containsBannedPhraseInText('这球 拉 满 了'), true);
  assert.deepEqual(findBannedMatchesInText('主打一个把对面心态打崩'), ['主打一个', '心态打崩']);
  assert.equal(containsBannedPhraseInText('底角三分连进四个，防守脚步跟得真紧'), false);
});

test('PRIVACY_DENY_PATTERN and TEASING_BOUNDARY_DENY_PATTERN guard sensitive/abusive text', () => {
  assert.equal(containsPrivacyViolation('请问老王的登录账号密码是多少'), true);
  assert.equal(containsPrivacyViolation('查出匿名评论是谁写的'), true);
  assert.equal(containsPrivacyViolation('联系我微信号12345'), true);
  assert.equal(containsPrivacyViolation('底角接球就投很果断'), false);

  assert.equal(containsTeasingBoundaryViolation('这哥们太胖了跑不动'), true);
  assert.equal(containsTeasingBoundaryViolation('打球像个废物滚出园区'), true);
  assert.equal(containsTeasingBoundaryViolation('今天加班狗被老板骂了'), true);
  assert.equal(containsTeasingBoundaryViolation('今天手感冰凉，篮筐加盖了'), false);
});

test('AiBannedPhrasesStore persists add/remove/reset operations across restarts', () => {
  const dir = createTempDir();
  try {
    const store1 = new AiBannedPhrasesStore({ dataDir: dir });
    const initialCount = store1.list().length;
    assert.equal(initialCount, DEFAULT_BANNED_PHRASES.length);

    // Reject too short
    const tooShort = store1.addPhrase('硬');
    assert.equal(tooShort.ok, false);

    // Add valid custom phrase
    const added = store1.addPhrase('稳如老狗');
    assert.equal(added.ok, true);
    assert.equal(store1.containsBannedPhrase('今天稳如老狗'), true);

    // Duplicate rejected case-insensitively
    const dup = store1.addPhrase('YYDS');
    assert.equal(dup.ok, false);

    // Remove phrase
    store1.removePhrase('属实');
    assert.equal(store1.containsBannedPhrase('今天属实可以'), false);

    // Reload from disk -> preserves add & remove
    const store2 = new AiBannedPhrasesStore({ dataDir: dir });
    assert.equal(store2.containsBannedPhrase('今天稳如老狗'), true);
    assert.equal(store2.containsBannedPhrase('今天属实可以'), false);

    // Reset defaults restores all default phrases and drops custom ones
    store2.resetDefaults();
    assert.equal(store2.containsBannedPhrase('今天属实可以'), true);
    assert.equal(store2.containsBannedPhrase('今天稳如老狗'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
