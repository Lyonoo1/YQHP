import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PLAYER_SEEDS,
  MIN_RANKED_RATINGS,
  computePlayerSummary,
  createEmptyRoomSlots,
  formatJerseyNumber,
  getShanghaiDateKey,
  isRosterUser,
  isValidBootstrapResponse,
  joinRoomSlot,
  removeMemberFromRoom,
  shouldResetDailyData,
  sortActiveRoomsBySchedule,
  sortLeaderboard,
  validateRegistrationInput,
} from './scoring';
import type { CommentRecord, MatchRoom, PlayerRatingRecord, PublicPlayer } from './types';

test('default player seeds contain all 18 players YY01-YY18 with 2-digit zero-padded jersey numbers', () => {
  assert.equal(DEFAULT_PLAYER_SEEDS.length, 18);
  const byNick = new Map(DEFAULT_PLAYER_SEEDS.map((p) => [p.nickname, p]));
  assert.equal(byNick.get('蜘蛛侠')?.jerseyNumber, '45');
  assert.equal(byNick.get('pg one')?.jerseyNumber, '06');
  assert.equal(byNick.get('老詹')?.jerseyNumber, '11');
  assert.equal(byNick.get('科比')?.jerseyNumber, '09');
  assert.equal(byNick.get('法拉利')?.jerseyNumber, '24');
  assert.equal(byNick.get('强哥')?.jerseyNumber, '91');
  assert.equal(byNick.get('科冉')?.jerseyNumber, '02');
  assert.equal(byNick.get('篮板王')?.jerseyNumber, '13');
  assert.equal(byNick.get('王总')?.jerseyNumber, '01');
  assert.equal(byNick.get('小规不叫')?.jerseyNumber, '23');
  assert.equal(byNick.get('篮球之神')?.jerseyNumber, '08');
  assert.equal(byNick.get('YDB')?.jerseyNumber, '00');
  assert.equal(byNick.get('假多夫')?.jerseyNumber, '07');

  for (const seed of DEFAULT_PLAYER_SEEDS) {
    assert.match(seed.jerseyNumber, /^\d{2}$/);
  }
  const uniqueJerseys = new Set(DEFAULT_PLAYER_SEEDS.map((p) => p.jerseyNumber));
  assert.equal(uniqueJerseys.size, 18);
});

test('registration validation rejects duplicate nickname or duplicate account case-insensitively', () => {
  const existing = DEFAULT_PLAYER_SEEDS.map((s) => ({
    account: s.account,
    nickname: s.nickname,
  }));

  const dupNick = validateRegistrationInput(
    { nickname: '  PG ONE ', account: 'YY19', password: 'password123' },
    existing,
  );
  assert.equal(dupNick.valid, false);
  assert.match(dupNick.error ?? '', /昵称/);

  const dupAccount = validateRegistrationInput(
    { nickname: '新星阿杰', account: 'yy01', password: 'password123' },
    existing,
  );
  assert.equal(dupAccount.valid, false);
  assert.match(dupAccount.error ?? '', /账号/);

  const valid = validateRegistrationInput(
    { nickname: '新星阿杰', account: 'YY19', password: 'password123' },
    existing,
  );
  assert.equal(valid.valid, true);
});

test('Hupu player scoring calculates 2-10 average, star distribution, and dynamic heat', () => {
  const player: PublicPlayer = {
    id: 'p1',
    account: 'YY08',
    nickname: '科比',
    jerseyNumber: '08',
    createdAt: '2026-11-26T00:00:00.000Z',
  };
  const ratings: PlayerRatingRecord[] = [
    { id: 'r1', playerId: 'p1', authorId: 'u1', stars: 5, updatedAt: '2026-11-26T01:00:00.000Z' },
    { id: 'r2', playerId: 'p1', authorId: 'u2', stars: 4, updatedAt: '2026-11-26T01:05:00.000Z' },
  ];
  const comments: CommentRecord[] = [
    {
      id: 'c1',
      playerId: 'p1',
      authorId: 'u1',
      authorNickname: '假多夫',
      authorStars: 5,
      content: '后仰跳投无解',
      likedBy: ['u2', 'u3'],
      replies: [],
      createdAt: '2026-11-26T01:02:00.000Z',
    },
  ];

  const summary = computePlayerSummary(player, ratings, comments, 'u1', '2026-11-26');
  assert.equal(summary.averageScore, 9);
  assert.equal(summary.myStars, 5);
  assert.equal(summary.ratingCount, 2);
  assert.equal(summary.totalLikes, 2);
  assert.equal(summary.topComment?.content, '后仰跳投无解');
  assert.equal(summary.topComment?.imageCount, 0);
  assert.equal(summary.topComment?.images, undefined);
  assert.equal(summary.starDistribution[0].stars, 5);
  assert.equal(summary.starDistribution[0].percent, 50);
  assert.equal(summary.starDistribution[1].stars, 4);
  assert.equal(summary.starDistribution[1].percent, 50);

  const imgRecord = {
    filename: 'a'.repeat(32) + '.gif',
    width: 240,
    height: 240,
    mimeType: 'image/gif' as const,
    bytes: 12345,
  };
  const summaryWithImg = computePlayerSummary(
    player,
    ratings,
    [{ ...comments[0], content: '', images: [imgRecord] }],
    'u1',
    '2026-11-26',
  );
  assert.equal(summaryWithImg.topComment?.imageCount, 1);
  assert.deepEqual(summaryWithImg.topComment?.images, [imgRecord]);
});

test('leaderboard sorts dynamically by heat, highest score, and lowest score', () => {
  const base: PublicPlayer = {
    id: 'p1',
    account: 'YY01',
    nickname: '假多夫',
    jerseyNumber: '01',
    createdAt: '2026-11-26T00:00:00.000Z',
  };
  const highHeat = computePlayerSummary(
    { ...base, id: 'p1', account: 'YY01', nickname: '假多夫' },
    [
      { id: 'r1', playerId: 'p1', authorId: 'u1', stars: 4, updatedAt: '2026-11-26T01:00:00Z' },
      { id: 'r2', playerId: 'p1', authorId: 'u2', stars: 5, updatedAt: '2026-11-26T01:00:00Z' },
      { id: 'r3', playerId: 'p1', authorId: 'u3', stars: 4, updatedAt: '2026-11-26T01:00:00Z' },
      { id: 'r4', playerId: 'p1', authorId: 'u4', stars: 4, updatedAt: '2026-11-26T01:00:00Z' },
      { id: 'r4b', playerId: 'p1', authorId: 'u5', stars: 4, updatedAt: '2026-11-26T01:00:00Z' },
    ],
    [
      {
        id: 'c1',
        playerId: 'p1',
        authorId: 'u1',
        authorNickname: '球友',
        authorStars: 4,
        content: '今天表现太吸睛了',
        likedBy: ['u2', 'u3'],
        replies: [],
        createdAt: '2026-11-26T01:05:00Z',
      },
    ],
    null,
  );
  const purePerfect = computePlayerSummary(
    { ...base, id: 'p2', account: 'YY02', nickname: '强哥' },
    [
      { id: 'r5', playerId: 'p2', authorId: 'u1', stars: 5, updatedAt: '2026-11-26T01:00:00Z' },
      { id: 'r6', playerId: 'p2', authorId: 'u2', stars: 5, updatedAt: '2026-11-26T01:00:00Z' },
      { id: 'r7', playerId: 'p2', authorId: 'u3', stars: 5, updatedAt: '2026-11-26T01:00:00Z' },
    ],
    [],
    null,
  );
  const lowScore = computePlayerSummary(
    { ...base, id: 'p3', account: 'YY03', nickname: 'pg one' },
    [
      { id: 'r8', playerId: 'p3', authorId: 'u1', stars: 2, updatedAt: '2026-11-26T01:00:00Z' },
      { id: 'r9', playerId: 'p3', authorId: 'u2', stars: 2, updatedAt: '2026-11-26T01:00:00Z' },
      { id: 'r10', playerId: 'p3', authorId: 'u3', stars: 2, updatedAt: '2026-11-26T01:00:00Z' },
    ],
    [],
    null,
  );

  const byHeat = sortLeaderboard([purePerfect, lowScore, highHeat], 'heat');
  assert.equal(byHeat[0].id, 'p1');

  const byHighest = sortLeaderboard([highHeat, lowScore, purePerfect], 'highest');
  assert.equal(byHighest[0].id, 'p2');

  const byLowest = sortLeaderboard([highHeat, purePerfect, lowScore], 'lowest');
  assert.equal(byLowest[0].id, 'p3');
});

test('daily 00:00 Shanghai timezone reset check triggers exactly at midnight rollover', () => {
  const beforeMidnight = new Date('2026-11-26T15:59:59.000Z'); // 2026-11-26 23:59:59 CST
  const afterMidnight = new Date('2026-11-26T16:00:01.000Z'); // 2026-11-27 00:00:01 CST

  const dayKey = getShanghaiDateKey(beforeMidnight);
  assert.equal(dayKey, '2026-11-26');
  assert.equal(shouldResetDailyData(dayKey, beforeMidnight), false);
  assert.equal(shouldResetDailyData(dayKey, afterMidnight), true);
});

test('LoL custom room supports half-court 3v3 and full-court 5v5 with bench switching', () => {
  const slots5v5 = createEmptyRoomSlots('full_5v5');
  assert.equal(slots5v5.redTeam.length, 5);
  assert.equal(slots5v5.blueTeam.length, 5);

  let room: MatchRoom = {
    id: 'room1',
    title: '园区晚场5v5',
    courtNote: '东区1号场',
    courtType: slots5v5.courtType,
    mode: 'full_5v5',
    teamSize: 5,
    benchLimit: 4,
    status: 'recruiting',
    creatorId: 'u1',
    creatorNickname: '假多夫',
    redTeam: slots5v5.redTeam,
    blueTeam: slots5v5.blueTeam,
    bench: [],
    createdAt: '2026-11-26T10:00:00.000Z',
  };

  const member = {
    userId: 'u1',
    nickname: '假多夫',
    jerseyNumber: '01',
    joinedAt: '2026-11-26T10:00:00.000Z',
  };

  const joinedRed = joinRoomSlot(room, member, 'red', 0);
  assert.equal(joinedRed.ok, true);
  if (!joinedRed.ok) return;
  room = joinedRed.room;
  assert.equal(room.redTeam[0]?.userId, 'u1');

  // Switch from red slot 0 to blue slot 2 automatically clears red slot 0
  const switchedBlue = joinRoomSlot(room, member, 'blue', 2);
  assert.equal(switchedBlue.ok, true);
  if (!switchedBlue.ok) return;
  room = switchedBlue.room;
  assert.equal(room.redTeam[0], null);
  assert.equal(room.blueTeam[2]?.userId, 'u1');

  // Switch to bench
  const switchedBench = joinRoomSlot(room, member, 'bench');
  assert.equal(switchedBench.ok, true);
  if (!switchedBench.ok) return;
  room = switchedBench.room;
  assert.equal(room.blueTeam[2], null);
  assert.equal(room.bench.length, 1);

  // Leave room
  room = removeMemberFromRoom(room, 'u1');
  assert.equal(room.bench.length, 0);
});

