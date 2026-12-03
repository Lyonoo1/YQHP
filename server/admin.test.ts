import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ParkHupuStore } from './store';
import { ANONYMOUS_DISPLAY_NAME, DELETED_PLAYER_DISPLAY_NAME } from '../src/shared/scoring';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-admin-test-'));
}

test('system super_admin defaults to yadmin/yqhp, stays hidden from roster, and persists UI password changes', () => {
  const dir = createTempDir();
  try {
    const store1 = new ParkHupuStore({
      dataDir: dir,
      enableBackgroundTimer: false,
    });

    // Both lowercase yadmin and uppercase YADMIN log in directly as super_admin
    const loginRes = store1.login('yadmin', 'yqhp');
    assert.equal(loginRes.ok, true);
    if (!loginRes.ok) return;
    assert.equal(loginRes.user.account, 'YADMIN');
    assert.equal(loginRes.user.role, 'super_admin');
    assert.equal(loginRes.user.hiddenFromRoster, true);

    // Hidden from bootstrap player list & blocked from rating/comment/rooms/invites
    const boot = store1.getBootstrap(loginRes.user);
    assert.equal(boot.players.some((p) => p.id === loginRes.user.id), false);
    assert.equal(boot.players.length, 18);

    const player1 = store1.login('YY01', '123456');
    assert.equal(player1.ok, true);
    if (!player1.ok) return;
    assert.equal(store1.ratePlayer(player1.user, loginRes.user.id, 5).ok, false);
    assert.equal(store1.addComment(player1.user, loginRes.user.id, 'hi').ok, false);
    assert.equal(
      store1.createRoom(loginRes.user, { title: '超管房', mode: 'half_3v3' }).ok,
      true,
    );
    const existingRoom = boot.rooms.find(
      (r) => r.mode !== 'dining' && r.status === 'recruiting' && r.redTeam.some((s) => s === null),
    )!;
    assert.ok(existingRoom);
    assert.equal(store1.joinRoom(loginRes.user, existingRoom.id, 'red').ok, true);
    assert.equal(
      store1.inviteToRoom(player1.user, existingRoom.id, loginRes.user.id, 'red').ok,
      false,
    );

    // Update super_admin password via UI profile update -> persists across restart
    const pwdUpdate = store1.updateProfile(loginRes.user, {
      currentPassword: 'yqhp',
      password: 'NewAdminPassword88',
    });
    assert.equal(pwdUpdate.ok, true);

    const store2 = new ParkHupuStore({
      dataDir: dir,
      enableBackgroundTimer: false,
    });
    assert.equal(store2.login('yadmin', 'yqhp').ok, false);
    assert.equal(store2.login('YADMIN', 'NewAdminPassword88').ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('getUserActivityForAdmin returns player ratings, comments/replies (with anonymous flag), and rooms, and enforces admin RBAC', () => {
  const dir = createTempDir();
  try {
    const store = new ParkHupuStore({
      dataDir: dir,
      enableBackgroundTimer: false,
    });

    const sa = store.login('yadmin', 'yqhp');
    const yy01 = store.login('YY01', '123456'); // 假多夫
    const yy08 = store.login('YY08', '123456'); // 科比
    assert.equal(sa.ok && yy01.ok && yy08.ok, true);
    if (!sa.ok || !yy01.ok || !yy08.ok) return;

    // Regular player is denied (403)
    const denied = store.getUserActivityForAdmin(yy01.user, yy08.user.id);
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.status, 403);

    // Unknown user returns 404
    const notFound = store.getUserActivityForAdmin(sa.user, 'non_existent_user');
    assert.equal(notFound.ok, false);
    if (!notFound.ok) assert.equal(notFound.status, 404);

    // Add an anonymous comment by YY01 on YY08's page
    assert.equal(store.addComment(yy01.user, yy08.user.id, '今天匿名夸一句', true).ok, true);

    const activityRes = store.getUserActivityForAdmin(sa.user, yy01.user.id);
    assert.equal(activityRes.ok, true);
    if (!activityRes.ok) return;

    const { activity } = activityRes;
    assert.equal(activity.user.id, yy01.user.id);
    assert.ok(activity.givenRatings.length >= 1);
    assert.ok(activity.receivedRatings.length >= 1);
    assert.ok(activity.authoredComments.some((c) => c.content === '今天匿名夸一句' && c.anonymous));
    assert.ok(activity.joinedRooms.some((r) => r.roomId === 'seed_room_5v5' && r.roleLabel === '红队'));

    // Also inspect YY08 who is host of seed_room_3v3 and authored replies
    const kobeRes = store.getUserActivityForAdmin(sa.user, yy08.user.id);
    assert.equal(kobeRes.ok, true);
    if (!kobeRes.ok) return;
    assert.ok(kobeRes.activity.joinedRooms.some((r) => r.roomId === 'seed_room_3v3' && r.isHost));
    assert.ok(kobeRes.activity.authoredComments.some((c) => c.kind === 'reply'));
    assert.ok(kobeRes.activity.receivedComments.length >= 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two-tier RBAC, passwordless reset token invalidation, and no password hash leakage', () => {
  const dir = createTempDir();
  try {
    const store = new ParkHupuStore({
      dataDir: dir,
      enableBackgroundTimer: false,
      adminAccount: 'ADMIN',
      adminPassword: 'SuperPassword123',
    });

    const saLogin = store.login('ADMIN', 'SuperPassword123');
    assert.equal(saLogin.ok, true);
    if (!saLogin.ok) return;

    const p1Login = store.login('YY01', '123456');
    const p2Login = store.login('YY02', '123456');
    const p3Login = store.login('YY03', '123456');
    assert.equal(p1Login.ok && p2Login.ok && p3Login.ok, true);
    if (!p1Login.ok || !p2Login.ok || !p3Login.ok) return;

    // Regular player gets 403 on all admin actions
    const playerList = store.listUsersForAdmin(p1Login.user);
    assert.equal(playerList.ok, false);
    if (!playerList.ok) assert.equal(playerList.status, 403);

    // Super admin lists all users without leaking passwordHash / passwordSalt
    const saList = store.listUsersForAdmin(saLogin.user);
    assert.equal(saList.ok, true);
    if (!saList.ok) return;
    assert.equal(saList.users.length, 19);
    for (const u of saList.users) {
      assert.equal('passwordHash' in u, false);
      assert.equal('passwordSalt' in u, false);
    }

    // Super admin promotes YY01 & YY02 to admin
    const promote1 = store.adminUpdateUser(saLogin.user, p1Login.user.id, { role: 'admin' });
    const promote2 = store.adminUpdateUser(saLogin.user, p2Login.user.id, { role: 'admin' });
    assert.equal(promote1.ok && promote2.ok, true);
    if (!promote1.ok || !promote2.ok) return;
    assert.equal(promote1.user.role, 'admin');

    // Admin YY01 can create player, edit & passwordless-reset player YY03
    const createByAdmin = store.adminCreateUser(promote1.user, {
      nickname: '新人阿强',
      account: 'YY90',
      password: 'newuser88',
      jerseyNumber: '88',
    });
    assert.equal(createByAdmin.ok, true);

    // Admin YY01 CANNOT create an admin, edit YY02 (another admin), or touch ADMIN
    assert.equal(
      store.adminCreateUser(promote1.user, {
        nickname: '非法管理',
        account: 'YY91',
        password: 'newuser88',
        role: 'admin',
      }).ok,
      false,
    );
    assert.equal(
      store.adminUpdateUser(promote1.user, promote2.user.id, { nickname: '被改名' }).ok,
      false,
    );
    assert.equal(
      store.adminUpdateUser(promote1.user, saLogin.user.id, { password: 'hacked' }).ok,
      false,
    );
    assert.equal(store.adminDeleteUser(promote1.user, promote2.user.id).ok, false);
    assert.equal(store.adminDeleteUser(promote1.user, saLogin.user.id).ok, false);
    assert.equal(store.adminDeleteUser(promote1.user, promote1.user.id).ok, false);
    assert.equal(store.adminDeleteUser(saLogin.user, saLogin.user.id).ok, false);

    // Passwordless reset on YY03 immediately invalidates YY03's old session token
    assert.notEqual(store.getUserByToken(p3Login.token), null);
    const resetRes = store.adminUpdateUser(promote1.user, p3Login.user.id, {
      password: 'ResetPassword77',
    });
    assert.equal(resetRes.ok, true);
    assert.equal(store.getUserByToken(p3Login.token), null);
    assert.equal(store.login('YY03', '123456').ok, false);
    assert.equal(store.login('YY03', 'ResetPassword77').ok, true);

    // Verify isDefaultPassword updated to false for YY03
    const listAfterReset = store.listUsersForAdmin(saLogin.user);
    assert.equal(listAfterReset.ok, true);
    if (!listAfterReset.ok) return;
    const yy03Row = listAfterReset.users.find((u) => u.id === p3Login.user.id);
    assert.equal(yy03Row?.isDefaultPassword, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('adminDeleteUser cascades room host transfer/dissolve, removes own page data, anonymizes comments on others, and revokes session', () => {
  const dir = createTempDir();
  try {
    const store = new ParkHupuStore({
      dataDir: dir,
      enableBackgroundTimer: false,
    });

    const sa = store.login('yadmin', 'yqhp');
    const target = store.login('YY04', '123456'); // 刀郎
    const other1 = store.login('YY05', '123456'); // 王总
    const other2 = store.login('YY06', '123456'); // 秋天
    assert.equal(sa.ok && target.ok && other1.ok && other2.ok, true);
    if (!sa.ok || !target.ok || !other1.ok || !other2.ok) return;

    // 1. Target creates a multi-person room (other1 joins -> should transfer host to other1)
    const multiRoomRes = store.createRoom(target.user, { title: '多人局', mode: 'half_3v3' });
    assert.equal(multiRoomRes.ok, true);
    if (!multiRoomRes.ok) return;
    assert.equal(store.joinRoom(other1.user, multiRoomRes.room.id, 'blue').ok, true);
    assert.equal(
      store.inviteToRoom(target.user, multiRoomRes.room.id, other2.user.id, 'red').ok,
      true,
    );

    // 2. Target creates a solo room (should be dissolved)
    const soloRoomRes = store.createRoom(target.user, { title: '单人局', mode: 'half_2v2' });
    assert.equal(soloRoomRes.ok, true);
    if (!soloRoomRes.ok) return;

    // 3. Ratings & comments:
    // - other1 rates & comments on target's own page (should be deleted)
    assert.equal(store.ratePlayer(other1.user, target.user.id, 4, '打得不错').ok, true);
    // - target rates & comments (both public and anonymous) on other1's page (rating & comments preserved; public anonymized)
    assert.equal(store.ratePlayer(target.user, other1.user.id, 5, '王总太稳了', false).ok, true);
    const anonCommentRes = store.addComment(target.user, other1.user.id, '匿名夸一句', true);
    assert.equal(anonCommentRes.ok, true);
    // - target also replies on other1's existing comment
    const other1BootBefore = store.getBootstrap(other1.user);
    const firstCommentOnOther1 = other1BootBefore.commentsByPlayer[other1.user.id][0];
    assert.equal(
      store.addReply(target.user, firstCommentOnOther1.id, '附议一条').ok,
      true,
    );

    // Execute delete
    const delRes = store.adminDeleteUser(sa.user, target.user.id);
    assert.equal(delRes.ok, true);

    // Old token immediately invalid
    assert.equal(store.getUserByToken(target.token), null);

    const bootAfter = store.getBootstrap(other1.user);
    // User removed from roster
    assert.equal(bootAfter.players.some((p) => p.id === target.user.id), false);
    assert.equal(bootAfter.commentsByPlayer[target.user.id], undefined);

    // Solo room dissolved; multi-person room transferred to other1 & pending invite cleaned
    assert.equal(bootAfter.rooms.some((r) => r.id === soloRoomRes.room.id), false);
    const transferred = bootAfter.rooms.find((r) => r.id === multiRoomRes.room.id);
    assert.ok(transferred);
    assert.equal(transferred.creatorId, other1.user.id);
    assert.equal((transferred.invites ?? []).length, 0);

    // Comments on other1 preserved and anonymized
    const other1Comments = bootAfter.commentsByPlayer[other1.user.id] ?? [];
    const publicComment = other1Comments.find((c) => c.content === '王总太稳了');
    assert.ok(publicComment);
    assert.equal(publicComment.authorId, 'deleted');
    assert.equal(publicComment.authorNickname, DELETED_PLAYER_DISPLAY_NAME);

    const anonComment = other1Comments.find((c) => c.content === '匿名夸一句');
    assert.ok(anonComment);
    assert.equal(anonComment.authorNickname, ANONYMOUS_DISPLAY_NAME);

    const replyOnOther1 = other1Comments
      .flatMap((c) => c.replies)
      .find((r) => r.content === '附议一条');
    assert.ok(replyOnOther1);
    assert.equal(replyOnOther1.authorId, 'deleted');
    assert.equal(replyOnOther1.authorNickname, DELETED_PLAYER_DISPLAY_NAME);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('getPublicPlayerActivity strictly hides sensitive user fields, anonymous authored comments/replies, and hidden super_admin', () => {
  const dir = createTempDir();
  try {
    const store = new ParkHupuStore({
      dataDir: dir,
      enableBackgroundTimer: false,
    });

    const sa = store.login('yadmin', 'yqhp');
    const yy01 = store.login('YY01', '123456'); // 假多夫
    const yy08 = store.login('YY08', '123456'); // 科比
    assert.equal(sa.ok && yy01.ok && yy08.ok, true);
    if (!sa.ok || !yy01.ok || !yy08.ok) return;

    // Hidden super_admin and unknown IDs must return 404 on public endpoint
    const hiddenRes = store.getPublicPlayerActivity(sa.user.id);
    assert.equal(hiddenRes.ok, false);
    if (!hiddenRes.ok) assert.equal(hiddenRes.status, 404);

    const missingRes = store.getPublicPlayerActivity('player_does_not_exist');
    assert.equal(missingRes.ok, false);
    if (!missingRes.ok) assert.equal(missingRes.status, 404);

    // YY01 posts both a public comment and an anonymous comment on YY08's page
    const pubCommentRes = store.addComment(yy01.user, yy08.user.id, '公开称赞曼巴精神', false);
    const anonCommentRes = store.addComment(yy01.user, yy08.user.id, '匿名吐槽别暴露我', true);
    assert.equal(pubCommentRes.ok && anonCommentRes.ok, true);
    if (!pubCommentRes.ok || !anonCommentRes.ok) return;

    // YY01 also posts an anonymous reply and a public reply on YY08's comment
    const pubReplyRes = store.addReply(
      yy01.user,
      pubCommentRes.comment.id,
      '公开补充一句',
      undefined,
      undefined,
      false,
    );
    const anonReplyRes = store.addReply(
      yy01.user,
      pubCommentRes.comment.id,
      '匿名回复别暴露',
      undefined,
      undefined,
      true,
    );
    assert.equal(pubReplyRes.ok && anonReplyRes.ok, true);

    // YY08 posts an anonymous comment on YY01's page -> should show in YY01's receivedComments masked as 匿名球友
    assert.equal(store.addComment(yy08.user, yy01.user.id, '来自他人的匿名热评', true).ok, true);

    // Public activity for YY01
    const pubAct = store.getPublicPlayerActivity(yy01.user.id);
    assert.equal(pubAct.ok, true);
    if (!pubAct.ok) return;

    // Sensitive fields MUST NOT exist on activity.user
    const userObj = pubAct.activity.user as unknown as Record<string, unknown>;
    assert.equal(userObj.id, yy01.user.id);
    assert.equal(userObj.nickname, yy01.user.nickname);
    assert.equal('account' in userObj, false);
    assert.equal('role' in userObj, false);
    assert.equal('isDefaultPassword' in userObj, false);
    assert.equal('isOnline' in userObj, false);
    assert.equal('passwordHash' in userObj, false);
    assert.equal('passwordSalt' in userObj, false);
    assert.equal('hiddenAnonymousCount' in (pubAct.activity as unknown as Record<string, unknown>), false);

    // Public authored comments & replies are visible; anonymous authored comments & replies are strictly omitted
    assert.equal(
      pubAct.activity.authoredComments.some((c) => c.content === '公开称赞曼巴精神'),
      true,
    );
    assert.equal(
      pubAct.activity.authoredComments.some((c) => c.content === '公开补充一句' && c.kind === 'reply'),
      true,
    );
    assert.equal(
      pubAct.activity.authoredComments.some((c) => c.content === '匿名吐槽别暴露我'),
      false,
    );
    assert.equal(
      pubAct.activity.authoredComments.some((c) => c.content === '匿名回复别暴露'),
      false,
    );
    assert.equal(
      pubAct.activity.authoredComments.some((c) => c.anonymous),
      false,
    );

    // Received anonymous comments remain masked as 匿名球友
    const recvAnon = pubAct.activity.receivedComments.find((c) => c.content === '来自他人的匿名热评');
    assert.ok(recvAnon);
    assert.equal(recvAnon.authorNickname, ANONYMOUS_DISPLAY_NAME);
    assert.equal(recvAnon.anonymous, true);

    // Ratings and rooms remain visible
    assert.ok(pubAct.activity.givenRatings.length >= 1);
    assert.ok(pubAct.activity.receivedRatings.length >= 1);
    assert.ok(pubAct.activity.joinedRooms.some((r) => r.roomId === 'seed_room_5v5'));

    // Contrast: admin endpoint still sees YY01's anonymous comment and account
    const adminAct = store.getUserActivityForAdmin(sa.user, yy01.user.id);
    assert.equal(adminAct.ok, true);
    if (!adminAct.ok) return;
    assert.equal(adminAct.activity.user.account, 'YY01');
    assert.equal(
      adminAct.activity.authoredComments.some((c) => c.content === '匿名吐槽别暴露我' && c.anonymous),
      true,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

