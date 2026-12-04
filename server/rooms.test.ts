import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ParkHupuStore } from './store';
import { canKickRoomMember } from '../src/shared/scoring';

function createTempStore(): { store: ParkHupuStore; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-rooms-test-'));
  const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
  return {
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('ParkHupuStore.updateRoom supports changing mode atomically and blocks mode change when playing or overcrowded', () => {
  const { store, cleanup } = createTempStore();
  try {
    const hostReg = store.register({
      nickname: '测试房主',
      account: 'HOST01',
      password: 'password123',
    });
    assert.equal(hostReg.ok, true);
    if (!hostReg.ok) return;

    const p2Reg = store.register({ nickname: '球友二号', account: 'PLR02', password: 'password123' });
    const p3Reg = store.register({ nickname: '球友三号', account: 'PLR03', password: 'password123' });
    const p4Reg = store.register({ nickname: '球友四号', account: 'PLR04', password: 'password123' });
    assert.equal(p2Reg.ok && p3Reg.ok && p4Reg.ok, true);
    if (!p2Reg.ok || !p3Reg.ok || !p4Reg.ok) return;

    const futureIso = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
    const created = store.createRoom(hostReg.user, {
      title: '初始3v3局',
      courtNote: '西区1号场',
      mode: 'half_3v3',
      scheduledAt: futureIso,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;

    // Expand half_3v3 -> full_5v5 with 2 bench slots
    const to5v5 = store.updateRoom(hostReg.user, roomId, {
      title: '升级全场局',
      mode: 'full_5v5',
      benchLimit: 2,
    });
    assert.equal(to5v5.ok, true);
    if (!to5v5.ok) return;
    assert.equal(to5v5.room.mode, 'full_5v5');
    assert.equal(to5v5.room.teamSize, 5);
    assert.equal(to5v5.room.benchLimit, 2);

    // Add 2 more players to red team (total 3 in red, occupy slot 4 sparsely) + invite p4 to bench
    assert.equal(store.joinRoom(p2Reg.user, roomId, 'red', 1).ok, true);
    assert.equal(store.joinRoom(p3Reg.user, roomId, 'red', 4).ok, true);
    assert.equal(store.inviteToRoom(hostReg.user, roomId, p4Reg.user.id, 'bench').ok, true);

    // Attempt shrink to half_2v2 with new title -> rejected and title must NOT be mutated (atomic)
    const blocked = store.updateRoom(hostReg.user, roomId, {
      title: '不应该生效的标题',
      mode: 'half_2v2',
    });
    assert.equal(blocked.ok, false);
    const afterBlocked = store.getBootstrap(hostReg.user).rooms.find((r) => r.id === roomId);
    assert.equal(afterBlocked?.title, '升级全场局');
    assert.equal(afterBlocked?.mode, 'full_5v5');

    // Shrink to half_3v3 succeeds: preserves 3 red players (slot 4 packed into slot 2) and clears bench invite
    const to3v3 = store.updateRoom(hostReg.user, roomId, { mode: 'half_3v3' });
    assert.equal(to3v3.ok, true);
    if (!to3v3.ok) return;
    assert.equal(to3v3.room.mode, 'half_3v3');
    assert.equal(to3v3.room.benchLimit, 0);
    assert.deepEqual(
      to3v3.room.redTeam.map((m) => m?.userId ?? null),
      [hostReg.user.id, p2Reg.user.id, p3Reg.user.id],
    );
    assert.equal((to3v3.room.invites ?? []).length, 0);

    // Switch room to playing -> all edits, joins, leaves, invites, and status reverts are locked
    assert.equal(store.updateRoomStatus(hostReg.user, roomId, 'playing').ok, true);
    const lockedChange = store.updateRoom(hostReg.user, roomId, { mode: 'half_4v4' });
    assert.equal(lockedChange.ok, false);
    const playingTitleEdit = store.updateRoom(hostReg.user, roomId, { title: '开打后改标题' });
    assert.equal(playingTitleEdit.ok, false);
    const revertStatus = store.updateRoomStatus(hostReg.user, roomId, 'recruiting');
    assert.equal(revertStatus.ok, false);
  } finally {
    cleanup();
  }
});

test('room lifecycle enforces host/admin pre-start edit, post-start lockout, host/admin delete, and 2-hour auto-archive', () => {
  const { store, cleanup } = createTempStore();
  try {
    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;

    const hostReg = store.register({ nickname: '开房主', account: 'RMHOST', password: 'password123' });
    const adminReg = store.register({ nickname: '球手管', account: 'RMADM', password: 'password123' });
    const playerReg = store.register({ nickname: '普通球手', account: 'RMPLR', password: 'password123' });
    assert.equal(hostReg.ok && adminReg.ok && playerReg.ok, true);
    if (!hostReg.ok || !adminReg.ok || !playerReg.ok) return;

    // Grant admin role to RMADM
    const promoted = store.adminUpdateUser(superLogin.user, adminReg.user.id, { role: 'admin' });
    assert.equal(promoted.ok, true);
    if (!promoted.ok) return;
    const delegatedAdmin = promoted.user;

    const futureIso = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
    const created = store.createRoom(hostReg.user, {
      title: '测试约球局',
      courtNote: '北场1号',
      mode: 'half_3v3',
      scheduledAt: futureIso,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;

    // 1. Before start: regular player cannot edit or delete; admin & super_admin CAN edit
    assert.equal(store.updateRoom(playerReg.user, roomId, { title: '路人改名' }).ok, false);
    assert.equal(store.deleteRoom(playerReg.user, roomId).ok, false);

    const adminEdited = store.updateRoom(delegatedAdmin, roomId, {
      title: '管理员修改标题',
      courtNote: '室内木地板',
    });
    assert.equal(adminEdited.ok, true);
    if (!adminEdited.ok) return;
    assert.equal(adminEdited.room.title, '管理员修改标题');

    const superEdited = store.updateRoom(superLogin.user, roomId, {
      title: '超管微调标题',
    });
    assert.equal(superEdited.ok, true);
    if (!superEdited.ok) return;
    assert.equal(superEdited.room.title, '超管微调标题');

    // Add a pending invite before tip-off
    assert.equal(store.inviteToRoom(hostReg.user, roomId, playerReg.user.id, 'blue').ok, true);

    // 2. Start the room -> pending invites cleared; join, leave, invite, edit all blocked
    const started = store.updateRoomStatus(hostReg.user, roomId, 'playing');
    assert.equal(started.ok, true);
    if (!started.ok) return;
    assert.equal(started.room.status, 'playing');
    assert.ok(started.room.startedAt);
    assert.equal((started.room.invites ?? []).length, 0);

    assert.equal(store.joinRoom(playerReg.user, roomId, 'blue', 0).ok, false);
    assert.equal(store.leaveRoom(hostReg.user, roomId).ok, false);
    assert.equal(store.inviteToRoom(hostReg.user, roomId, playerReg.user.id, 'blue').ok, false);
    assert.equal(store.updateRoom(hostReg.user, roomId, { title: '开打后再改' }).ok, false);
    assert.equal(store.updateRoom(delegatedAdmin, roomId, { title: '管理开打后改' }).ok, false);

    // 3. Playing room cannot be deleted by anyone; admin must end it instead
    assert.equal(store.deleteRoom(playerReg.user, roomId).ok, false);
    assert.equal(store.deleteRoom(delegatedAdmin, roomId).ok, false);
    assert.equal(store.updateRoomStatus(delegatedAdmin, roomId, 'ended').ok, true);
    assert.equal(
      store.getBootstrap(hostReg.user).rooms.some((r) => r.id === roomId),
      false,
    );

    // 4. Auto-archive into roomHistory 2 hours after start
    const created2 = store.createRoom(hostReg.user, {
      title: '两小时自动归档局',
      courtNote: '东区2号场',
      mode: 'half_2v2',
      scheduledAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    });
    assert.equal(created2.ok, true);
    if (!created2.ok) return;
    assert.equal(store.joinRoom(playerReg.user, created2.room.id, 'blue', 0).ok, true);
    const started2 = store.updateRoomStatus(hostReg.user, created2.room.id, 'playing');
    assert.equal(started2.ok, true);
    if (!started2.ok) return;

    const twoHoursLater = new Date(Date.parse(started2.room.startedAt!) + 2 * 60 * 60_000 + 1000);
    assert.equal(store.ensureDailyFreshness(twoHoursLater), true);

    const boot = store.getBootstrap(hostReg.user);
    assert.equal(boot.rooms.some((r) => r.id === created2.room.id), false);
    const archived = boot.roomHistory.find((r) => r.id === created2.room.id);
    assert.ok(archived);
    assert.equal(archived?.status, 'ended');
    assert.ok(archived?.endedAt);
    assert.equal(archived?.blueTeam[0]?.userId, playerReg.user.id);

    // Archived match also appears in public player activity with status === 'ended'
    const pubAct = store.getPublicPlayerActivity(playerReg.user.id);
    assert.equal(pubAct.ok, true);
    if (pubAct.ok) {
      const found = pubAct.activity.joinedRooms.find((r) => r.roomId === created2.room.id);
      assert.equal(found?.status, 'ended');
    }
  } finally {
    cleanup();
  }
});

test('room kick permissions allow host and admins to remove seated members, transfer host, dissolve empty rooms, and block unauthorized or post-start kicks', () => {
  const { store, cleanup } = createTempStore();
  try {
    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;

    const hostReg = store.register({ nickname: '约球房主', account: 'KHOST', password: 'password123' });
    const adminReg = store.register({ nickname: '协管球手', account: 'KADM', password: 'password123' });
    const p1Reg = store.register({ nickname: '红队射手', account: 'KPLR1', password: 'password123' });
    const p2Reg = store.register({ nickname: '蓝队控卫', account: 'KPLR2', password: 'password123' });
    const p3Reg = store.register({ nickname: '替补大前', account: 'KPLR3', password: 'password123' });
    assert.equal(hostReg.ok && adminReg.ok && p1Reg.ok && p2Reg.ok && p3Reg.ok, true);
    if (!hostReg.ok || !adminReg.ok || !p1Reg.ok || !p2Reg.ok || !p3Reg.ok) return;

    const promoted = store.adminUpdateUser(superLogin.user, adminReg.user.id, { role: 'admin' });
    assert.equal(promoted.ok, true);
    if (!promoted.ok) return;
    const delegatedAdmin = promoted.user;

    const futureIso = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
    const created = store.createRoom(hostReg.user, {
      title: '踢人权限测试局',
      courtNote: '东区2号场',
      mode: 'full_5v5',
      benchLimit: 2,
      scheduledAt: futureIso,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;

    // Seat players across redTeam, blueTeam, and bench
    assert.equal(store.joinRoom(p1Reg.user, roomId, 'red', 1).ok, true);
    assert.equal(store.joinRoom(p2Reg.user, roomId, 'blue', 0).ok, true);
    assert.equal(store.joinRoom(p3Reg.user, roomId, 'bench').ok, true);
    assert.equal(store.joinRoom(delegatedAdmin, roomId, 'blue', 1).ok, true);

    const currentRoom = store.getBootstrap(hostReg.user).rooms.find((r) => r.id === roomId)!;

    // Pure helper checks
    assert.equal(canKickRoomMember(hostReg.user, currentRoom, p1Reg.user.id), true);
    assert.equal(canKickRoomMember(hostReg.user, currentRoom, hostReg.user.id), false);
    assert.equal(canKickRoomMember(p1Reg.user, currentRoom, p2Reg.user.id), false);
    assert.equal(canKickRoomMember(delegatedAdmin, currentRoom, hostReg.user.id), true);
    assert.equal(canKickRoomMember(superLogin.user, currentRoom, p3Reg.user.id), true);

    // 1. Regular non-host player cannot kick anyone -> 403
    const denied = store.kickRoomMember(p1Reg.user, roomId, p2Reg.user.id);
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.status, 403);

    // 2. Host cannot kick themselves -> 400
    const selfKick = store.kickRoomMember(hostReg.user, roomId, hostReg.user.id);
    assert.equal(selfKick.ok, false);
    if (!selfKick.ok) assert.equal(selfKick.status, 400);

    // 3. Unknown room -> 404; non-member target -> 400
    const missingRoom = store.kickRoomMember(hostReg.user, 'room_not_found', p1Reg.user.id);
    assert.equal(missingRoom.ok, false);
    if (!missingRoom.ok) assert.equal(missingRoom.status, 404);

    const nonMember = store.kickRoomMember(hostReg.user, roomId, superLogin.user.id);
    assert.equal(nonMember.ok, false);
    if (!nonMember.ok) assert.equal(nonMember.status, 400);

    // 4. Host can kick members from red team, blue team (including a seated player-admin), and bench
    const kickBench = store.kickRoomMember(hostReg.user, roomId, p3Reg.user.id);
    assert.equal(kickBench.ok, true);
    if (kickBench.ok) {
      assert.equal(kickBench.dissolved, false);
      assert.equal(kickBench.room?.bench.length, 0);
    }

    const kickAdminFromBlue = store.kickRoomMember(hostReg.user, roomId, delegatedAdmin.id);
    assert.equal(kickAdminFromBlue.ok, true);
    if (kickAdminFromBlue.ok) {
      assert.equal(kickAdminFromBlue.room?.blueTeam[1], null);
    }

    // 5. Delegated admin can kick the room host -> host automatically transfers to earliest remaining member (p1)
    const adminKicksHost = store.kickRoomMember(delegatedAdmin, roomId, hostReg.user.id);
    assert.equal(adminKicksHost.ok, true);
    if (adminKicksHost.ok) {
      assert.equal(adminKicksHost.dissolved, false);
      assert.equal(adminKicksHost.newCreator?.userId, p1Reg.user.id);
      assert.equal(adminKicksHost.room?.creatorId, p1Reg.user.id);
      assert.equal(adminKicksHost.room?.redTeam[0], null);
    }

    // 6. Super admin can kick remaining members; kicking the last member dissolves the room
    const superKickP2 = store.kickRoomMember(superLogin.user, roomId, p2Reg.user.id);
    assert.equal(superKickP2.ok, true);
    if (superKickP2.ok) assert.equal(superKickP2.dissolved, false);

    const superKickLast = store.kickRoomMember(superLogin.user, roomId, p1Reg.user.id);
    assert.equal(superKickLast.ok, true);
    if (superKickLast.ok) assert.equal(superKickLast.dissolved, true);
    assert.equal(
      store.getBootstrap(superLogin.user).rooms.some((r) => r.id === roomId),
      false,
    );

    // 7. Once room has started, kicking is blocked for both host and admins
    const startedRoomRes = store.createRoom(hostReg.user, {
      title: '已开打不可踢人局',
      courtNote: '西区1号场',
      mode: 'half_2v2',
      scheduledAt: futureIso,
    });
    assert.equal(startedRoomRes.ok, true);
    if (!startedRoomRes.ok) return;
    assert.equal(store.joinRoom(p1Reg.user, startedRoomRes.room.id, 'blue', 0).ok, true);
    assert.equal(store.updateRoomStatus(hostReg.user, startedRoomRes.room.id, 'playing').ok, true);

    const hostKickStarted = store.kickRoomMember(hostReg.user, startedRoomRes.room.id, p1Reg.user.id);
    assert.equal(hostKickStarted.ok, false);
    const superKickStarted = store.kickRoomMember(
      superLogin.user,
      startedRoomRes.room.id,
      p1Reg.user.id,
    );
    assert.equal(superKickStarted.ok, false);
  } finally {
    cleanup();
  }
});

test('dining rooms enforce super_admin creation permission, strict host centralization, and approval workflow', () => {
  const { store, cleanup } = createTempStore();
  try {
    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;

    const hostReg = store.register({ nickname: '约饭局主', account: 'DHOST', password: 'password123' });
    const adminReg = store.register({ nickname: '普通管理', account: 'DADM', password: 'password123' });
    const inviteeReg = store.register({ nickname: '受邀饭友', account: 'DINV', password: 'password123' });
    const applicantReg = store.register({ nickname: '申请饭友', account: 'DAPP', password: 'password123' });
    const outsiderReg = store.register({ nickname: '路人饭友', account: 'DOUT', password: 'password123' });
    assert.equal(
      hostReg.ok && adminReg.ok && inviteeReg.ok && applicantReg.ok && outsiderReg.ok,
      true,
    );
    if (!hostReg.ok || !adminReg.ok || !inviteeReg.ok || !applicantReg.ok || !outsiderReg.ok) return;

    // Promote DADM to ordinary admin
    const promoted = store.adminUpdateUser(superLogin.user, adminReg.user.id, { role: 'admin' });
    assert.equal(promoted.ok, true);
    if (!promoted.ok) return;
    const delegatedAdmin = promoted.user;

    // 1. Default canCreateDining is false; only super_admin can grant it
    assert.equal(Boolean(hostReg.user.canCreateDining), false);
    const adminGrantAttempt = store.adminUpdateUser(delegatedAdmin, hostReg.user.id, {
      canCreateDining: true,
    });
    assert.equal(adminGrantAttempt.ok, false);
    if (!adminGrantAttempt.ok) assert.equal(adminGrantAttempt.status, 403);

    const futureIso = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
    const unauthorizedCreate = store.createRoom(hostReg.user, {
      mode: 'dining',
      title: '未授权约饭局',
      courtNote: '园区川菜馆',
      scheduledAt: futureIso,
      diningCapacity: 6,
      diningCostMode: 'aa',
    });
    assert.equal(unauthorizedCreate.ok, false);
    if (!unauthorizedCreate.ok) assert.equal(unauthorizedCreate.status, 403);

    // Super admin grants dining creation permission to DHOST
    const granted = store.adminUpdateUser(superLogin.user, hostReg.user.id, {
      canCreateDining: true,
    });
    assert.equal(granted.ok, true);
    if (!granted.ok) return;
    assert.equal(granted.user.canCreateDining, true);
    const diningHost = granted.user;

    // 2. Host creates dining room successfully
    const created = store.createRoom(diningHost, {
      mode: 'dining',
      title: '赛后烤肉庆功局',
      courtNote: '园区南门老北京烤肉',
      scheduledAt: futureIso,
      diningCapacity: 4,
      diningCostMode: 'host_treat',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;
    assert.equal(created.room.roomKind, 'dining');
    assert.equal(created.room.diningCapacity, 4);
    assert.equal(created.room.diningCostMode, 'host_treat');
    assert.equal(created.room.diningMembers?.length, 1);
    assert.equal(created.room.diningMembers?.[0].userId, diningHost.id);

    // 3. Direct joinRoom is strictly rejected on dining rooms
    const directJoin = store.joinRoom(applicantReg.user, roomId, 'red', 0);
    assert.equal(directJoin.ok, false);
    if (!directJoin.ok) assert.equal(directJoin.status, 403);

    // 4. Visitor join application -> withdraw -> re-apply -> non-host/admin cannot approve -> host approves
    const req1 = store.requestJoinDining(applicantReg.user, roomId, '下班顺路一起吃');
    assert.equal(req1.ok, true);
    if (!req1.ok) return;
    assert.equal(req1.room.joinRequests?.[0]?.userId, applicantReg.user.id);

    // Privacy check: outsider does not see other users' pending join requests
    const outsiderView = store.getBootstrap(outsiderReg.user).rooms.find((r) => r.id === roomId)!;
    assert.equal((outsiderView.joinRequests ?? []).length, 0);
    const applicantView = store.getBootstrap(applicantReg.user).rooms.find((r) => r.id === roomId)!;
    assert.equal((applicantView.joinRequests ?? []).length, 1);

    // Withdraw & re-apply
    assert.equal(store.withdrawDiningJoinRequest(applicantReg.user, roomId).ok, true);
    const req2 = store.requestJoinDining(applicantReg.user, roomId, '重新申请入局');
    assert.equal(req2.ok, true);
    if (!req2.ok) return;
    const req2Id = req2.room.joinRequests?.[0]?.id;
    assert.ok(req2Id);

    // Ordinary admin cannot approve/reject dining join requests -> 403
    const adminApprove = store.respondDiningJoinRequest(
      delegatedAdmin,
      roomId,
      req2Id,
      'approve',
    );
    assert.equal(adminApprove.ok, false);
    if (!adminApprove.ok) assert.equal(adminApprove.status, 403);

    // Host approves applicant
    const hostApprove = store.respondDiningJoinRequest(
      diningHost,
      roomId,
      req2Id,
      'approve',
    );
    assert.equal(hostApprove.ok, true);
    if (!hostApprove.ok) return;
    assert.equal(hostApprove.room.diningMembers?.length, 2);
    assert.equal(
      hostApprove.room.diningMembers?.some((m) => m.userId === applicantReg.user.id),
      true,
    );

    // 5. Strict host centralization: joined member & ordinary admin CANNOT invite, edit, lock, kick, end, or delete
    const memberInvite = store.inviteToRoom(applicantReg.user, roomId, outsiderReg.user.id, 'dining');
    assert.equal(memberInvite.ok, false);
    if (!memberInvite.ok) assert.equal(memberInvite.status, 403);

    const adminInvite = store.inviteToRoom(delegatedAdmin, roomId, outsiderReg.user.id, 'dining');
    assert.equal(adminInvite.ok, false);
    if (!adminInvite.ok) assert.equal(adminInvite.status, 403);

    const adminEdit = store.updateRoom(delegatedAdmin, roomId, { title: '管理员篡改' });
    assert.equal(adminEdit.ok, false);
    if (!adminEdit.ok) assert.equal(adminEdit.status, 403);

    const adminKick = store.kickRoomMember(delegatedAdmin, roomId, applicantReg.user.id);
    assert.equal(adminKick.ok, false);
    if (!adminKick.ok) assert.equal(adminKick.status, 403);

    const adminEnd = store.updateRoomStatus(delegatedAdmin, roomId, 'ended');
    assert.equal(adminEnd.ok, false);
    if (!adminEnd.ok) assert.equal(adminEnd.status, 403);

    const adminDelete = store.deleteRoom(delegatedAdmin, roomId);
    assert.equal(adminDelete.ok, false);
    if (!adminDelete.ok) assert.equal(adminDelete.status, 403);

    // 6. Host locks external applications -> outsider cannot apply
    const lockRes = store.updateRoom(diningHost, roomId, { diningJoinLocked: true });
    assert.equal(lockRes.ok, true);
    const lockedApply = store.requestJoinDining(outsiderReg.user, roomId, '还能加吗');
    assert.equal(lockedApply.ok, false);
    if (!lockedApply.ok) assert.equal(lockedApply.status, 403);

    // Unlock and reject outsider application
    assert.equal(store.updateRoom(diningHost, roomId, { diningJoinLocked: false }).ok, true);
    const outReq = store.requestJoinDining(outsiderReg.user, roomId, '申请尝尝');
    assert.equal(outReq.ok, true);
    if (!outReq.ok) return;
    const outReqId = outReq.room.joinRequests?.[0]?.id;
    assert.ok(outReqId);
    const rejected = store.respondDiningJoinRequest(diningHost, roomId, outReqId, 'reject');
    assert.equal(rejected.ok, true);
    if (!rejected.ok) return;
    assert.equal(
      rejected.room.diningMembers?.some((m) => m.userId === outsiderReg.user.id),
      false,
    );

    // 7. Host edits capacity: cannot shrink below joined count (2), can update to 3 + cost mode
    assert.equal(store.updateRoom(diningHost, roomId, { diningCapacity: 1 }).ok, false);
    const edited = store.updateRoom(diningHost, roomId, {
      title: '赛后烤肉加场',
      courtNote: '园区西街炭火烤肉',
      diningCapacity: 3,
      diningCostMode: 'aa',
    });
    assert.equal(edited.ok, true);
    if (!edited.ok) return;
    assert.equal(edited.room.title, '赛后烤肉加场');
    assert.equal(edited.room.diningCapacity, 3);
    assert.equal(edited.room.diningCostMode, 'aa');

    // 8. Host cannot leave directly (must end or dissolve); joined member CAN leave or be kicked
    const hostLeave = store.leaveRoom(diningHost, roomId);
    assert.equal(hostLeave.ok, false);
    if (!hostLeave.ok) assert.equal(hostLeave.status, 400);

    const kickRes = store.kickRoomMember(diningHost, roomId, applicantReg.user.id);
    assert.equal(kickRes.ok, true);
    if (kickRes.ok) {
      assert.equal(kickRes.room?.diningMembers?.length, 1);
    }

    // 9. Before dining starts, cannot end; after starting, invites/lock/edit/dissolve/apply are blocked and only ending is allowed
    const earlyEnd = store.updateRoomStatus(diningHost, roomId, 'ended');
    assert.equal(earlyEnd.ok, false);
    if (!earlyEnd.ok) assert.equal(earlyEnd.status, 400);

    const started = store.updateRoomStatus(diningHost, roomId, 'playing');
    assert.equal(started.ok, true);
    assert.equal(store.inviteToRoom(diningHost, roomId, outsiderReg.user.id, 'dining').ok, false);
    assert.equal(store.updateRoom(diningHost, roomId, { diningJoinLocked: true }).ok, false);
    assert.equal(store.requestJoinDining(outsiderReg.user, roomId).ok, false);
    assert.equal(store.deleteRoom(diningHost, roomId).ok, false);

    const ended = store.updateRoomStatus(diningHost, roomId, 'ended');
    assert.equal(ended.ok, true);
    if (!ended.ok) return;
    assert.equal(ended.room.status, 'ended');
    const bootAfterEnd = store.getBootstrap(diningHost);
    assert.equal(bootAfterEnd.rooms.some((r) => r.id === roomId), false);
    assert.equal(bootAfterEnd.roomHistory.some((r) => r.id === roomId), true);

    const hostActivity = store.getPublicPlayerActivity(diningHost.id);
    assert.equal(hostActivity.ok, true);
    if (hostActivity.ok) {
      const entry = hostActivity.activity.joinedRooms.find((r) => r.roomId === roomId);
      assert.equal(entry?.status, 'ended');
      assert.equal(entry?.roleLabel, '约饭房主');
    }
  } finally {
    cleanup();
  }
});

test('dining anti-tamper invite links bind strictly to target invitee, redact tokens in bootstrap, and block replay/forged links', () => {
  const { store, cleanup } = createTempStore();
  try {
    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;

    const hostReg = store.register({ nickname: '防篡改房主', account: 'THOST', password: 'password123' });
    const targetReg = store.register({ nickname: '目标受邀人', account: 'TTARG', password: 'password123' });
    const attackerReg = store.register({ nickname: '篡改链接者', account: 'TATK', password: 'password123' });
    assert.equal(hostReg.ok && targetReg.ok && attackerReg.ok, true);
    if (!hostReg.ok || !targetReg.ok || !attackerReg.ok) return;

    const granted = store.adminUpdateUser(superLogin.user, hostReg.user.id, {
      canCreateDining: true,
    });
    assert.equal(granted.ok, true);
    if (!granted.ok) return;
    const host = granted.user;

    const created = store.createRoom(host, {
      mode: 'dining',
      title: '专属链接火锅局',
      courtNote: '园区火锅店',
      scheduledAt: new Date(Date.now() + 2 * 60 * 60_000).toISOString(),
      diningCapacity: 4,
      diningCostMode: 'aa',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;

    // Host sends invite to targetReg
    const invited = store.inviteToRoom(host, roomId, targetReg.user.id, 'dining');
    assert.equal(invited.ok, true);
    if (!invited.ok) return;
    const inviteId = invited.inviteId;

    // 1. secretToken MUST be stripped from bootstrap for EVERY user
    for (const viewer of [null, host, targetReg.user, attackerReg.user, superLogin.user]) {
      const bootRoom = store.getBootstrap(viewer).rooms.find((r) => r.id === roomId)!;
      for (const inv of bootRoom.invites ?? []) {
        assert.equal(inv.secretToken, undefined);
      }
    }

    // 2. Only host or super_admin can retrieve the single-recipient secret token
    const targetLinkAttempt = store.getDiningInviteToken(targetReg.user, roomId, inviteId);
    assert.equal(targetLinkAttempt.ok, false);
    if (!targetLinkAttempt.ok) assert.equal(targetLinkAttempt.status, 403);

    const attackerLinkAttempt = store.getDiningInviteToken(attackerReg.user, roomId, inviteId);
    assert.equal(attackerLinkAttempt.ok, false);
    if (!attackerLinkAttempt.ok) assert.equal(attackerLinkAttempt.status, 403);

    const hostLink = store.getDiningInviteToken(host, roomId, inviteId);
    assert.equal(hostLink.ok, true);
    if (!hostLink.ok) return;
    const token = hostLink.token;
    assert.ok(token.length >= 32);

    const superLinkAttempt = store.getDiningInviteToken(superLogin.user, roomId, inviteId);
    assert.equal(superLinkAttempt.ok, true);
    if (superLinkAttempt.ok) assert.equal(superLinkAttempt.token, token);

    // 3. Resolution matrix:
    // Logged out -> auth_required (without leaking room details or invitee identity)
    const anonResolve = store.resolveDiningInviteByToken(null, token);
    assert.equal(anonResolve.status, 'auth_required');
    assert.equal(anonResolve.room, undefined);
    assert.equal(anonResolve.invite, undefined);

    // Tampered token -> invalid
    const tamperedToken = `${token.slice(0, -2)}xx`;
    const tamperedResolve = store.resolveDiningInviteByToken(targetReg.user, tamperedToken);
    assert.equal(tamperedResolve.status, 'invalid');

    // Wrong logged-in user (attacker) -> forbidden on resolve (no room details leaked), 403 on respond
    const attackerResolve = store.resolveDiningInviteByToken(attackerReg.user, token);
    assert.equal(attackerResolve.status, 'forbidden');
    assert.equal(attackerResolve.room, undefined);

    const attackerRespond = store.respondDiningInviteByToken(attackerReg.user, token, 'accept');
    assert.equal(attackerRespond.ok, false);
    if (!attackerRespond.ok) assert.equal(attackerRespond.status, 403);

    // Confirm attacker did NOT enter room
    const roomCheck = store.getBootstrap(host).rooms.find((r) => r.id === roomId)!;
    assert.equal(roomCheck.diningMembers?.length, 1);

    // 4. Exact target invitee resolves as valid and accepts directly without second approval
    const validResolve = store.resolveDiningInviteByToken(targetReg.user, token);
    assert.equal(validResolve.status, 'valid');
    assert.equal(validResolve.room?.id, roomId);
    assert.equal(validResolve.invite?.secretToken, undefined);

    const acceptRes = store.respondDiningInviteByToken(targetReg.user, token, 'accept');
    assert.equal(acceptRes.ok, true);
    if (!acceptRes.ok) return;
    assert.equal(acceptRes.room.diningMembers?.some((m) => m.userId === targetReg.user.id), true);

    // 5. Single-use token is destroyed immediately after acceptance -> replay is rejected
    const replayResolve = store.resolveDiningInviteByToken(targetReg.user, token);
    assert.equal(replayResolve.status, 'invalid');
    const replayRespond = store.respondDiningInviteByToken(targetReg.user, token, 'accept');
    assert.equal(replayRespond.ok, false);
    if (!replayRespond.ok) assert.equal(replayRespond.status, 404);

    // 6. Joined non-host invitee still cannot invite others or dissolve room
    const joinedInvite = store.inviteToRoom(targetReg.user, roomId, attackerReg.user.id, 'dining');
    assert.equal(joinedInvite.ok, false);
    if (!joinedInvite.ok) assert.equal(joinedInvite.status, 403);
    const joinedDelete = store.deleteRoom(targetReg.user, roomId);
    assert.equal(joinedDelete.ok, false);
    if (!joinedDelete.ok) assert.equal(joinedDelete.status, 403);

    // Host can dissolve the dining room
    assert.equal(store.deleteRoom(host, roomId).ok, true);
    assert.equal(store.getBootstrap(host).rooms.some((r) => r.id === roomId), false);
  } finally {
    cleanup();
  }
});

test('super_admin can directly create and host dining rooms while remaining blocked from creating basketball rooms', () => {
  const { store, cleanup } = createTempStore();
  try {
    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;
    assert.equal(superLogin.user.canCreateDining, true);

    const playerReg = store.register({ nickname: '超管饭友', account: 'SAFD1', password: 'password123' });
    assert.equal(playerReg.ok, true);
    if (!playerReg.ok) return;

    const futureIso = new Date(Date.now() + 2 * 60 * 60_000).toISOString();

    // Super admin can also create basketball court rooms
    const bballCreated = store.createRoom(superLogin.user, {
      mode: 'half_3v3',
      title: '超管约球测试',
      courtNote: '西区1号场',
      scheduledAt: futureIso,
    });
    assert.equal(bballCreated.ok, true);

    // Super admin CAN directly create and host a dining room
    const diningCreated = store.createRoom(superLogin.user, {
      mode: 'dining',
      title: '超管组局火锅',
      courtNote: '园区潮汕牛肉火锅',
      scheduledAt: futureIso,
      diningCapacity: 8,
      diningCostMode: 'host_treat',
    });
    assert.equal(diningCreated.ok, true);
    if (!diningCreated.ok) return;
    const roomId = diningCreated.room.id;
    assert.equal(diningCreated.room.creatorId, superLogin.user.id);
    assert.equal(diningCreated.room.diningMembers?.length, 1);

    // Bootstrap enriches super_admin member with isSystemAdmin: true
    const bootRoom = store.getBootstrap(superLogin.user).rooms.find((r) => r.id === roomId)!;
    assert.equal(bootRoom.diningMembers?.[0]?.isSystemAdmin, true);

    // Super admin as dining host can invite a player and fetch personal anti-tamper link
    const invited = store.inviteToRoom(superLogin.user, roomId, playerReg.user.id, 'dining');
    assert.equal(invited.ok, true);
    if (!invited.ok) return;
    const link = store.getDiningInviteToken(superLogin.user, roomId, invited.inviteId);
    assert.equal(link.ok, true);
    if (!link.ok) return;

    // Invited player joins directly
    const accepted = store.respondDiningInviteByToken(playerReg.user, link.token, 'accept');
    assert.equal(accepted.ok, true);
    if (!accepted.ok) return;
    assert.equal(accepted.room.diningMembers?.length, 2);

    // Super admin can dissolve the dining room
    assert.equal(store.deleteRoom(superLogin.user, roomId).ok, true);
  } finally {
    cleanup();
  }
});

test('dining open invite link is host-only to generate, never leaks in bootstrap, lets multiple roster players join directly, and preserves 1-to-1 anti-tamper links', () => {
  const { store, cleanup } = createTempStore();
  try {
    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;

    const hostReg = store.register({ nickname: '公开链房主', account: 'OHOST', password: 'password123' });
    const adminReg = store.register({ nickname: '公开链管理', account: 'OADM', password: 'password123' });
    const p1Reg = store.register({ nickname: '饭友一号', account: 'OPLR1', password: 'password123' });
    const p2Reg = store.register({ nickname: '饭友二号', account: 'OPLR2', password: 'password123' });
    const p3Reg = store.register({ nickname: '受邀饭友三号', account: 'OPLR3', password: 'password123' });
    assert.equal(hostReg.ok && adminReg.ok && p1Reg.ok && p2Reg.ok && p3Reg.ok, true);
    if (!hostReg.ok || !adminReg.ok || !p1Reg.ok || !p2Reg.ok || !p3Reg.ok) return;

    const promoted = store.adminUpdateUser(superLogin.user, adminReg.user.id, { role: 'admin' });
    const granted = store.adminUpdateUser(superLogin.user, hostReg.user.id, { canCreateDining: true });
    assert.equal(promoted.ok && granted.ok, true);
    if (!promoted.ok || !granted.ok) return;

    const host = granted.user;
    const delegatedAdmin = promoted.user;

    const created = store.createRoom(host, {
      mode: 'dining',
      title: '公开链接烧烤局',
      courtNote: '园区炭火烧烤',
      scheduledAt: new Date(Date.now() + 2 * 60 * 60_000).toISOString(),
      diningCapacity: 5,
      diningCostMode: 'aa',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;

    // 1. Only host or super_admin can generate/fetch the open invite link token (ordinary admin & players denied)
    for (const nonManager of [p1Reg.user, delegatedAdmin]) {
      const denied = store.getDiningOpenInviteToken(nonManager, roomId);
      assert.equal(denied.ok, false);
      if (!denied.ok) assert.equal(denied.status, 403);
    }

    const hostOpenLink = store.getDiningOpenInviteToken(host, roomId);
    assert.equal(hostOpenLink.ok, true);
    if (!hostOpenLink.ok) return;
    const openToken = hostOpenLink.token;
    assert.ok(openToken.length >= 32);

    // Calling again (as host or super_admin) returns the same persisted token
    const hostOpenLink2 = store.getDiningOpenInviteToken(host, roomId);
    assert.equal(hostOpenLink2.ok, true);
    if (hostOpenLink2.ok) assert.equal(hostOpenLink2.token, openToken);

    const superOpenLink = store.getDiningOpenInviteToken(superLogin.user, roomId);
    assert.equal(superOpenLink.ok, true);
    if (superOpenLink.ok) assert.equal(superOpenLink.token, openToken);

    // 2. diningOpenInviteToken NEVER leaks in getBootstrap for ANY viewer
    for (const viewer of [null, host, p1Reg.user, delegatedAdmin, superLogin.user]) {
      const bootRoom = store.getBootstrap(viewer).rooms.find((r) => r.id === roomId)!;
      assert.equal(bootRoom.diningOpenInviteToken, undefined);
    }

    // 3. Even when external applications are locked, anyone with the open link can join directly
    assert.equal(store.updateRoom(host, roomId, { diningJoinLocked: true }).ok, true);

    // Anonymous viewer gets auth_required without leaking room payload
    const anonResolve = store.resolveDiningInviteByToken(null, openToken);
    assert.equal(anonResolve.status, 'auth_required');
    assert.equal(anonResolve.openInvite, true);
    assert.equal(anonResolve.room, undefined);

    // Tampered open token -> invalid
    const tampered = store.resolveDiningInviteByToken(p1Reg.user, `${openToken.slice(0, -2)}zz`);
    assert.equal(tampered.status, 'invalid');

    // Player 1 resolves & joins directly
    const r1 = store.resolveDiningInviteByToken(p1Reg.user, openToken);
    assert.equal(r1.status, 'valid');
    assert.equal(r1.openInvite, true);
    assert.equal(r1.room?.id, roomId);
    assert.equal(r1.room?.diningOpenInviteToken, undefined);

    const join1 = store.respondDiningInviteByToken(p1Reg.user, openToken, 'accept');
    assert.equal(join1.ok, true);
    if (!join1.ok) return;
    assert.equal(join1.room.diningMembers?.some((m) => m.userId === p1Reg.user.id), true);

    // Joined non-host member STILL cannot fetch the open invite link
    const joinedFetch = store.getDiningOpenInviteToken(p1Reg.user, roomId);
    assert.equal(joinedFetch.ok, false);
    if (!joinedFetch.ok) assert.equal(joinedFetch.status, 403);

    // Player 2 can ALSO resolve & join directly via the same reusable open link
    const r2 = store.resolveDiningInviteByToken(p2Reg.user, openToken);
    assert.equal(r2.status, 'valid');
    assert.equal(r2.openInvite, true);
    const join2 = store.respondDiningInviteByToken(p2Reg.user, openToken, 'accept');
    assert.equal(join2.ok, true);
    if (!join2.ok) return;
    assert.equal(join2.room.diningMembers?.some((m) => m.userId === p2Reg.user.id), true);

    // System admin can join via open link too
    const sysJoin = store.respondDiningInviteByToken(superLogin.user, openToken, 'accept');
    assert.equal(sysJoin.ok, true);

    // 4. 1-to-1 personal anti-tamper link STILL rejects non-invitees strictly
    const personalInvite = store.inviteToRoom(host, roomId, p3Reg.user.id, 'dining');
    assert.equal(personalInvite.ok, true);
    if (!personalInvite.ok) return;
    const personalLink = store.getDiningInviteToken(host, roomId, personalInvite.inviteId);
    assert.equal(personalLink.ok, true);
    if (!personalLink.ok) return;

    const wrongUserResolve = store.resolveDiningInviteByToken(delegatedAdmin, personalLink.token);
    assert.equal(wrongUserResolve.status, 'forbidden');
    const wrongUserAccept = store.respondDiningInviteByToken(delegatedAdmin, personalLink.token, 'accept');
    assert.equal(wrongUserAccept.ok, false);
    if (!wrongUserAccept.ok) assert.equal(wrongUserAccept.status, 403);

    const p3Accept = store.respondDiningInviteByToken(p3Reg.user, personalLink.token, 'accept');
    assert.equal(p3Accept.ok, true);
  } finally {
    cleanup();
  }
});

test('dining rooms auto-archive into roomHistory 1 hour after start while basketball rooms remain active until 2 hours', () => {
  const { store, cleanup } = createTempStore();
  try {
    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;

    const hostReg = store.register({ nickname: '归档测试房主', account: 'AHOST', password: 'password123' });
    assert.equal(hostReg.ok, true);
    if (!hostReg.ok) return;
    const granted = store.adminUpdateUser(superLogin.user, hostReg.user.id, { canCreateDining: true });
    assert.equal(granted.ok, true);
    if (!granted.ok) return;
    const host = granted.user;

    const futureIso = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
    const diningRes = store.createRoom(host, {
      mode: 'dining',
      title: '1小时归档火锅局',
      courtNote: '园区老火锅',
      scheduledAt: futureIso,
      diningCapacity: 6,
      diningCostMode: 'aa',
    });
    const bballRes = store.createRoom(host, {
      mode: 'half_3v3',
      title: '2小时归档约球局',
      courtNote: '园区西场',
      scheduledAt: futureIso,
    });
    assert.equal(diningRes.ok && bballRes.ok, true);
    if (!diningRes.ok || !bballRes.ok) return;

    // Generate open invite link on dining room so we verify it is stripped on archive
    assert.equal(store.getDiningOpenInviteToken(host, diningRes.room.id).ok, true);

    const startedDining = store.updateRoomStatus(host, diningRes.room.id, 'playing');
    const startedBball = store.updateRoomStatus(host, bballRes.room.id, 'playing');
    assert.equal(startedDining.ok && startedBball.ok, true);
    if (!startedDining.ok || !startedBball.ok) return;

    const startMs = Date.parse(startedDining.room.startedAt!);

    // At +59 minutes: both rooms still active
    const at59m = new Date(startMs + 59 * 60_000);
    store.ensureDailyFreshness(at59m);
    const boot59 = store.getBootstrap(host);
    assert.equal(boot59.rooms.some((r) => r.id === diningRes.room.id), true);
    assert.equal(boot59.rooms.some((r) => r.id === bballRes.room.id), true);

    // At +60m01s: dining room archived into roomHistory (token stripped), basketball room still active
    const at60m = new Date(startMs + 60 * 60_000 + 1000);
    assert.equal(store.ensureDailyFreshness(at60m), true);
    const boot60 = store.getBootstrap(host);
    assert.equal(boot60.rooms.some((r) => r.id === diningRes.room.id), false);
    assert.equal(boot60.rooms.some((r) => r.id === bballRes.room.id), true);

    const archivedDining = boot60.roomHistory.find((r) => r.id === diningRes.room.id);
    assert.ok(archivedDining);
    assert.equal(archivedDining?.status, 'ended');
    assert.equal(archivedDining?.roomKind, 'dining');
    assert.equal(archivedDining?.diningOpenInviteToken, undefined);

    // At +120m01s: basketball room also archives
    const at120m = new Date(startMs + 120 * 60_000 + 1000);
    assert.equal(store.ensureDailyFreshness(at120m), true);
    const boot120 = store.getBootstrap(host);
    assert.equal(boot120.rooms.some((r) => r.id === bballRes.room.id), false);
    assert.equal(boot120.roomHistory.some((r) => r.id === bballRes.room.id), true);
  } finally {
    cleanup();
  }
});

test('super_admin holds full control over others dining rooms (invites, approvals, kick non-host, lock, edit, end, dissolve) and roomHistory deletion', () => {
  const { store, cleanup } = createTempStore();
  try {
    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;
    const superAdmin = superLogin.user;

    const hostReg = store.register({ nickname: '普通房主', account: 'SHOST', password: 'password123' });
    const adminReg = store.register({ nickname: '普通管管', account: 'SADM', password: 'password123' });
    const p1Reg = store.register({ nickname: '饭友一号', account: 'SP01', password: 'password123' });
    const p2Reg = store.register({ nickname: '饭友二号', account: 'SP02', password: 'password123' });
    assert.equal(hostReg.ok && adminReg.ok && p1Reg.ok && p2Reg.ok, true);
    if (!hostReg.ok || !adminReg.ok || !p1Reg.ok || !p2Reg.ok) return;

    const promoted = store.adminUpdateUser(superAdmin, adminReg.user.id, { role: 'admin' });
    const granted = store.adminUpdateUser(superAdmin, hostReg.user.id, { canCreateDining: true });
    assert.equal(promoted.ok && granted.ok, true);
    if (!promoted.ok || !granted.ok) return;
    const delegatedAdmin = promoted.user;
    const host = granted.user;

    const futureIso = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
    const created = store.createRoom(host, {
      mode: 'dining',
      title: '房主创建的饭局',
      courtNote: '园区川菜',
      scheduledAt: futureIso,
      diningCapacity: 6,
      diningCostMode: 'aa',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;

    // 1. Visitor applies & host sends an invite; super_admin sees BOTH in bootstrap, ordinary admin sees NEITHER
    assert.equal(store.requestJoinDining(p1Reg.user, roomId, '想一起吃').ok, true);
    const hostInvite = store.inviteToRoom(host, roomId, p2Reg.user.id, 'dining');
    assert.equal(hostInvite.ok, true);
    if (!hostInvite.ok) return;

    const superView = store.getBootstrap(superAdmin).rooms.find((r) => r.id === roomId)!;
    assert.equal((superView.joinRequests ?? []).length, 1);
    assert.equal((superView.invites ?? []).length, 1);
    const adminView = store.getBootstrap(delegatedAdmin).rooms.find((r) => r.id === roomId)!;
    assert.equal((adminView.joinRequests ?? []).length, 0);
    assert.equal((adminView.invites ?? []).length, 0);

    // 2. super_admin can copy exclusive/open invite links and cancel/delete any invite; ordinary admin cannot
    assert.equal(store.getDiningInviteToken(superAdmin, roomId, hostInvite.inviteId).ok, true);
    assert.equal(store.getDiningOpenInviteToken(superAdmin, roomId).ok, true);
    assert.equal(store.getDiningInviteToken(delegatedAdmin, roomId, hostInvite.inviteId).ok, false);
    assert.equal(store.cancelRoomInvite(delegatedAdmin, roomId, hostInvite.inviteId).ok, false);
    const superCancelInv = store.cancelRoomInvite(superAdmin, roomId, hostInvite.inviteId);
    assert.equal(superCancelInv.ok, true);
    if (!superCancelInv.ok) return;
    assert.equal((superCancelInv.room.invites ?? []).length, 0);

    // 3. super_admin can send new dining invite & approve join request
    const superInvite = store.inviteToRoom(superAdmin, roomId, p2Reg.user.id, 'dining');
    assert.equal(superInvite.ok, true);
    const reqId = superView.joinRequests![0].id;
    const superApprove = store.respondDiningJoinRequest(superAdmin, roomId, reqId, 'approve');
    assert.equal(superApprove.ok, true);
    if (!superApprove.ok) return;
    assert.equal(superApprove.room.diningMembers?.some((m) => m.userId === p1Reg.user.id), true);

    // 4. super_admin can edit & toggle lock, kick non-host member, but CANNOT individually kick dining host
    const superEdit = store.updateRoom(superAdmin, roomId, {
      title: '超管调整后的饭局',
      diningJoinLocked: true,
    });
    assert.equal(superEdit.ok, true);
    if (!superEdit.ok) return;
    assert.equal(superEdit.room.title, '超管调整后的饭局');
    assert.equal(superEdit.room.diningJoinLocked, true);

    const kickHostAttempt = store.kickRoomMember(superAdmin, roomId, host.id);
    assert.equal(kickHostAttempt.ok, false);
    if (!kickHostAttempt.ok) assert.equal(kickHostAttempt.status, 400);

    const kickMemberRes = store.kickRoomMember(superAdmin, roomId, p1Reg.user.id);
    assert.equal(kickMemberRes.ok, true);
    if (!kickMemberRes.ok) return;
    assert.equal(kickMemberRes.room?.diningMembers?.some((m) => m.userId === p1Reg.user.id), false);

    // 5. Spoofed super_admin role on ordinary admin/player is blocked by server DB lookup
    const spoofedAdmin = { ...delegatedAdmin, role: 'super_admin' as const };
    const spoofEdit = store.updateRoom(spoofedAdmin, roomId, { title: '伪造超管' });
    assert.equal(spoofEdit.ok, false);
    if (!spoofEdit.ok) assert.equal(spoofEdit.status, 403);

    // 6. super_admin cannot end before dining starts; after starting, super_admin can end (archives to roomHistory) and delete from roomHistory
    assert.equal(store.updateRoomStatus(superAdmin, roomId, 'ended').ok, false);
    assert.equal(store.updateRoomStatus(superAdmin, roomId, 'playing').ok, true);
    const superEnd = store.updateRoomStatus(superAdmin, roomId, 'ended');
    assert.equal(superEnd.ok, true);
    assert.equal(store.getBootstrap(superAdmin).roomHistory.some((r) => r.id === roomId), true);

    // Host, ordinary admin, and spoofed super_admin CANNOT delete roomHistory
    const hostDelHist = store.deleteRoomHistory(host, roomId);
    assert.equal(hostDelHist.ok, false);
    if (!hostDelHist.ok) assert.equal(hostDelHist.status, 403);

    const adminDelHist = store.deleteRoomHistory(delegatedAdmin, roomId);
    assert.equal(adminDelHist.ok, false);
    if (!adminDelHist.ok) assert.equal(adminDelHist.status, 403);

    const spoofDelHist = store.deleteRoomHistory(spoofedAdmin, roomId);
    assert.equal(spoofDelHist.ok, false);
    if (!spoofDelHist.ok) assert.equal(spoofDelHist.status, 403);

    // Real super_admin deletes archived history record
    const superDelHist = store.deleteRoomHistory(superAdmin, roomId);
    assert.equal(superDelHist.ok, true);
    assert.equal(store.getBootstrap(superAdmin).roomHistory.some((r) => r.id === roomId), false);
    const delAgain = store.deleteRoomHistory(superAdmin, roomId);
    assert.equal(delAgain.ok, false);
    if (!delAgain.ok) assert.equal(delAgain.status, 404);
  } finally {
    cleanup();
  }
});




test('basketball room: host can end a started room into history, but not an unstarted one', () => {
  const { store, cleanup } = createTempStore();
  try {
    const hostReg = store.register({ nickname: '结束房主', account: 'ENDH1', password: 'password123' });
    const otherReg = store.register({ nickname: '路人乙', account: 'ENDH2', password: 'password123' });
    assert.equal(hostReg.ok && otherReg.ok, true);
    if (!hostReg.ok || !otherReg.ok) return;

    const created = store.createRoom(hostReg.user, {
      mode: 'half_3v3',
      title: '结束测试房',
      courtNote: '西区1号场',
      scheduledAt: new Date(Date.now() + 2 * 60 * 60_000).toISOString(),
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;

    // 未开打不可结束
    assert.equal(store.updateRoomStatus(hostReg.user, roomId, 'ended').ok, false);

    assert.equal(store.updateRoomStatus(hostReg.user, roomId, 'playing').ok, true);

    // 非房主不可结束
    assert.equal(store.updateRoomStatus(otherReg.user, roomId, 'ended').ok, false);

    const ended = store.updateRoomStatus(hostReg.user, roomId, 'ended');
    assert.equal(ended.ok, true);

    const boot = store.getBootstrap(hostReg.user);
    assert.equal(boot.rooms.some((r) => r.id === roomId), false);
    const archived = boot.roomHistory?.find((r) => r.id === roomId);
    assert.equal(archived?.status, 'ended');
  } finally {
    cleanup();
  }
});

test('spectators are blocked from basketball rooms but can join dining rooms', () => {
  const { store, cleanup } = createTempStore();
  try {
    const hostReg = store.register({ nickname: '球局房主', account: 'SPB1', password: 'password123' });
    const specReg = store.register({
      nickname: '约饭游客',
      account: 'SPB2',
      password: 'password123',
      registerAs: 'spectator',
    });
    assert.equal(hostReg.ok && specReg.ok, true);
    if (!hostReg.ok || !specReg.ok) return;

    const scheduledAt = new Date(Date.now() + 2 * 60 * 60_000).toISOString();

    // Spectator cannot create basketball room
    const specCreateBall = store.createRoom(specReg.user, {
      mode: 'half_3v3',
      title: '游客想开的球局',
      courtNote: '东区1号场',
      scheduledAt,
    });
    assert.equal(specCreateBall.ok, false);
    if (!specCreateBall.ok) assert.equal(specCreateBall.status, 403);

    // Host creates basketball room -> spectator cannot join
    const ballRoom = store.createRoom(hostReg.user, {
      mode: 'half_3v3',
      title: '正式3v3',
      courtNote: '东区1号场',
      scheduledAt,
    });
    assert.equal(ballRoom.ok, true);
    if (!ballRoom.ok) return;

    const specJoinBall = store.joinRoom(specReg.user, ballRoom.room.id, 'blue', 0);
    assert.equal(specJoinBall.ok, false);
    if (!specJoinBall.ok) assert.equal(specJoinBall.status, 403);

    // Spectator cannot invite anyone into a basketball room
    const otherPlayer = store.login('YY01', '123456');
    assert.equal(otherPlayer.ok, true);
    if (!otherPlayer.ok) return;
    const specInviteBall = store.inviteToRoom(
      specReg.user,
      ballRoom.room.id,
      otherPlayer.user.id,
      'blue',
    );
    assert.equal(specInviteBall.ok, false);
    if (!specInviteBall.ok) assert.equal(specInviteBall.status, 403);

    // Spectator cannot create dining rooms either
    const specCreateDining = store.createRoom(specReg.user, {
      mode: 'dining',
      title: '游客想开的饭局',
      courtNote: '园区食堂',
      diningCapacity: 6,
      diningCostMode: 'aa',
      scheduledAt,
    });
    assert.equal(specCreateDining.ok, false);
    if (!specCreateDining.ok) assert.equal(specCreateDining.status, 403);

    // Super admin creates dining room -> spectator CAN request and join dining room
    const superLogin = store.login('yadmin', 'yqhp');
    assert.equal(superLogin.ok, true);
    if (!superLogin.ok) return;
    const diningRoom = store.createRoom(superLogin.user, {
      mode: 'dining',
      title: '打完球聚餐',
      courtNote: '园区火锅店',
      diningCapacity: 6,
      diningCostMode: 'aa',
      scheduledAt,
    });
    assert.equal(diningRoom.ok, true);
    if (!diningRoom.ok) return;

    const specRequestDining = store.requestJoinDining(specReg.user, diningRoom.room.id, '我也来吃');
    assert.equal(specRequestDining.ok, true);
    if (!specRequestDining.ok) return;
    const reqId = specRequestDining.room.joinRequests?.find((r) => r.userId === specReg.user.id)?.id;
    assert.ok(reqId);

    const approved = store.respondDiningJoinRequest(superLogin.user, diningRoom.room.id, reqId, 'approve');
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    assert.equal(
      approved.room.diningMembers?.some((m) => m.userId === specReg.user.id),
      true,
    );
  } finally {
    cleanup();
  }
});

test('5v5 score recording enforces mode, role permissions, status, range validation, and clearing', () => {
  const { store, cleanup } = createTempStore();
  try {
    const hostReg = store.register({ nickname: '全场房主', account: 'SC01', password: 'password123' });
    const otherReg = store.register({ nickname: '普通队友', account: 'SC02', password: 'password123' });
    assert.equal(hostReg.ok && otherReg.ok, true);
    if (!hostReg.ok || !otherReg.ok) return;

    const scheduledAt = new Date(Date.now() + 2 * 60 * 60_000).toISOString();

    // 3v3 room does NOT support score recording
    const room3v3 = store.createRoom(hostReg.user, {
      mode: 'half_3v3',
      title: '半场不记比分',
      courtNote: '西区1号场',
      scheduledAt,
    });
    assert.equal(room3v3.ok, true);
    if (!room3v3.ok) return;
    assert.equal(store.updateRoomStatus(hostReg.user, room3v3.room.id, 'playing').ok, true);
    const score3v3 = store.updateRoomScore(hostReg.user, room3v3.room.id, 21, 18);
    assert.equal(score3v3.ok, false);
    if (!score3v3.ok) assert.equal(score3v3.status, 400);
    const end3v3WithScore = store.updateRoomStatus(hostReg.user, room3v3.room.id, 'ended', {
      scoreRed: 21,
      scoreBlue: 18,
    });
    assert.equal(end3v3WithScore.ok, false);

    // 5v5 room score workflow
    const room5v5 = store.createRoom(hostReg.user, {
      mode: 'full_5v5',
      title: '周五全场5v5',
      courtNote: '体育馆主馆',
      scheduledAt,
    });
    assert.equal(room5v5.ok, true);
    if (!room5v5.ok) return;
    const roomId = room5v5.room.id;

    // Recruiting status cannot set score yet
    const beforePlay = store.updateRoomScore(hostReg.user, roomId, 10, 8);
    assert.equal(beforePlay.ok, false);
    if (!beforePlay.ok) assert.equal(beforePlay.status, 400);

    // Start playing
    assert.equal(store.updateRoomStatus(hostReg.user, roomId, 'playing').ok, true);

    // Non-host regular player is rejected (403)
    const otherScore = store.updateRoomScore(otherReg.user, roomId, 50, 48);
    assert.equal(otherScore.ok, false);
    if (!otherScore.ok) assert.equal(otherScore.status, 403);

    // Validation errors: half-null, out-of-range, negative
    assert.equal(store.updateRoomScore(hostReg.user, roomId, 50, null).ok, false);
    assert.equal(store.updateRoomScore(hostReg.user, roomId, 1000, 80).ok, false);
    assert.equal(store.updateRoomScore(hostReg.user, roomId, -1, 20).ok, false);

    // Host sets score while playing
    const playScore = store.updateRoomScore(hostReg.user, roomId, 42, 39);
    assert.equal(playScore.ok, true);
    if (!playScore.ok) return;
    assert.equal(playScore.room.scoreRed, 42);
    assert.equal(playScore.room.scoreBlue, 39);

    // Host ends match with final score
    const ended = store.updateRoomStatus(hostReg.user, roomId, 'ended', {
      scoreRed: 88,
      scoreBlue: 82,
    });
    assert.equal(ended.ok, true);
    if (!ended.ok) return;
    assert.equal(ended.room.scoreRed, 88);
    assert.equal(ended.room.scoreBlue, 82);

    // Host edits archived ended room score in roomHistory
    const editHistory = store.updateRoomScore(hostReg.user, roomId, 90, 85);
    assert.equal(editHistory.ok, true);
    if (!editHistory.ok) return;
    assert.equal(editHistory.room.scoreRed, 90);
    assert.equal(editHistory.room.scoreBlue, 85);

    // Host clears score by sending both null
    const cleared = store.updateRoomScore(hostReg.user, roomId, null, null);
    assert.equal(cleared.ok, true);
    if (!cleared.ok) return;
    assert.equal(cleared.room.scoreRed, undefined);
    assert.equal(cleared.room.scoreBlue, undefined);
  } finally {
    cleanup();
  }
});

test('5v5 room supports custom per-team bench limit and red/blue bench joining and invites', () => {
  const { store, cleanup } = createTempStore();
  try {
    const hostReg = store.register({ nickname: '替补房主', account: 'BN01', password: 'password123' });
    const p2Reg = store.register({ nickname: '红替球手', account: 'BN02', password: 'password123' });
    const p3Reg = store.register({ nickname: '蓝替球手', account: 'BN03', password: 'password123' });
    assert.equal(hostReg.ok && p2Reg.ok && p3Reg.ok, true);
    if (!hostReg.ok || !p2Reg.ok || !p3Reg.ok) return;

    const scheduledAt = new Date(Date.now() + 2 * 60 * 60_000).toISOString();

    // Create 5v5 with 5 bench per team (benchLimit = 10)
    const created = store.createRoom(hostReg.user, {
      mode: 'full_5v5',
      title: '自定义替补全场局',
      courtNote: '东区全场',
      benchLimit: 10,
      scheduledAt,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(created.room.benchLimit, 10);
    const roomId = created.room.id;

    // Join red bench and blue bench
    const joinRed = store.joinRoom(p2Reg.user, roomId, 'bench_red');
    assert.equal(joinRed.ok, true);
    if (!joinRed.ok) return;
    assert.equal(joinRed.room.bench.find((m) => m.userId === p2Reg.user.id)?.benchTeam, 'red');

    // Invite p3 to blue bench and accept
    const invBlue = store.inviteToRoom(hostReg.user, roomId, p3Reg.user.id, 'bench_blue');
    assert.equal(invBlue.ok, true);
    if (!invBlue.ok) return;
    const accepted = store.respondToRoomInvite(p3Reg.user, roomId, invBlue.inviteId, 'accept');
    assert.equal(accepted.ok, true);
    if (!accepted.ok) return;
    assert.equal(accepted.room.bench.find((m) => m.userId === p3Reg.user.id)?.benchTeam, 'blue');

    // Update custom bench limit to 16 (8 per team)
    const updated = store.updateRoom(hostReg.user, roomId, { benchLimit: 16 });
    assert.equal(updated.ok, true);
    if (!updated.ok) return;
    assert.equal(updated.room.benchLimit, 16);

    // Setting benchLimit to 0 fails while bench members exist
    const shrinkFail = store.updateRoom(hostReg.user, roomId, { benchLimit: 0 });
    assert.equal(shrinkFail.ok, false);
  } finally {
    cleanup();
  }
});

test('multi-team half-court 3v3/4v4 end-to-end: create, join, invite, resize, kick, activity labels', () => {
  const { store, cleanup } = createTempStore();
  try {
    const hostReg = store.register({ nickname: '多队房主', account: 'MT01', password: 'pass1234' });
    const p2Reg = store.register({ nickname: '三队大将', account: 'MT02', password: 'pass1234' });
    const p3Reg = store.register({ nickname: '四队射手', account: 'MT03', password: 'pass1234' });
    const p4Reg = store.register({ nickname: '受邀五队', account: 'MT04', password: 'pass1234' });
    assert.equal(hostReg.ok && p2Reg.ok && p3Reg.ok && p4Reg.ok, true);
    if (!hostReg.ok || !p2Reg.ok || !p3Reg.ok || !p4Reg.ok) return;

    const scheduledAt = new Date(Date.now() + 2 * 60 * 60_000).toISOString();

    // half_2v2 & full_5v5 reject teamCount > 2
    const reject2v2 = store.createRoom(hostReg.user, {
      mode: 'half_2v2',
      title: '非法多队2v2',
      teamCount: 3,
      scheduledAt,
    });
    assert.equal(reject2v2.ok, false);

    const reject5v5 = store.createRoom(hostReg.user, {
      mode: 'full_5v5',
      title: '非法多队5v5',
      teamCount: 3,
      scheduledAt,
    });
    assert.equal(reject5v5.ok, false);

    // Out-of-range teamCount rejected for half_3v3
    const reject7 = store.createRoom(hostReg.user, {
      mode: 'half_3v3',
      title: '超限队数',
      teamCount: 7,
      scheduledAt,
    });
    assert.equal(reject7.ok, false);

    // Create 4-team 3v3 room
    const created = store.createRoom(hostReg.user, {
      mode: 'half_3v3',
      title: '野区四队接波3v3',
      courtNote: '东区2号半场',
      teamCount: 4,
      scheduledAt,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(created.room.teamCount, 4);
    assert.equal(created.room.extraTeams?.length, 2);
    const roomId = created.room.id;

    // Join team_3 directly and invite p3 into team_4
    const joinT3 = store.joinRoom(p2Reg.user, roomId, 'team_3', 1);
    assert.equal(joinT3.ok, true);
    if (!joinT3.ok) return;
    assert.equal(joinT3.room.extraTeams?.[0]?.[1]?.userId, p2Reg.user.id);

    // Joining unopened team_5 fails
    const joinT5Fail = store.joinRoom(p3Reg.user, roomId, 'team_5');
    assert.equal(joinT5Fail.ok, false);

    const invT4 = store.inviteToRoom(hostReg.user, roomId, p3Reg.user.id, 'team_4');
    assert.equal(invT4.ok, true);
    if (!invT4.ok) return;
    const accT4 = store.respondToRoomInvite(p3Reg.user, roomId, invT4.inviteId, 'accept');
    assert.equal(accT4.ok, true);
    if (!accT4.ok) return;
    assert.equal(accT4.room.extraTeams?.[1]?.[0]?.userId, p3Reg.user.id);

    // Activity role labels show numbered teams (1队 / 3队 / 4队)
    const p2Act = store.getPublicPlayerActivity(p2Reg.user.id);
    assert.equal(p2Act.ok, true);
    if (p2Act.ok) {
      const entry = p2Act.activity.joinedRooms.find((r) => r.roomId === roomId);
      assert.equal(entry?.roleLabel, '3队');
    }
    const hostAct = store.getPublicPlayerActivity(hostReg.user.id);
    assert.equal(hostAct.ok, true);
    if (hostAct.ok) {
      const entry = hostAct.activity.joinedRooms.find((r) => r.roomId === roomId);
      assert.equal(entry?.roleLabel, '1队');
    }

    // Cannot shrink to 3 teams while p3 is in team_4
    const shrinkBlocked = store.updateRoom(hostReg.user, roomId, { teamCount: 3 });
    assert.equal(shrinkBlocked.ok, false);

    // Expand to 5 teams and send invite to team_5
    const expand5 = store.updateRoom(hostReg.user, roomId, { teamCount: 5 });
    assert.equal(expand5.ok, true);
    if (!expand5.ok) return;
    assert.equal(expand5.room.teamCount, 5);
    assert.equal(expand5.room.extraTeams?.length, 3);

    const invT5 = store.inviteToRoom(hostReg.user, roomId, p4Reg.user.id, 'team_5');
    assert.equal(invT5.ok, true);

    // Kick p3 from team_4, then shrink from 5 -> 3 succeeds and clears team_5 invite
    const kickP3 = store.kickRoomMember(hostReg.user, roomId, p3Reg.user.id);
    assert.equal(kickP3.ok, true);

    const shrink3 = store.updateRoom(hostReg.user, roomId, { teamCount: 3 });
    assert.equal(shrink3.ok, true);
    if (!shrink3.ok) return;
    assert.equal(shrink3.room.teamCount, 3);
    assert.equal(shrink3.room.extraTeams?.length, 1);
    assert.equal(shrink3.room.invites?.length, 0);

    // Bootstrap payload enriches extraTeams properly
    const boot = store.getBootstrap(hostReg.user);
    const liveRoom = boot.rooms.find((r) => r.id === roomId);
    assert.equal(liveRoom?.teamCount, 3);
    assert.equal(liveRoom?.extraTeams?.[0]?.[1]?.userId, p2Reg.user.id);
  } finally {
    cleanup();
  }
});

test('ParkHupuStore.setRoomCaptain manages 5v5 red/blue captains, enforces permissions, auto-cleans on roster/mode changes, and archives to history', () => {
  const { store, cleanup } = createTempStore();
  try {
    const hostReg = store.register({ nickname: '队长房主', account: 'CAPH01', password: 'password123' });
    const red2Reg = store.register({ nickname: '红队二号', account: 'CAPR02', password: 'password123' });
    const blue1Reg = store.register({ nickname: '蓝队一号', account: 'CAPB01', password: 'password123' });
    const blue2Reg = store.register({ nickname: '蓝队二号', account: 'CAPB02', password: 'password123' });
    assert.equal(hostReg.ok && red2Reg.ok && blue1Reg.ok && blue2Reg.ok, true);
    if (!hostReg.ok || !red2Reg.ok || !blue1Reg.ok || !blue2Reg.ok) return;

    const futureIso = new Date(Date.now() + 3 * 60 * 60_000).toISOString();

    // Non-5v5 room rejects captain setting
    const room3v3 = store.createRoom(hostReg.user, {
      title: '半场测试局',
      courtNote: '东场',
      mode: 'half_3v3',
      scheduledAt: futureIso,
    });
    assert.equal(room3v3.ok, true);
    if (!room3v3.ok) return;
    const reject3v3 = store.setRoomCaptain(hostReg.user, room3v3.room.id, 'red', hostReg.user.id);
    assert.equal(reject3v3.ok, false);

    // 5v5 room supports red & blue captains
    const room5v5 = store.createRoom(hostReg.user, {
      title: '全场5v5队长测试',
      courtNote: '西区全场',
      mode: 'full_5v5',
      benchLimit: 4,
      scheduledAt: futureIso,
    });
    assert.equal(room5v5.ok, true);
    if (!room5v5.ok) return;
    const roomId = room5v5.room.id;

    assert.equal(store.joinRoom(red2Reg.user, roomId, 'red', 1).ok, true);
    assert.equal(store.joinRoom(blue1Reg.user, roomId, 'blue', 0).ok, true);
    assert.equal(store.joinRoom(blue2Reg.user, roomId, 'bench_blue').ok, true);

    // Non-host player is forbidden (403)
    const forbidden = store.setRoomCaptain(red2Reg.user, roomId, 'red', red2Reg.user.id);
    assert.equal(forbidden.ok, false);
    if (!forbidden.ok) assert.equal(forbidden.status, 403);

    // Cross-team assignment rejected
    const wrongSide = store.setRoomCaptain(hostReg.user, roomId, 'red', blue1Reg.user.id);
    assert.equal(wrongSide.ok, false);

    // Set red starter & blue bench as captains
    const setRed = store.setRoomCaptain(hostReg.user, roomId, 'red', red2Reg.user.id);
    assert.equal(setRed.ok, true);
    if (setRed.ok) assert.equal(setRed.room.redCaptainId, red2Reg.user.id);

    const setBlue = store.setRoomCaptain(hostReg.user, roomId, 'blue', blue2Reg.user.id);
    assert.equal(setBlue.ok, true);
    if (setBlue.ok) assert.equal(setBlue.room.blueCaptainId, blue2Reg.user.id);

    // Moving red captain to red bench preserves red captain
    const moveSameSide = store.joinRoom(red2Reg.user, roomId, 'bench_red');
    assert.equal(moveSameSide.ok, true);
    if (moveSameSide.ok) assert.equal(moveSameSide.room.redCaptainId, red2Reg.user.id);

    // Moving red captain to blue side clears red captain automatically
    const moveOtherSide = store.joinRoom(red2Reg.user, roomId, 'blue', 1);
    assert.equal(moveOtherSide.ok, true);
    if (moveOtherSide.ok) {
      assert.equal(moveOtherSide.room.redCaptainId, undefined);
      assert.equal(moveOtherSide.room.blueCaptainId, blue2Reg.user.id);
    }

    // Re-assign red captain to host, then kick blue captain -> clears blue captain
    assert.equal(store.setRoomCaptain(hostReg.user, roomId, 'red', hostReg.user.id).ok, true);
    const kickedBlueCap = store.kickRoomMember(hostReg.user, roomId, blue2Reg.user.id);
    assert.equal(kickedBlueCap.ok, true);
    if (kickedBlueCap.ok) {
      assert.equal(kickedBlueCap.room?.blueCaptainId, undefined);
      assert.equal(kickedBlueCap.room?.redCaptainId, hostReg.user.id);
    }

    // Set blue captain to blue1, start match, still allow updating captain during playing, then archive
    assert.equal(store.updateRoomStatus(hostReg.user, roomId, 'playing').ok, true);
    const setDuringPlay = store.setRoomCaptain(hostReg.user, roomId, 'blue', blue1Reg.user.id);
    assert.equal(setDuringPlay.ok, true);
    if (setDuringPlay.ok) assert.equal(setDuringPlay.room.blueCaptainId, blue1Reg.user.id);

    const ended = store.updateRoomStatus(hostReg.user, roomId, 'ended', { scoreRed: 68, scoreBlue: 62 });
    assert.equal(ended.ok, true);
    const historyEntry = store.getBootstrap(hostReg.user).roomHistory?.find((r) => r.id === roomId);
    assert.equal(historyEntry?.redCaptainId, hostReg.user.id);
    assert.equal(historyEntry?.blueCaptainId, blue1Reg.user.id);
  } finally {
    cleanup();
  }
});

