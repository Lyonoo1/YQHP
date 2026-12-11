import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ANONYMOUS_DISPLAY_NAME,
  getShanghaiWeekKeyFromDateKey,
} from '../src/shared/scoring';
import { ParkHupuStore } from './store';

function createTempStore(): { store: ParkHupuStore; dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-archive-test-'));
  const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
  return {
    store,
    dir,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('Monday rollover writes permanent weekly archive, pushes weekly_settlement to >=3 rated players, and stays idempotent', () => {
  const { store, dir, cleanup } = createTempStore();
  try {
    const now = new Date();
    const initialBoot = store.getBootstrap(null, now);
    const currentWeekKey = getShanghaiWeekKeyFromDateKey(initialBoot.currentDate);
    assert.match(currentWeekKey, /^\d{4}-\d{2}-\d{2}$/);
    const nextMonday = new Date(Date.parse(initialBoot.resetAt) + 60_000);

    // Register test players within the current week
    const targetReg = store.register({ nickname: '榜首大哥', account: 'AR01', password: 'password123' });
    const lowCountReg = store.register({ nickname: '单票选手', account: 'AR02', password: 'password123' });
    const rater1 = store.register({ nickname: '评委一', account: 'AR03', password: 'password123' });
    const rater2 = store.register({ nickname: '评委二', account: 'AR04', password: 'password123' });
    const rater3 = store.register({ nickname: '评委三', account: 'AR05', password: 'password123' });
    assert.equal(
      targetReg.ok && lowCountReg.ok && rater1.ok && rater2.ok && rater3.ok,
      true,
    );
    if (!targetReg.ok || !lowCountReg.ok || !rater1.ok || !rater2.ok || !rater3.ok) return;

    // Submit 3x 5-star ratings on targetReg (qualified, 10.0 avg) + 1 anonymous comment with high likes,
    // and 1 rating on lowCountReg (<3 threshold)
    assert.equal(store.ratePlayer(rater1.user, targetReg.user.id, 5, '实名猛夸', false).ok, true);
    assert.equal(store.ratePlayer(rater2.user, targetReg.user.id, 5, '匿名点评防守稳', true).ok, true);
    assert.equal(store.ratePlayer(rater3.user, targetReg.user.id, 5).ok, true);
    assert.equal(store.ratePlayer(rater1.user, lowCountReg.user.id, 5).ok, true);

    // Like the anonymous comment multiple times so it definitely enters topComments
    const midBoot = store.getBootstrap(rater1.user, now);
    const anonRec = (midBoot.commentsByPlayer[targetReg.user.id] ?? []).find(
      (c) => c.content === '匿名点评防守稳',
    );
    assert.ok(anonRec);
    for (const voter of [rater1.user, rater2.user, rater3.user, targetReg.user, lowCountReg.user]) {
      store.toggleCommentLike(voter, anonRec.id);
    }

    // Trigger Monday rollover into next week
    const resetTriggered = store.ensureDailyFreshness(nextMonday);
    assert.equal(resetTriggered, true);

    // Verify archive row exists in SQLite weekly_archives table
    const readArchiveJsonFromDb = (): string | null => {
      const db = new DatabaseSync(path.join(dir, 'yqhp.db'), { readOnly: true });
      try {
        const row = db
          .prepare('SELECT archive_json FROM weekly_archives WHERE week_key = ?')
          .get(currentWeekKey) as { archive_json?: string } | undefined;
        return typeof row?.archive_json === 'string' ? row.archive_json : null;
      } finally {
        db.close();
      }
    };
    const rawArchiveBefore = readArchiveJsonFromDb();
    assert.ok(rawArchiveBefore);

    const archiveList = store.listWeeklyArchives();
    const entry = archiveList.find((item) => item.weekKey === currentWeekKey);
    assert.ok(entry);
    assert.ok(entry.ratingCount >= 4);

    const archive = store.getWeeklyArchive(currentWeekKey);
    assert.ok(archive);
    assert.equal(archive.weekKey, currentWeekKey);
    assert.ok(archive.ratingCount >= 4);
    assert.ok(archive.raterCount >= 3);

    const archivedTarget = archive.players.find((p) => p.id === targetReg.user.id);
    assert.ok(archivedTarget);
    assert.equal(archivedTarget.ratingCount, 3);
    assert.equal(archivedTarget.averageScore, 10);
    assert.equal(archivedTarget.myStars, null);

    // Anonymous comment in archive must remain redacted
    const anonComment = archive.topComments.find((c) => c.content === '匿名点评防守稳');
    assert.ok(anonComment);
    assert.equal(anonComment.anonymous, true);
    assert.equal(anonComment.authorNickname, ANONYMOUS_DISPLAY_NAME);

    // Qualified player (>=3 ratings) receives weekly_settlement notification surviving Monday reset
    const qualifiedPlayers = archive.players.filter((p) => !p.belowThreshold && p.ratingCount >= 3);
    const expectedRank = qualifiedPlayers.findIndex((p) => p.id === targetReg.user.id) + 1;
    assert.ok(expectedRank >= 1);

    const targetBoot = store.getBootstrap(targetReg.user, nextMonday);
    assert.ok(Array.isArray(targetBoot.weeklyArchives));
    assert.equal(
      targetBoot.weeklyArchives.some((item) => item.weekKey === currentWeekKey),
      true,
    );
    const settlementNotifs = (targetBoot.notifications ?? []).filter(
      (n) => n.kind === 'weekly_settlement',
    );
    assert.equal(settlementNotifs.length, 1);
    assert.equal(settlementNotifs[0].weekKey, currentWeekKey);
    assert.equal(settlementNotifs[0].rank, expectedRank);
    assert.match(settlementNotifs[0].content ?? '', new RegExp(`上周你排第 ${expectedRank}`));
    assert.match(settlementNotifs[0].content ?? '', /10\.0/);

    // Player with <3 ratings does NOT receive weekly_settlement notification
    const lowBoot = store.getBootstrap(lowCountReg.user, nextMonday);
    const lowSettlements = (lowBoot.notifications ?? []).filter(
      (n) => n.kind === 'weekly_settlement',
    );
    assert.equal(lowSettlements.length, 0);

    // Current week's ratings were cleared
    const freshTarget = targetBoot.players.find((p) => p.id === targetReg.user.id);
    assert.equal(freshTarget?.ratingCount, 0);

    // Idempotency: calling ensureDailyFreshness again at nextMonday must NOT duplicate settlement or overwrite archive
    assert.equal(store.ensureDailyFreshness(nextMonday), false);
    assert.equal(readArchiveJsonFromDb(), rawArchiveBefore);
    const againBoot = store.getBootstrap(targetReg.user, nextMonday);
    assert.equal(
      (againBoot.notifications ?? []).filter((n) => n.kind === 'weekly_settlement').length,
      1,
    );

    // Path traversal guard
    assert.equal(store.getWeeklyArchive('../etc/passwd'), null);
    assert.equal(store.getWeeklyArchive('2027-1-4'), null);
    assert.equal(store.getWeeklyArchive('2099-01-01'), null);
  } finally {
    cleanup();
  }
});

test('getBootstrap returns byte-identical JSON on consecutive calls when nothing changes for stable ETag 304', () => {
  const { store, cleanup } = createTempStore();
  try {
    const u1 = store.register({ nickname: '缓存测试', account: 'ET01', password: 'password123' });
    assert.equal(u1.ok, true);
    if (!u1.ok) return;

    const t1 = new Date('2026-12-02T14:00:00+08:00');
    const t2 = new Date('2026-12-02T14:00:25+08:00');
    const b1 = store.getBootstrap(u1.user, t1);
    const b2 = store.getBootstrap(u1.user, t2);

    assert.equal(typeof b1.resetAt, 'string');
    assert.equal(b1.resetAt, b2.resetAt);
    assert.equal(typeof b1.msUntilReset, 'number');
    assert.equal(Number.isFinite(b1.msUntilReset), true);
    assert.equal(b1.msUntilReset, b2.msUntilReset);
    assert.equal(JSON.stringify(b1), JSON.stringify(b2));
  } finally {
    cleanup();
  }
});
