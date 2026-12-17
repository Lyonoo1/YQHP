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

test('Like notifications skip self-like, merge multiple likers, decrement without marking unread on unlike, and prune on zero or comment deletion', () => {
  const { store, cleanup } = createTempStore();
  try {
    const author = store.register({ nickname: '发评作者', account: 'LK01', password: 'password123' });
    const target = store.register({ nickname: '被评球员', account: 'LK02', password: 'password123' });
    const liker1 = store.register({ nickname: '点亮甲', account: 'LK03', password: 'password123' });
    const liker2 = store.register({ nickname: '点亮乙', account: 'LK04', password: 'password123' });
    assert.equal(author.ok && target.ok && liker1.ok && liker2.ok, true);
    if (!author.ok || !target.ok || !liker1.ok || !liker2.ok) return;

    const cRes = store.addComment(author.user, target.user.id, '今天这记绝杀太硬了', false);
    assert.equal(cRes.ok, true);
    const commentId = store.getBootstrap(author.user).commentsByPlayer[target.user.id][0].id;

    // Self-like does NOT create a notification
    assert.equal(store.toggleCommentLike(author.user, commentId).ok, true);
    assert.equal(store.getBootstrap(author.user).notifications?.length ?? 0, 0);

    // liker1 likes -> creates 1 unread like notification
    assert.equal(store.toggleCommentLike(liker1.user, commentId).ok, true);
    let boot = store.getBootstrap(author.user);
    assert.equal(boot.notifications?.length, 1);
    const firstNotif = boot.notifications![0];
    assert.equal(firstNotif.kind, 'like');
    assert.equal(firstNotif.actorNickname, '点亮甲');
    assert.equal(firstNotif.likeCount, 1);
    assert.equal(firstNotif.read, false);
    assert.equal(firstNotif.likedActorIds, undefined); // stripped in public projection

    // Mark it read, then liker2 likes -> merged into SAME notification, updated to likeCount=2, unread=true
    assert.equal(store.markNotificationsRead(author.user, { notificationId: firstNotif.id }).ok, true);
    assert.equal(store.toggleCommentLike(liker2.user, commentId).ok, true);
    boot = store.getBootstrap(author.user);
    assert.equal(boot.notifications?.length, 1);
    assert.equal(boot.notifications![0].id, firstNotif.id);
    assert.equal(boot.notifications![0].actorNickname, '点亮乙');
    assert.equal(boot.notifications![0].likeCount, 2);
    assert.equal(boot.notifications![0].read, false);

    // Mark read again, then liker2 unlikes -> decrements to 1, stays READ (does not re-mark unread)
    assert.equal(store.markNotificationsRead(author.user, { notificationId: firstNotif.id }).ok, true);
    assert.equal(store.toggleCommentLike(liker2.user, commentId).ok, true);
    boot = store.getBootstrap(author.user);
    assert.equal(boot.notifications?.length, 1);
    assert.equal(boot.notifications![0].likeCount, 1);
    assert.equal(boot.notifications![0].actorNickname, '点亮甲');
    assert.equal(boot.notifications![0].read, true);

    // liker1 unlikes -> count reaches 0 -> notification automatically removed
    assert.equal(store.toggleCommentLike(liker1.user, commentId).ok, true);
    boot = store.getBootstrap(author.user);
    assert.equal(boot.notifications?.length ?? 0, 0);

    // Like again, then author deletes own comment -> like notification pruned
    assert.equal(store.toggleCommentLike(liker1.user, commentId).ok, true);
    assert.equal(store.getBootstrap(author.user).notifications?.length, 1);
    assert.equal(store.deleteComment(author.user, commentId).ok, true);
    assert.equal(store.getBootstrap(author.user).notifications?.length ?? 0, 0);
  } finally {
    cleanup();
  }
});