test('room invite supports inviting to red/blue/bench, updating team, and accepting into target team', async () => {
  const { addRoomInvite, acceptRoomInvite, removeRoomInvite } = await import('./scoring');
  const slots = createEmptyRoomSlots('half_3v3');
  let room: MatchRoom = {
    id: 'room_inv_1',
    title: '半场约战',
    courtNote: '东场',
    courtType: 'half',
    mode: 'half_3v3',
    teamSize: 3,
    benchLimit: 0,
    status: 'recruiting',
    creatorId: 'u1',
    creatorNickname: '假多夫',
    redTeam: slots.redTeam,
    blueTeam: slots.blueTeam,
    bench: [],
    invites: [],
    createdAt: '2026-11-26T10:00:00.000Z',
  };

  // Self invite rejected
  const selfInvite = addRoomInvite(room, {
    id: 'inv_self',
    inviterId: 'u1',
    inviterNickname: '假多夫',
    inviteeId: 'u1',
    inviteeNickname: '假多夫',
    inviteeJerseyNumber: '01',
    targetTeam: 'red',
    createdAt: '2026-11-26T10:01:00.000Z',
  });
  assert.equal(selfInvite.ok, false);

  // Invite u2 to red team
  const invRed = addRoomInvite(room, {
    id: 'inv_1',
    inviterId: 'u1',
    inviterNickname: '假多夫',
    inviteeId: 'u2',
    inviteeNickname: '强哥',
    inviteeJerseyNumber: '02',
    targetTeam: 'red',
    createdAt: '2026-11-26T10:01:00.000Z',
  });
  assert.equal(invRed.ok, true);
  if (!invRed.ok) return;
  room = invRed.room;
  assert.equal(room.invites?.length, 1);

  // Re-inviting u2 to blue replaces prior red invite cleanly
  const invBlue = addRoomInvite(room, {
    id: 'inv_2',
    inviterId: 'u1',
    inviterNickname: '假多夫',
    inviteeId: 'u2',
    inviteeNickname: '强哥',
    inviteeJerseyNumber: '02',
    targetTeam: 'blue',
    createdAt: '2026-11-26T10:02:00.000Z',
  });
  assert.equal(invBlue.ok, true);
  if (!invBlue.ok) return;
  room = invBlue.room;
  assert.equal(room.invites?.length, 1);
  assert.equal(room.invites?.[0].targetTeam, 'blue');

  // Wrong user cannot accept u2's invite
  const wrongAccept = acceptRoomInvite(room, 'inv_2', {
    userId: 'u3',
    nickname: 'pg one',
    jerseyNumber: '03',
    joinedAt: '2026-11-26T10:03:00.000Z',
  });
  assert.equal(wrongAccept.ok, false);

  // u2 accepts invite -> placed into blue team slot 0 and invite cleared
  const okAccept = acceptRoomInvite(room, 'inv_2', {
    userId: 'u2',
    nickname: '强哥',
    jerseyNumber: '02',
    joinedAt: '2026-11-26T10:03:00.000Z',
  });
  assert.equal(okAccept.ok, true);
  if (!okAccept.ok) return;
  room = okAccept.room;
  assert.equal(room.blueTeam[0]?.userId, 'u2');
  assert.equal(room.invites?.length, 0);

  // Inviting u2 to blue again while already in blue is rejected
  const dupBlue = addRoomInvite(room, {
    id: 'inv_3',
    inviterId: 'u1',
    inviterNickname: '假多夫',
    inviteeId: 'u2',
    inviteeNickname: '强哥',
    inviteeJerseyNumber: '02',
    targetTeam: 'blue',
    createdAt: '2026-11-26T10:04:00.000Z',
  });
  assert.equal(dupBlue.ok, false);

  // Remove invite helper works cleanly
  const invRedAgain = addRoomInvite(room, {
    id: 'inv_4',
    inviterId: 'u1',
    inviterNickname: '假多夫',
    inviteeId: 'u3',
    inviteeNickname: 'pg one',
    inviteeJerseyNumber: '03',
    targetTeam: 'red',
    createdAt: '2026-11-26T10:05:00.000Z',
  });
  assert.equal(invRedAgain.ok, true);
  if (!invRedAgain.ok) return;
  const cleared = removeRoomInvite(invRedAgain.room, 'inv_4');
  assert.equal(cleared.invites?.length, 0);
});

test('rooms persist across midnight and auto-expire exactly 2 hours past scheduledAt', async () => {
  const { isRoomExpired, pruneExpiredRooms } = await import('./scoring');
  const slots = createEmptyRoomSlots('half_3v3');
  const baseRoom: MatchRoom = {
    id: 'r_cross',
    title: '跨夜野球局',
    courtNote: '东场',
    courtType: 'half',
    mode: 'half_3v3',
    teamSize: 3,
    benchLimit: 0,
    status: 'recruiting',
    creatorId: 'u1',
    creatorNickname: '假多夫',
    redTeam: slots.redTeam,
    blueTeam: slots.blueTeam,
    bench: [],
    invites: [],
    // Scheduled at 2026-11-26 23:00 CST (15:00Z)
    scheduledAt: '2026-11-26T15:00:00.000Z',
    createdAt: '2026-11-26T12:00:00.000Z',
  };

  // At 2026-11-27 00:30 CST (16:30Z), past midnight but only 1.5h past scheduledAt -> still kept!
  const afterMidnight15h = new Date('2026-11-26T16:30:00.000Z');
  assert.equal(isRoomExpired(baseRoom, afterMidnight15h), false);

  // At 2026-11-27 01:00 CST (17:00Z), exactly 2 hours past scheduledAt -> expired!
  const twoHoursPast = new Date('2026-11-26T17:00:00.000Z');
  assert.equal(isRoomExpired(baseRoom, twoHoursPast), true);

  const futureRoom: MatchRoom = {
    ...baseRoom,
    id: 'r_tomorrow',
    scheduledAt: '2026-11-27T11:00:00.000Z',
  };
  const { activeRooms, removedCount } = pruneExpiredRooms([baseRoom, futureRoom], twoHoursPast);
  assert.equal(removedCount, 1);
  assert.equal(activeRooms.length, 1);
  assert.equal(activeRooms[0].id, 'r_tomorrow');
});

test('invite link builder and parser handle subpath URLs and reject invalid team params', async () => {
  const { buildRoomInviteLink, parseRoomInviteSearch } = await import('./scoring');
  const url = buildRoomInviteLink('https://example.com/yqhp/', {
    roomId: 'room_123',
    team: 'blue',
    inviteId: 'inv_9',
    inviteeAccount: 'YY04',
  });
  assert.equal(
    url,
    'https://example.com/yqhp/?inviteRoom=room_123&team=blue&inviteId=inv_9&invitee=YY04',
  );

  const parsed = parseRoomInviteSearch(new URL(url).search);
  assert.deepEqual(parsed, {
    roomId: 'room_123',
    team: 'blue',
    inviteId: 'inv_9',
    inviteeAccount: 'YY04',
  });

  assert.equal(parseRoomInviteSearch('?inviteRoom=room_123&team=invalid'), null);
});

test('room display state tracks waiting, full, auto-start playing, and 30-min expiry warning window', async () => {
  const {
    getRoomDisplayState,
    getRoomMinutesUntilExpiry,
    shouldAutoStartRoom,
  } = await import('./scoring');

  const slots = createEmptyRoomSlots('half_2v2');
  const m = (id: string) => ({
    userId: id,
    nickname: id,
    jerseyNumber: '01',
    joinedAt: '2026-11-26T10:00:00.000Z',
  });
  const room: MatchRoom = {
    id: 'r_state',
    title: '2v2测试',
    courtNote: '东场',
    courtType: 'half',
    mode: 'half_2v2',
    teamSize: 2,
    benchLimit: 0,
    status: 'recruiting',
    creatorId: 'u1',
    creatorNickname: 'u1',
    redTeam: [m('u1'), null],
    blueTeam: [m('u2'), null],
    bench: [],
    invites: [],
    scheduledAt: '2026-11-26T12:00:00.000Z',
    createdAt: '2026-11-26T10:00:00.000Z',
  };

  const beforeStart = new Date('2026-11-26T11:30:00.000Z');
  assert.equal(getRoomDisplayState(room, beforeStart), 'waiting');
  assert.equal(shouldAutoStartRoom(room, beforeStart), false);
  assert.equal(getRoomMinutesUntilExpiry(room, beforeStart), null);

  // Fill all starter slots -> full
  const fullRoom: MatchRoom = {
    ...room,
    redTeam: [m('u1'), m('u3')],
    blueTeam: [m('u2'), m('u4')],
  };
  assert.equal(getRoomDisplayState(fullRoom, beforeStart), 'full');

  // At scheduled time -> auto-starts as playing, but still >30m before expiry -> no expiry warning yet
  const atStart = new Date('2026-11-26T12:00:00.000Z');
  assert.equal(shouldAutoStartRoom(room, atStart), true);
  assert.equal(getRoomDisplayState(room, atStart), 'playing');
  assert.equal(getRoomMinutesUntilExpiry(room, atStart), null);

  // 1h40m after scheduled start -> 20 minutes remaining -> warning shown!
  const nearExpiry = new Date('2026-11-26T13:40:00.000Z');
  assert.equal(getRoomMinutesUntilExpiry(room, nearExpiry), 20);
});

test('profile update validation enforces unique account, jersey number 0-99, password length, and curated avatar colors', async () => {
  const { validateProfileUpdateInput } = await import('./scoring');
  const users = [
    { id: 'u1', account: 'YY01' },
    { id: 'u2', account: 'YY02' },
  ];

  // Duplicate account taken by another user rejected
  assert.equal(
    validateProfileUpdateInput({ account: 'yy02' }, users, 'u1').valid,
    false,
  );
  // Keeping own account allowed
  assert.equal(
    validateProfileUpdateInput(
      { account: 'YY01', jerseyNumber: '23', avatarBg: '#C60100', password: 'newpassword' },
      users,
      'u1',
    ).valid,
    true,
  );
  // Invalid jersey number rejected
  assert.equal(
    validateProfileUpdateInput({ jerseyNumber: '123' }, users, 'u1').valid,
    false,
  );
  // Invalid avatar color rejected
  assert.equal(
    validateProfileUpdateInput({ avatarBg: '#123456' }, users, 'u1').valid,
    false,
  );
});

