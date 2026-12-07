import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ANONYMOUS_DISPLAY_NAME } from '../src/shared/scoring';
import { ParkHupuStore } from './store';

function createTempStore(): { store: ParkHupuStore; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-notif-test-'));
  const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
  return {
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('Notifications fire on rating, comment, and reply without notifying self', () => {
  const { store, cleanup } = createTempStore();
  try {
    const u1 = store.register({ nickname: '小王', account: 'NT01', password: 'password123' });
    const u2 = store.register({ nickname: '老李', account: 'NT02', password: 'password123' });
    const u3 = store.register({ nickname: '大张', account: 'NT03', password: 'password123' });
    assert.equal(u1.ok && u2.ok && u3.ok, true);
    if (!u1.ok || !u2.ok || !u3.ok) return;

    // Self rating is disallowed; self comment is allowed and should not create notifications for self
    const selfRate = store.ratePlayer(u1.user, u1.user.id, 5, '自己夸自己');
    assert.equal(selfRate.ok, false);
    const selfComment = store.addComment(u1.user, u1.user.id, '今天手感不错继续加油', false);
    assert.equal(selfComment.ok, true);
    let u1Boot = store.getBootstrap(u1.user);
    assert.equal(u1Boot.unreadNotificationCount, 0);
    assert.equal(u1Boot.notifications?.length ?? 0, 0);

    // u2 rates u1 with a comment -> creates both rating & comment notification for u1
    const rateRes = store.ratePlayer(u2.user, u1.user.id, 4, '今天突破很稳');
    assert.equal(rateRes.ok, true);
    u1Boot = store.getBootstrap(u1.user);
    assert.equal(u1Boot.unreadNotificationCount, 2);
    const kinds = new Set((u1Boot.notifications ?? []).map((n) => n.kind));
    assert.deepEqual(kinds, new Set(['rating', 'comment']));

    // Re-rating same day updates unread rating notification instead of duplicating
    const rerated = store.ratePlayer(u2.user, u1.user.id, 5);
    assert.equal(rerated.ok, true);
    u1Boot = store.getBootstrap(u1.user);
    const ratingNotifs = (u1Boot.notifications ?? []).filter((n) => n.kind === 'rating');
    assert.equal(ratingNotifs.length, 1);
    assert.equal(ratingNotifs[0].stars, 5);

    // Find the commentId on u1's page
    const commentId = u1Boot.commentsByPlayer[u1.user.id]?.find(
      (c) => c.content === '今天突破很稳',
    )?.id;
    assert.ok(commentId);

    // u3 replies to u2's comment on u1's card -> notifies both u2 (comment author) and u1 (card owner)
    const replyRes = store.addReply(u3.user, commentId, '确实稳，防守也在线', u2.user.id, u2.user.nickname);
    assert.equal(replyRes.ok, true);

    const u2Boot = store.getBootstrap(u2.user);
    assert.equal(u2Boot.unreadNotificationCount, 1);
    assert.equal(u2Boot.notifications?.[0]?.kind, 'reply');
    assert.equal(u2Boot.notifications?.[0]?.actorNickname, '大张');
    assert.equal(u2Boot.notifications?.[0]?.content, '确实稳，防守也在线');

    u1Boot = store.getBootstrap(u1.user);
    assert.equal(
      (u1Boot.notifications ?? []).some(
        (n) => n.kind === 'reply' && n.content === '确实稳，防守也在线',
      ),
      true,
    );
  } finally {
    cleanup();
  }
});

test('Anonymous comments and replies redact actor identity in notifications', () => {
  const { store, cleanup } = createTempStore();
  try {
    const u1 = store.register({ nickname: '目标球员', account: 'AN01', password: 'password123' });
    const u2 = store.register({ nickname: '神秘人', account: 'AN02', password: 'password123' });
    assert.equal(u1.ok && u2.ok, true);
    if (!u1.ok || !u2.ok) return;

    const addRes = store.addComment(u2.user, u1.user.id, '匿名夸一句防守真硬', true);
    assert.equal(addRes.ok, true);

    const u1Boot = store.getBootstrap(u1.user);
    assert.equal(u1Boot.notifications?.length, 1);
    const notif = u1Boot.notifications![0];
    assert.equal(notif.anonymous, true);
    assert.equal(notif.actorId, 'anonymous');
    assert.equal(notif.actorNickname, ANONYMOUS_DISPLAY_NAME);
    assert.equal(notif.actorJerseyNumber, undefined);
  } finally {
    cleanup();
  }
});

test('markNotificationsRead enforces strict recipient ownership and deleteComment prunes alerts', () => {
  const { store, cleanup } = createTempStore();
  try {
    const u1 = store.register({ nickname: '接收者', account: 'OW01', password: 'password123' });
    const u2 = store.register({ nickname: '评论者', account: 'OW02', password: 'password123' });
    assert.equal(u1.ok && u2.ok, true);
    if (!u1.ok || !u2.ok) return;

    const cRes = store.addComment(u2.user, u1.user.id, '这条评论会被删除', false);
    assert.equal(cRes.ok, true);
    const rRes = store.ratePlayer(u2.user, u1.user.id, 5);
    assert.equal(rRes.ok, true);

    let u1Boot = store.getBootstrap(u1.user);
    assert.equal(u1Boot.unreadNotificationCount, 2);
    const commentNotif = u1Boot.notifications!.find((n) => n.kind === 'comment')!;
    const ratingNotif = u1Boot.notifications!.find((n) => n.kind === 'rating')!;
    assert.ok(commentNotif && ratingNotif);

    // u2 cannot mark u1's notification read
    const crossRead = store.markNotificationsRead(u2.user, { notificationId: ratingNotif.id });
    assert.equal(crossRead.ok, false);
    if (!crossRead.ok) {
      assert.equal(crossRead.status, 403);
    }

    // u1 marks single notification read
    const okRead = store.markNotificationsRead(u1.user, { notificationId: ratingNotif.id });
    assert.equal(okRead.ok, true);
    u1Boot = store.getBootstrap(u1.user);
    assert.equal(u1Boot.unreadNotificationCount, 1);

    // Deleting the comment (as super_admin) prunes the comment notification
    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;
    const delRes = store.deleteComment(superLogin.user, commentNotif.commentId!);
    assert.equal(delRes.ok, true);
    u1Boot = store.getBootstrap(u1.user);
    assert.equal(u1Boot.unreadNotificationCount, 0);
    assert.equal(
      (u1Boot.notifications ?? []).some((n) => n.id === commentNotif.id),
      false,
    );
  } finally {
    cleanup();
  }
});

test('markNotificationsRead supports batch notificationIds with strict ownership and accurate unread decrement', () => {
  const { store, cleanup } = createTempStore();
  try {
    const u1 = store.register({ nickname: '被评王', account: 'BT01', password: 'password123' });
    const u2 = store.register({ nickname: '球友甲', account: 'BT02', password: 'password123' });
    const u3 = store.register({ nickname: '球友乙', account: 'BT03', password: 'password123' });
    assert.equal(u1.ok && u2.ok && u3.ok, true);
    if (!u1.ok || !u2.ok || !u3.ok) return;

    store.ratePlayer(u2.user, u1.user.id, 5, '太稳了');
    store.ratePlayer(u3.user, u1.user.id, 4, '防守在线');
    // u1 also gets a notification on u2 so u2 has an unread notification of their own
    store.ratePlayer(u1.user, u2.user.id, 5);

    let u1Boot = store.getBootstrap(u1.user);
    const u2Boot = store.getBootstrap(u2.user);
    assert.equal(u1Boot.unreadNotificationCount, 4);
    assert.equal(u2Boot.unreadNotificationCount, 1);

    const u1Ids = (u1Boot.notifications ?? []).map((n) => n.id);
    const u2ForeignId = u2Boot.notifications![0].id;

    // Batch mark 2 of u1's notifications + attempt to include u2's notification ID
    const batchRes = store.markNotificationsRead(u1.user, {
      notificationIds: [u1Ids[0], u1Ids[1], u2ForeignId, 'non_existent_id'],
    });
    assert.equal(batchRes.ok, true);
    if (!batchRes.ok) return;

    assert.equal(batchRes.markedCount, 2);
    assert.deepEqual(new Set(batchRes.markedIds), new Set([u1Ids[0], u1Ids[1]]));
    assert.equal(batchRes.unreadNotificationCount, 2);

    // u2's foreign notification MUST remain unread
    const u2After = store.getBootstrap(u2.user);
    assert.equal(u2After.unreadNotificationCount, 1);

    // u1's bootstrap reflects 4 -> 2 accurately
    u1Boot = store.getBootstrap(u1.user);
    assert.equal(u1Boot.unreadNotificationCount, 2);
  } finally {
    cleanup();
  }
});

test('Players can select crow_plane avatar preset in profile edit and switch back to classic jersey avatar', () => {
  const { store, cleanup } = createTempStore();
  try {
    const reg = store.register({ nickname: '乌鸦球手', account: 'CP01', password: 'password123' });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;
    assert.equal(reg.user.avatarPreset, undefined);

    const setCrow = store.updateProfile(reg.user, { avatarPreset: 'crow_plane' });
    assert.equal(setCrow.ok, true);
    if (!setCrow.ok) return;
    assert.equal(setCrow.user.avatarPreset, 'crow_plane');

    const bootWithCrow = store.getBootstrap(setCrow.user);
    const playerInList = bootWithCrow.players.find((p) => p.id === reg.user.id);
    assert.equal(playerInList?.avatarPreset, 'crow_plane');

    const setMamba = store.updateProfile(setCrow.user, { avatarPreset: 'black_mamba' });
    assert.equal(setMamba.ok, true);
    if (!setMamba.ok) return;
    assert.equal(setMamba.user.avatarPreset, 'black_mamba');

    const setShiba = store.updateProfile(setMamba.user, { avatarPreset: 'street_shiba' });
    assert.equal(setShiba.ok, true);
    if (!setShiba.ok) return;
    assert.equal(setShiba.user.avatarPreset, 'street_shiba');

    const clearCrow = store.updateProfile(setShiba.user, { avatarPreset: '' });
    assert.equal(clearCrow.ok, true);
    if (!clearCrow.ok) return;
    assert.equal(clearCrow.user.avatarPreset, undefined);
  } finally {
    cleanup();
  }
});

test('simulateNotifications creates isolated mock alerts and clearSimulatedNotifications preserves real alerts', () => {
  const { store, cleanup } = createTempStore();
  try {
    const u1 = store.register({ nickname: '模拟体验者', account: 'MK01', password: 'password123' });
    const u2 = store.register({ nickname: '真实球友', account: 'MK02', password: 'password123' });
    assert.equal(u1.ok && u2.ok, true);
    if (!u1.ok || !u2.ok) return;

    // Create 1 real notification for u1 first
    const realComment = store.addComment(u2.user, u1.user.id, '这是一条真实评论提醒', false);
    assert.equal(realComment.ok, true);

    // u1 triggers one-click simulation
    const simRes = store.simulateNotifications(u1.user);
    assert.equal(simRes.ok, true);
    if (!simRes.ok) return;
    assert.equal(simRes.createdCount, 5);

    const u1Boot = store.getBootstrap(u1.user);
    const u2Boot = store.getBootstrap(u2.user);
    assert.equal(u1Boot.notifications?.length, 6);
    assert.equal((u1Boot.notifications ?? []).filter((n) => n.isMock).length, 5);
    assert.equal(u1Boot.unreadNotificationCount, 5); // 1 real unread + 4 mock unread
    // u2 is completely unaffected
    assert.equal(u2Boot.notifications?.length ?? 0, 0);

    // u2 attempting to clear mocks does NOT remove u1's mocks
    const u2Clear = store.clearSimulatedNotifications(u2.user);
    assert.equal(u2Clear.removedCount, 0);
    assert.equal(store.getBootstrap(u1.user).notifications?.length, 6);

    // u1 clears mocks -> only mock alerts removed, real alert preserved
    const u1Clear = store.clearSimulatedNotifications(u1.user);
    assert.equal(u1Clear.removedCount, 5);
    const u1After = store.getBootstrap(u1.user);
    assert.equal(u1After.notifications?.length, 1);
    assert.equal(u1After.notifications?.[0]?.content, '这是一条真实评论提醒');
    assert.equal(u1After.notifications?.[0]?.isMock, undefined);
    assert.equal(u1After.unreadNotificationCount, 1);

    // Hard-blocked when NODE_ENV === 'production'
    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const prodBlocked = store.simulateNotifications(u1.user);
      assert.equal(prodBlocked.ok, false);
    } finally {
      if (prevEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevEnv;
      }
    }
  } finally {
    cleanup();
  }
});