test('Room invite, dining application, post-match rate, and Monday rollover retention work end-to-end', () => {
  const { store, cleanup } = createTempStore();
  try {
    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;

    const host = store.register({ nickname: '房主大刘', account: 'RM01', password: 'password123' });
    const p2 = store.register({ nickname: '队友阿强', account: 'RM02', password: 'password123' });
    const p3 = store.register({ nickname: '吃货小陈', account: 'RM03', password: 'password123' });
    assert.equal(host.ok && p2.ok && p3.ok, true);
    if (!host.ok || !p2.ok || !p3.ok) return;

    // Grant dining permission to host
    const granted = store.adminUpdateUser(superLogin.user, host.user.id, { canCreateDining: true });
    assert.equal(granted.ok, true);
    if (!granted.ok) return;
    const hostUser = granted.user;

    const futureSchedule = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    const nextMonday = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000); // Guaranteed next week rollover

    // 1. Basketball room invite -> p2 receives room_invite; cancelling removes unread invite notif
    const bballRes = store.createRoom(hostUser, {
      title: '晚场3v3',
      mode: 'half_3v3',
      courtNote: 'A场',
      scheduledAt: futureSchedule,
    });
    assert.equal(bballRes.ok, true);
    if (!bballRes.ok) return;

    const invRes = store.inviteToRoom(hostUser, bballRes.room.id, p2.user.id, 'red');
    assert.equal(invRes.ok, true);
    let p2Notifs = store.getBootstrap(p2.user).notifications ?? [];
    assert.equal(
      p2Notifs.filter((n) => n.kind === 'room_invite' && n.roomId === bballRes.room.id).length,
      1,
    );

    const inviteId = store
      .getBootstrap(hostUser)
      .rooms.find((r) => r.id === bballRes.room.id)!
      .invites![0].id;
    assert.equal(store.cancelRoomInvite(hostUser, bballRes.room.id, inviteId).ok, true);
    p2Notifs = store.getBootstrap(p2.user).notifications ?? [];
    assert.equal(
      p2Notifs.filter((n) => n.kind === 'room_invite' && n.roomId === bballRes.room.id).length,
      0,
    );

    // Re-invite p2 and cross Monday 00:00 -> active room invite notification MUST survive rollover
    assert.equal(store.inviteToRoom(hostUser, bballRes.room.id, p2.user.id, 'red').ok, true);
    // Also create a regular comment notification this week -> should be cleared on Monday rollover
    assert.equal(store.addComment(hostUser, p2.user.id, '本周评语', false).ok, true);

    const p2AfterRollover = store.getBootstrap(p2.user, nextMonday).notifications ?? [];
    assert.equal(
      p2AfterRollover.some((n) => n.kind === 'room_invite' && n.roomId === bballRes.room.id),
      true,
    );
    assert.equal(
      p2AfterRollover.some((n) => n.kind === 'comment'),
      false,
    );

    // 2. Dining room application pending -> withdraw cleans up -> re-apply -> approve notifies applicant
    const diningRes = store.createRoom(hostUser, {
      title: '赛后烤肉局',
      mode: 'dining',
      courtNote: '东门烧烤',
      scheduledAt: futureSchedule,
      diningCapacity: 6,
    });
    assert.equal(diningRes.ok, true);
    if (!diningRes.ok) return;

    const req1 = store.requestJoinDining(p3.user, diningRes.room.id, '带饮料来');
    assert.equal(req1.ok, true);
    let hostNotifs = store.getBootstrap(hostUser).notifications ?? [];
    assert.equal(
      hostNotifs.some(
        (n) =>
          n.kind === 'dining_application' &&
          n.roomId === diningRes.room.id &&
          n.applicationStatus === 'pending',
      ),
      true,
    );

    // Withdraw cleans up unread pending notification for host
    assert.equal(store.withdrawDiningJoinRequest(p3.user, diningRes.room.id).ok, true);
    hostNotifs = store.getBootstrap(hostUser).notifications ?? [];
    assert.equal(
      hostNotifs.some((n) => n.kind === 'dining_application' && n.roomId === diningRes.room.id),
      false,
    );

    // Re-apply and approve -> applicant receives approved notification
    assert.equal(store.requestJoinDining(p3.user, diningRes.room.id, '再来一次').ok, true);
    const reqId = store
      .getBootstrap(hostUser)
      .rooms.find((r) => r.id === diningRes.room.id)!
      .joinRequests![0].id;
    assert.equal(
      store.respondDiningJoinRequest(hostUser, diningRes.room.id, reqId, 'approve').ok,
      true,
    );
    const p3Notifs = store.getBootstrap(p3.user).notifications ?? [];
    assert.equal(
      p3Notifs.some(
        (n) =>
          n.kind === 'dining_application' &&
          n.roomId === diningRes.room.id &&
          n.applicationStatus === 'approved',
      ),
      true,
    );

    // 3. Post-match rate notification when basketball room ends (both roster participants notified once; dining excluded)
    const p2InvId = store
      .getBootstrap(p2.user)
      .rooms.find((r) => r.id === bballRes.room.id)!
      .invites![0].id;
    assert.equal(
      store.respondToRoomInvite(p2.user, bballRes.room.id, p2InvId, 'accept').ok,
      true,
    );

    assert.equal(store.updateRoomStatus(hostUser, bballRes.room.id, 'playing').ok, true);
    assert.equal(store.updateRoomStatus(hostUser, bballRes.room.id, 'ended').ok, true);
    const hostPostMatch = (store.getBootstrap(hostUser).notifications ?? []).filter(
      (n) => n.kind === 'post_match_rate' && n.roomId === bballRes.room.id,
    );
    const p2PostMatch = (store.getBootstrap(p2.user).notifications ?? []).filter(
      (n) => n.kind === 'post_match_rate' && n.roomId === bballRes.room.id,
    );
    assert.equal(hostPostMatch.length, 1);
    assert.equal(p2PostMatch.length, 1);

    // Ending dining room must NOT emit post_match_rate
    assert.equal(store.updateRoomStatus(hostUser, diningRes.room.id, 'playing').ok, true);
    assert.equal(store.updateRoomStatus(hostUser, diningRes.room.id, 'ended').ok, true);
    const diningPostMatch = (store.getBootstrap(hostUser).notifications ?? []).filter(
      (n) => n.kind === 'post_match_rate' && n.roomId === diningRes.room.id,
    );
    assert.equal(diningPostMatch.length, 0);
  } finally {
    cleanup();
  }
});