test('anonymous top comment masks authorNickname as 匿名球友', () => {
  const player: PublicPlayer = {
    id: 'p1',
    account: 'YY08',
    nickname: '科比',
    jerseyNumber: '08',
    createdAt: '2026-11-26T00:00:00.000Z',
  };
  const comments: CommentRecord[] = [
    {
      id: 'c_anon',
      playerId: 'p1',
      authorId: 'u2',
      authorNickname: '强哥',
      anonymous: true,
      authorStars: 5,
      content: '今天手感火热！',
      likedBy: ['u3'],
      replies: [],
      createdAt: '2026-11-26T01:02:00.000Z',
    },
  ];
  const summary = computePlayerSummary(player, [], comments, null);
  assert.equal(summary.topComment?.authorNickname, '匿名球友');
  assert.equal(summary.topComment?.anonymous, true);
});

test('formatJerseyNumber pads single digits with leading zero and preserves two-digit numbers', async () => {
  const { formatJerseyNumber } = await import('./scoring');
  assert.equal(formatJerseyNumber('0'), '00');
  assert.equal(formatJerseyNumber('1'), '01');
  assert.equal(formatJerseyNumber('8'), '08');
  assert.equal(formatJerseyNumber('08'), '08');
  assert.equal(formatJerseyNumber('00'), '00');
  assert.equal(formatJerseyNumber('24'), '24');
  assert.equal(formatJerseyNumber(9), '09');
  assert.equal(formatJerseyNumber(''), '00');
});

test('getUpcomingSoonRooms filters rooms starting within 2 hours, excludes started/far rooms, and sorts soonest first', async () => {
  const { getUpcomingSoonRooms, formatUpcomingCountdown } = await import('./scoring');
  const now = new Date('2026-11-26T10:00:00.000Z');
  const slots = createEmptyRoomSlots('half_3v3');
  const makeRoom = (
    id: string,
    offsetMin: number,
    status: 'recruiting' | 'playing' = 'recruiting',
  ): MatchRoom => ({
    id,
    title: `Room ${id}`,
    courtNote: '东场',
    courtType: 'half',
    mode: 'half_3v3',
    teamSize: 3,
    benchLimit: 0,
    status,
    creatorId: 'u1',
    creatorNickname: '科比',
    redTeam: slots.redTeam,
    blueTeam: slots.blueTeam,
    bench: [],
    invites: [],
    scheduledAt: new Date(now.getTime() + offsetMin * 60_000).toISOString(),
    createdAt: new Date(now.getTime() - 30 * 60_000).toISOString(),
  });

  const rooms: MatchRoom[] = [
    makeRoom('past', -10), // already started -> excluded
    makeRoom('playing_early', 30, 'playing'), // already playing -> excluded
    makeRoom('in_90m', 90), // within 2h -> included (2nd)
    makeRoom('in_25m', 25), // within 2h -> included (1st)
    makeRoom('in_120m', 120), // exactly 2h -> included (3rd)
    makeRoom('in_125m', 125), // > 2h -> excluded
  ];

  const upcoming = getUpcomingSoonRooms(rooms, now);
  assert.deepEqual(
    upcoming.map((u) => u.room.id),
    ['in_25m', 'in_90m', 'in_120m'],
  );
  assert.deepEqual(
    upcoming.map((u) => u.urgency),
    ['imminent', 'soon', 'soon'],
  );
  assert.equal(formatUpcomingCountdown(25 * 60_000), '25分钟后开打');
  assert.equal(formatUpcomingCountdown(90 * 60_000), '1小时30分后开打');
  assert.equal(formatUpcomingCountdown(120 * 60_000), '2小时后开打');
  assert.equal(formatUpcomingCountdown(30_000), '1分钟内开打');
});

test('pruneAndCountOnlinePresence drops stale clients past TTL and counts active clients accurately', async () => {
  const { pruneAndCountOnlinePresence } = await import('./scoring');
  const now = 1_000_000;
  const entries = new Map<string, number>([
    ['user:u1', now - 5_000],
    ['client:c1', now - 25_000], // right on boundary -> still online
    ['client:stale', now - 25_001], // expired -> pruned
  ]);
  const count = pruneAndCountOnlinePresence(entries, now, 25_000);
  assert.equal(count, 2);
  assert.equal(entries.has('client:stale'), false);
  assert.equal(entries.has('user:u1'), true);
});

test('profile update validation supports nickname edits and rejects duplicate nicknames', async () => {
  const { validateProfileUpdateInput } = await import('./scoring');
  const existing = [
    { id: 'u1', account: 'YY01', nickname: '假多夫' },
    { id: 'u2', account: 'YY08', nickname: '科比' },
  ];

  const dup = validateProfileUpdateInput({ nickname: ' 科比 ' }, existing, 'u1');
  assert.equal(dup.valid, false);
  assert.equal(validateProfileUpdateInput({ nickname: '假多夫' }, existing, 'u1').valid, true);
  assert.equal(validateProfileUpdateInput({ nickname: '园区曼巴' }, existing, 'u1').valid, true);
  assert.equal(validateProfileUpdateInput({ nickname: '' }, existing, 'u1').valid, false);
});

test('getDefaultRoomScheduledAt picks today 17:30 before cutoff and tomorrow 17:30 after cutoff', async () => {
  const { getDefaultRoomScheduledAt } = await import('./scoring');

  const before = getDefaultRoomScheduledAt(new Date('2026-11-27T14:00:00+08:00'));
  assert.equal(before.getTime(), Date.parse('2026-11-27T17:30:00+08:00'));

  const exact = getDefaultRoomScheduledAt(new Date('2026-11-27T17:30:00+08:00'));
  assert.equal(exact.getTime(), Date.parse('2026-11-28T17:30:00+08:00'));

  const after = getDefaultRoomScheduledAt(new Date('2026-11-27T18:10:00+08:00'));
  assert.equal(after.getTime(), Date.parse('2026-11-28T17:30:00+08:00'));
});

test('leaveRoomWithHostTransfer passes host to earliest remaining member and dissolves when empty', async () => {
  const { leaveRoomWithHostTransfer } = await import('./scoring');
  const slots = createEmptyRoomSlots('half_3v3');
  slots.redTeam[0] = {
    userId: 'u1',
    nickname: '科比',
    jerseyNumber: '09',
    joinedAt: '2026-11-27T01:00:00Z',
  };
  slots.blueTeam[0] = {
    userId: 'u2',
    nickname: '老詹',
    jerseyNumber: '11',
    joinedAt: '2026-11-27T01:05:00Z',
  };
  slots.redTeam[1] = {
    userId: 'u3',
    nickname: '蜘蛛侠',
    jerseyNumber: '45',
    joinedAt: '2026-11-27T01:10:00Z',
  };

  const room: MatchRoom = {
    id: 'room_transfer',
    title: '园区测试局',
    courtNote: '东区1号场',
    courtType: 'half',
    mode: 'half_3v3',
    teamSize: 3,
    benchLimit: 0,
    status: 'recruiting',
    creatorId: 'u1',
    creatorNickname: '科比',
    redTeam: slots.redTeam,
    blueTeam: slots.blueTeam,
    bench: [],
    invites: [],
    createdAt: '2026-11-27T01:00:00Z',
  };

  const step1 = leaveRoomWithHostTransfer(room, 'u1');
  assert.equal(step1.dissolved, false);
  assert.equal(step1.room?.creatorId, 'u2');
  assert.equal(step1.room?.creatorNickname, '老詹');
  assert.equal(step1.newCreator?.userId, 'u2');

  const step2 = leaveRoomWithHostTransfer(step1.room!, 'u3');
  assert.equal(step2.dissolved, false);
  assert.equal(step2.room?.creatorId, 'u2');

  const step3 = leaveRoomWithHostTransfer(step2.room!, 'u2');
  assert.equal(step3.dissolved, true);
  assert.equal(step3.room, null);
});

test('formatRoomInviteShareText produces Chinese description with match info, time, and URL', async () => {
  const { formatRoomInviteShareText } = await import('./scoring');
  const slots = createEmptyRoomSlots('full_5v5');
  slots.redTeam[0] = {
    userId: 'u1',
    nickname: '科比',
    jerseyNumber: '09',
    joinedAt: '2026-11-27T05:00:00Z',
  };
  const room: MatchRoom = {
    id: 'room_share',
    title: '下班全场养生局',
    courtNote: '东区灯光场',
    courtType: 'full',
    mode: 'full_5v5',
    teamSize: 5,
    benchLimit: 4,
    status: 'recruiting',
    creatorId: 'u1',
    creatorNickname: '科比',
    redTeam: slots.redTeam,
    blueTeam: slots.blueTeam,
    bench: [],
    invites: [],
    scheduledAt: '2026-11-27T17:30:00+08:00',
    createdAt: '2026-11-27T05:00:00Z',
  };

  const url = 'http://124.221.147.57/yqhp/?inviteRoom=room_share&team=blue';
  const text = formatRoomInviteShareText(room, url, {
    team: 'blue',
    inviteeNickname: '老詹',
    inviterNickname: '科比',
    now: new Date('2026-11-27T14:00:00+08:00'),
  });

  assert.match(text, /下班全场养生局（全场 5v5）/);
  assert.match(text, /今天 17:30 开打/);
  assert.match(text, /东区灯光场/);
  assert.match(text, /房主：科比/);
  assert.match(text, /加入【蓝队】/);
  assert.ok(text.endsWith(url));
});

test('sortPlayerComments orders comments by bright (likes desc), latest, and earliest', async () => {
  const { sortPlayerComments } = await import('./scoring');
  const makeComment = (id: string, likes: number, createdAt: string): CommentRecord => ({
    id,
    playerId: 'p1',
    authorId: 'u1',
    authorNickname: '球手',
    authorStars: 5,
    content: id,
    likedBy: Array.from({ length: likes }, (_, i) => `u${i}`),
    replies: [],
    createdAt,
  });

  const c1 = makeComment('old_top', 5, '2026-11-26T01:00:00Z');
  const c2 = makeComment('mid_low', 1, '2026-11-26T02:00:00Z');
  const c3 = makeComment('new_top', 5, '2026-11-26T03:00:00Z');

  assert.deepEqual(
    sortPlayerComments([c1, c2, c3], 'bright').map((c) => c.id),
    ['new_top', 'old_top', 'mid_low'],
  );
  assert.deepEqual(
    sortPlayerComments([c1, c2, c3], 'latest').map((c) => c.id),
    ['new_top', 'mid_low', 'old_top'],
  );
  assert.deepEqual(
    sortPlayerComments([c1, c2, c3], 'earliest').map((c) => c.id),
    ['old_top', 'mid_low', 'new_top'],
  );
});

