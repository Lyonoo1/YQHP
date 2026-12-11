import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { exportSqliteToLegacyJson } from './db/legacyExport';
import { ParkHupuStore } from './store';

function createTempStore(): { dir: string; store: ParkHupuStore; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-ratings-test-'));
  const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
  return {
    dir,
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('ParkHupuStore supports same-day edit, next-day append, frozen prior-day comment stars, and weekly Monday reset', () => {
  const { store, cleanup } = createTempStore();
  try {
    const raterReg = store.register({
      nickname: '每日评委',
      account: 'RATER1',
      password: 'password123',
    });
    const targetReg = store.register({
      nickname: '园区射手',
      account: 'SHOOT1',
      password: 'password123',
    });
    assert.equal(raterReg.ok && targetReg.ok, true);
    if (!raterReg.ok || !targetReg.ok) return;

    const rater = raterReg.user;
    const target = targetReg.user;

    // Day 1: Tuesday 2026-12-01 (Asia/Shanghai)
    const day1Morning = new Date('2026-12-01T10:00:00+08:00');
    const day1Evening = new Date('2026-12-01T20:00:00+08:00');
    // Day 2: Wednesday 2026-12-02 (same week)
    const day2Morning = new Date('2026-12-02T09:00:00+08:00');
    const day2Afternoon = new Date('2026-12-02T15:00:00+08:00');
    // Next Monday: 2026-12-07 00:01+08:00 (new week -> resets ratings & comments)
    const nextMonday = new Date('2026-12-07T00:01:00+08:00');

    // Sync store week to Day 1
    store.ensureDailyFreshness(day1Morning);

    // 1. Day 1 morning: rate 4 stars (8分) + public comment
    assert.equal(store.ratePlayer(rater, target.id, 4, '第一天手感不错', false, day1Morning).ok, true);
    let boot = store.getBootstrap(rater, day1Morning);
    let targetSummary = boot.players.find((p) => p.id === target.id)!;
    assert.equal(targetSummary.ratingCount, 1);
    assert.equal(targetSummary.averageScore, 8);
    assert.equal(targetSummary.myStars, 4);
    assert.equal(targetSummary.myWeeklyRatingCount, 1);
    assert.equal(boot.commentsByPlayer[target.id][0]?.authorStars, 4);

    // 2. Day 1 evening: re-rate to 5 stars (10分) -> updates Day 1 in place & updates Day 1 comment star
    assert.equal(store.ratePlayer(rater, target.id, 5, undefined, false, day1Evening).ok, true);
    boot = store.getBootstrap(rater, day1Evening);
    targetSummary = boot.players.find((p) => p.id === target.id)!;
    assert.equal(targetSummary.ratingCount, 1);
    assert.equal(targetSummary.averageScore, 10);
    assert.equal(targetSummary.myStars, 5);
    assert.equal(targetSummary.myWeeklyRatingCount, 1);
    assert.equal(boot.commentsByPlayer[target.id][0]?.authorStars, 5);

    // 3. Day 2 morning BEFORE rating: myStars resets to null, myWeeklyRatingCount stays 1, Day 1 rating preserved
    boot = store.getBootstrap(rater, day2Morning);
    assert.equal(boot.currentDate, '2026-12-02');
    targetSummary = boot.players.find((p) => p.id === target.id)!;
    assert.equal(targetSummary.ratingCount, 1);
    assert.equal(targetSummary.averageScore, 10);
    assert.equal(targetSummary.myStars, null);
    assert.equal(targetSummary.myWeeklyRatingCount, 1);

    // 4. Comment on Day 2 before rating Day 2 -> authorStars must be null (does NOT inherit Day 1's 5 stars)
    const day2CommentBeforeRate = store.addComment(
      rater,
      target.id,
      '第二天先发一条未打分评论',
      false,
      day2Morning,
    );
    assert.equal(day2CommentBeforeRate.ok, true);
    if (!day2CommentBeforeRate.ok) return;
    assert.equal(day2CommentBeforeRate.comment.authorStars, null);

    // 5. Day 2 afternoon: rate 3 stars (6分) -> appends a 2nd record!
    // Weekly average = (10 + 6) / 2 = 8.0, ratingCount = 2, myWeeklyRatingCount = 2
    // Day 2 comment gets updated to 3 stars, Day 1 comment stays frozen at 5 stars!
    assert.equal(store.ratePlayer(rater, target.id, 3, undefined, false, day2Afternoon).ok, true);
    boot = store.getBootstrap(rater, day2Afternoon);
    targetSummary = boot.players.find((p) => p.id === target.id)!;
    assert.equal(targetSummary.ratingCount, 2);
    assert.equal(targetSummary.averageScore, 8);
    assert.equal(targetSummary.myStars, 3);
    assert.equal(targetSummary.myWeeklyRatingCount, 2);

    const comments = boot.commentsByPlayer[target.id];
    const day1Comment = comments.find((c) => c.content === '第一天手感不错');
    const day2Comment = comments.find((c) => c.content === '第二天先发一条未打分评论');
    assert.equal(day1Comment?.authorStars, 5);
    assert.equal(day2Comment?.authorStars, 3);

    // Public activity includes both daily ratings with distinct ratingDate values
    const pubAct = store.getPublicPlayerActivity(rater.id, day2Afternoon);
    assert.equal(pubAct.ok, true);
    if (!pubAct.ok) return;
    const givenToTarget = pubAct.activity.givenRatings.filter(
      (item) => item.counterpartyId === target.id,
    );
    assert.equal(givenToTarget.length, 2);
    assert.deepEqual(
      givenToTarget.map((item) => item.ratingDate).sort(),
      ['2026-12-01', '2026-12-02'],
    );

    // 6. Next Monday 00:01 -> weekly reset clears accumulated daily ratings and comments
    boot = store.getBootstrap(rater, nextMonday);
    assert.equal(boot.currentDate, '2026-12-07');
    targetSummary = boot.players.find((p) => p.id === target.id)!;
    assert.equal(targetSummary.ratingCount, 0);
    assert.equal(targetSummary.averageScore, null);
    assert.equal(targetSummary.myStars, null);
    assert.equal(targetSummary.myWeeklyRatingCount, 0);
    assert.equal(boot.commentsByPlayer[target.id].length, 0);
  } finally {
    cleanup();
  }
});

test('ParkHupuStore backfills ratingDate on legacy persisted ratings without overwriting them on later days', () => {
  const { dir, store, cleanup } = createTempStore();
  try {
    const raterReg = store.register({
      nickname: '老用户评委',
      account: 'LEG01',
      password: 'password123',
    });
    const targetReg = store.register({
      nickname: '老用户目标',
      account: 'LEG02',
      password: 'password123',
    });
    assert.equal(raterReg.ok && targetReg.ok, true);
    if (!raterReg.ok || !targetReg.ok) return;

    const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-ratings-legacy-'));
    try {
      exportSqliteToLegacyJson(dir, legacyDir);
      const dbPath = path.join(legacyDir, 'park-hupu-db.json');
      const raw = JSON.parse(fs.readFileSync(dbPath, 'utf-8'));
      raw.currentDate = '2026-12-01';
      raw.ratings = [
        {
          id: 'legacy_r1',
          playerId: targetReg.user.id,
          authorId: raterReg.user.id,
          stars: 4,
          updatedAt: '2026-12-01T14:00:00+08:00',
          // intentionally omitted ratingDate
        },
      ];
      fs.writeFileSync(dbPath, JSON.stringify(raw, null, 2), 'utf-8');

      // Reload store from legacy JSON -> auto-migrates to SQLite and backfills rating_date='2026-12-01'
      const reloaded = new ParkHupuStore({ dataDir: legacyDir, enableBackgroundTimer: false });
      const checkDb = new DatabaseSync(path.join(legacyDir, 'yqhp.db'), { readOnly: true });
      let ratingDateInDb: string | undefined;
      try {
        const row = checkDb
          .prepare('SELECT rating_date FROM ratings WHERE id = ?')
          .get('legacy_r1') as { rating_date?: string } | undefined;
        ratingDateInDb = row?.rating_date;
      } finally {
        checkDb.close();
      }
      assert.equal(ratingDateInDb, '2026-12-01');

      // Rate on Day 2 (2026-12-02) -> appends rather than overwriting legacy_r1
      const day2 = new Date('2026-12-02T11:00:00+08:00');
      assert.equal(reloaded.ratePlayer(raterReg.user, targetReg.user.id, 2, undefined, false, day2).ok, true);

      const boot = reloaded.getBootstrap(raterReg.user, day2);
      const targetSummary = boot.players.find((p) => p.id === targetReg.user.id)!;
      assert.equal(targetSummary.ratingCount, 2);
      assert.equal(targetSummary.averageScore, 6); // (8 + 4) / 2
      assert.equal(targetSummary.myStars, 2);
      assert.equal(targetSummary.myWeeklyRatingCount, 2);
      reloaded.close();
    } finally {
      fs.rmSync(legacyDir, { recursive: true, force: true });
    }
  } finally {
    cleanup();
  }
});

test('Authors (including anonymous) and super_admin can delete own comments/replies with zero privacy leak, while non-authors, targets, and delegated admins are rejected', async () => {
  const { canDeleteComment } = await import('../src/shared/scoring');
  const { store, cleanup } = createTempStore();
  try {
    const superAdminLogin = store.login('yadmin', 'yqhp');
    assert.equal(superAdminLogin.ok, true);
    if (!superAdminLogin.ok) return;
    const superAdmin = superAdminLogin.user;

    const p1Reg = store.register({ nickname: '普通评论员', account: 'CMT01', password: 'password123' });
    const p2Reg = store.register({ nickname: '普通管理员', account: 'ADM01', password: 'password123' });
    const targetReg = store.register({ nickname: '被评球手', account: 'TGT01', password: 'password123' });
    assert.equal(p1Reg.ok && p2Reg.ok && targetReg.ok, true);
    if (!p1Reg.ok || !p2Reg.ok || !targetReg.ok) return;

    // Promote p2 to delegated admin
    const promoted = store.adminUpdateUser(superAdmin, p2Reg.user.id, { role: 'admin' });
    assert.equal(promoted.ok, true);
    if (!promoted.ok) return;
    const delegatedAdmin = promoted.user;

    // Pure moderation helper still checks super_admin only
    assert.equal(canDeleteComment(superAdmin), true);
    assert.equal(canDeleteComment(delegatedAdmin), false);
    assert.equal(canDeleteComment(p1Reg.user), false);
    assert.equal(canDeleteComment(null), false);

    // p1 rates + posts anonymous comment on target; p2 replies on it
    assert.equal(store.ratePlayer(p1Reg.user, targetReg.user.id, 4.5, '匿名发的一条评语', true).ok, true);
    const bootAsAuthor = store.getBootstrap(p1Reg.user);
    const createdCommentForAuthor = bootAsAuthor.commentsByPlayer[targetReg.user.id][0];
    assert.ok(createdCommentForAuthor);
    // Strict zero privacy leak: anonymous authorId is ALWAYS redacted to 'anonymous', even to the author
    assert.equal(createdCommentForAuthor.authorId, 'anonymous');
    assert.equal(createdCommentForAuthor.canDelete, true);

    // Other users and delegated admins do NOT get canDelete on p1's anonymous comment
    const bootAsAdmin = store.getBootstrap(delegatedAdmin);
    assert.equal(bootAsAdmin.commentsByPlayer[targetReg.user.id][0].authorId, 'anonymous');
    assert.equal(bootAsAdmin.commentsByPlayer[targetReg.user.id][0].canDelete, undefined);

    const bootAsTarget = store.getBootstrap(targetReg.user);
    assert.equal(bootAsTarget.commentsByPlayer[targetReg.user.id][0].authorId, 'anonymous');
    assert.equal(bootAsTarget.commentsByPlayer[targetReg.user.id][0].canDelete, undefined);

    // Super admin sees canDelete: true for moderation while anonymous authorId remains redacted
    const bootAsSuper = store.getBootstrap(superAdmin);
    assert.equal(bootAsSuper.commentsByPlayer[targetReg.user.id][0].authorId, 'anonymous');
    assert.equal(bootAsSuper.commentsByPlayer[targetReg.user.id][0].canDelete, true);

    const replyRes = store.addReply(p2Reg.user, createdCommentForAuthor.id, '楼下跟评一条');
    assert.equal(replyRes.ok, true);
    if (!replyRes.ok) return;

    // Non-author (p1) & target cannot delete p2's reply
    const p1DelOtherReply = store.deleteReply(p1Reg.user, replyRes.reply.id);
    assert.equal(p1DelOtherReply.ok, false);
    if (!p1DelOtherReply.ok) assert.equal(p1DelOtherReply.status, 403);

    const targetDelOtherReply = store.deleteReply(targetReg.user, replyRes.reply.id);
    assert.equal(targetDelOtherReply.ok, false);
    if (!targetDelOtherReply.ok) assert.equal(targetDelOtherReply.status, 403);

    // Delegated admin & target cannot delete p1's comment
    const adminDelOtherComment = store.deleteComment(delegatedAdmin, createdCommentForAuthor.id);
    assert.equal(adminDelOtherComment.ok, false);
    if (!adminDelOtherComment.ok) assert.equal(adminDelOtherComment.status, 403);

    const targetDelOtherComment = store.deleteComment(targetReg.user, createdCommentForAuthor.id);
    assert.equal(targetDelOtherComment.ok, false);
    if (!targetDelOtherComment.ok) assert.equal(targetDelOtherComment.status, 403);

    // Even a spoofed role on a non-author user object is blocked by server-side DB lookup
    const spoofed = store.deleteComment({ ...delegatedAdmin, role: 'super_admin' }, createdCommentForAuthor.id);
    assert.equal(spoofed.ok, false);
    if (!spoofed.ok) assert.equal(spoofed.status, 403);

    // Reply author (p2) CAN delete own reply
    const selfDelReply = store.deleteReply(p2Reg.user, replyRes.reply.id);
    assert.equal(selfDelReply.ok, true);
    let bootAfter = store.getBootstrap(superAdmin);
    assert.equal(bootAfter.commentsByPlayer[targetReg.user.id].length, 1);
    assert.equal(bootAfter.commentsByPlayer[targetReg.user.id][0].replies.length, 0);

    // Deleting already-deleted reply returns 404
    const missingReply = store.deleteReply(superAdmin, replyRes.reply.id);
    assert.equal(missingReply.ok, false);
    if (!missingReply.ok) assert.equal(missingReply.status, 404);

    // Anonymous comment author (p1) CAN delete own anonymous comment -> comment removed, rating preserved!
    const selfDelComment = store.deleteComment(p1Reg.user, createdCommentForAuthor.id);
    assert.equal(selfDelComment.ok, true);
    bootAfter = store.getBootstrap(superAdmin);
    assert.equal(bootAfter.commentsByPlayer[targetReg.user.id].length, 0);
    const targetSummary = bootAfter.players.find((p) => p.id === targetReg.user.id)!;
    assert.equal(targetSummary.ratingCount, 1);
    assert.equal(targetSummary.averageScore, 9);

    // Super admin can still moderate another player's comment
    assert.equal(store.addComment(p1Reg.user, targetReg.user.id, '超管可删评语', false).ok, true);
    const modCommentId = store.getBootstrap(superAdmin).commentsByPlayer[targetReg.user.id][0].id;
    const saDelComment = store.deleteComment(superAdmin, modCommentId);
    assert.equal(saDelComment.ok, true);
    assert.equal(store.getBootstrap(superAdmin).commentsByPlayer[targetReg.user.id].length, 0);
  } finally {
    cleanup();
  }
});

test('self-rating is rejected; spectators can rate roster players but cannot be rated', () => {
  const { store, cleanup } = createTempStore();
  try {
    const playerReg = store.register({
      nickname: '正常球手',
      account: 'SR01',
      password: 'password123',
    });
    const specReg = store.register({
      nickname: '场边看客',
      account: 'SP01',
      password: 'password123',
      registerAs: 'spectator',
    });
    assert.equal(playerReg.ok && specReg.ok, true);
    if (!playerReg.ok || !specReg.ok) return;

    // Player cannot rate self
    const selfRate = store.ratePlayer(playerReg.user, playerReg.user.id, 5, '自己给自己满分');
    assert.equal(selfRate.ok, false);
    if (!selfRate.ok) {
      assert.match(selfRate.error, /不能给自己打分/);
    }

    // Spectator CAN rate a roster player
    const specRatesPlayer = store.ratePlayer(specReg.user, playerReg.user.id, 4, '场边加油很客观');
    assert.equal(specRatesPlayer.ok, true);
    const boot = store.getBootstrap(specReg.user);
    const ratedTarget = boot.players.find((p) => p.id === playerReg.user.id);
    assert.equal(ratedTarget?.ratingCount, 1);
    assert.equal(ratedTarget?.averageScore, 8);
    assert.equal(ratedTarget?.myStars, 4);

    // Nobody can rate a spectator
    const rateSpec = store.ratePlayer(playerReg.user, specReg.user.id, 5, '给观众打分');
    assert.equal(rateSpec.ok, false);
  } finally {
    cleanup();
  }
});

test('deletePlayerRating removes only today rating, clears today comment stars and unread rating notification', () => {
  const { store, cleanup } = createTempStore();
  try {
    const raterReg = store.register({
      nickname: '撤回评委',
      account: 'UNDO01',
      password: 'password123',
    });
    const targetReg = store.register({
      nickname: '被评球手',
      account: 'TARG01',
      password: 'password123',
    });
    assert.equal(raterReg.ok && targetReg.ok, true);
    if (!raterReg.ok || !targetReg.ok) return;

    const rater = raterReg.user;
    const target = targetReg.user;
    const day1 = new Date('2026-12-01T14:00:00+08:00');
    const day2 = new Date('2026-12-02T14:00:00+08:00');

    store.ensureDailyFreshness(day1);
    assert.equal(store.ratePlayer(rater, target.id, 4, '第一天评论', false, day1).ok, true);

    // Day 2: rate + comment
    assert.equal(store.ratePlayer(rater, target.id, 2.5, '第二天误打分', false, day2).ok, true);
    let boot = store.getBootstrap(rater, day2);
    let summary = boot.players.find((p) => p.id === target.id)!;
    assert.equal(summary.ratingCount, 2);
    assert.equal(summary.myStars, 2.5);

    const targetBootBefore = store.getBootstrap(target, day2);
    assert.equal(
      (targetBootBefore.notifications ?? []).some(
        (n) => n.kind === 'rating' && n.actorId === rater.id && n.stars === 2.5,
      ),
      true,
    );

    // Undo Day 2 rating
    const delRes = store.deletePlayerRating(rater, target.id, day2);
    assert.equal(delRes.ok, true);
    if (delRes.ok) assert.equal(delRes.deleted, true);

    boot = store.getBootstrap(rater, day2);
    summary = boot.players.find((p) => p.id === target.id)!;
    assert.equal(summary.ratingCount, 1);
    assert.equal(summary.averageScore, 8);
    assert.equal(summary.myStars, null);

    // Day 2 comment authorStars cleared, Day 1 comment authorStars preserved
    const comments = boot.commentsByPlayer[target.id];
    const day2Comment = comments.find((c) => c.content === '第二天误打分');
    const day1Comment = comments.find((c) => c.content === '第一天评论');
    assert.equal(day2Comment?.authorStars, null);
    assert.equal(day1Comment?.authorStars, 4);

    // Day 2 unread rating notification removed
    const targetBootAfter = store.getBootstrap(target, day2);
    assert.equal(
      (targetBootAfter.notifications ?? []).some(
        (n) => n.kind === 'rating' && n.actorId === rater.id && n.stars === 2.5,
      ),
      false,
    );

    // Calling delete again is idempotent
    const secondDel = store.deletePlayerRating(rater, target.id, day2);
    assert.equal(secondDel.ok, true);
    if (secondDel.ok) assert.equal(secondDel.deleted, false);
  } finally {
    cleanup();
  }
});

test('per-match teammate ratings persist across days, reload, and Monday weekly reset while updating in-place and keeping privacy isolated', async () => {
  const { getShanghaiDateKey, getShanghaiWeekKeyFromDateKey } = await import('../src/shared/scoring');
  const { dir, store, cleanup } = createTempStore();
  try {
    const now = new Date();
    const initialBoot = store.getBootstrap(null, now);
    const currentWeekKey = getShanghaiWeekKeyFromDateKey(initialBoot.currentDate);
    // Day 1: Monday of current week (Asia/Shanghai), Day 2: Tuesday of current week, Next Monday: next week rollover
    const day1 = new Date(`${currentWeekKey}T19:00:00+08:00`);
    const day1End = new Date(`${currentWeekKey}T21:10:00+08:00`);
    const day2 = new Date(day1.getTime() + 24 * 60 * 60 * 1000);
    const nextMonday = new Date(Date.parse(initialBoot.resetAt) + 10 * 60 * 60 * 1000);
    assert.notEqual(getShanghaiDateKey(day1End), getShanghaiDateKey(day2));

    const meReg = store.register({ nickname: '球友甲', account: 'PM01', password: 'password123' });
    const t1Reg = store.register({ nickname: '球友乙', account: 'PM02', password: 'password123' });
    const t2Reg = store.register({ nickname: '球友丙', account: 'PM03', password: 'password123' });
    const outsiderReg = store.register({ nickname: '路人丁', account: 'PM04', password: 'password123' });
    assert.equal(meReg.ok && t1Reg.ok && t2Reg.ok && outsiderReg.ok, true);
    if (!meReg.ok || !t1Reg.ok || !t2Reg.ok || !outsiderReg.ok) return;

    const me = meReg.user;
    const t1 = t1Reg.user;
    const t2 = t2Reg.user;
    const outsider = outsiderReg.user;

    const futureSchedule = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const created = store.createRoom(me, {
      title: '园区全明星 VS 成都分行全明星',
      courtNote: '园区1号场',
      mode: 'half_3v3',
      scheduledAt: futureSchedule,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;

    assert.equal(store.joinRoom(t1, roomId, 'red').ok, true);
    assert.equal(store.joinRoom(t2, roomId, 'blue').ok, true);
    assert.equal(store.updateRoomStatus(me, roomId, 'playing').ok, true);
    assert.equal(store.updateRoomStatus(me, roomId, 'ended').ok, true);

    // Pin endedAt/scheduledAt to Day 1 of current week for deterministic cross-day testing
    store.close();
    const editDb = new DatabaseSync(path.join(dir, 'yqhp.db'));
    try {
      const row = editDb
        .prepare('SELECT payload_json FROM rooms WHERE id = ?')
        .get(roomId) as { payload_json?: string } | undefined;
      assert.ok(row?.payload_json);
      const histRow = JSON.parse(row!.payload_json!);
      histRow.scheduledAt = day1.toISOString();
      histRow.startedAt = day1.toISOString();
      histRow.endedAt = day1End.toISOString();
      editDb
        .prepare(
          'UPDATE rooms SET scheduled_at = ?, started_at = ?, ended_at = ?, sort_ts = ?, payload_json = ? WHERE id = ?',
        )
        .run(
          histRow.scheduledAt,
          histRow.startedAt,
          histRow.endedAt,
          histRow.endedAt,
          JSON.stringify(histRow),
          roomId,
        );
    } finally {
      editDb.close();
    }

    const storeAfterSetup = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    storeAfterSetup.ensureDailyFreshness(day1End);

    // Any authenticated user (even non-participant outsider) CAN post-match rate players in this room
    const outsiderRes = storeAfterSetup.ratePlayer(outsider, t1.id, 4.5, undefined, false, day1End, roomId);
    assert.equal(outsiderRes.ok, true);
    const outsiderBoot = storeAfterSetup.getBootstrap(outsider, day1End);
    assert.deepEqual(outsiderBoot.roomHistory.find((r) => r.id === roomId)?.myMatchRatings, {
      [t1.id]: 4.5,
    });
    // Undo outsider's rating so subsequent assertions on me's single weekly rating stay exact
    assert.equal(storeAfterSetup.deletePlayerRating(outsider, t1.id, day1End, roomId).ok, true);

    // Rating a player who was NOT in the match room is still rejected
    const nonParticipantTargetRes = storeAfterSetup.ratePlayer(
      me,
      outsider.id,
      4,
      undefined,
      false,
      day1End,
      roomId,
    );
    assert.equal(nonParticipantTargetRes.ok, false);

    // Day 1: me rates both teammates in this match
    assert.equal(
      storeAfterSetup.ratePlayer(me, t1.id, 5, undefined, false, day1End, roomId).ok,
      true,
    );
    assert.equal(
      storeAfterSetup.ratePlayer(me, t2.id, 4, undefined, false, day1End, roomId).ok,
      true,
    );

    // Verify Day 1 bootstrap
    let boot = storeAfterSetup.getBootstrap(me, day1End);
    let histRoom = boot.roomHistory.find((r) => r.id === roomId)!;
    assert.deepEqual(histRoom.myMatchRatings, { [t1.id]: 5, [t2.id]: 4 });
    // Raw matchRatings must NEVER leak to client
    assert.equal('matchRatings' in histRoom, false);
    assert.equal(boot.players.find((p) => p.id === t1.id)?.ratingCount, 1);
    assert.equal(boot.players.find((p) => p.id === t1.id)?.myStars, 5);

    // Privacy isolation: t1 does NOT see me's match ratings
    const t1Boot = storeAfterSetup.getBootstrap(t1, day1End);
    const t1HistRoom = t1Boot.roomHistory.find((r) => r.id === roomId)!;
    assert.equal(t1HistRoom.myMatchRatings, undefined);

    // Day 2 (next day, same week): daily myStars resets to null, BUT room.myMatchRatings persists!
    boot = storeAfterSetup.getBootstrap(me, day2);
    histRoom = boot.roomHistory.find((r) => r.id === roomId)!;
    assert.deepEqual(histRoom.myMatchRatings, { [t1.id]: 5, [t2.id]: 4 });
    assert.equal(boot.players.find((p) => p.id === t1.id)?.myStars, null);

    // Editing t1's match rating on Day 2 updates in-place (no duplicate weekly rating!)
    assert.equal(
      storeAfterSetup.ratePlayer(me, t1.id, 4.5, undefined, false, day2, roomId).ok,
      true,
    );
    boot = storeAfterSetup.getBootstrap(me, day2);
    histRoom = boot.roomHistory.find((r) => r.id === roomId)!;
    assert.equal(histRoom.myMatchRatings?.[t1.id], 4.5);
    const t1SummaryDay2 = boot.players.find((p) => p.id === t1.id)!;
    assert.equal(t1SummaryDay2.ratingCount, 1);
    assert.equal(t1SummaryDay2.averageScore, 9);
    // Day 2's general daily rating remains untouched
    assert.equal(t1SummaryDay2.myStars, null);

    // Reload from disk -> persisted
    const reloaded = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    const reloadedBoot = reloaded.getBootstrap(me, day2);
    assert.deepEqual(
      reloadedBoot.roomHistory.find((r) => r.id === roomId)?.myMatchRatings,
      { [t1.id]: 4.5, [t2.id]: 4 },
    );

    // Next Monday weekly reset: weekly leaderboard resets to 0, BUT historical match ratings STILL persist!
    const mondayBoot = reloaded.getBootstrap(me, nextMonday);
    assert.equal(mondayBoot.players.find((p) => p.id === t1.id)?.ratingCount, 0);
    const mondayHistRoom = mondayBoot.roomHistory.find((r) => r.id === roomId)!;
    assert.deepEqual(mondayHistRoom.myMatchRatings, { [t1.id]: 4.5, [t2.id]: 4 });

    // Adjusting a previous-week match rating on Monday updates matchRatings without polluting new week leaderboard
    const lateEdit = reloaded.ratePlayer(me, t2.id, 5, undefined, false, nextMonday, roomId);
    assert.equal(lateEdit.ok, true);
    if (lateEdit.ok) assert.equal(lateEdit.countedInWeekly, false);
    const afterLateEdit = reloaded.getBootstrap(me, nextMonday);
    assert.equal(afterLateEdit.roomHistory.find((r) => r.id === roomId)?.myMatchRatings?.[t2.id], 5);
    assert.equal(afterLateEdit.players.find((p) => p.id === t2.id)?.ratingCount, 0);

    // Undo per-match rating removes it from room.myMatchRatings
    const undoRes = reloaded.deletePlayerRating(me, t2.id, nextMonday, roomId);
    assert.equal(undoRes.ok, true);
    if (undoRes.ok) assert.equal(undoRes.deleted, true);
    const afterUndo = reloaded.getBootstrap(me, nextMonday);
    assert.deepEqual(afterUndo.roomHistory.find((r) => r.id === roomId)?.myMatchRatings, {
      [t1.id]: 4.5,
    });
  } finally {
    cleanup();
  }
});

test('loadFromDisk backfills legacy in-week ratings into matching roomHistory matchRatings', async () => {
  const { getShanghaiWeekKeyFromDateKey } = await import('../src/shared/scoring');
  const { dir, store, cleanup } = createTempStore();
  try {
    const initialBoot = store.getBootstrap(null);
    const currentWeekKey = getShanghaiWeekKeyFromDateKey(initialBoot.currentDate);
    const matchDay = new Date(`${currentWeekKey}T20:00:00+08:00`);
    const nextDay = new Date(matchDay.getTime() + 14 * 60 * 60 * 1000);

    const aReg = store.register({ nickname: '老球友A', account: 'BF01', password: 'password123' });
    const bReg = store.register({ nickname: '老球友B', account: 'BF02', password: 'password123' });
    assert.equal(aReg.ok && bReg.ok, true);
    if (!aReg.ok || !bReg.ok) return;

    const created = store.createRoom(aReg.user, {
      title: '历史补录球局',
      courtNote: '东区全场',
      mode: 'half_2v2',
      scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(store.joinRoom(bReg.user, created.room.id, 'blue').ok, true);
    assert.equal(store.updateRoomStatus(aReg.user, created.room.id, 'playing').ok, true);
    assert.equal(store.updateRoomStatus(aReg.user, created.room.id, 'ended').ok, true);

    // Simulate legacy DB state: rating without roomId on the same date, room without matchRatings
    const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-ratings-bf-'));
    try {
      exportSqliteToLegacyJson(dir, legacyDir);
      const dbPath = path.join(legacyDir, 'park-hupu-db.json');
      const raw = JSON.parse(fs.readFileSync(dbPath, 'utf-8'));
      raw.currentDate = currentWeekKey;
      const histRoom = raw.roomHistory.find((r: { id: string }) => r.id === created.room.id);
      histRoom.scheduledAt = matchDay.toISOString();
      histRoom.endedAt = `${currentWeekKey}T22:00:00+08:00`;
      delete histRoom.matchRatings;
      raw.ratings = [
        {
          id: 'legacy_match_r1',
          playerId: bReg.user.id,
          authorId: aReg.user.id,
          stars: 4.5,
          ratingDate: currentWeekKey,
          updatedAt: `${currentWeekKey}T22:15:00+08:00`,
        },
      ];
      fs.writeFileSync(dbPath, JSON.stringify(raw, null, 2), 'utf-8');

      const reloaded = new ParkHupuStore({ dataDir: legacyDir, enableBackgroundTimer: false });
      const boot = reloaded.getBootstrap(aReg.user, nextDay);
      const room = boot.roomHistory.find((r) => r.id === created.room.id)!;
      assert.deepEqual(room.myMatchRatings, { [bReg.user.id]: 4.5 });
      reloaded.close();
    } finally {
      fs.rmSync(legacyDir, { recursive: true, force: true });
    }
  } finally {
    cleanup();
  }
});

