import crypto from 'node:crypto';
import {
  createEmptyRoomSlots,
  getRoomAllStarterMembers,
  getRoomTeamCount,
  getRoomTeams,
  isHalfCourtBallSpinEligible,
} from '../src/shared/scoring';
import type {
  MatchRoom,
  RoomBallSpinReveal,
  RoomBallSpinSlotAssignment,
  RoomSlotMember,
  RoomStarterTeamSlot,
} from '../src/shared/types';

export type ShuffleFn = <T>(items: T[]) => T[];

const ALL_STARTER_TEAM_SLOTS: readonly RoomStarterTeamSlot[] = [
  'red',
  'blue',
  'team_3',
  'team_4',
  'team_5',
  'team_6',
];

export function defaultCryptoShuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * 判断半场转球房在自动开打 / 存量自愈 / 超时归档前，是否仍存在未完成转球分队的球手或阶段状态。
 */
export function needsBallSpinAutoFinalize(room: MatchRoom): boolean {
  if (!isHalfCourtBallSpinEligible(room) || !room.ballSpin) return false;
  if (room.ballSpin.phase === 'collecting' || room.ballSpin.phase === 'spinning_self') {
    return true;
  }
  return (room.ballSpin.pool?.length ?? 0) > 0;
}

function getSlotMember(
  room: MatchRoom,
  team: RoomStarterTeamSlot,
  slotIndex: number,
): RoomSlotMember | null {
  if (team === 'red') return room.redTeam[slotIndex] ?? null;
  if (team === 'blue') return room.blueTeam[slotIndex] ?? null;
  const extraIdx = ALL_STARTER_TEAM_SLOTS.indexOf(team) - 2;
  if (extraIdx < 0 || !room.extraTeams?.[extraIdx]) return null;
  return room.extraTeams[extraIdx][slotIndex] ?? null;
}

function placeMemberInTeamSlot(
  room: MatchRoom,
  member: RoomSlotMember,
  team: RoomStarterTeamSlot,
  slotIndex: number,
): MatchRoom {
  const nextRed = [...room.redTeam];
  const nextBlue = [...room.blueTeam];
  const nextExtra = room.extraTeams ? room.extraTeams.map((t) => [...t]) : undefined;

  if (team === 'red') {
    nextRed[slotIndex] = member;
  } else if (team === 'blue') {
    nextBlue[slotIndex] = member;
  } else if (nextExtra) {
    const extraIdx = ALL_STARTER_TEAM_SLOTS.indexOf(team) - 2;
    if (extraIdx >= 0 && nextExtra[extraIdx]) {
      nextExtra[extraIdx][slotIndex] = member;
    }
  }

  return {
    ...room,
    redTeam: nextRed,
    blueTeam: nextBlue,
    ...(nextExtra ? { extraTeams: nextExtra } : {}),
  };
}

function buildBalancedOpenSlots(
  room: MatchRoom,
  neededCount: number,
  shuffle: ShuffleFn,
): RoomBallSpinSlotAssignment[] {
  if (neededCount <= 0) return [];
  const teams = getRoomTeams(room);
  const perTeamOpen = teams.map((team) => {
    const openIndices: number[] = [];
    let filled = 0;
    for (let i = 0; i < room.teamSize; i += 1) {
      if (team.members[i]) filled += 1;
      else openIndices.push(i);
    }
    return { slot: team.slot, filled, openIndices };
  });

  // 同人数队伍之间随机打乱顺序，始终优先补齐当前人数最少的队伍以保持均衡
  const randomized = shuffle(perTeamOpen);
  const picks: RoomBallSpinSlotAssignment[] = [];

  while (picks.length < neededCount) {
    let best: (typeof randomized)[number] | null = null;
    for (const entry of randomized) {
      if (entry.openIndices.length === 0) continue;
      if (!best || entry.filled < best.filled) {
        best = entry;
      }
    }
    if (!best) break;
    const slotIndex = best.openIndices.shift()!;
    best.filled += 1;
    picks.push({ team: best.slot, slotIndex });
  }

  return shuffle(picks);
}

function makeReveal(
  member: RoomSlotMember,
  slot: RoomBallSpinSlotAssignment,
  nowIso: string,
): RoomBallSpinReveal {
  return {
    userId: member.userId,
    nickname: member.nickname,
    jerseyNumber: member.jerseyNumber,
    avatarBg: member.avatarBg,
    avatarPreset: member.avatarPreset,
    team: slot.team,
    slotIndex: slot.slotIndex,
    revealedAt: nowIso,
    autoAssigned: true,
  };
}

/**
 * 半场转球房到点自动开打 / 存量自愈分队：
 * - spinning_self：保留已自抽落座球手，优先消耗原盲抽队列为池中剩余球手自动补抽，队列不足时按均衡空位补齐；
 * - collecting 且总人数 >= 2：均衡随机转球分进各队空位，标记 lastSpinMode='auto' 并递增 spinCount；
 * - 总人数 === 1：唯一球手直接落座红队 1 号位，不递增 spinCount 且不标记自动转球；
 * - 总人数 === 0：清空大池并将阶段收敛为 assigned。
 */