test('selectBrightComments picks top liked comments, or latest 2 when no comment has likes', async () => {
  const { selectBrightComments, getRemainingReplyCount } = await import('./scoring');
  const makeComment = (id: string, likes: number, createdAt: string): CommentRecord => ({
    id,
    playerId: 'p1',
    authorId: 'u1',
    authorNickname: '球手',
    authorStars: 5,
    content: id,
    likedBy: Array.from({ length: likes }, (_, i) => `u${i}`),
    replies: [],
    createdAt,
  });

  // Empty list
  assert.deepEqual(selectBrightComments([]), []);

  // No likes at all -> default to latest 2
  const u1 = makeComment('u1', 0, '2026-11-26T01:00:00Z');
  const u2 = makeComment('u2', 0, '2026-11-26T02:00:00Z');
  const u3 = makeComment('u3', 0, '2026-11-26T03:00:00Z');
  assert.deepEqual(
    selectBrightComments([u1, u2, u3]).map((c) => c.id),
    ['u3', 'u2'],
  );

  // Only 1 unliked comment -> returns that 1
  assert.deepEqual(
    selectBrightComments([u1]).map((c) => c.id),
    ['u1'],
  );

  // Has liked comments -> only returns liked ones sorted by likes desc (capped at 3)
  const l1 = makeComment('l1', 1, '2026-11-26T01:00:00Z');
  const l2 = makeComment('l2', 5, '2026-11-26T02:00:00Z');
  const l3 = makeComment('l3', 3, '2026-11-26T03:00:00Z');
  const l4 = makeComment('l4', 2, '2026-11-26T04:00:00Z');
  assert.deepEqual(
    selectBrightComments([u3, l1, l2, l3, l4]).map((c) => c.id),
    ['l2', 'l3', 'l4'],
  );

  // Single liked comment among unliked ones -> returns only the liked comment
  assert.deepEqual(
    selectBrightComments([u1, u2, l1]).map((c) => c.id),
    ['l1'],
  );

  // Remaining reply count subtracts the already displayed reply
  assert.equal(getRemainingReplyCount(2, 1), 1);
  assert.equal(getRemainingReplyCount(5, 1), 4);
  assert.equal(getRemainingReplyCount(1, 1), 0);
  assert.equal(getRemainingReplyCount(0, 1), 0);
});

test('weekly Monday 00:00 Shanghai reset preserves same-week data and resets at Monday rollover', async () => {
  const { getMsUntilShanghaiMondayMidnight, shouldResetWeeklyData } = await import('./scoring');

  // 2026-11-27 is Friday (belongs to week starting Monday 2026-11-23)
  const storedFriday = '2026-11-27';
  const saturday = new Date('2026-11-28T10:00:00+08:00');
  const sundayBeforeMidnight = new Date('2026-11-29T23:59:59+08:00');
  const mondayAtMidnight = new Date('2026-11-30T00:00:00+08:00');

  assert.equal(shouldResetWeeklyData(storedFriday, saturday), false);
  assert.equal(shouldResetWeeklyData(storedFriday, sundayBeforeMidnight), false);
  assert.equal(shouldResetWeeklyData(storedFriday, mondayAtMidnight), true);

  assert.equal(getMsUntilShanghaiMondayMidnight(sundayBeforeMidnight), 1000);
  assert.equal(getMsUntilShanghaiMondayMidnight(mondayAtMidnight), 7 * 24 * 60 * 60 * 1000);
});

test('updateRoomModeAndBench supports expanding, sparse-slot shrinking, capacity blocking, playing lock, and bench invite cleanup', async () => {
  const { getRoomModeChangeBlockReason, resizeTeamSlots, updateRoomModeAndBench } = await import(
    './scoring'
  );
  const now = new Date('2026-11-30T14:00:00+08:00');
  const futureSchedule = '2026-11-30T17:30:00+08:00';
  const makeMember = (id: string, nickname: string) => ({
    userId: id,
    nickname,
    jerseyNumber: '08',
    joinedAt: '2026-11-30T13:00:00+08:00',
  });

  // 1. Expand half_3v3 -> full_5v5 preserves positions and defaults benchLimit to 10 (5 per team)
  const base3v3Slots = createEmptyRoomSlots('half_3v3');
  base3v3Slots.redTeam[0] = makeMember('u1', '科比');
  base3v3Slots.blueTeam[2] = makeMember('u2', '老詹');
  const room3v3: MatchRoom = {
    id: 'room_mode_1',
    title: '园区局',
    courtNote: '东场',
    courtType: 'half',
    mode: 'half_3v3',
    teamSize: 3,
    benchLimit: 0,
    status: 'recruiting',
    creatorId: 'u1',
    creatorNickname: '科比',
    redTeam: base3v3Slots.redTeam,
    blueTeam: base3v3Slots.blueTeam,
    bench: [],
    invites: [],
    scheduledAt: futureSchedule,
    createdAt: '2026-11-30T13:00:00+08:00',
  };

  const expanded = updateRoomModeAndBench(room3v3, { mode: 'full_5v5' }, now);
  assert.equal(expanded.ok, true);
  if (!expanded.ok) return;
  assert.equal(expanded.room.mode, 'full_5v5');
  assert.equal(expanded.room.courtType, 'full');
  assert.equal(expanded.room.teamSize, 5);
  assert.equal(expanded.room.benchLimit, 10);
  assert.equal(expanded.room.redTeam.length, 5);
  assert.equal(expanded.room.redTeam[0]?.userId, 'u1');
  assert.equal(expanded.room.blueTeam[2]?.userId, 'u2');

  // 2. Sparse-slot shrink preserves in-range slots and packs overflow members into earliest empty slots
  const sparse = resizeTeamSlots(
    [makeMember('r0', '甲'), null, null, null, makeMember('r4', '乙')],
    3,
  );
  assert.deepEqual(
    sparse.map((m) => m?.userId ?? null),
    ['r0', 'r4', null],
  );
  const keepInRange = resizeTeamSlots(
    [null, makeMember('b1', '丙'), makeMember('b2', '丁'), null, null],
    3,
  );
  assert.deepEqual(
    keepInRange.map((m) => m?.userId ?? null),
    [null, 'b1', 'b2'],
  );

  // 3. Shrink full_5v5 -> half_3v3 clears bench invites while preserving red/blue invites
  const room5v5WithInvites: MatchRoom = {
    ...expanded.room,
    redTeam: [makeMember('u1', '科比'), null, null, null, makeMember('u3', '库里')],
    blueTeam: [null, makeMember('u2', '老詹'), makeMember('u4', '杜兰特'), null, null],
    invites: [
      {
        id: 'inv_bench',
        inviterId: 'u1',
        inviterNickname: '科比',
        inviteeId: 'u8',
        inviteeNickname: '强哥',
        inviteeJerseyNumber: '91',
        targetTeam: 'bench',
        createdAt: '2026-11-30T13:10:00+08:00',
      },
      {
        id: 'inv_blue',
        inviterId: 'u1',
        inviterNickname: '科比',
        inviteeId: 'u9',
        inviteeNickname: '刀郎',
        inviteeJerseyNumber: '30',
        targetTeam: 'blue',
        createdAt: '2026-11-30T13:12:00+08:00',
      },
    ],
  };
  const shrunk = updateRoomModeAndBench(room5v5WithInvites, { mode: 'half_3v3' }, now);
  assert.equal(shrunk.ok, true);
  if (!shrunk.ok) return;
  assert.equal(shrunk.room.mode, 'half_3v3');
  assert.equal(shrunk.room.courtType, 'half');
  assert.equal(shrunk.room.benchLimit, 0);
  assert.deepEqual(
    shrunk.room.redTeam.map((m) => m?.userId ?? null),
    ['u1', 'u3', null],
  );
  assert.deepEqual(
    shrunk.room.blueTeam.map((m) => m?.userId ?? null),
    [null, 'u2', 'u4'],
  );
  assert.deepEqual(
    (shrunk.room.invites ?? []).map((inv) => inv.id),
    ['inv_blue'],
  );

  // 4. Setting full_5v5 benchLimit to 0 also clears bench invites
  const zeroBench = updateRoomModeAndBench(room5v5WithInvites, { benchLimit: 0 }, now);
  assert.equal(zeroBench.ok, true);
  if (!zeroBench.ok) return;
  assert.equal(zeroBench.room.benchLimit, 0);
  assert.deepEqual(
    (zeroBench.room.invites ?? []).map((inv) => inv.id),
    ['inv_blue'],
  );

  // 5. Capacity & bench occupancy block shrinking
  const crowdedRoom: MatchRoom = {
    ...expanded.room,
    redTeam: [
      makeMember('u1', '一'),
      makeMember('u2', '二'),
      makeMember('u3', '三'),
      makeMember('u4', '四'),
      null,
    ],
  };
  assert.match(getRoomModeChangeBlockReason(crowdedRoom, 'half_3v3', now) ?? '', /红队已有 4 人/);
  assert.equal(updateRoomModeAndBench(crowdedRoom, { mode: 'half_3v3' }, now).ok, false);
  assert.equal(updateRoomModeAndBench(crowdedRoom, { mode: 'half_4v4' }, now).ok, true);

  const benchOccupiedRoom: MatchRoom = {
    ...expanded.room,
    bench: [makeMember('u7', '替补哥')],
  };
  assert.match(
    getRoomModeChangeBlockReason(benchOccupiedRoom, 'half_4v4', now) ?? '',
    /轮换席已有 1 人/,
  );
  assert.equal(updateRoomModeAndBench(benchOccupiedRoom, { mode: 'half_4v4' }, now).ok, false);

  // 6. Playing room locks mode change (both explicit status='playing' and past scheduledAt)
  const playingRoom: MatchRoom = { ...room3v3, status: 'playing' };
  assert.match(getRoomModeChangeBlockReason(playingRoom, 'half_4v4', now) ?? '', /已开打/);
  assert.equal(updateRoomModeAndBench(playingRoom, { mode: 'half_4v4' }, now).ok, false);

  const autoStartedRoom: MatchRoom = {
    ...room3v3,
    scheduledAt: '2026-11-30T13:30:00+08:00',
  };
  assert.match(getRoomModeChangeBlockReason(autoStartedRoom, 'half_4v4', now) ?? '', /已开打/);
  assert.equal(updateRoomModeAndBench(autoStartedRoom, { mode: 'half_4v4' }, now).ok, false);
});

