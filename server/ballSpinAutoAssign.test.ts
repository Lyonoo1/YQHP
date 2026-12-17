import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  finalizeBallSpinRoomOnAutoStart,
  needsBallSpinAutoFinalize,
} from './ballSpinAutoAssign';
import { ParkHupuStore } from './store';
import {
  createEmptyRoomSlots,
  getRoomAllStarterMembers,
  getRoomTeams,
} from '../src/shared/scoring';
import type { MatchRoom, RoomSlotMember } from '../src/shared/types';

const identityShuffle = <T>(items: T[]): T[] => [...items];

function makeMember(idx: number): RoomSlotMember {
  return {
    userId: `u_${idx}`,
    nickname: `球手${idx}`,
    jerseyNumber: String(idx),
    avatarBg: '#C60100',
    joinedAt: '2026-12-17T10:00:00.000Z',
  };
}

function makeSpinRoom(overrides?: Partial<MatchRoom>): MatchRoom {
  const slots = createEmptyRoomSlots('half_3v3', 2);
  return {
    id: 'room_spin_1',
    roomKind: 'basketball',
    title: '半场转球测试局',
    courtNote: '西区1号场',
    courtType: 'half',
    mode: 'half_3v3',
    teamSize: slots.teamSize,
    teamCount: slots.teamCount,
    benchLimit: 0,
    status: 'recruiting',
    creatorId: 'u_1',
    creatorNickname: '球手1',
    redTeam: slots.redTeam,
    blueTeam: slots.blueTeam,
    bench: [],
    ballSpin: {
      mode: 'spin',
      phase: 'collecting',
      pool: [makeMember(1), makeMember(2), makeMember(3), makeMember(4)],
      spinCount: 0,
      selfSpinReveals: [],
    },
    invites: [],
    scheduledAt: '2026-12-17T12:00:00.000Z',
    createdAt: '2026-12-17T10:00:00.000Z',
    ...overrides,
  };
}

