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

    // 3. Regular player cannot delete playing room; admin CAN delete playing room
    assert.equal(store.deleteRoom(playerReg.user, roomId).ok, false);
    assert.equal(store.deleteRoom(delegatedAdmin, roomId).ok, true);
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