test('admin RBAC helpers enforce two-tier permission matrix accurately', async () => {
  const { isAdminRole, canManageTargetAccount } = await import('./scoring');

  assert.equal(isAdminRole('super_admin'), true);
  assert.equal(isAdminRole('admin'), true);
  assert.equal(isAdminRole('player'), false);
  assert.equal(isAdminRole(undefined), false);

  const superAdmin = { id: 'sa', role: 'super_admin' as const, hiddenFromRoster: true };
  const adminA = { id: 'a1', role: 'admin' as const, hiddenFromRoster: false };
  const adminB = { id: 'a2', role: 'admin' as const, hiddenFromRoster: false };
  const player1 = { id: 'p1', role: 'player' as const, hiddenFromRoster: false };

  // super_admin can edit/delete/change_role on both player and admin, but cannot delete or demote self
  assert.equal(canManageTargetAccount(superAdmin, player1, 'edit').allowed, true);
  assert.equal(canManageTargetAccount(superAdmin, player1, 'delete').allowed, true);
  assert.equal(canManageTargetAccount(superAdmin, player1, 'change_role').allowed, true);
  assert.equal(canManageTargetAccount(superAdmin, adminA, 'edit').allowed, true);
  assert.equal(canManageTargetAccount(superAdmin, adminA, 'delete').allowed, true);
  assert.equal(canManageTargetAccount(superAdmin, adminA, 'change_role').allowed, true);
  assert.equal(canManageTargetAccount(superAdmin, superAdmin, 'edit').allowed, true);
  assert.equal(canManageTargetAccount(superAdmin, superAdmin, 'delete').allowed, false);
  assert.equal(canManageTargetAccount(superAdmin, superAdmin, 'change_role').allowed, false);

  // admin can edit/delete player, but cannot change_role or manage other admins / super_admin / delete self
  assert.equal(canManageTargetAccount(adminA, player1, 'edit').allowed, true);
  assert.equal(canManageTargetAccount(adminA, player1, 'delete').allowed, true);
  assert.equal(canManageTargetAccount(adminA, player1, 'change_role').allowed, false);
  assert.equal(canManageTargetAccount(adminA, adminB, 'edit').allowed, false);
  assert.equal(canManageTargetAccount(adminA, adminB, 'delete').allowed, false);
  assert.equal(canManageTargetAccount(adminA, superAdmin, 'edit').allowed, false);
  assert.equal(canManageTargetAccount(adminA, superAdmin, 'delete').allowed, false);
  assert.equal(canManageTargetAccount(adminA, adminA, 'delete').allowed, false);

  // player cannot manage anyone
  assert.equal(canManageTargetAccount(player1, player1, 'edit').allowed, false);
  assert.equal(canManageTargetAccount(player1, player1, 'delete').allowed, false);
});

test('validateAdminCreateUserInput checks nickname, account, password, jersey number, and avatar color', async () => {
  const { validateAdminCreateUserInput } = await import('./scoring');
  const existing = [{ account: 'YY01', nickname: '假多夫' }];

  assert.equal(
    validateAdminCreateUserInput(
      {
        nickname: '园区新秀',
        account: 'YY99',
        password: 'password99',
        jerseyNumber: '88',
        avatarBg: '#C60100',
      },
      existing,
    ).valid,
    true,
  );
  assert.equal(
    validateAdminCreateUserInput(
      {
        nickname: '假多夫',
        account: 'YY99',
        password: 'password99',
      },
      existing,
    ).valid,
    false,
  );
  assert.equal(
    validateAdminCreateUserInput(
      {
        nickname: '园区新秀',
        account: 'YY99',
        password: 'password99',
        jerseyNumber: '999',
      },
      existing,
    ).valid,
    false,
  );
  assert.equal(
    validateAdminCreateUserInput(
      {
        nickname: '园区新秀',
        account: 'YY99',
        password: 'password99',
        avatarBg: '#FFFFFF',
      },
      existing,
    ).valid,
    false,
  );
});

test('archiveExpiredRooms archives rooms 2 hours past startedAt and canManageRoom checks host/admin roles', async () => {
  const { archiveExpiredRooms, canManageRoom, isRoomStarted } = await import('./scoring');
  const slots = createEmptyRoomSlots('half_2v2');
  const startedRoom: MatchRoom = {
    id: 'r_arch',
    title: '早场归档局',
    courtNote: '东场',
    courtType: 'half',
    mode: 'half_2v2',
    teamSize: 2,
    benchLimit: 0,
    status: 'playing',
    creatorId: 'host_1',
    creatorNickname: '房主',
    redTeam: slots.redTeam,
    blueTeam: slots.blueTeam,
    bench: [],
    invites: [],
    scheduledAt: '2026-11-30T11:00:00.000Z',
    startedAt: '2026-11-30T10:00:00.000Z',
    createdAt: '2026-11-30T09:30:00.000Z',
  };

  assert.equal(isRoomStarted(startedRoom, new Date('2026-11-30T10:30:00.000Z')), true);
  assert.equal(canManageRoom({ id: 'host_1', role: 'player' }, startedRoom), true);
  assert.equal(canManageRoom({ id: 'other', role: 'admin' }, startedRoom), true);
  assert.equal(canManageRoom({ id: 'sa', role: 'super_admin' }, startedRoom), true);
  assert.equal(canManageRoom({ id: 'other', role: 'player' }, startedRoom), false);

  // 1h59m after startedAt -> still active
  const beforeEnd = archiveExpiredRooms([startedRoom], new Date('2026-11-30T11:59:00.000Z'));
  assert.equal(beforeEnd.activeRooms.length, 1);
  assert.equal(beforeEnd.archivedRooms.length, 0);

  // 2h after startedAt -> archived with status='ended'
  const atEnd = archiveExpiredRooms([startedRoom], new Date('2026-11-30T12:00:00.000Z'));
  assert.equal(atEnd.activeRooms.length, 0);
  assert.equal(atEnd.archivedRooms.length, 1);
  assert.equal(atEnd.archivedRooms[0].status, 'ended');
  assert.equal(atEnd.archivedRooms[0].endedAt, '2026-11-30T12:00:00.000Z');

  // Dining room expires 1 hour past startedAt and strips diningOpenInviteToken
  const diningRoom: MatchRoom = {
    ...startedRoom,
    id: 'r_dining_arch',
    roomKind: 'dining',
    mode: 'dining',
    diningCapacity: 6,
    diningCostMode: 'aa',
    diningOpenInviteToken: 'secret-open-token-should-strip',
    diningMembers: [],
  };
  const diningBefore = archiveExpiredRooms([diningRoom], new Date('2026-11-30T10:59:00.000Z'));
  assert.equal(diningBefore.activeRooms.length, 1);
  assert.equal(diningBefore.archivedRooms.length, 0);

  const diningAtEnd = archiveExpiredRooms([diningRoom], new Date('2026-11-30T11:00:00.000Z'));
  assert.equal(diningAtEnd.activeRooms.length, 0);
  assert.equal(diningAtEnd.archivedRooms.length, 1);
  assert.equal(diningAtEnd.archivedRooms[0].status, 'ended');
  assert.equal(diningAtEnd.archivedRooms[0].diningOpenInviteToken, undefined);
});

test('getRatingDateKey and computePlayerSummary scope myStars to today while accumulating multi-day weekly ratings', async () => {
  const { computePlayerSummary, getRatingDateKey } = await import('./scoring');

  // Legacy record without ratingDate derives Asia/Shanghai date from updatedAt
  assert.equal(
    getRatingDateKey({ updatedAt: '2026-12-01T17:00:00.000Z' }), // 2026-12-02 01:00+08:00
    '2026-12-02',
  );
  assert.equal(
    getRatingDateKey({ ratingDate: '2026-12-01', updatedAt: '2026-12-01T17:00:00.000Z' }),
    '2026-12-01',
  );

  const player = {
    id: 'p_target',
    account: 'YY08',
    nickname: '科比',
    jerseyNumber: '08',
    createdAt: '2026-11-01T00:00:00.000Z',
  };

  const ratings = [
    {
      id: 'r_day1',
      playerId: 'p_target',
      authorId: 'u_me',
      stars: 5, // 10分
      ratingDate: '2026-12-01',
      updatedAt: '2026-12-01T12:00:00.000+08:00',
    },
    {
      id: 'r_day2',
      playerId: 'p_target',
      authorId: 'u_me',
      stars: 3, // 6分
      ratingDate: '2026-12-02',
      updatedAt: '2026-12-02T12:00:00.000+08:00',
    },
  ];

  // Viewing on Day 2: averageScore = (10 + 6) / 2 = 8.0, ratingCount = 2, myStars = 3, myWeeklyRatingCount = 2
  const day2Summary = computePlayerSummary(player, ratings, [], 'u_me', '2026-12-02');
  assert.equal(day2Summary.ratingCount, 2);
  assert.equal(day2Summary.averageScore, 8);
  assert.equal(day2Summary.myStars, 3);
  assert.equal(day2Summary.myWeeklyRatingCount, 2);

  // Viewing on Day 3 before rating Day 3: myStars is null, myWeeklyRatingCount is still 2
  const day3Summary = computePlayerSummary(player, ratings, [], 'u_me', '2026-12-03');
  assert.equal(day3Summary.ratingCount, 2);
  assert.equal(day3Summary.averageScore, 8);
  assert.equal(day3Summary.myStars, null);
  assert.equal(day3Summary.myWeeklyRatingCount, 2);
});

test('super_admin has supreme room management authority while ordinary admin cannot manage others dining rooms', async () => {
  const { canDeleteRoomHistory, canKickRoomMember, canManageRoom } = await import('./scoring');

  const superAdmin = { id: 'system_super_admin', role: 'super_admin' as const };
  const admin = { id: 'u_admin', role: 'admin' as const };
  const host = { id: 'u_host', role: 'player' as const };
  const member = { id: 'u_member', role: 'player' as const };

  const diningRoom: MatchRoom = {
    id: 'room_dining_perm',
    roomKind: 'dining',
    title: '烤肉局',
    courtNote: '西街烤肉',
    courtType: 'dining',
    mode: 'dining',
    teamSize: 0,
    benchLimit: 0,
    status: 'recruiting',
    creatorId: host.id,
    creatorNickname: '房主',
    redTeam: [],
    blueTeam: [],
    bench: [],
    diningCapacity: 6,
    diningCostMode: 'aa',
    diningMembers: [
      { userId: host.id, nickname: '房主', jerseyNumber: '01', joinedAt: '2026-12-02T10:00:00Z' },
      { userId: member.id, nickname: '饭友', jerseyNumber: '02', joinedAt: '2026-12-02T10:05:00Z' },
    ],
    createdAt: '2026-12-02T10:00:00Z',
    scheduledAt: '2026-12-02T18:00:00Z',
  };

  assert.equal(canManageRoom(host, diningRoom), true);
  assert.equal(canManageRoom(superAdmin, diningRoom), true);
  assert.equal(canManageRoom(admin, diningRoom), false);
  assert.equal(canManageRoom(member, diningRoom), false);

  // super_admin can kick regular dining members, but cannot individually kick the dining host
  const beforeStart = new Date('2026-12-02T12:00:00Z');
  assert.equal(canKickRoomMember(superAdmin, diningRoom, member.id, beforeStart), true);
  assert.equal(canKickRoomMember(superAdmin, diningRoom, host.id, beforeStart), false);
  assert.equal(canKickRoomMember(host, diningRoom, member.id, beforeStart), true);
  assert.equal(canKickRoomMember(host, diningRoom, host.id, beforeStart), false);
  assert.equal(canKickRoomMember(admin, diningRoom, member.id, beforeStart), false);

  // Only super_admin can delete archived room history
  assert.equal(canDeleteRoomHistory(superAdmin), true);
  assert.equal(canDeleteRoomHistory(admin), false);
  assert.equal(canDeleteRoomHistory(host), false);
  assert.equal(canDeleteRoomHistory(null), false);
});