export function finalizeBallSpinRoomOnAutoStart(
  room: MatchRoom,
  nowIso: string,
  shuffle: ShuffleFn = defaultCryptoShuffle,
): MatchRoom {
  if (!needsBallSpinAutoFinalize(room) || !room.ballSpin) {
    return room;
  }

  const spin = room.ballSpin;
  const seatedMembers = getRoomAllStarterMembers(room);
  const seatedIds = new Set(seatedMembers.map((m) => m.userId));

  const seenPoolIds = new Set<string>();
  const pendingPool: RoomSlotMember[] = [];
  for (const member of spin.pool ?? []) {
    if (!member?.userId || seatedIds.has(member.userId) || seenPoolIds.has(member.userId)) {
      continue;
    }
    seenPoolIds.add(member.userId);
    pendingPool.push(member);
  }

  const totalParticipants = seatedMembers.length + pendingPool.length;

  // 0 人：直接收敛阶段与大池
  if (totalParticipants === 0) {
    return {
      ...room,
      ballSpin: {
        ...spin,
        phase: 'assigned',
        pool: [],
        selfSpinQueue: undefined,
      },
    };
  }

  // 仅 1 人：直接落座红队 1 号位，不递增转球次数也不打「到点自动转球」徽标
  if (totalParticipants === 1) {
    let nextRoom = room;
    if (pendingPool.length === 1) {
      const solo = pendingPool[0];
      const slot: RoomBallSpinSlotAssignment = getSlotMember(nextRoom, 'red', 0)
        ? buildBalancedOpenSlots(nextRoom, 1, shuffle)[0] ?? { team: 'red', slotIndex: 0 }
        : { team: 'red', slotIndex: 0 };
      nextRoom = placeMemberInTeamSlot(nextRoom, solo, slot.team, slot.slotIndex);
    }
    return {
      ...nextRoom,
      ballSpin: {
        ...spin,
        phase: 'assigned',
        pool: [],
        selfSpinQueue: undefined,
      },
    };
  }

  // 全员自抽进行到一半 或 已有部分球手落座：尊重已落座结果，仅对 pool 剩余球手补抽
  if (spin.phase === 'spinning_self' || seatedMembers.length > 0) {
    let nextRoom = room;
    const shuffledPending = shuffle(pendingPool);
    const validQueue: RoomBallSpinSlotAssignment[] = [];
    const reservedKeys = new Set<string>();

    for (const candidate of spin.selfSpinQueue ?? []) {
      const key = `${candidate.team}:${candidate.slotIndex}`;
      if (reservedKeys.has(key)) continue;
      if (getSlotMember(nextRoom, candidate.team, candidate.slotIndex) !== null) continue;
      reservedKeys.add(key);
      validQueue.push(candidate);
    }

    const newReveals: RoomBallSpinReveal[] = [];
    const overflowMembers: RoomSlotMember[] = [];

    for (const member of shuffledPending) {
      const slot = validQueue.shift();
      if (slot) {
        nextRoom = placeMemberInTeamSlot(nextRoom, member, slot.team, slot.slotIndex);
        newReveals.push(makeReveal(member, slot, nowIso));
      } else {
        overflowMembers.push(member);
      }
    }

    if (overflowMembers.length > 0) {
      const fallbackSlots = buildBalancedOpenSlots(nextRoom, overflowMembers.length, shuffle);
      for (let i = 0; i < overflowMembers.length && i < fallbackSlots.length; i += 1) {
        const member = overflowMembers[i];
        const slot = fallbackSlots[i];
        nextRoom = placeMemberInTeamSlot(nextRoom, member, slot.team, slot.slotIndex);
        newReveals.push(makeReveal(member, slot, nowIso));
      }
    }

    const didAutoAssign = newReveals.length > 0;
    return {
      ...nextRoom,
      ballSpin: {
        ...spin,
        mode: 'spin',
        phase: 'assigned',
        pool: [],
        spinCount: Math.max(1, spin.spinCount ?? 0),
        lastSpinAt: didAutoAssign ? nowIso : spin.lastSpinAt,
        lastSpinMode: didAutoAssign ? 'auto' : spin.lastSpinMode,
        selfSpinQueue: undefined,
        selfSpinReveals: [...(spin.selfSpinReveals ?? []), ...newReveals],
      },
    };
  }

  // 标准 collecting 且全员（>= 2 人）均在池中：按均衡随机算法全员分队
  const emptySlots = createEmptyRoomSlots(room.mode, getRoomTeamCount(room));
  let nextRoom: MatchRoom = {
    ...room,
    redTeam: emptySlots.redTeam,
    blueTeam: emptySlots.blueTeam,
    ...(emptySlots.extraTeams ? { extraTeams: emptySlots.extraTeams } : { extraTeams: undefined }),
    redCaptainId: null,
    blueCaptainId: null,
  };

  const shuffledMembers = shuffle(pendingPool);
  const slotAssignments = buildBalancedOpenSlots(nextRoom, shuffledMembers.length, shuffle);
  const reveals: RoomBallSpinReveal[] = [];

  for (let i = 0; i < shuffledMembers.length && i < slotAssignments.length; i += 1) {
    const member = shuffledMembers[i];
    const slot = slotAssignments[i];
    nextRoom = placeMemberInTeamSlot(nextRoom, member, slot.team, slot.slotIndex);
    reveals.push(makeReveal(member, slot, nowIso));
  }

  return {
    ...nextRoom,
    ballSpin: {
      mode: 'spin',
      phase: 'assigned',
      pool: [],
      spinCount: (spin.spinCount ?? 0) + 1,
      lastSpinAt: nowIso,
      lastSpinMode: 'auto',
      selfSpinQueue: undefined,
      selfSpinReveals: reveals,
    },
  };
}