function createTempStore(): { store: ParkHupuStore; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yqhp-ballspin-auto-'));
  const store = new ParkHupuStore({ dataDir: dir, enableBackgroundTimer: false });
  return {
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('finalizeBallSpinRoomOnAutoStart: collecting with >=2 players distributes evenly and marks lastSpinMode=auto', () => {
  const room = makeSpinRoom();
  assert.equal(needsBallSpinAutoFinalize(room), true);

  const next = finalizeBallSpinRoomOnAutoStart(
    room,
    '2026-12-17T12:00:00.000Z',
    identityShuffle,
  );
  assert.equal(needsBallSpinAutoFinalize(next), false);
  assert.equal(next.ballSpin?.phase, 'assigned');
  assert.deepEqual(next.ballSpin?.pool, []);
  assert.equal(next.ballSpin?.spinCount, 1);
  assert.equal(next.ballSpin?.lastSpinMode, 'auto');

  const starters = getRoomAllStarterMembers(next);
  assert.equal(starters.length, 4);
  assert.equal(next.redTeam.filter(Boolean).length, 2);
  assert.equal(next.blueTeam.filter(Boolean).length, 2);
  assert.equal(next.ballSpin?.selfSpinReveals?.length, 4);
  assert.equal(
    next.ballSpin?.selfSpinReveals?.every((r) => r.autoAssigned === true),
    true,
  );
});

test('finalizeBallSpinRoomOnAutoStart: spinning_self preserves already seated players and auto-assigns remaining pool', () => {
  const seated1 = makeMember(1);
  const seated2 = makeMember(2);
  const rem3 = makeMember(3);
  const rem4 = makeMember(4);

  const room = makeSpinRoom({
    redTeam: [seated1, null, null],
    blueTeam: [seated2, null, null],
    ballSpin: {
      mode: 'spin',
      phase: 'spinning_self',
      pool: [rem3, rem4],
      spinCount: 1,
      lastSpinMode: 'self',
      // Only 1 slot in queue to also verify balanced fallback for the 4th player
      selfSpinQueue: [{ team: 'red', slotIndex: 1 }],
      selfSpinReveals: [
        {
          userId: seated1.userId,
          nickname: seated1.nickname,
          jerseyNumber: seated1.jerseyNumber,
          avatarBg: seated1.avatarBg,
          team: 'red',
          slotIndex: 0,
          revealedAt: '2026-12-17T11:50:00.000Z',
        },
      ],
    },
  });

  const next = finalizeBallSpinRoomOnAutoStart(
    room,
    '2026-12-17T12:00:00.000Z',
    identityShuffle,
  );
  // Existing seated members are strictly preserved in their slots
  assert.equal(next.redTeam[0]?.userId, seated1.userId);
  assert.equal(next.blueTeam[0]?.userId, seated2.userId);
  // Queue slot consumed + balanced fallback filled blue slot 1
  assert.equal(next.redTeam[1]?.userId, rem3.userId);
  assert.equal(next.blueTeam[1]?.userId, rem4.userId);
  assert.equal(next.ballSpin?.phase, 'assigned');
  assert.deepEqual(next.ballSpin?.pool, []);
  assert.equal(next.ballSpin?.selfSpinQueue, undefined);
  assert.equal(next.ballSpin?.lastSpinMode, 'auto');
  assert.equal(next.ballSpin?.spinCount, 1);
  assert.equal(next.ballSpin?.selfSpinReveals?.length, 3);
});

test('finalizeBallSpinRoomOnAutoStart: solo player lands in red[0] without incrementing spinCount or auto badge', () => {
  const solo = makeMember(1);
  const room = makeSpinRoom({
    ballSpin: {
      mode: 'spin',
      phase: 'collecting',
      pool: [solo],
      spinCount: 0,
      selfSpinReveals: [],
    },
  });

  const next = finalizeBallSpinRoomOnAutoStart(
    room,
    '2026-12-17T12:00:00.000Z',
    identityShuffle,
  );
  assert.equal(next.redTeam[0]?.userId, solo.userId);
  assert.equal(getRoomAllStarterMembers(next).length, 1);
  assert.equal(next.ballSpin?.phase, 'assigned');
  assert.deepEqual(next.ballSpin?.pool, []);
  assert.equal(next.ballSpin?.spinCount, 0);
  assert.equal(next.ballSpin?.lastSpinMode, undefined);
});

test('finalizeBallSpinRoomOnAutoStart: supports 3-team half-court relay balancing', () => {
  const slots = createEmptyRoomSlots('half_3v3', 3);
  const room = makeSpinRoom({
    teamCount: 3,
    redTeam: slots.redTeam,
    blueTeam: slots.blueTeam,
    extraTeams: slots.extraTeams,
    ballSpin: {
      mode: 'spin',
      phase: 'collecting',
      pool: [makeMember(1), makeMember(2), makeMember(3), makeMember(4), makeMember(5), makeMember(6)],
      spinCount: 0,
      selfSpinReveals: [],
    },
  });

  const next = finalizeBallSpinRoomOnAutoStart(
    room,
    '2026-12-17T12:00:00.000Z',
    identityShuffle,
  );
  const teams = getRoomTeams(next);
  assert.equal(teams.length, 3);
  for (const team of teams) {
    assert.equal(team.members.filter(Boolean).length, 2);
  }
});

test('ParkHupuStore integration: auto-start auto-assigns ball-spin pool, heals legacy playing room, and keeps manual start guard', () => {
  const { store, cleanup } = createTempStore();
  try {
    const r1 = store.register({ nickname: '房主甲', account: 'SP01', password: 'password123' });
    const r2 = store.register({ nickname: '球友乙', account: 'SP02', password: 'password123' });
    const r3 = store.register({ nickname: '球友丙', account: 'SP03', password: 'password123' });
    const r4 = store.register({ nickname: '球友丁', account: 'SP04', password: 'password123' });
    assert.equal(r1.ok && r2.ok && r3.ok && r4.ok, true);
    if (!r1.ok || !r2.ok || !r3.ok || !r4.ok) return;

    const scheduledMs = Date.now() + 20 * 60_000;
    const created = store.createRoom(r1.user, {
      title: '周四晚转球局',
      courtNote: '东区半场',
      mode: 'half_3v3',
      groupingMode: 'spin',
      scheduledAt: new Date(scheduledMs).toISOString(),
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;

    assert.equal(store.joinBallSpinPool(r2.user, roomId).ok, true);
    assert.equal(store.joinBallSpinPool(r3.user, roomId).ok, true);
    assert.equal(store.joinBallSpinPool(r4.user, roomId).ok, true);

    // Manual start before scheduledAt is still blocked when pool is non-empty
    const manualBlock = store.updateRoomStatus(r1.user, roomId, 'playing');
    assert.equal(manualBlock.ok, false);

    // Advance time past scheduledAt -> ensureDailyFreshness auto-assigns and starts playing
    store.ensureDailyFreshness(new Date(scheduledMs + 5_000));
    const afterStart = store.getBootstrap(r1.user).rooms.find((r) => r.id === roomId);
    assert.ok(afterStart);
    assert.equal(afterStart.status, 'playing');
    assert.equal(afterStart.ballSpin?.phase, 'assigned');
    assert.equal(afterStart.ballSpin?.pool.length, 0);
    assert.equal(afterStart.ballSpin?.lastSpinMode, 'auto');
    assert.equal(afterStart.ballSpin?.spinCount, 1);
    assert.equal(getRoomAllStarterMembers(afterStart).length, 4);
    assert.equal(afterStart.redTeam.filter(Boolean).length, 2);
    assert.equal(afterStart.blueTeam.filter(Boolean).length, 2);

    // Creating a spin room whose scheduledAt is already <= now seats the solo creator in red[0]
    const immediate = store.createRoom(r1.user, {
      title: '立刻开打转球局',
      courtNote: '东区半场',
      mode: 'half_3v3',
      groupingMode: 'spin',
      scheduledAt: new Date(Date.now() - 60_000).toISOString(),
    });
    assert.equal(immediate.ok, true);
    if (!immediate.ok) return;
    assert.equal(immediate.room.status, 'playing');
    assert.equal(immediate.room.redTeam[0]?.userId, r1.user.id);
    assert.equal(immediate.room.ballSpin?.phase, 'assigned');
    assert.equal(immediate.room.ballSpin?.pool.length, 0);
    assert.equal(immediate.room.ballSpin?.spinCount, 0);
    assert.equal(immediate.room.ballSpin?.lastSpinMode, undefined);
  } finally {
    cleanup();
  }
});

test('ParkHupuStore integration: heals already-playing room with stuck pool and archives without losing players', () => {
  const { store, cleanup } = createTempStore();
  try {
    const r1 = store.register({ nickname: '存量一', account: 'HL01', password: 'password123' });
    const r2 = store.register({ nickname: '存量二', account: 'HL02', password: 'password123' });
    assert.equal(r1.ok && r2.ok, true);
    if (!r1.ok || !r2.ok) return;

    const scheduledMs = Date.now() + 30 * 60_000;
    const created = store.createRoom(r1.user, {
      title: '存量卡空房',
      courtNote: '南区半场',
      mode: 'half_3v3',
      groupingMode: 'spin',
      scheduledAt: new Date(scheduledMs).toISOString(),
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(store.joinBallSpinPool(r2.user, created.room.id).ok, true);

    // Simulate legacy bug state directly in SQLite: status='playing' while pool still holds players
    const rawRow = (store as unknown as { sqlite: { prepare: (sql: string) => { get: (id: string) => { payload_json: string }; run: (...args: unknown[]) => void } } }).sqlite
      .prepare('SELECT payload_json FROM rooms WHERE id = ?')
      .get(created.room.id);
    const corrupted = JSON.parse(rawRow.payload_json) as MatchRoom;
    corrupted.status = 'playing';
    corrupted.startedAt = new Date(scheduledMs).toISOString();
    (store as unknown as { sqlite: { prepare: (sql: string) => { run: (...args: unknown[]) => void } } }).sqlite
      .prepare('UPDATE rooms SET status = ?, payload_json = ? WHERE id = ?')
      .run('playing', JSON.stringify(corrupted), created.room.id);

    // Syncing heals the stuck playing room immediately
    store.ensureDailyFreshness(new Date(scheduledMs + 60_000));
    const healed = store.getBootstrap(r1.user).rooms.find((r) => r.id === created.room.id);
    assert.ok(healed);
    assert.equal(healed.status, 'playing');
    assert.equal(healed.ballSpin?.phase, 'assigned');
    assert.equal(healed.ballSpin?.pool.length, 0);
    assert.equal(healed.ballSpin?.lastSpinMode, 'auto');
    assert.equal(getRoomAllStarterMembers(healed).length, 2);

    // Advancing 2h+ archives room with both players intact and triggers post-match rate notification
    store.ensureDailyFreshness(new Date(scheduledMs + 2 * 60 * 60_000 + 60_000));
    const boot = store.getBootstrap(r1.user);
    const archived = (boot.roomHistory ?? []).find((r) => r.id === created.room.id);
    assert.ok(archived);
    assert.equal(getRoomAllStarterMembers(archived).length, 2);
  } finally {
    cleanup();
  }
});