test('sortLeaderboard enforces MIN_RANKED_RATINGS threshold on highest and lowest modes while marking belowThreshold', () => {
  assert.equal(MIN_RANKED_RATINGS, 3);
  const base: PublicPlayer = {
    id: 'p0',
    account: 'TH00',
    nickname: '测试',
    jerseyNumber: '10',
    createdAt: '2026-11-26T00:00:00.000Z',
  };

  const qualifiedMid = computePlayerSummary(
    { ...base, id: 'q_mid', account: 'TH01', nickname: '稳健哥' },
    [
      { id: 'r1', playerId: 'q_mid', authorId: 'u1', stars: 4, updatedAt: '2026-11-26T01:00:00Z' },
      { id: 'r2', playerId: 'q_mid', authorId: 'u2', stars: 4, updatedAt: '2026-11-26T01:00:00Z' },
      { id: 'r3', playerId: 'q_mid', authorId: 'u3', stars: 4, updatedAt: '2026-11-26T01:00:00Z' },
    ],
    [],
    null,
  );
  const unqualifiedPerfect = computePlayerSummary(
    { ...base, id: 'u_perf', account: 'TH02', nickname: '一票满分' },
    [{ id: 'r4', playerId: 'u_perf', authorId: 'u1', stars: 5, updatedAt: '2026-11-26T01:00:00Z' }],
    [],
    null,
  );
  const unqualifiedLow = computePlayerSummary(
    { ...base, id: 'u_low', account: 'TH03', nickname: '两票低分' },
    [
      { id: 'r5', playerId: 'u_low', authorId: 'u1', stars: 1, updatedAt: '2026-11-26T01:00:00Z' },
      { id: 'r6', playerId: 'u_low', authorId: 'u2', stars: 1, updatedAt: '2026-11-26T01:00:00Z' },
    ],
    [],
    null,
  );
  const zeroRated = computePlayerSummary(
    { ...base, id: 'u_zero', account: 'TH04', nickname: '零分样本' },
    [],
    [],
    null,
  );

  const byHighest = sortLeaderboard(
    [unqualifiedPerfect, zeroRated, unqualifiedLow, qualifiedMid],
    'highest',
  );
  assert.equal(byHighest[0].id, 'q_mid');
  assert.equal(byHighest[0].belowThreshold, false);
  assert.equal(byHighest[1].id, 'u_perf');
  assert.equal(byHighest[1].belowThreshold, true);
  assert.equal(byHighest[2].id, 'u_low');
  assert.equal(byHighest[2].belowThreshold, true);
  assert.equal(byHighest[3].id, 'u_zero');
  assert.equal(byHighest[3].belowThreshold, true);

  const byLowest = sortLeaderboard(
    [unqualifiedLow, zeroRated, unqualifiedPerfect, qualifiedMid],
    'lowest',
  );
  assert.equal(byLowest[0].id, 'q_mid');
  assert.equal(byLowest[0].belowThreshold, false);
  assert.equal(byLowest[1].id, 'u_low');
  assert.equal(byLowest[1].belowThreshold, true);
  assert.equal(byLowest[2].id, 'u_perf');
  assert.equal(byLowest[2].belowThreshold, true);
  assert.equal(byLowest[3].id, 'u_zero');
  assert.equal(byLowest[3].belowThreshold, true);

  const byHeat = sortLeaderboard(
    [unqualifiedLow, zeroRated, unqualifiedPerfect, qualifiedMid],
    'heat',
  );
  assert.equal(byHeat.every((p) => p.belowThreshold === false), true);
});

test('isRosterUser, formatJerseyNumber, and isValidBootstrapResponse support spectators and resetAt', () => {
  assert.equal(isRosterUser({ role: 'player' }), true);
  assert.equal(isRosterUser({ role: 'admin' }), true);
  assert.equal(isRosterUser({ role: 'super_admin', hiddenFromRoster: true }), false);
  assert.equal(isRosterUser({ role: 'spectator' }), false);

  assert.equal(formatJerseyNumber('--'), '--');
  assert.equal(formatJerseyNumber('3'), '03');
  assert.equal(formatJerseyNumber('23'), '23');

  assert.equal(
    isValidBootstrapResponse({
      currentDate: '2026-12-02',
      resetAt: '2026-12-07T00:00:00+08:00',
      players: [],
      commentsByPlayer: {},
      rooms: [],
    }),
    true,
  );
  assert.equal(
    isValidBootstrapResponse({
      currentDate: '2026-12-02',
      msUntilReset: 1000,
      players: [],
      commentsByPlayer: {},
      rooms: [],
    }),
    true,
  );
  assert.equal(
    isValidBootstrapResponse({
      currentDate: '2026-12-02',
      players: [],
      commentsByPlayer: {},
      rooms: [],
    }),
    false,
  );
});

test('sortActiveRoomsBySchedule orders upcoming rooms by soonest scheduledAt first and places playing rooms after', () => {
  const ordered = sortActiveRoomsBySchedule([
    {
      id: 'room_playing_older',
      status: 'playing' as const,
      scheduledAt: '2026-12-02T09:00:00.000Z',
      createdAt: '2026-12-02T06:00:00.000Z',
    },
    {
      id: 'room_tomorrow',
      status: 'recruiting' as const,
      scheduledAt: '2026-12-03T09:30:00.000Z',
      createdAt: '2026-12-02T10:00:00.000Z',
    },
    {
      id: 'room_soon',
      status: 'recruiting' as const,
      scheduledAt: '2026-12-02T11:30:00.000Z',
      createdAt: '2026-12-02T08:00:00.000Z',
    },
    {
      id: 'room_playing_recent',
      status: 'playing' as const,
      scheduledAt: '2026-12-02T10:30:00.000Z',
      createdAt: '2026-12-02T07:30:00.000Z',
    },
    {
      id: 'room_later_today',
      status: 'recruiting' as const,
      scheduledAt: '2026-12-02T13:00:00.000Z',
      createdAt: '2026-12-02T09:00:00.000Z',
    },
    {
      id: 'room_soon_earlier_created',
      status: 'recruiting' as const,
      scheduledAt: '2026-12-02T11:30:00.000Z',
      createdAt: '2026-12-02T07:00:00.000Z',
    },
  ]);

  assert.deepEqual(
    ordered.map((r) => r.id),
    [
      'room_soon_earlier_created',
      'room_soon',
      'room_later_today',
      'room_tomorrow',
      'room_playing_recent',
      'room_playing_older',
    ],
  );
});

test('5v5 bench supports custom per-team limit (0-10), red/blue bench selection, switching, and invite links', async () => {
  const {
    addRoomInvite,
    buildRoomInviteLink,
    BENCH_DEFAULT_PER_TEAM,
    BENCH_PER_TEAM_PRESETS,
    createEmptyRoomSlots,
    getAvailableSlotsForTeam,
    getBenchMembersBySide,
    getMemberRoomTeam,
    isValidBenchLimit,
    joinRoomSlot,
    parseRoomInviteSearch,
    updateRoomModeAndBench,
  } = await import('./scoring');

  assert.equal(BENCH_DEFAULT_PER_TEAM, 5);
  assert.deepEqual([...BENCH_PER_TEAM_PRESETS], [0, 3, 5, 7]);

  // Validation: 0..20 even numbers are valid; odd or out-of-range invalid
  assert.equal(isValidBenchLimit(0), true);
  assert.equal(isValidBenchLimit(10), true);
  assert.equal(isValidBenchLimit(20), true);
  assert.equal(isValidBenchLimit(3), false);
  assert.equal(isValidBenchLimit(22), false);
  assert.equal(isValidBenchLimit(-2), false);

  const slots = createEmptyRoomSlots('full_5v5');
  let room: MatchRoom = {
    id: 'room_5v5_custom_bench',
    title: '5v5红蓝替补测试',
    courtNote: '东区1号场',
    courtType: 'full',
    mode: 'full_5v5',
    teamSize: 5,
    benchLimit: 2, // 1 per team
    status: 'recruiting',
    creatorId: 'u_host',
    creatorNickname: '房主',
    redTeam: slots.redTeam,
    blueTeam: slots.blueTeam,
    bench: [],
    invites: [],
    createdAt: '2026-12-03T01:00:00.000Z',
    scheduledAt: '2026-12-03T10:00:00.000Z',
  };

  const makeMember = (id: string, nickname: string) => ({
    userId: id,
    nickname,
    jerseyNumber: '01',
    joinedAt: '2026-12-03T01:05:00.000Z',
  });

  // Join red bench
  const jRed1 = joinRoomSlot(room, makeMember('u1', '红替1'), 'bench_red');
  assert.equal(jRed1.ok, true);
  if (!jRed1.ok) return;
  room = jRed1.room;
  assert.equal(getMemberRoomTeam(room, 'u1'), 'bench_red');
  assert.equal(getAvailableSlotsForTeam(room, 'bench_red'), 0);
  assert.equal(getAvailableSlotsForTeam(room, 'bench_blue'), 1);

  // Red bench is now full (1/1), second red bench join rejected
  const jRed2 = joinRoomSlot(room, makeMember('u2', '红替2'), 'bench_red');
  assert.equal(jRed2.ok, false);

  // u1 switches from red bench to blue bench cleanly
  const switchToBlue = joinRoomSlot(room, makeMember('u1', '红替1'), 'bench_blue');
  assert.equal(switchToBlue.ok, true);
  if (!switchToBlue.ok) return;
  room = switchToBlue.room;
  assert.equal(getMemberRoomTeam(room, 'u1'), 'bench_blue');
  assert.equal(getBenchMembersBySide(room).red.length, 0);
  assert.equal(getBenchMembersBySide(room).blue.length, 1);

  // Legacy 'bench' join auto-assigns to side with capacity (red)
  const jLegacy = joinRoomSlot(room, makeMember('u2', '兼容替补'), 'bench');
  assert.equal(jLegacy.ok, true);
  if (!jLegacy.ok) return;
  room = jLegacy.room;
  assert.equal(getMemberRoomTeam(room, 'u2'), 'bench_red');

  // Expand custom bench limit to 10 per team (20 total)
  const expanded = updateRoomModeAndBench(room, { benchLimit: 20 }, new Date('2026-12-03T02:00:00.000Z'));
  assert.equal(expanded.ok, true);
  if (!expanded.ok) return;
  room = expanded.room;
  assert.equal(room.benchLimit, 20);
  assert.equal(getAvailableSlotsForTeam(room, 'bench_red'), 9);
  assert.equal(getAvailableSlotsForTeam(room, 'bench_blue'), 9);

  // Add second red bench member -> shrinking to 1 per team (2 total) should be blocked by red bench count
  const jRedExtra = joinRoomSlot(room, makeMember('u3', '红替2'), 'bench_red');
  assert.equal(jRedExtra.ok, true);
  if (!jRedExtra.ok) return;
  room = jRedExtra.room;

  const shrinkBlocked = updateRoomModeAndBench(room, { benchLimit: 2 }, new Date('2026-12-03T02:00:00.000Z'));
  assert.equal(shrinkBlocked.ok, false);

  // Inviting to bench_red / bench_blue & link parsing
  const invBlue = addRoomInvite(room, {
    id: 'inv_b_blue',
    inviterId: 'u_host',
    inviterNickname: '房主',
    inviteeId: 'u4',
    inviteeNickname: '蓝替受邀',
    inviteeJerseyNumber: '04',
    targetTeam: 'bench_blue',
    createdAt: '2026-12-03T02:00:00.000Z',
  });
  assert.equal(invBlue.ok, true);

  const linkRed = buildRoomInviteLink('https://example.com/yqhp/', {
    roomId: room.id,
    team: 'bench_red',
  });
  const parsedRed = parseRoomInviteSearch(new URL(linkRed).search);
  assert.deepEqual(parsedRed, {
    roomId: room.id,
    team: 'bench_red',
    inviteId: undefined,
    inviteeAccount: undefined,
  });

  const linkBlue = buildRoomInviteLink('https://example.com/yqhp/', {
    roomId: room.id,
    team: 'bench_blue',
  });
  const parsedBlue = parseRoomInviteSearch(new URL(linkBlue).search);
  assert.equal(parsedBlue?.team, 'bench_blue');
});

