import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ParkHupuStore } from './store';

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

    // Switch room to playing -> mode change is locked, but title edit still works
    assert.equal(store.updateRoomStatus(hostReg.user, roomId, 'playing').ok, true);
    const lockedChange = store.updateRoom(hostReg.user, roomId, { mode: 'half_4v4' });
    assert.equal(lockedChange.ok, false);
    const playingTitleEdit = store.updateRoom(hostReg.user, roomId, { title: '开打后改标题' });
    assert.equal(playingTitleEdit.ok, true);
    if (!playingTitleEdit.ok) return;
    assert.equal(playingTitleEdit.room.title, '开打后改标题');
    assert.equal(playingTitleEdit.room.mode, 'half_3v3');
  } finally {
    cleanup();
  }
});
