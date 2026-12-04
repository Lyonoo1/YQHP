import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
    const pubAct = store.getPublicPlayerActivity(rater.id);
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

    const dbPath = path.join(dir, 'park-hupu-db.json');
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

    // Reload store -> should backfill ratingDate='2026-12-01'
    const reloaded = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
    const reloadedDisk = JSON.parse(fs.readFileSync(dbPath, 'utf-8'));
    const legacyRow = reloadedDisk.ratings.find((r: { id: string }) => r.id === 'legacy_r1');
    assert.equal(legacyRow?.ratingDate, '2026-12-01');

    // Rate on Day 2 (2026-12-02) -> appends rather than overwriting legacy_r1
    const day2 = new Date('2026-12-02T11:00:00+08:00');
    assert.equal(reloaded.ratePlayer(raterReg.user, targetReg.user.id, 2, undefined, false, day2).ok, true);

    const boot = reloaded.getBootstrap(raterReg.user, day2);
    const targetSummary = boot.players.find((p) => p.id === targetReg.user.id)!;
    assert.equal(targetSummary.ratingCount, 2);
    assert.equal(targetSummary.averageScore, 6); // (8 + 4) / 2
    assert.equal(targetSummary.myStars, 2);
    assert.equal(targetSummary.myWeeklyRatingCount, 2);
  } finally {
    cleanup();
  }
});

test('Only super_admin can delete comments and replies, preserving player ratings and rejecting players/admins', async () => {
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

    // Pure permission helper checks
    assert.equal(canDeleteComment(superAdmin), true);
    assert.equal(canDeleteComment(delegatedAdmin), false);
    assert.equal(canDeleteComment(p1Reg.user), false);
    assert.equal(canDeleteComment(null), false);

    // Rate + comment + reply on target
    assert.equal(store.ratePlayer(p1Reg.user, targetReg.user.id, 4.5, '需要审核的评论', false).ok, true);
    const bootBefore = store.getBootstrap(superAdmin);
    const createdComment = bootBefore.commentsByPlayer[targetReg.user.id][0];
    assert.ok(createdComment);
    const replyRes = store.addReply(p2Reg.user, createdComment.id, '楼下跟评一条');
    assert.equal(replyRes.ok, true);
    if (!replyRes.ok) return;

    // Regular player & delegated admin cannot delete reply or comment
    const playerDelReply = store.deleteReply(p1Reg.user, replyRes.reply.id);
    assert.equal(playerDelReply.ok, false);
    if (!playerDelReply.ok) assert.equal(playerDelReply.status, 403);

    const adminDelReply = store.deleteReply(delegatedAdmin, replyRes.reply.id);
    assert.equal(adminDelReply.ok, false);
    if (!adminDelReply.ok) assert.equal(adminDelReply.status, 403);

    const adminDelComment = store.deleteComment(delegatedAdmin, createdComment.id);
    assert.equal(adminDelComment.ok, false);
    if (!adminDelComment.ok) assert.equal(adminDelComment.status, 403);

    // Even a spoofed role on a non-super_admin user object is blocked by server-side DB lookup
    const spoofed = store.deleteComment({ ...p1Reg.user, role: 'super_admin' }, createdComment.id);
    assert.equal(spoofed.ok, false);
    if (!spoofed.ok) assert.equal(spoofed.status, 403);

    // Super admin deletes nested reply -> parent comment remains, reply removed
    const saDelReply = store.deleteReply(superAdmin, replyRes.reply.id);
    assert.equal(saDelReply.ok, true);
    let bootAfter = store.getBootstrap(superAdmin);
    assert.equal(bootAfter.commentsByPlayer[targetReg.user.id].length, 1);
    assert.equal(bootAfter.commentsByPlayer[targetReg.user.id][0].replies.length, 0);

    // Deleting already-deleted reply returns 404
    const missingReply = store.deleteReply(superAdmin, replyRes.reply.id);
    assert.equal(missingReply.ok, false);
    if (!missingReply.ok) assert.equal(missingReply.status, 404);

    // Super admin deletes top-level comment -> comment removed, rating preserved!
    const saDelComment = store.deleteComment(superAdmin, createdComment.id);
    assert.equal(saDelComment.ok, true);
    bootAfter = store.getBootstrap(superAdmin);
    assert.equal(bootAfter.commentsByPlayer[targetReg.user.id].length, 0);
    const targetSummary = bootAfter.players.find((p) => p.id === targetReg.user.id)!;
    assert.equal(targetSummary.ratingCount, 1);
    assert.equal(targetSummary.averageScore, 9);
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