test('getRecentEndedMatchBannerState labels same-day as 刚结束, next-morning as 昨晚结束, and hides at next-day 12:00 CST', async () => {
  const { getRecentEndedMatchBannerState } = await import('./scoring');

  const endedAt = '2026-12-03T20:30:00+08:00';

  // Same day evening -> 刚结束
  const sameDay = getRecentEndedMatchBannerState(endedAt, new Date('2026-12-03T21:15:00+08:00'));
  assert.equal(sameDay.visible, true);
  if (sameDay.visible) assert.equal(sameDay.label, '刚结束');

  // After midnight (00:05 next day) -> 昨晚结束
  const afterMidnight = getRecentEndedMatchBannerState(
    endedAt,
    new Date('2026-12-04T00:05:00+08:00'),
  );
  assert.equal(afterMidnight.visible, true);
  if (afterMidnight.visible) assert.equal(afterMidnight.label, '昨晚结束');

  // Next day 11:59 -> still 昨晚结束
  const beforeNoon = getRecentEndedMatchBannerState(
    endedAt,
    new Date('2026-12-04T11:59:59+08:00'),
  );
  assert.equal(beforeNoon.visible, true);
  if (beforeNoon.visible) assert.equal(beforeNoon.label, '昨晚结束');

  // Next day 12:00 exact -> auto hidden
  const atNoon = getRecentEndedMatchBannerState(endedAt, new Date('2026-12-04T12:00:00+08:00'));
  assert.equal(atNoon.visible, false);

  // Two days later morning -> hidden
  const twoDaysLater = getRecentEndedMatchBannerState(
    endedAt,
    new Date('2026-12-05T09:00:00+08:00'),
  );
  assert.equal(twoDaysLater.visible, false);
});

test('multi-team half-court 3v3/4v4 supports 2-6 teams, labels, joining, full state, invite links, and resize protection', async () => {
  const {
    createEmptyRoomSlots,
    getRoomTeamCount,
    getRoomTeamLabel,
    getRoomTeams,
    getRoomTotalStarterSlots,
    getMemberRoomTeam,
    getAvailableSlotsForTeam,
    getRoomDisplayState,
    joinRoomSlot,
    addRoomInvite,
    updateRoomModeAndBench,
    leaveRoomWithHostTransfer,
    buildRoomInviteLink,
    parseRoomInviteSearch,
    formatRoomInviteShareText,
  } = await import('./scoring');

  // 2v2 / 5v5 always normalize to 2 teams; 3v3 / 4v4 allow 2..6
  const slots2v2 = createEmptyRoomSlots('half_2v2', 4);
  assert.equal(slots2v2.teamCount, 2);
  assert.equal(slots2v2.extraTeams, undefined);

  const slots3v3 = createEmptyRoomSlots('half_3v3', 4);
  assert.equal(slots3v3.teamCount, 4);
  assert.equal(slots3v3.extraTeams?.length, 2);
  assert.equal(slots3v3.extraTeams?.[0]?.length, 3);

  // Team labels: 2 teams -> 红队/蓝队, 3+ teams -> 1队..6队
  assert.equal(getRoomTeamLabel('red', 2), '红队');
  assert.equal(getRoomTeamLabel('blue', 2), '蓝队');
  assert.equal(getRoomTeamLabel('red', 3), '1队');
  assert.equal(getRoomTeamLabel('blue', 3), '2队');
  assert.equal(getRoomTeamLabel('team_3', 3), '3队');
  assert.equal(getRoomTeamLabel('team_6', 6), '6队');

  const futureScheduledAt = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
  let room: MatchRoom = {
    id: 'room_multi_3v3',
    roomKind: 'basketball',
    title: '野区3v3接波局',
    courtNote: '东区2号半场',
    courtType: 'half',
    mode: 'half_3v3',
    teamSize: 3,
    teamCount: 3,
    benchLimit: 0,
    status: 'recruiting',
    creatorId: 'u1',
    creatorNickname: '球手1',
    redTeam: slots3v3.redTeam,
    blueTeam: slots3v3.blueTeam,
    extraTeams: [Array.from({ length: 3 }, () => null)],
    bench: [],
    invites: [],
    scheduledAt: futureScheduledAt,
    createdAt: new Date(Date.now() - 60_000).toISOString(),
  };

  assert.equal(getRoomTeamCount(room), 3);
  assert.equal(getRoomTeams(room).length, 3);
  assert.equal(getRoomTotalStarterSlots(room), 9);

  const mk = (n: number, offsetSec: number) => ({
    userId: `u${n}`,
    nickname: `球手${n}`,
    jerseyNumber: String(n).padStart(2, '0'),
    joinedAt: new Date(Date.now() - offsetSec * 1000).toISOString(),
  });

  // Joining unopened team_4 fails
  const joinUnopened = joinRoomSlot(room, mk(1, 90), 'team_4');
  assert.equal(joinUnopened.ok, false);

  // Fill team 1 and team 2 completely (6/9) -> still waiting until team 3 is also full
  for (let i = 1; i <= 3; i += 1) {
    const r = joinRoomSlot(room, mk(i, 100 - i), 'red');
    assert.equal(r.ok, true);
    if (r.ok) room = r.room;
  }
  for (let i = 4; i <= 6; i += 1) {
    const r = joinRoomSlot(room, mk(i, 100 - i), 'blue');
    assert.equal(r.ok, true);
    if (r.ok) room = r.room;
  }
  assert.equal(getRoomDisplayState(room), 'waiting');
  assert.equal(getAvailableSlotsForTeam(room, 'team_3'), 3);

  // Fill team 3 (9/9) -> full
  for (let i = 7; i <= 9; i += 1) {
    const r = joinRoomSlot(room, mk(i, 100 - i), 'team_3');
    assert.equal(r.ok, true);
    if (r.ok) room = r.room;
  }
  assert.equal(getMemberRoomTeam(room, 'u8'), 'team_3');
  assert.equal(getRoomDisplayState(room), 'full');

  // Cannot shrink to 2 teams or switch to half_2v2/full_5v5 while team_3 has players
  const shrinkBlocked = updateRoomModeAndBench(room, { teamCount: 2 });
  assert.equal(shrinkBlocked.ok, false);
  if (!shrinkBlocked.ok) assert.match(shrinkBlocked.error, /3队已有 3 人/);

  const switchTo5v5Blocked = updateRoomModeAndBench(room, { mode: 'full_5v5' });
  assert.equal(switchTo5v5Blocked.ok, false);

  // Expanding to 4v4 preserves 3 teams and resizes extraTeams to 4 slots each
  const expand4v4 = updateRoomModeAndBench(room, { mode: 'half_4v4' });
  assert.equal(expand4v4.ok, true);
  if (!expand4v4.ok) return;
  assert.equal(expand4v4.room.teamCount, 3);
  assert.equal(expand4v4.room.extraTeams?.[0]?.length, 4);
  room = expand4v4.room;

  // Expand to 4 teams, invite u10 to team_4, then shrink back to 3 teams -> succeeds & clears team_4 invite
  const expand4Teams = updateRoomModeAndBench(room, { teamCount: 4 });
  assert.equal(expand4Teams.ok, true);
  if (!expand4Teams.ok) return;
  room = expand4Teams.room;

  const inv4 = addRoomInvite(room, {
    id: 'inv_t4',
    inviterId: 'u1',
    inviterNickname: '球手1',
    inviteeId: 'u10',
    inviteeNickname: '球手10',
    inviteeJerseyNumber: '10',
    targetTeam: 'team_4',
    createdAt: new Date().toISOString(),
  });
  assert.equal(inv4.ok, true);
  if (!inv4.ok) return;
  room = inv4.room;

  // Invite link & share text for team_4
  const link = buildRoomInviteLink('https://example.com/yqhp/', {
    roomId: room.id,
    team: 'team_4',
    inviteId: 'inv_t4',
  });
  const parsed = parseRoomInviteSearch(new URL(link).search);
  assert.equal(parsed?.team, 'team_4');
  const shareText = formatRoomInviteShareText(room, link, { team: 'team_4' });
  assert.match(shareText, /4队接波/);
  assert.match(shareText, /【4队】/);
  assert.match(shareText, /主力 9\/16/);

  const shrinkTo3 = updateRoomModeAndBench(room, { teamCount: 3 });
  assert.equal(shrinkTo3.ok, true);
  if (!shrinkTo3.ok) return;
  assert.equal(shrinkTo3.room.teamCount, 3);
  assert.equal(shrinkTo3.room.extraTeams?.length, 1);
  assert.equal(shrinkTo3.room.invites?.length, 0);

  // Host transfer works when only member left is in team_3
  const hostOnlyRoom: MatchRoom = {
    ...shrinkTo3.room,
    redTeam: [mk(1, 50), null, null, null],
    blueTeam: [null, null, null, null],
    extraTeams: [[mk(7, 40), null, null, null]],
  };
  const transferred = leaveRoomWithHostTransfer(hostOnlyRoom, 'u1');
  assert.equal(transferred.dissolved, false);
  assert.equal(transferred.newCreator?.userId, 'u7');
  assert.equal(transferred.room?.creatorId, 'u7');
});

test('getRoomMatchDateKey and getRoomPostMatchRatingProgress compute match date and per-match completion accurately', async () => {
  const { getRoomMatchDateKey, getRoomPostMatchRatingProgress } = await import('./scoring');

  const mkSlot = (userId: string) => ({
    userId,
    nickname: userId,
    jerseyNumber: '01',
    joinedAt: '2026-12-05T10:00:00+08:00',
  });

  const room: MatchRoom = {
    id: 'room_pm_1',
    roomKind: 'basketball',
    title: '园区全明星 VS 成都分行全明星',
    courtNote: '园区主场',
    courtType: 'full',
    mode: 'full_5v5',
    teamSize: 5,
    benchLimit: 4,
    status: 'ended',
    creatorId: 'u_me',
    creatorNickname: '我',
    redTeam: [mkSlot('u_me'), mkSlot('u_a'), mkSlot('u_b'), null, null],
    blueTeam: [mkSlot('u_c'), mkSlot('u_hidden'), null, null, null],
    bench: [mkSlot('u_d')],
    endedAt: '2026-12-05T21:30:00+08:00',
    scheduledAt: '2026-12-05T19:30:00+08:00',
    createdAt: '2026-12-05T12:00:00+08:00',
    myMatchRatings: {
      u_a: 5,
      u_b: 4.5,
    },
  };

  assert.equal(getRoomMatchDateKey(room), '2026-12-05');

  const roster = [
    { id: 'u_me', role: 'player' as const },
    { id: 'u_a', role: 'player' as const },
    { id: 'u_b', role: 'player' as const },
    { id: 'u_c', role: 'player' as const },
    { id: 'u_d', role: 'player' as const },
    { id: 'u_hidden', role: 'spectator' as const },
  ];

  // Excludes self (u_me) and spectator (u_hidden) -> 4 rateable teammates, 2 rated
  const partial = getRoomPostMatchRatingProgress(room, roster, 'u_me');
  assert.deepEqual(partial, { total: 4, rated: 2, completed: false });

  // All 4 rated -> completed = true
  const completedRoom: MatchRoom = {
    ...room,
    myMatchRatings: { u_a: 5, u_b: 4.5, u_c: 4, u_d: 3.5 },
  };
  assert.deepEqual(getRoomPostMatchRatingProgress(completedRoom, roster, 'u_me'), {
    total: 4,
    rated: 4,
    completed: true,
  });
});

test('repositionRoomMember supports moving, swapping, bench swaps, multi-team, captain rules, and locks', async () => {
  const { canRepositionRoomMembers, repositionRoomMember } = await import('./scoring');

  const mkMember = (id: string, nickname: string, benchTeam?: 'red' | 'blue') => ({
    userId: id,
    nickname,
    jerseyNumber: id.replace(/\D/g, '').padStart(2, '0'),
    avatarBg: '#111827',
    joinedAt: '2026-12-01T10:00:00.000Z',
    ...(benchTeam ? { benchTeam } : {}),
  });

  const baseRoom: MatchRoom = {
    id: 'room_reposition',
    title: '5v5 排阵测试',
    mode: 'full_5v5',
    courtType: 'full',
    teamSize: 5,
    benchLimit: 4, // 2 red bench + 2 blue bench
    courtNote: '园区一号场',
    creatorId: 'u1',
    creatorNickname: '房主',
    status: 'recruiting',
    redCaptainId: 'u1',
    blueCaptainId: 'u2',
    redTeam: [mkMember('u1', '房主'), mkMember('u3', '小红'), null, null, null],
    blueTeam: [mkMember('u2', '蓝队'), null, null, null, null],
    bench: [
      mkMember('u4', '红替1', 'red'),
      mkMember('u5', '红替2', 'red'),
      mkMember('u6', '蓝替1', 'blue'),
    ],
    invites: [],
    scheduledAt: '2026-12-01T20:00:00.000Z',
    createdAt: '2026-12-01T10:00:00.000Z',
  };
  const beforeStart = new Date('2026-12-01T12:00:00.000Z');
  const afterStart = new Date('2026-12-01T20:30:00.000Z');

  // Permissions: host & admin allowed before start; normal player & after start blocked
  assert.equal(canRepositionRoomMembers({ id: 'u1', role: 'player' }, baseRoom, beforeStart), true);
  assert.equal(canRepositionRoomMembers({ id: 'u9', role: 'admin' }, baseRoom, beforeStart), true);
  assert.equal(canRepositionRoomMembers({ id: 'u2', role: 'player' }, baseRoom, beforeStart), false);
  assert.equal(canRepositionRoomMembers({ id: 'u1', role: 'player' }, baseRoom, afterStart), false);

  // 1. Move starter -> empty slot on same team
  const r1 = repositionRoomMember(baseRoom, 'u3', { kind: 'starter', team: 'red', slotIndex: 4 }, beforeStart);
  assert.equal(r1.ok, true);
  if (r1.ok) {
    assert.equal(r1.action, 'moved');
    assert.equal(r1.room.redTeam[1], null);
    assert.equal(r1.room.redTeam[4]?.userId, 'u3');
    assert.equal(r1.room.redCaptainId, 'u1');
  }

  // 2. Swap red captain (u1) with blue captain (u2) -> both captains cleared
  const r2 = repositionRoomMember(baseRoom, 'u1', { kind: 'starter', team: 'blue', slotIndex: 0 }, beforeStart);
  assert.equal(r2.ok, true);
  if (r2.ok) {
    assert.equal(r2.action, 'swapped');
    assert.equal(r2.room.redTeam[0]?.userId, 'u2');
    assert.equal(r2.room.blueTeam[0]?.userId, 'u1');
    assert.equal(r2.room.redCaptainId, undefined);
    assert.equal(r2.room.blueCaptainId, undefined);
  }

  // 3. Swap red captain (u1) with red bench (u4) even though red bench is full (2/2) -> succeeds & keeps red captain!
  const r3 = repositionRoomMember(baseRoom, 'u1', { kind: 'bench_member', targetUserId: 'u4' }, beforeStart);
  assert.equal(r3.ok, true);
  if (r3.ok) {
    assert.equal(r3.action, 'swapped');
    assert.equal(r3.room.redTeam[0]?.userId, 'u4');
    assert.equal(r3.room.redTeam[0]?.benchTeam, undefined);
    const u1Bench = r3.room.bench.find((m) => m.userId === 'u1');
    assert.equal(u1Bench?.benchTeam, 'red');
    assert.equal(r3.room.redCaptainId, 'u1');
  }

  // 4. Move starter to full red bench zone -> rejected; move to blue bench zone (1/2) -> succeeds
  const r4Fail = repositionRoomMember(baseRoom, 'u3', { kind: 'bench_zone', side: 'red' }, beforeStart);
  assert.equal(r4Fail.ok, false);
  const r4Ok = repositionRoomMember(baseRoom, 'u3', { kind: 'bench_zone', side: 'blue' }, beforeStart);
  assert.equal(r4Ok.ok, true);
  if (r4Ok.ok) {
    assert.equal(r4Ok.action, 'moved');
    assert.equal(r4Ok.room.redTeam[1], null);
    assert.equal(r4Ok.room.bench.find((m) => m.userId === 'u3')?.benchTeam, 'blue');
  }

  // 5. Swap red bench (u4) with blue bench (u6) -> sides swapped
  const r5 = repositionRoomMember(baseRoom, 'u4', { kind: 'bench_member', targetUserId: 'u6' }, beforeStart);
  assert.equal(r5.ok, true);
  if (r5.ok) {
    assert.equal(r5.action, 'swapped');
    assert.equal(r5.room.bench.find((m) => m.userId === 'u4')?.benchTeam, 'blue');
    assert.equal(r5.room.bench.find((m) => m.userId === 'u6')?.benchTeam, 'red');
  }

  // 6. Multi-team 3v3: move to team_3
  const multiRoom: MatchRoom = {
    ...baseRoom,
    mode: 'half_3v3',
    courtType: 'half',
    teamSize: 3,
    teamCount: 3,
    benchLimit: 0,
    redCaptainId: undefined,
    blueCaptainId: undefined,
    redTeam: [mkMember('u1', '房主'), null, null],
    blueTeam: [mkMember('u2', '蓝队'), null, null],
    extraTeams: [[null, null, null]],
    bench: [],
  };
  const r6 = repositionRoomMember(multiRoom, 'u2', { kind: 'starter', team: 'team_3', slotIndex: 2 }, beforeStart);
  assert.equal(r6.ok, true);
  if (r6.ok) {
    assert.equal(r6.room.blueTeam[0], null);
    assert.equal(r6.room.extraTeams?.[0]?.[2]?.userId, 'u2');
  }
});

test('ballSpin pool invite links use team=pool, compute pool remaining slots, and omit team numbers in share text', async () => {
  const {
    buildRoomInviteLink,
    parseRoomInviteSearch,
    formatRoomInviteShareText,
    getBallSpinPoolRemainingSlots,
  } = await import('./scoring');

  const url = buildRoomInviteLink('https://example.com/yqhp/', {
    roomId: 'room_spin',
    team: 'pool',
    inviteId: 'inv_spin_1',
    inviteeAccount: 'YY08',
  });
  const parsed = parseRoomInviteSearch(new URL(url).search);
  assert.deepEqual(parsed, {
    roomId: 'room_spin',
    team: 'pool',
    inviteId: 'inv_spin_1',
    inviteeAccount: 'YY08',
  });

  const room: MatchRoom = {
    id: 'room_spin',
    title: '下班半场转球局',
    courtNote: '西区半场',
    courtType: 'half',
    mode: 'half_3v3',
    teamSize: 3,
    teamCount: 3,
    benchLimit: 0,
    status: 'recruiting',
    creatorId: 'u1',
    creatorNickname: '科比',
    redTeam: [null, null, null],
    blueTeam: [null, null, null],
    extraTeams: [[null, null, null]],
    bench: [],
    invites: [],
    ballSpin: {
      mode: 'spin',
      phase: 'collecting',
      spinCount: 0,
      pool: [
        { userId: 'u1', nickname: '科比', jerseyNumber: '08', joinedAt: '2026-11-27T05:00:00Z' },
        { userId: 'u2', nickname: '老詹', jerseyNumber: '23', joinedAt: '2026-11-27T05:01:00Z' },
      ],
    },
    scheduledAt: '2026-11-27T17:30:00+08:00',
    createdAt: '2026-11-27T05:00:00Z',
  };

  assert.equal(getBallSpinPoolRemainingSlots(room), 7);

  const shareText = formatRoomInviteShareText(room, url, {
    team: 'pool',
    inviterNickname: '科比',
    now: new Date('2026-11-27T14:00:00+08:00'),
  });
  assert.match(shareText, /已报名 2\/9（待转球分组 · 房主：科比）/);
  assert.match(shareText, /加入【待分组大池】/);
  assert.match(shareText, /点击链接进入待分组大池/);
  assert.doesNotMatch(shareText, /1队|红队/);

  // Legacy links that still pass team='red' while room is in collecting phase should also render pool text
  const legacyText = formatRoomInviteShareText(room, url, {
    team: 'red',
    inviterNickname: '科比',
    now: new Date('2026-11-27T14:00:00+08:00'),
  });
  assert.match(legacyText, /加入【待分组大池】/);
  assert.doesNotMatch(legacyText, /1队|红队/);
});
