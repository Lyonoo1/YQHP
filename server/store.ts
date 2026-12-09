import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  createSignedSessionToken,
  refreshSignedSessionToken,
  shouldRefreshSession,
  verifySignedSessionToken,
  type VerifiedSessionPayload,
} from './session';
import { aiStore } from './aiStore';
import { analyticsStore, type AnalyticsStore } from './analyticsStore';
import { AvatarFileStore, type StoredAvatarResult } from './avatarStore';
import {
  isUploadedAvatarPreset,
  normalizeUploadedAvatarPreset,
} from '../src/shared/avatarRules';
import {
  ANONYMOUS_DISPLAY_NAME,
  BENCH_DEFAULT_PER_TEAM,
  DEFAULT_INITIAL_PASSWORD,
  DEFAULT_PLAYER_SEEDS,
  DELETED_PLAYER_DISPLAY_NAME,
  DINING_DEFAULT_CAPACITY,
  DINING_MAX_CAPACITY,
  DINING_MIN_CAPACITY,
  MIN_RANKED_RATINGS,
  ROOM_MODE_CONFIGS,
  ROOM_TEAM_COUNT_DEFAULT,
  ROOM_TEAM_COUNT_MAX,
  ROOM_TEAM_COUNT_MIN,
  acceptRoomInvite,
  addRoomInvite,
  archiveExpiredRooms,
  canCreateDiningRoom,
  canManageRoom,
  canManageTargetAccount,
  computePlayerSummary,
  createEmptyRoomSlots,
  formatJerseyNumber,
  getDefaultRoomScheduledAt,
  getDefaultSpectatorAvatarPreset,
  getDiningCapacity,
  getDiningMembers,
  getMemberRoomTeam,
  getRatingDateKey,
  getRoomAllStarterMembers,
  getRoomMatchDateKey,
  getRoomTeamCount,
  getRoomTeamLabel,
  getShanghaiDateKey,
  getShanghaiNextMondayMidnight,
  getShanghaiWeekKeyFromDateKey,
  getShanghaiWeekRange,
  isAdminRole,
  isBenchTeamSlot,
  isDiningRoom,
  isRoomStarted,
  isRosterUser,
  isStarterTeamSlot,
  isSuperAdminRole,
  isValidAnyAvatarPreset,
  isValidAvatarBg,
  isValidBenchLimit,
  isValidSpectatorAvatarPreset,
  isValidTeamCount,
  joinRoomSlot,
  leaveRoomWithHostTransfer,
  normalizeAccount,
  normalizeAnyAvatarPreset,
  normalizeAvatarBg,
  normalizeCustomAvatarPreset,
  normalizeSpectatorAvatarPreset,
  normalizeStars,
  pickRandomSpectatorAvatarPreset,
  pruneAndCountOnlinePresence,
  removeRoomInvite,
  setRoomCaptainInRoom,
  shouldAutoStartRoom,
  shouldResetWeeklyData,
  sortActiveRoomsBySchedule,
  sortLeaderboard,
  updateRoomModeAndBench,
  validateAdminCreateUserInput,
  validateProfileUpdateInput,
  validateRegistrationInput,
  type RoomCaptainSide,
} from '../src/shared/scoring';
import type {
  AdminActivityCommentItem,
  AdminActivityRatingItem,
  AdminActivityRoomItem,
  AdminUserAccount,
  AdminUserActivityResponse,
  BootstrapResponse,
  CommentRecord,
  CommentSnapshot,
  DiningCostMode,
  DiningInviteResolveResponse,
  DiningJoinRequest,
  MatchRoom,
  PlayerPatchResponse,
  PlayerRatingRecord,
  PublicPlayer,
  PublicUserActivityResponse,
  ReplyRecord,
  RoomInviteRecord,
  RoomMode,
  RoomStatus,
  RoomTeamSlot,
  UserNotification,
  UserRole,
  WeeklyArchive,
  WeeklyArchiveIndexItem,
} from '../src/shared/types';

interface StoredUser extends PublicPlayer {
  passwordSalt: string;
  passwordHash: string;
  tokenVersion?: number;
  role?: UserRole;
  hiddenFromRoster?: boolean;
  isDefaultPassword?: boolean;
}

interface DatabaseSchema {
  currentDate: string;
  jerseySeedVersion?: number;
  adminMigrationVersion?: number;
  installBannerEnabled?: boolean;
  users: StoredUser[];
  ratings: PlayerRatingRecord[];
  comments: CommentRecord[];
  rooms: MatchRoom[];
  roomHistory?: MatchRoom[];
  notifications?: UserNotification[];
}

const CURRENT_JERSEY_SEED_VERSION = 3;
const CURRENT_ADMIN_MIGRATION_VERSION = 2;

const DATA_DIR = process.env.DATA_DIR?.trim()
  ? path.resolve(process.env.DATA_DIR.trim())
  : path.resolve(process.cwd(), 'data');

function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { salt: actualSalt, hash };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function timingSafeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateDiningInviteToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

function resolveUserAvatarPreset(
  user?: Pick<StoredUser, 'id' | 'nickname' | 'role' | 'avatarPreset' | 'hiddenFromRoster'> | null,
): string | undefined {
  if (!user || user.hiddenFromRoster) return undefined;
  const uploaded = normalizeUploadedAvatarPreset(user.avatarPreset);
  if (uploaded) return uploaded;
  if (user.role === 'spectator') {
    return (
      normalizeAnyAvatarPreset(user.avatarPreset) ??
      getDefaultSpectatorAvatarPreset(user.id || user.nickname)
    );
  }
  return normalizeCustomAvatarPreset(user.avatarPreset);
}

function toPublicPlayer(
  user: StoredUser,
  options?: { includeSelfMeta?: boolean },
): PublicPlayer {
  const role: UserRole = user.role ?? 'player';
  const pub: PublicPlayer = {
    id: user.id,
    account: user.account,
    nickname: user.nickname,
    jerseyNumber: formatJerseyNumber(user.jerseyNumber),
    avatarBg: user.avatarBg,
    avatarPreset: resolveUserAvatarPreset(user),
    role,
    hiddenFromRoster: Boolean(user.hiddenFromRoster),
    canCreateDining:
      role === 'spectator'
        ? false
        : role === 'super_admin' || Boolean(user.canCreateDining),
    createdAt: user.createdAt,
  };
  if (options?.includeSelfMeta) {
    pub.isDefaultPassword = Boolean(user.isDefaultPassword);
  }
  return pub;
}

const ARCHIVE_WEEK_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ARCHIVE_CACHE_SIZE = 8;

function parseRoomScoreUpdate(
  scoreRed: number | null | undefined,
  scoreBlue: number | null | undefined,
):
  | { ok: true; clear: true }
  | { ok: true; clear: false; scoreRed: number; scoreBlue: number }
  | { ok: false; error: string } {
  if (scoreRed === null && scoreBlue === null) {
    return { ok: true, clear: true };
  }
  if (
    typeof scoreRed !== 'number' ||
    typeof scoreBlue !== 'number' ||
    !Number.isInteger(scoreRed) ||
    !Number.isInteger(scoreBlue) ||
    scoreRed < 0 ||
    scoreRed > 999 ||
    scoreBlue < 0 ||
    scoreBlue > 999
  ) {
    return { ok: false, error: '比分需为 0-999 的整数，或红蓝双方同时留空' };
  }
  return { ok: true, clear: false, scoreRed, scoreBlue };
}

function createInitialDatabase(): DatabaseSchema {
  const today = getShanghaiDateKey();
  const nowIso = new Date().toISOString();

  const users: StoredUser[] = DEFAULT_PLAYER_SEEDS.map((seed, index) => {
    const { salt, hash } = hashPassword(DEFAULT_INITIAL_PASSWORD);
    return {
      id: `player_${seed.account.toLowerCase()}`,
      account: seed.account,
      nickname: seed.nickname,
      jerseyNumber: seed.jerseyNumber,
      avatarPreset: ['YY08', 'YY15'].includes(seed.account) ? 'crow_plane' : undefined,
      role: 'player',
      canCreateDining: ['YY02', 'YY05', 'YY08'].includes(seed.account),
      hiddenFromRoster: false,
      isDefaultPassword: true,
      createdAt: new Date(Date.now() - (20 - index) * 60_000).toISOString(),
      passwordSalt: salt,
      passwordHash: hash,
    };
  });

  const byAcc = new Map(users.map((u) => [u.account, u]));
  const uid = (acc: string) => byAcc.get(acc)!.id;
  const nick = (acc: string) => byAcc.get(acc)!.nickname;
  const jersey = (acc: string) => byAcc.get(acc)!.jerseyNumber;

  const ratings: PlayerRatingRecord[] = [
    // 科比 YY08（高分封神 + 乌鸦坐飞机头像 + 超长神评省略 + YY01已评5星）
    { id: 'seed_r1', playerId: uid('YY08'), authorId: uid('YY01'), stars: 5, updatedAt: nowIso },
    { id: 'seed_r2', playerId: uid('YY08'), authorId: uid('YY02'), stars: 5, updatedAt: nowIso },
    { id: 'seed_r3', playerId: uid('YY08'), authorId: uid('YY15'), stars: 4.5, updatedAt: nowIso },
    { id: 'seed_r4', playerId: uid('YY08'), authorId: uid('YY07'), stars: 5, updatedAt: nowIso },
    // 篮球之神 YY07（高分 + 超短神评「展现天赋！」 + YY01已评4星展示浅红虚化星）
    { id: 'seed_r5', playerId: uid('YY07'), authorId: uid('YY08'), stars: 5, updatedAt: nowIso },
    { id: 'seed_r6', playerId: uid('YY07'), authorId: uid('YY05'), stars: 5, updatedAt: nowIso },
    { id: 'seed_r7', playerId: uid('YY07'), authorId: uid('YY01'), stars: 4, updatedAt: nowIso },
    // 老詹 YY15（高分 + 乌鸦坐飞机头像 + YY01未评展示灰星）
    { id: 'seed_r8', playerId: uid('YY15'), authorId: uid('YY08'), stars: 5, updatedAt: nowIso },
    { id: 'seed_r9', playerId: uid('YY15'), authorId: uid('YY17'), stars: 4.5, updatedAt: nowIso },
    { id: 'seed_r10', playerId: uid('YY15'), authorId: uid('YY10'), stars: 5, updatedAt: nowIso },
    // 强哥 YY02（中段7.6分无称号 + YY01已评4星）
    { id: 'seed_r11', playerId: uid('YY02'), authorId: uid('YY01'), stars: 4, updatedAt: nowIso },
    { id: 'seed_r12', playerId: uid('YY02'), authorId: uid('YY04'), stars: 3.5, updatedAt: nowIso },
    // 篮板王 YY17（高分篮板怪兽）
    { id: 'seed_r13', playerId: uid('YY17'), authorId: uid('YY02'), stars: 5, updatedAt: nowIso },
    { id: 'seed_r14', playerId: uid('YY17'), authorId: uid('YY15'), stars: 4.5, updatedAt: nowIso },
    // 假多夫 YY01（中段7.4分无称号）
    { id: 'seed_r15', playerId: uid('YY01'), authorId: uid('YY02'), stars: 4, updatedAt: nowIso },
    { id: 'seed_r16', playerId: uid('YY01'), authorId: uid('YY06'), stars: 3.5, updatedAt: nowIso },
    // pg one YY03（低分呼吸权警告 + YY01已评2星）
    { id: 'seed_r17', playerId: uid('YY03'), authorId: uid('YY01'), stars: 2, updatedAt: nowIso },
    { id: 'seed_r18', playerId: uid('YY03'), authorId: uid('YY09'), stars: 1.5, updatedAt: nowIso },
    // 科冉 YY10（两极分化 + 6条评论触发话题焦点橙色称号 + YY01已评3.5星）
    { id: 'seed_r19', playerId: uid('YY10'), authorId: uid('YY01'), stars: 3.5, updatedAt: nowIso },
    // 王总 YY05（高分神射手）
    { id: 'seed_r20', playerId: uid('YY05'), authorId: uid('YY02'), stars: 5, updatedAt: nowIso },
  ];

  const comments: CommentRecord[] = [
    {
      id: 'seed_c1',
      playerId: uid('YY08'),
      authorId: uid('YY01'),
      authorNickname: nick('YY01'),
      authorStars: 5,
      content: '底角翻身跳投今天真没法防，园区曼巴名不虚传，关键球连进三个直接打卡。',
      likedBy: [uid('YY02'), uid('YY07'), uid('YY15'), uid('YY17')],
      replies: [
        {
          id: 'seed_rep1',
          commentId: 'seed_c1',
          playerId: uid('YY08'),
          authorId: uid('YY15'),
          authorNickname: nick('YY15'),
          replyToUserId: uid('YY01'),
          replyToNickname: nick('YY01'),
          content: '确实，我手都封到脸上了还能打板进，服了。',
          likedBy: [uid('YY01'), uid('YY08')],
          createdAt: new Date(Date.now() - 25 * 60_000).toISOString(),
        },
        {
          id: 'seed_rep2',
          commentId: 'seed_c1',
          playerId: uid('YY08'),
          authorId: uid('YY08'),
          authorNickname: nick('YY08'),
          replyToUserId: uid('YY15'),
          replyToNickname: nick('YY15'),
          content: '哈哈哈哈今晚手感好，明天继续切磋！',
          likedBy: [uid('YY15')],
          createdAt: new Date(Date.now() - 18 * 60_000).toISOString(),
        },
      ],
      createdAt: new Date(Date.now() - 40 * 60_000).toISOString(),
    },
    {
      id: 'seed_c2',
      playerId: uid('YY07'),
      authorId: uid('YY08'),
      authorNickname: nick('YY08'),
      authorStars: 5,
      content: '展现天赋！',
      likedBy: [uid('YY05'), uid('YY09'), uid('YY12'), uid('YY01'), uid('YY15')],
      replies: [],
      createdAt: new Date(Date.now() - 32 * 60_000).toISOString(),
    },
    {
      id: 'seed_c3',
      playerId: uid('YY15'),
      authorId: uid('YY17'),
      authorNickname: nick('YY17'),
      authorStars: 4,
      content: '推反击坦克一样根本拉不住，给外线分球视野也是园区顶级。',
      likedBy: [uid('YY08'), uid('YY10')],
      replies: [],
      createdAt: new Date(Date.now() - 28 * 60_000).toISOString(),
    },
    {
      id: 'seed_c4',
      playerId: uid('YY17'),
      authorId: uid('YY02'),
      authorNickname: nick('YY02'),
      authorStars: 5,
      content: '前场板一抢一个准，跟他一队随便投，投不进还有二次进攻兜底。',
      likedBy: [uid('YY15'), uid('YY01')],
      replies: [],
      createdAt: new Date(Date.now() - 22 * 60_000).toISOString(),
    },
    {
      id: 'seed_c5',
      playerId: uid('YY03'),
      authorId: uid('YY09'),
      authorNickname: nick('YY09'),
      authorStars: 2,
      content: '运球一顿操作猛如虎，最后上篮涮框而出，呼吸权先扣一半哈哈。',
      likedBy: [uid('YY01'), uid('YY06'), uid('YY13')],
      replies: [
        {
          id: 'seed_rep3',
          commentId: 'seed_c5',
          playerId: uid('YY03'),
          authorId: uid('YY03'),
          authorNickname: nick('YY03'),
          replyToUserId: uid('YY09'),
          replyToNickname: nick('YY09'),
          content: '风太大了！今晚灯下约个3v3让你见识下真水平！',
          likedBy: [uid('YY09')],
          createdAt: new Date(Date.now() - 10 * 60_000).toISOString(),
        },
      ],
      createdAt: new Date(Date.now() - 15 * 60_000).toISOString(),
    },
    {
      id: 'seed_c6',
      playerId: uid('YY05'),
      authorId: uid('YY02'),
      authorNickname: nick('YY02'),
      authorStars: 5,
      content: '王总今天不仅带脉动，底角三分还三连中，必须满分致敬！',
      likedBy: [uid('YY01'), uid('YY04'), uid('YY16')],
      replies: [],
      createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
    },
  ];

  const nowMs = Date.now();
  const makeMember = (acc: string, joinedOffsetMin: number = 35) => ({
    userId: uid(acc),
    nickname: nick(acc),
    jerseyNumber: jersey(acc),
    joinedAt: new Date(nowMs - joinedOffsetMin * 60_000).toISOString(),
  });

  // 覆盖各种场景的丰富评分分布：高分封神、中段无称号、两极分化热议、低分呼吸权、有分无评、单人评、0分0评
  const existingRatingPairs = new Set(ratings.map((r) => `${r.playerId}::${r.authorId}`));
  const allAccounts = DEFAULT_PLAYER_SEEDS.map((s) => s.account);
  const starPatterns: Record<string, number[]> = {
    YY08: [5, 5, 5, 4.5, 5],        // 科比：9.6分（高分封神 + 称号 + 超长神评）
    YY07: [5, 4.5, 5, 4.5],         // 篮球之神：9.3分（高分 + 称号 + 超短神评）
    YY15: [5, 4.5, 5, 4.5],         // 老詹：9.3分（高分 + 乌鸦坐飞机 + 组织称号）
    YY17: [5, 4.5, 4.5, 5],         // 篮板王：9.3分（高分 + 篮板怪兽称号）
    YY05: [5, 4.5, 4, 4.5, 4],      // 王总：8.8分（高分神射手）
    YY16: [4.5, 4, 4.5, 4, 4],      // 樊振东：8.4分（防守大闸）
    YY11: [4.5, 4, 4.5, 4],         // 小杰喵：8.5分（有分有称号但0评论 -> 展示底部引导评论条！）
    YY02: [4, 3.5, 4, 3.5],         // 强哥：7.5分（常规中段无称号 + 有热评）
    YY01: [4, 3.5, 4, 3.5],         // 假多夫：7.5分（常规中段无称号 + 有热评）
    YY04: [3.5, 4, 3.5, 3.5],       // 刀郎：7.3分（常规中段无称号 + 有热评）
    YY10: [5, 5, 2, 1.5, 4, 3.5],   // 科冉：7.0分两极分化 + 6条评论（触发橙色话题焦点称号！）
    YY12: [3.5, 3.5, 3],            // 启龙：6.7分（无称号 + 0评论 -> 展示底部引导评论条！）
    YY09: [4.5],                    // YDB：仅1人评分（<2人不发称号）+ 1条短评
    YY06: [3],                      // 秋天：仅1人评分 + 0评论（展示底部引导评论条！）
    YY13: [2.5, 2, 1.5, 2.5, 2],    // 小规不叫：4.2分（低分寒冰射手/打铁匠称号）
    YY03: [2, 1.5, 2.5, 1, 2.5],    // pg one：3.8分（低分呼吸权警告 + 多条爆笑亮回复）
    YY14: [],                       // 蜘蛛侠：0评分 + 0评论（未评灰星 + -- + 底部引导评论条！）
    YY18: [],                       // 法拉利：0评分 + 0评论（未评灰星 + -- + 底部引导评论条！）
  };

  let mockRatingSeq = 1;
  allAccounts.forEach((targetAcc, tIdx) => {
    const pattern = starPatterns[targetAcc] ?? [];
    let added = 0;
    for (let step = 1; step < allAccounts.length && added < pattern.length; step += 1) {
      const authorAcc = allAccounts[(tIdx + step * 3) % allAccounts.length];
      if (authorAcc === targetAcc) continue;
      const key = `${uid(targetAcc)}::${uid(authorAcc)}`;
      if (existingRatingPairs.has(key)) continue;
      existingRatingPairs.add(key);
      ratings.push({
        id: `mock_r_${mockRatingSeq}`,
        playerId: uid(targetAcc),
        authorId: uid(authorAcc),
        stars: pattern[added],
        updatedAt: new Date(nowMs - (mockRatingSeq * 17 + 45) * 60_000).toISOString(),
      });
      mockRatingSeq += 1;
      added += 1;
    }
  });

  // 额外丰富的园区球评与楼中楼回复（含部分匿名点评）
  const extraCommentTemplates: Array<{
    target: string;
    author: string;
    stars: number;
    content: string;
    likes: string[];
    isAnonymous?: boolean;
    offsetMin: number;
    replies?: Array<{
      author: string;
      replyTo: string;
      content: string;
      likes: string[];
      offsetMin: number;
    }>;
  }> = [
    {
      target: 'YY08',
      author: 'YY04',
      stars: 5,
      content: '背打转身后仰根本帽不到，关键局球交给他就是稳，园区第一单打手。',
      likes: ['YY01', 'YY02', 'YY07', 'YY15', 'YY18'],
      offsetMin: 65,
      replies: [
        {
          author: 'YY07',
          replyTo: 'YY04',
          content: '今天他连续三个中投把我们节奏全打断了。',
          likes: ['YY08', 'YY04'],
          offsetMin: 52,
        },
      ],
    },
    {
      target: 'YY08',
      author: 'YY12',
      stars: 5,
      content: '防守端也很拼，全场领防居然还能保持高命中率，体力怪实锤。',
      likes: ['YY08', 'YY10', 'YY16'],
      isAnonymous: true,
      offsetMin: 145,
    },
    {
      target: 'YY07',
      author: 'YY01',
      stars: 5,
      content: '罚球线附近一停球我就知道有了，节奏变化太老道，防守人重心全被骗飞。',
      likes: ['YY08', 'YY02', 'YY17'],
      offsetMin: 78,
      replies: [
        {
          author: 'YY07',
          replyTo: 'YY01',
          content: '跑不动全场了，只能靠中距离混口饭吃哈哈。',
          likes: ['YY01', 'YY08', 'YY05'],
          offsetMin: 61,
        },
      ],
    },
    {
      target: 'YY15',
      author: 'YY02',
      stars: 5,
      content: '全场一条龙反击根本挡不住，吸引两人包夹还能准确塞给顺下内线。',
      likes: ['YY17', 'YY08', 'YY04'],
      offsetMin: 92,
      replies: [
        {
          author: 'YY15',
          replyTo: 'YY02',
          content: '还是强哥挡拆质量高，一挂就出空位！',
          likes: ['YY02'],
          offsetMin: 74,
        },
      ],
    },
    {
      target: 'YY17',
      author: 'YY07',
      stars: 5,
      content: '卡位意识园区独一档，二次进攻补篮稳得离谱，内线大闸。',
      likes: ['YY15', 'YY01', 'YY18'],
      offsetMin: 110,
    },
    {
      target: 'YY02',
      author: 'YY15',
      stars: 5,
      content: '强哥打球最实在，挡拆扎实、回防积极，跟他组队体验拉满。',
      likes: ['YY02', 'YY01', 'YY05', 'YY17'],
      offsetMin: 124,
    },
    {
      target: 'YY01',
      author: 'YY08',
      stars: 4,
      content: '假动作晃飞两个人结果自己滑倒了，好在爬起来三分居然蒙进了，节目效果满分。',
      likes: ['YY01', 'YY03', 'YY06', 'YY10'],
      offsetMin: 138,
      replies: [
        {
          author: 'YY01',
          replyTo: 'YY08',
          content: '那叫战术性降重心！球进了你就说帅不帅吧。',
          likes: ['YY08', 'YY02', 'YY09'],
          offsetMin: 118,
        },
      ],
    },
    {
      target: 'YY01',
      author: 'YY14',
      stars: 4,
      content: '组织串联进步很大，今天送出至少五次空切妙传。',
      likes: ['YY01', 'YY04'],
      offsetMin: 260,
    },
    {
      target: 'YY05',
      author: 'YY08',
      stars: 5,
      content: '王总底角三分越来越准，而且每场自带冰镇电解质水，园区最佳队友。',
      likes: ['YY05', 'YY07', 'YY02', 'YY11'],
      offsetMin: 162,
    },
    {
      target: 'YY16',
      author: 'YY06',
      stars: 4,
      content: '脚步频率太快了，防守像膏药一样贴着，切球时机抓得贼准。',
      likes: ['YY16', 'YY11', 'YY12'],
      offsetMin: 185,
    },
    {
      target: 'YY04',
      author: 'YY10',
      stars: 4,
      content: '底线反跑跑得很勤快，空位中投也比较稳。',
      likes: ['YY04', 'YY02'],
      offsetMin: 210,
    },
    {
      target: 'YY09',
      author: 'YY03',
      stars: 4.5,
      content: '手感炸裂',
      likes: ['YY09', 'YY13'],
      offsetMin: 245,
    },
    // YY10 科冉：6条热议评论（触发话题焦点/园区顶流橙色称号）
    {
      target: 'YY10',
      author: 'YY15',
      stars: 5,
      content: '上半场超神下半场神鬼莫测，打球全凭玄学但观赏性确实拉满！',
      likes: ['YY10', 'YY08', 'YY04', 'YY01', 'YY07', 'YY02'],
      offsetMin: 95,
      replies: [
        {
          author: 'YY10',
          replyTo: 'YY15',
          content: '神经刀本色，问就是上限乔丹下限路人哈哈哈。',
          likes: ['YY15', 'YY08'],
          offsetMin: 80,
        },
      ],
    },
    {
      target: 'YY10',
      author: 'YY03',
      stars: 2,
      content: '最后一球顶着两个人干拔，队友底角都快站感冒了哥！',
      likes: ['YY01', 'YY09', 'YY13'],
      offsetMin: 120,
    },
    {
      target: 'YY10',
      author: 'YY02',
      stars: 4,
      content: '虽然有点上头，但第三节连进两个高难度漂移确实把士气打回来了。',
      likes: ['YY10', 'YY05'],
      offsetMin: 155,
    },
    {
      target: 'YY10',
      author: 'YY07',
      stars: 3.5,
      content: '功过相抵，今晚赛后群里绝对绕不开的话题主角。',
      likes: ['YY08', 'YY17'],
      offsetMin: 190,
    },
    {
      target: 'YY10',
      author: 'YY06',
      stars: 1.5,
      content: '开盲盒型球手，选他当队友心跳就没低于120过。',
      likes: ['YY03', 'YY12'],
      isAnonymous: true,
      offsetMin: 230,
    },
    {
      target: 'YY10',
      author: 'YY16',
      stars: 5,
      content: '敢打敢拼就完事了，园区就缺这种自带流量的球员！',
      likes: ['YY10'],
      offsetMin: 275,
    },
    {
      target: 'YY13',
      author: 'YY09',
      stars: 2,
      content: '热身投篮百分百，一开正赛全打铁，篮筐今天都要被你砸歪了哥。',
      likes: ['YY01', 'YY03', 'YY08', 'YY10'],
      isAnonymous: true,
      offsetMin: 310,
    },
    {
      target: 'YY13',
      author: 'YY02',
      stars: 2.5,
      content: '防守态度还行，但空篮放枪那球已经预定今晚五大囧了。',
      likes: ['YY06', 'YY15'],
      offsetMin: 345,
    },
    {
      target: 'YY03',
      author: 'YY13',
      stars: 1.5,
      content: '变向节奏花哨得像街头魔术师，就是最后球自己运丢了哈哈哈，对面第六人实锤。',
      likes: ['YY09', 'YY01', 'YY08', 'YY05', 'YY10'],
      isAnonymous: true,
      offsetMin: 390,
    },
    {
      target: 'YY03',
      author: 'YY04',
      stars: 2,
      content: '下次约球记得先带两箱水赎罪，打铁声隔壁球场都听见了。',
      likes: ['YY02', 'YY17'],
      offsetMin: 435,
    },
    {
      target: 'YY07',
      author: 'YY18',
      stars: 5,
      content: '罚球线中距离稳得像机器，只要给他半步空间就是两分，关键时刻一打一从没失手。',
      likes: ['YY07', 'YY08', 'YY05'],
      offsetMin: 520,
    },
    {
      target: 'YY15',
      author: 'YY05',
      stars: 5,
      content: '打球视野太开阔了，总能在底角最舒服的位置接到他的手术刀传球。',
      likes: ['YY15', 'YY10', 'YY17'],
      offsetMin: 560,
    },
    {
      target: 'YY17',
      author: 'YY04',
      stars: 4.5,
      content: '跟他抢篮板像撞在一堵墙上，前场板卡位太扎实了。',
      likes: ['YY17', 'YY02'],
      isAnonymous: true,
      offsetMin: 615,
    },
    {
      target: 'YY02',
      author: 'YY11',
      stars: 3.5,
      content: '防守沟通很到位，一直在提醒队友换防和补位。',
      likes: ['YY02', 'YY07'],
      offsetMin: 690,
    },
  ];

  extraCommentTemplates.forEach((tpl, idx) => {
    const cid = `mock_c_${idx + 1}`;
    const isAnon = Boolean(tpl.isAnonymous);
    comments.push({
      id: cid,
      playerId: uid(tpl.target),
      authorId: uid(tpl.author),
      authorNickname: isAnon ? ANONYMOUS_DISPLAY_NAME : nick(tpl.author),
      anonymous: isAnon || undefined,
      authorStars: tpl.stars,
      content: tpl.content,
      likedBy: tpl.likes.map((a) => uid(a)),
      replies: (tpl.replies ?? []).map((rep, rIdx) => ({
        id: `mock_rep_${idx + 1}_${rIdx + 1}`,
        commentId: cid,
        playerId: uid(tpl.target),
        authorId: uid(rep.author),
        authorNickname: nick(rep.author),
        replyToUserId: uid(rep.replyTo),
        replyToNickname: nick(rep.replyTo),
        content: rep.content,
        likedBy: rep.likes.map((a) => uid(a)),
        createdAt: new Date(nowMs - rep.offsetMin * 60_000).toISOString(),
      })),
      createdAt: new Date(nowMs - tpl.offsetMin * 60_000).toISOString(),
    });
  });

  const half3v3Slots = createEmptyRoomSlots('half_3v3');
  half3v3Slots.redTeam[0] = makeMember('YY08', 20);
  half3v3Slots.redTeam[1] = makeMember('YY17', 18);
  half3v3Slots.blueTeam[0] = makeMember('YY15', 16);
  half3v3Slots.blueTeam[1] = makeMember('YY02', 14);

  const full5v5Slots = createEmptyRoomSlots('full_5v5');
  full5v5Slots.redTeam[0] = makeMember('YY07', 15);
  full5v5Slots.redTeam[1] = makeMember('YY01', 14);
  full5v5Slots.redTeam[2] = makeMember('YY05', 12);
  full5v5Slots.blueTeam[0] = makeMember('YY03', 11);
  full5v5Slots.blueTeam[1] = makeMember('YY09', 9);

  const live3v3Slots = createEmptyRoomSlots('half_3v3');
  live3v3Slots.redTeam[0] = makeMember('YY01', 55);
  live3v3Slots.redTeam[1] = makeMember('YY04', 50);
  live3v3Slots.redTeam[2] = makeMember('YY10', 46);
  live3v3Slots.blueTeam[0] = makeMember('YY06', 48);
  live3v3Slots.blueTeam[1] = makeMember('YY12', 42);
  live3v3Slots.blueTeam[2] = makeMember('YY14', 40);

  const live5v5Slots = createEmptyRoomSlots('full_5v5');
  live5v5Slots.redTeam[0] = makeMember('YY08', 80);
  live5v5Slots.redTeam[1] = makeMember('YY02', 75);
  live5v5Slots.redTeam[2] = makeMember('YY16', 72);
  live5v5Slots.redTeam[3] = makeMember('YY18', 68);
  live5v5Slots.redTeam[4] = makeMember('YY13', 65);
  live5v5Slots.blueTeam[0] = makeMember('YY07', 78);
  live5v5Slots.blueTeam[1] = makeMember('YY15', 74);
  live5v5Slots.blueTeam[2] = makeMember('YY17', 70);
  live5v5Slots.blueTeam[3] = makeMember('YY05', 66);
  live5v5Slots.blueTeam[4] = makeMember('YY09', 62);

  const up2v2Slots = createEmptyRoomSlots('half_2v2');
  up2v2Slots.redTeam[0] = makeMember('YY03', 28);
  up2v2Slots.redTeam[1] = makeMember('YY13', 22);
  up2v2Slots.blueTeam[0] = makeMember('YY09', 19);

  const up4v4Slots = createEmptyRoomSlots('half_4v4');
  up4v4Slots.redTeam[0] = makeMember('YY15', 34);
  up4v4Slots.redTeam[1] = makeMember('YY02', 30);
  up4v4Slots.redTeam[2] = makeMember('YY04', 24);
  up4v4Slots.blueTeam[0] = makeMember('YY17', 31);
  up4v4Slots.blueTeam[1] = makeMember('YY05', 25);
  up4v4Slots.blueTeam[2] = makeMember('YY10', 21);

  const upFull5v5Slots = createEmptyRoomSlots('full_5v5');
  upFull5v5Slots.redTeam[0] = makeMember('YY17', 42);
  upFull5v5Slots.redTeam[1] = makeMember('YY01', 39);
  upFull5v5Slots.redTeam[2] = makeMember('YY06', 36);
  upFull5v5Slots.redTeam[3] = makeMember('YY12', 33);
  upFull5v5Slots.redTeam[4] = makeMember('YY16', 29);
  upFull5v5Slots.blueTeam[0] = makeMember('YY02', 41);
  upFull5v5Slots.blueTeam[1] = makeMember('YY04', 37);
  upFull5v5Slots.blueTeam[2] = makeMember('YY10', 34);
  upFull5v5Slots.blueTeam[3] = makeMember('YY14', 31);
  upFull5v5Slots.blueTeam[4] = makeMember('YY18', 27);

  const makeSuperAdminMember = (joinedOffsetMin: number = 40) => ({
    userId: 'system_super_admin',
    nickname: '超级管理员',
    jerseyNumber: '00',
    avatarBg: '#C60100',
    isSystemAdmin: true,
    joinedAt: new Date(nowMs - joinedOffsetMin * 60_000).toISOString(),
  });

  const rooms: MatchRoom[] = [
    {
      id: 'mock_dining_imminent_aa',
      roomKind: 'dining',
      title: '下班潮汕牛肉火锅局',
      courtNote: '园区南门八合里潮汕牛肉火锅',
      courtType: 'half',
      mode: 'dining',
      teamSize: 0,
      benchLimit: 0,
      status: 'recruiting',
      creatorId: 'system_super_admin',
      creatorNickname: '超级管理员',
      redTeam: [],
      blueTeam: [],
      bench: [],
      diningCapacity: 6,
      diningCostMode: 'aa',
      diningJoinLocked: false,
      diningMembers: [
        makeSuperAdminMember(55),
        makeMember('YY08', 48),
        makeMember('YY01', 41),
        makeMember('YY02', 35),
      ],
      diningOpenInviteToken: crypto.randomBytes(24).toString('base64url'),
      invites: [
        {
          id: 'mock_dinv_yy03',
          inviterId: 'system_super_admin',
          inviterNickname: '超级管理员',
          inviteeId: uid('YY03'),
          inviteeNickname: nick('YY03'),
          inviteeJerseyNumber: jersey('YY03'),
          targetTeam: 'dining',
          secretToken: crypto.randomBytes(24).toString('base64url'),
          createdAt: new Date(nowMs - 20 * 60_000).toISOString(),
        },
      ],
      joinRequests: [
        {
          id: 'mock_dreq_yy06',
          userId: uid('YY06'),
          nickname: nick('YY06'),
          jerseyNumber: jersey('YY06'),
          note: '刚开完会，求带一口吊龙！',
          createdAt: new Date(nowMs - 14 * 60_000).toISOString(),
        },
        {
          id: 'mock_dreq_yy11',
          userId: uid('YY11'),
          nickname: nick('YY11'),
          jerseyNumber: jersey('YY11'),
          note: '我可以提前过去拿号等位',
          createdAt: new Date(nowMs - 8 * 60_000).toISOString(),
        },
      ],
      scheduledAt: new Date(nowMs + 18 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 55 * 60_000).toISOString(),
    },
    {
      id: 'mock_dining_soon_full_treat',
      roomKind: 'dining',
      title: '王总庆功炭火烤肉局',
      courtNote: '园区西街炙子烤肉（2楼大包间）',
      courtType: 'half',
      mode: 'dining',
      teamSize: 0,
      benchLimit: 0,
      status: 'recruiting',
      creatorId: uid('YY05'),
      creatorNickname: nick('YY05'),
      redTeam: [],
      blueTeam: [],
      bench: [],
      diningCapacity: 4,
      diningCostMode: 'host_treat',
      diningJoinLocked: false,
      diningMembers: [
        makeMember('YY05', 65),
        makeMember('YY07', 58),
        makeMember('YY15', 52),
        makeMember('YY17', 46),
      ],
      invites: [],
      joinRequests: [],
      scheduledAt: new Date(nowMs + 75 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 65 * 60_000).toISOString(),
    },
    {
      id: 'mock_dining_playing_fresh',
      roomKind: 'dining',
      title: '午间能量轻食沙拉局',
      courtNote: '园区B座1层Wagas轻食',
      courtType: 'half',
      mode: 'dining',
      teamSize: 0,
      benchLimit: 0,
      status: 'playing',
      creatorId: uid('YY02'),
      creatorNickname: nick('YY02'),
      redTeam: [],
      blueTeam: [],
      bench: [],
      diningCapacity: 6,
      diningCostMode: 'aa',
      diningJoinLocked: false,
      diningMembers: [
        makeMember('YY02', 70),
        makeMember('YY09', 64),
        makeMember('YY12', 59),
        makeMember('YY14', 50),
        makeMember('YY16', 44),
      ],
      invites: [],
      joinRequests: [],
      scheduledAt: new Date(nowMs - 15 * 60_000).toISOString(),
      startedAt: new Date(nowMs - 15 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 75 * 60_000).toISOString(),
    },
    {
      id: 'mock_dining_playing_expiring',
      roomKind: 'dining',
      title: '热辣川菜小馆加餐局',
      courtNote: '园区东门蜀味老川菜',
      courtType: 'half',
      mode: 'dining',
      teamSize: 0,
      benchLimit: 0,
      status: 'playing',
      creatorId: 'system_super_admin',
      creatorNickname: '超级管理员',
      redTeam: [],
      blueTeam: [],
      bench: [],
      diningCapacity: 4,
      diningCostMode: 'host_treat',
      diningJoinLocked: false,
      diningMembers: [
        makeSuperAdminMember(90),
        makeMember('YY13', 82),
        makeMember('YY18', 77),
        makeMember('YY04', 71),
      ],
      invites: [],
      joinRequests: [],
      scheduledAt: new Date(nowMs - 45 * 60_000).toISOString(),
      startedAt: new Date(nowMs - 45 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 95 * 60_000).toISOString(),
    },
    {
      id: 'mock_dining_locked_private',
      roomKind: 'dining',
      title: '周末复盘精酿小酒馆',
      courtNote: '科技园精酿小酒馆露台座',
      courtType: 'half',
      mode: 'dining',
      teamSize: 0,
      benchLimit: 0,
      status: 'recruiting',
      creatorId: uid('YY08'),
      creatorNickname: nick('YY08'),
      redTeam: [],
      blueTeam: [],
      bench: [],
      diningCapacity: 5,
      diningCostMode: 'aa',
      diningJoinLocked: true,
      diningMembers: [
        makeMember('YY08', 50),
        makeMember('YY04', 42),
        makeMember('YY10', 36),
      ],
      invites: [
        {
          id: 'mock_dinv_yy01',
          inviterId: uid('YY08'),
          inviterNickname: nick('YY08'),
          inviteeId: uid('YY01'),
          inviteeNickname: nick('YY01'),
          inviteeJerseyNumber: jersey('YY01'),
          targetTeam: 'dining',
          secretToken: crypto.randomBytes(24).toString('base64url'),
          createdAt: new Date(nowMs - 12 * 60_000).toISOString(),
        },
      ],
      joinRequests: [],
      scheduledAt: new Date(nowMs + 160 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 50 * 60_000).toISOString(),
    },
    {
      id: 'mock_dining_tomorrow_open',
      roomKind: 'dining',
      title: '明晚赛后小龙虾夜宵局',
      courtNote: '园区后街文和友小龙虾大排档',
      courtType: 'half',
      mode: 'dining',
      teamSize: 0,
      benchLimit: 0,
      status: 'recruiting',
      creatorId: uid('YY02'),
      creatorNickname: nick('YY02'),
      redTeam: [],
      blueTeam: [],
      bench: [],
      diningCapacity: 8,
      diningCostMode: 'aa',
      diningJoinLocked: false,
      diningMembers: [makeMember('YY02', 30), makeMember('YY01', 20)],
      invites: [],
      joinRequests: [],
      scheduledAt: new Date(nowMs + 22 * 60 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 30 * 60_000).toISOString(),
    },
    {
      id: 'seed_room_3v3',
      title: '下班半场3v3血战局',
      courtNote: '园区东区1号框',
      courtType: 'half',
      mode: 'half_3v3',
      teamSize: 3,
      benchLimit: 0,
      status: 'recruiting',
      creatorId: uid('YY08'),
      creatorNickname: nick('YY08'),
      redTeam: half3v3Slots.redTeam,
      blueTeam: half3v3Slots.blueTeam,
      bench: [],
      invites: [],
      scheduledAt: new Date(nowMs + 42 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 20 * 60_000).toISOString(),
    },
    {
      id: 'seed_room_5v5',
      title: '晚间全场5v5养生带替补',
      courtNote: '园区中心大场',
      courtType: 'full',
      mode: 'full_5v5',
      teamSize: 5,
      benchLimit: 4,
      status: 'recruiting',
      creatorId: uid('YY07'),
      creatorNickname: nick('YY07'),
      redTeam: full5v5Slots.redTeam,
      blueTeam: full5v5Slots.blueTeam,
      bench: [makeMember('YY11', 8)],
      invites: [],
      scheduledAt: new Date(nowMs + 108 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 10 * 60_000).toISOString(),
    },
    {
      id: 'mock_live_playing_3v3',
      title: '午后热身3v3高强度对抗',
      courtNote: '园区南区2号半场',
      courtType: 'half',
      mode: 'half_3v3',
      teamSize: 3,
      benchLimit: 0,
      status: 'playing',
      creatorId: uid('YY01'),
      creatorNickname: nick('YY01'),
      redTeam: live3v3Slots.redTeam,
      blueTeam: live3v3Slots.blueTeam,
      bench: [],
      invites: [],
      scheduledAt: new Date(nowMs - 30 * 60_000).toISOString(),
      startedAt: new Date(nowMs - 26 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 70 * 60_000).toISOString(),
    },
    {
      id: 'mock_live_playing_5v5',
      title: '周中黄金档全场友谊赛',
      courtNote: '体育馆室内木地板全场',
      courtType: 'full',
      mode: 'full_5v5',
      teamSize: 5,
      benchLimit: 4,
      status: 'playing',
      creatorId: uid('YY08'),
      creatorNickname: nick('YY08'),
      redTeam: live5v5Slots.redTeam,
      blueTeam: live5v5Slots.blueTeam,
      bench: [makeMember('YY11', 60), makeMember('YY03', 58)],
      invites: [],
      scheduledAt: new Date(nowMs - 102 * 60_000).toISOString(),
      startedAt: new Date(nowMs - 102 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 135 * 60_000).toISOString(),
    },
    {
      id: 'mock_upcoming_2v2',
      title: '双人挡拆2v2技巧切磋',
      courtNote: '西门树荫半场',
      courtType: 'half',
      mode: 'half_2v2',
      teamSize: 2,
      benchLimit: 0,
      status: 'recruiting',
      creatorId: uid('YY03'),
      creatorNickname: nick('YY03'),
      redTeam: up2v2Slots.redTeam,
      blueTeam: up2v2Slots.blueTeam,
      bench: [],
      invites: [],
      scheduledAt: new Date(nowMs + 15 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 28 * 60_000).toISOString(),
    },
    {
      id: 'mock_upcoming_4v4',
      title: '下班4v4快攻拉练局',
      courtNote: '北区塑胶3号场',
      courtType: 'half',
      mode: 'half_4v4',
      teamSize: 4,
      benchLimit: 0,
      status: 'recruiting',
      creatorId: uid('YY15'),
      creatorNickname: nick('YY15'),
      redTeam: up4v4Slots.redTeam,
      blueTeam: up4v4Slots.blueTeam,
      bench: [],
      invites: [],
      scheduledAt: new Date(nowMs + 75 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 34 * 60_000).toISOString(),
    },
    {
      id: 'mock_upcoming_full_5v5',
      title: '夜场灯光5v5巅峰约战',
      courtNote: '体育馆主馆1号全场',
      courtType: 'full',
      mode: 'full_5v5',
      teamSize: 5,
      benchLimit: 4,
      status: 'recruiting',
      creatorId: uid('YY17'),
      creatorNickname: nick('YY17'),
      redTeam: upFull5v5Slots.redTeam,
      blueTeam: upFull5v5Slots.blueTeam,
      bench: [makeMember('YY03', 24), makeMember('YY09', 20)],
      invites: [],
      scheduledAt: new Date(nowMs + 115 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 42 * 60_000).toISOString(),
    },
  ];

  // 9 场历史约球记录（覆盖 2v2 / 3v3 / 4v4 / 5v5，展示完整红蓝队与替补席）
  const buildHistoryRoom = (cfg: {
    id: string;
    title: string;
    courtNote: string;
    mode: RoomMode;
    benchLimit: number;
    host: string;
    red: string[];
    blue: string[];
    bench?: string[];
    endedHoursAgo: number;
  }): MatchRoom => {
    const modeCfg = ROOM_MODE_CONFIGS[cfg.mode];
    const endedMs = nowMs - cfg.endedHoursAgo * 3_600_000;
    const startedMs = endedMs - 2 * 3_600_000;
    const createdMs = startedMs - 45 * 60_000;
    const slots = createEmptyRoomSlots(cfg.mode);
    cfg.red.slice(0, modeCfg.teamSize).forEach((acc, idx) => {
      slots.redTeam[idx] = {
        userId: uid(acc),
        nickname: nick(acc),
        jerseyNumber: jersey(acc),
        joinedAt: new Date(createdMs + idx * 120_000).toISOString(),
      };
    });
    cfg.blue.slice(0, modeCfg.teamSize).forEach((acc, idx) => {
      slots.blueTeam[idx] = {
        userId: uid(acc),
        nickname: nick(acc),
        jerseyNumber: jersey(acc),
        joinedAt: new Date(createdMs + (idx + 3) * 120_000).toISOString(),
      };
    });
    return {
      id: cfg.id,
      title: cfg.title,
      courtNote: cfg.courtNote,
      courtType: modeCfg.courtType,
      mode: cfg.mode,
      teamSize: modeCfg.teamSize,
      benchLimit: modeCfg.allowBench ? cfg.benchLimit : 0,
      status: 'ended',
      creatorId: uid(cfg.host),
      creatorNickname: nick(cfg.host),
      redTeam: slots.redTeam,
      blueTeam: slots.blueTeam,
      bench: (cfg.bench ?? []).map((acc, idx) => ({
        userId: uid(acc),
        nickname: nick(acc),
        jerseyNumber: jersey(acc),
        joinedAt: new Date(createdMs + (idx + 8) * 120_000).toISOString(),
      })),
      invites: [],
      scheduledAt: new Date(startedMs).toISOString(),
      startedAt: new Date(startedMs).toISOString(),
      endedAt: new Date(endedMs).toISOString(),
      createdAt: new Date(createdMs).toISOString(),
    };
  };

  const buildDiningHistoryRoom = (cfg: {
    id: string;
    title: string;
    restaurant: string;
    capacity: number;
    costMode: 'aa' | 'host_treat';
    hostAccount: string | 'SUPER_ADMIN';
    members: string[];
    endedHoursAgo: number;
  }): MatchRoom => {
    const endedMs = nowMs - cfg.endedHoursAgo * 3_600_000;
    const startedMs = endedMs - 3_600_000;
    const createdMs = startedMs - 40 * 60_000;
    const isSuperHost = cfg.hostAccount === 'SUPER_ADMIN';
    const diningMembers = [
      isSuperHost
        ? {
            userId: 'system_super_admin',
            nickname: '超级管理员',
            jerseyNumber: '00',
            avatarBg: '#C60100',
            isSystemAdmin: true,
            joinedAt: new Date(createdMs).toISOString(),
          }
        : {
            userId: uid(cfg.hostAccount),
            nickname: nick(cfg.hostAccount),
            jerseyNumber: jersey(cfg.hostAccount),
            joinedAt: new Date(createdMs).toISOString(),
          },
      ...cfg.members
        .filter((acc) => acc !== cfg.hostAccount)
        .map((acc, idx) => ({
          userId: uid(acc),
          nickname: nick(acc),
          jerseyNumber: jersey(acc),
          joinedAt: new Date(createdMs + (idx + 1) * 180_000).toISOString(),
        })),
    ];
    return {
      id: cfg.id,
      roomKind: 'dining',
      title: cfg.title,
      courtNote: cfg.restaurant,
      courtType: 'half',
      mode: 'dining',
      teamSize: 0,
      benchLimit: 0,
      status: 'ended',
      creatorId: isSuperHost ? 'system_super_admin' : uid(cfg.hostAccount),
      creatorNickname: isSuperHost ? '超级管理员' : nick(cfg.hostAccount),
      redTeam: [],
      blueTeam: [],
      bench: [],
      diningCapacity: cfg.capacity,
      diningCostMode: cfg.costMode,
      diningMembers,
      invites: [],
      joinRequests: [],
      scheduledAt: new Date(startedMs).toISOString(),
      startedAt: new Date(startedMs).toISOString(),
      endedAt: new Date(endedMs).toISOString(),
      createdAt: new Date(createdMs).toISOString(),
    };
  };

  const roomHistory: MatchRoom[] = [
    buildDiningHistoryRoom({
      id: 'hist_dining_01',
      title: '昨晚赛后东北铁锅炖',
      restaurant: '园区北门山河屯铁锅炖',
      capacity: 6,
      costMode: 'aa',
      hostAccount: 'YY08',
      members: ['YY01', 'YY02', 'YY07', 'YY15', 'YY17'],
      endedHoursAgo: 1.5,
    }),
    buildHistoryRoom({
      id: 'hist_match_01',
      title: '午休极速3v3出汗局',
      courtNote: '园区东区1号框',
      mode: 'half_3v3',
      benchLimit: 0,
      host: 'YY08',
      red: ['YY08', 'YY01', 'YY17'],
      blue: ['YY07', 'YY15', 'YY02'],
      endedHoursAgo: 3,
    }),
    buildDiningHistoryRoom({
      id: 'hist_dining_02',
      title: '超管庆功日料自助局',
      restaurant: '万象汇4楼大渔铁板烧',
      capacity: 6,
      costMode: 'host_treat',
      hostAccount: 'SUPER_ADMIN',
      members: ['YY05', 'YY08', 'YY04', 'YY10'],
      endedHoursAgo: 5,
    }),
    buildHistoryRoom({
      id: 'hist_match_02',
      title: '晨练2v2手感找回局',
      courtNote: '西门树荫半场',
      mode: 'half_2v2',
      benchLimit: 0,
      host: 'YY04',
      red: ['YY04', 'YY10'],
      blue: ['YY03', 'YY09'],
      endedHoursAgo: 6,
    }),
    buildHistoryRoom({
      id: 'hist_match_03',
      title: '昨晚灯光全场5v5巅峰赛',
      courtNote: '体育馆室内木地板全场',
      mode: 'full_5v5',
      benchLimit: 4,
      host: 'YY15',
      red: ['YY15', 'YY08', 'YY02', 'YY06', 'YY18'],
      blue: ['YY07', 'YY17', 'YY01', 'YY05', 'YY10'],
      bench: ['YY11', 'YY16'],
      endedHoursAgo: 18,
    }),
    buildDiningHistoryRoom({
      id: 'hist_dining_03',
      title: '午间粤式早茶点心局',
      restaurant: '园区商业街点都德',
      capacity: 4,
      costMode: 'aa',
      hostAccount: 'YY02',
      members: ['YY06', 'YY11', 'YY16'],
      endedHoursAgo: 20,
    }),
    buildHistoryRoom({
      id: 'hist_match_04',
      title: '研发部vs产品部4v4友谊赛',
      courtNote: '北区塑胶2号半场',
      mode: 'half_4v4',
      benchLimit: 0,
      host: 'YY02',
      red: ['YY02', 'YY05', 'YY12', 'YY14'],
      blue: ['YY01', 'YY06', 'YY11', 'YY13'],
      endedHoursAgo: 26,
    }),
    buildDiningHistoryRoom({
      id: 'hist_dining_04',
      title: '周末三分大赛赛后烧烤局',
      restaurant: '科技园南门木屋烧烤',
      capacity: 8,
      costMode: 'host_treat',
      hostAccount: 'YY05',
      members: ['YY01', 'YY03', 'YY07', 'YY09', 'YY12', 'YY18'],
      endedHoursAgo: 32,
    }),
    buildHistoryRoom({
      id: 'hist_match_05',
      title: '周末下午场5v5轮换养生局',
      courtNote: '园区中心大场',
      mode: 'full_5v5',
      benchLimit: 4,
      host: 'YY07',
      red: ['YY07', 'YY04', 'YY09', 'YY16', 'YY17'],
      blue: ['YY08', 'YY03', 'YY10', 'YY12', 'YY18'],
      bench: ['YY05', 'YY14'],
      endedHoursAgo: 44,
    }),
    buildDiningHistoryRoom({
      id: 'hist_dining_05',
      title: '研发球友小火锅聚餐',
      restaurant: '园区东门呷哺呷哺',
      capacity: 6,
      costMode: 'aa',
      hostAccount: 'YY08',
      members: ['YY04', 'YY10', 'YY13', 'YY14'],
      endedHoursAgo: 52,
    }),
    buildHistoryRoom({
      id: 'hist_match_06',
      title: '周五夜战3v3铁血防守局',
      courtNote: '南区灯光半场',
      mode: 'half_3v3',
      benchLimit: 0,
      host: 'YY17',
      red: ['YY17', 'YY06', 'YY18'],
      blue: ['YY15', 'YY04', 'YY16'],
      endedHoursAgo: 68,
    }),
    buildHistoryRoom({
      id: 'hist_match_07',
      title: '周四晚间4v4投篮训练对抗',
      courtNote: '东区2号半场',
      mode: 'half_4v4',
      benchLimit: 0,
      host: 'YY05',
      red: ['YY05', 'YY08', 'YY10', 'YY11'],
      blue: ['YY02', 'YY09', 'YY13', 'YY14'],
      endedHoursAgo: 92,
    }),
    buildHistoryRoom({
      id: 'hist_match_08',
      title: '周三全场5v5强度拉满局',
      courtNote: '体育馆主馆1号全场',
      mode: 'full_5v5',
      benchLimit: 4,
      host: 'YY01',
      red: ['YY01', 'YY07', 'YY15', 'YY12', 'YY18'],
      blue: ['YY08', 'YY17', 'YY02', 'YY06', 'YY16'],
      bench: ['YY03', 'YY04', 'YY11'],
      endedHoursAgo: 116,
    }),
    buildHistoryRoom({
      id: 'hist_match_09',
      title: '新人友好2v2入门切磋',
      courtNote: '西门树荫半场',
      mode: 'half_2v2',
      benchLimit: 0,
      host: 'YY16',
      red: ['YY16', 'YY11'],
      blue: ['YY13', 'YY14'],
      endedHoursAgo: 138,
    }),
  ];

  const notifications: UserNotification[] = [];
  const pushSeedNotif = (n: UserNotification) => {
    if (!n.recipientId || n.recipientId === n.actorId) return;
    notifications.push(n);
  };
  const usersByIdSeed = new Map(users.map((u) => [u.id, u]));
  for (const r of ratings.slice(0, 24)) {
    const actor = usersByIdSeed.get(r.authorId);
    const target = usersByIdSeed.get(r.playerId);
    if (!actor || !target || actor.id === target.id) continue;
    pushSeedNotif({
      id: `seed_n_rat_${r.id}`,
      recipientId: target.id,
      kind: 'rating',
      actorId: actor.id,
      actorNickname: actor.nickname,
      actorJerseyNumber: actor.jerseyNumber,
      actorAvatarBg: actor.avatarBg,
      playerId: target.id,
      playerNickname: target.nickname,
      stars: r.stars,
      read: false,
      createdAt: r.updatedAt,
    });
  }
  for (const c of comments) {
    const actor = usersByIdSeed.get(c.authorId);
    const target = usersByIdSeed.get(c.playerId);
    if (actor && target && actor.id !== target.id) {
      pushSeedNotif({
        id: `seed_n_cmt_${c.id}`,
        recipientId: target.id,
        kind: 'comment',
        actorId: c.anonymous ? 'anonymous' : actor.id,
        actorNickname: c.anonymous ? ANONYMOUS_DISPLAY_NAME : actor.nickname,
        actorJerseyNumber: c.anonymous ? undefined : actor.jerseyNumber,
        actorAvatarBg: c.anonymous ? undefined : actor.avatarBg,
        anonymous: c.anonymous || undefined,
        playerId: target.id,
        playerNickname: target.nickname,
        commentId: c.id,
        content: c.content,
        read: false,
        createdAt: c.createdAt,
      });
    }
    for (const rep of c.replies) {
      const repActor = usersByIdSeed.get(rep.authorId);
      const repRecipientId = rep.replyToUserId || c.authorId;
      if (repActor && target && repRecipientId && repRecipientId !== repActor.id) {
        pushSeedNotif({
          id: `seed_n_rep_${rep.id}`,
          recipientId: repRecipientId,
          kind: 'reply',
          actorId: rep.anonymous ? 'anonymous' : repActor.id,
          actorNickname: rep.anonymous ? ANONYMOUS_DISPLAY_NAME : repActor.nickname,
          actorJerseyNumber: rep.anonymous ? undefined : repActor.jerseyNumber,
          actorAvatarBg: rep.anonymous ? undefined : repActor.avatarBg,
          anonymous: rep.anonymous || undefined,
          playerId: target.id,
          playerNickname: target.nickname,
          commentId: c.id,
          replyId: rep.id,
          content: rep.content,
          quoteContent: c.content.slice(0, 60),
          read: false,
          createdAt: rep.createdAt,
        });
      }
    }
  }
  notifications.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    currentDate: today,
    jerseySeedVersion: CURRENT_JERSEY_SEED_VERSION,
    users,
    ratings,
    comments,
    rooms,
    roomHistory,
    notifications,
  };
}

export class ParkHupuStore {
  private readonly dataDir: string;
  private readonly dbFile: string;
  private readonly archivesDir: string;
  private readonly avatarFiles: AvatarFileStore;
  private readonly analyticsStoreRef: Pick<AnalyticsStore, 'isTrackingEnabled'>;
  private readonly configuredAdminAccount: string;
  private readonly configuredAdminPassword: string;
  private readonly asyncPersistence: boolean;
  private db: DatabaseSchema;
  private revokedSessions = new Map<string, number>(); // jti -> expMs
  private onlinePresence = new Map<string, number>(); // presenceKey -> lastSeenMs
  private archiveIndexCache: WeeklyArchiveIndexItem[] | null = null;
  private archiveCache = new Map<string, WeeklyArchive>();
  private writeInFlight = false;
  private writeQueued = false;

  constructor(options?: {
    dataDir?: string;
    enableBackgroundTimer?: boolean;
    asyncPersistence?: boolean;
    adminAccount?: string;
    adminPassword?: string;
    analyticsStore?: Pick<AnalyticsStore, 'isTrackingEnabled'>;
  }) {
    this.dataDir = options?.dataDir ? path.resolve(options.dataDir) : DATA_DIR;
    this.dbFile = path.join(this.dataDir, 'park-hupu-db.json');
    this.archivesDir = path.join(this.dataDir, 'archives');
    this.avatarFiles = new AvatarFileStore(path.join(this.dataDir, 'avatars'));
    this.analyticsStoreRef = options?.analyticsStore ?? analyticsStore;
    this.asyncPersistence = Boolean(options?.asyncPersistence);
    const rawAdminAccount = options?.adminAccount ?? process.env.ADMIN_ACCOUNT ?? 'yadmin';
    const cleanAdminAccount = rawAdminAccount.trim();
    this.configuredAdminAccount = /^[A-Za-z0-9_]{2,20}$/.test(cleanAdminAccount)
      ? normalizeAccount(cleanAdminAccount)
      : 'YADMIN';
    const rawAdminPassword =
      options?.adminPassword !== undefined
        ? options.adminPassword
        : (process.env.ADMIN_PASSWORD ?? 'yqhp');
    this.configuredAdminPassword = rawAdminPassword.trim() || 'yqhp';
    this.db = this.loadFromDisk();
    this.ensureAdminInitialization();
    this.ensureDailyFreshness();
    if (options?.enableBackgroundTimer !== false) {
      setInterval(() => {
        this.ensureDailyFreshness();
        const nowMs = Date.now();
        pruneAndCountOnlinePresence(this.onlinePresence, nowMs);
        this.pruneRevokedSessions(nowMs);
      }, 30_000).unref();
    }
  }

  private pruneRevokedSessions(nowMs: number = Date.now()): void {
    for (const [jti, expMs] of this.revokedSessions.entries()) {
      if (nowMs >= expMs) {
        this.revokedSessions.delete(jti);
      }
    }
  }

  public touchPresence(
    userId: string | null | undefined,
    clientId: string | null | undefined,
    nowMs: number = Date.now(),
  ): number {
    const cleanClient = clientId ? clientId.trim().slice(0, 64) : '';
    if (userId) {
      if (cleanClient) {
        this.onlinePresence.delete(`client:${cleanClient}`);
      }
      this.onlinePresence.set(`user:${userId}`, nowMs);
    } else if (cleanClient) {
      this.onlinePresence.set(`client:${cleanClient}`, nowMs);
    }
    return pruneAndCountOnlinePresence(this.onlinePresence, nowMs);
  }

  public leavePresence(
    userId: string | null | undefined,
    clientId: string | null | undefined,
    nowMs: number = Date.now(),
  ): number {
    const cleanClient = clientId ? clientId.trim().slice(0, 64) : '';
    if (userId) {
      this.onlinePresence.delete(`user:${userId}`);
    }
    if (cleanClient) {
      this.onlinePresence.delete(`client:${cleanClient}`);
    }
    return pruneAndCountOnlinePresence(this.onlinePresence, nowMs);
  }

  public getOnlineCount(nowMs: number = Date.now()): number {
    return pruneAndCountOnlinePresence(this.onlinePresence, nowMs);
  }

  private migrateJerseySeeds(data: DatabaseSchema): boolean {
    if (data.jerseySeedVersion === CURRENT_JERSEY_SEED_VERSION) {
      return false;
    }

    for (const seed of DEFAULT_PLAYER_SEEDS) {
      const existing = data.users.find(
        (u) =>
          u.nickname.trim().toLowerCase() === seed.nickname.trim().toLowerCase() ||
          normalizeAccount(u.account) === normalizeAccount(seed.account),
      );
      if (existing) {
        existing.jerseyNumber = formatJerseyNumber(seed.jerseyNumber);
      } else {
        const { salt, hash } = hashPassword(DEFAULT_INITIAL_PASSWORD);
        data.users.push({
          id: `player_${seed.account.toLowerCase()}`,
          account: seed.account,
          nickname: seed.nickname,
          jerseyNumber: formatJerseyNumber(seed.jerseyNumber),
          role: 'player',
          hiddenFromRoster: false,
          isDefaultPassword: true,
          createdAt: new Date().toISOString(),
          passwordSalt: salt,
          passwordHash: hash,
        });
      }
    }

    for (const user of data.users) {
      user.jerseyNumber = formatJerseyNumber(user.jerseyNumber);
    }

    const byId = new Map(data.users.map((u) => [u.id, u]));
    for (const room of data.rooms) {
      for (const slot of room.redTeam) {
        if (slot && byId.has(slot.userId)) {
          slot.jerseyNumber = byId.get(slot.userId)!.jerseyNumber;
        }
      }
      for (const slot of room.blueTeam) {
        if (slot && byId.has(slot.userId)) {
          slot.jerseyNumber = byId.get(slot.userId)!.jerseyNumber;
        }
      }
      for (const extraTeam of room.extraTeams ?? []) {
        for (const slot of extraTeam) {
          if (slot && byId.has(slot.userId)) {
            slot.jerseyNumber = byId.get(slot.userId)!.jerseyNumber;
          }
        }
      }
      for (const sub of room.bench) {
        if (byId.has(sub.userId)) {
          sub.jerseyNumber = byId.get(sub.userId)!.jerseyNumber;
        }
      }
      for (const inv of room.invites ?? []) {
        if (byId.has(inv.inviteeId)) {
          inv.inviteeJerseyNumber = byId.get(inv.inviteeId)!.jerseyNumber;
        }
      }
    }

    data.jerseySeedVersion = CURRENT_JERSEY_SEED_VERSION;
    return true;
  }

  private backfillLegacyRoomMatchRatings(data: DatabaseSchema): boolean {
    if (!Array.isArray(data.ratings) || data.ratings.length === 0) return false;
    const candidateRooms = [
      ...(Array.isArray(data.roomHistory) ? data.roomHistory : []),
      ...(Array.isArray(data.rooms) ? data.rooms : []),
    ].filter((room) => !isDiningRoom(room));
    if (candidateRooms.length === 0) return false;

    const getNextDateKey = (dateKey: string): string | null => {
      const ms = Date.parse(`${dateKey}T12:00:00+08:00`);
      if (!Number.isFinite(ms)) return null;
      return getShanghaiDateKey(new Date(ms + 24 * 60 * 60 * 1000));
    };

    let changed = false;
    for (const r of data.ratings) {
      if (r.roomId) continue;
      const ratingDate = getRatingDateKey(r);
      let bestRoom: MatchRoom | null = null;
      let bestPriority = 0; // 2 = exact date match, 1 = next-day match
      let bestTimestamp = '';

      for (const room of candidateRooms) {
        if (room.matchRatings?.[r.authorId]?.[r.playerId] !== undefined) continue;
        if (getMemberRoomTeam(room, r.authorId) === null) continue;
        if (getMemberRoomTeam(room, r.playerId) === null) continue;
        const matchDateKey = getRoomMatchDateKey(room, ratingDate);
        const nextMatchDateKey = getNextDateKey(matchDateKey);
        const priority =
          matchDateKey === ratingDate ? 2 : nextMatchDateKey === ratingDate ? 1 : 0;
        if (priority === 0) continue;
        const roomTs = room.endedAt ?? room.startedAt ?? room.scheduledAt ?? room.createdAt;
        if (
          priority > bestPriority ||
          (priority === bestPriority && roomTs > bestTimestamp)
        ) {
          bestRoom = room;
          bestPriority = priority;
          bestTimestamp = roomTs;
        }
      }

      if (bestRoom) {
        if (!bestRoom.matchRatings) {
          bestRoom.matchRatings = {};
        }
        if (!bestRoom.matchRatings[r.authorId]) {
          bestRoom.matchRatings[r.authorId] = {};
        }
        bestRoom.matchRatings[r.authorId][r.playerId] = {
          stars: normalizeStars(r.stars),
          updatedAt: r.updatedAt,
        };
        r.roomId = bestRoom.id;
        changed = true;
      }
    }
    return changed;
  }

  private loadFromDisk(): DatabaseSchema {
    try {
      if (fs.existsSync(this.dbFile)) {
        const raw = fs.readFileSync(this.dbFile, 'utf-8');
        const parsed = JSON.parse(raw) as DatabaseSchema;
        if (parsed && Array.isArray(parsed.users) && parsed.users.length > 0) {
          if (!Array.isArray(parsed.roomHistory)) {
            parsed.roomHistory = [];
          }
          let migrated = this.migrateJerseySeeds(parsed);
          if (Array.isArray(parsed.ratings)) {
            for (const r of parsed.ratings) {
              const resolvedDate = getRatingDateKey(r);
              if (r.ratingDate !== resolvedDate) {
                r.ratingDate = resolvedDate;
                migrated = true;
              }
            }
          }
          if (this.backfillLegacyRoomMatchRatings(parsed)) {
            migrated = true;
          }
          if (migrated) {
            this.saveToDisk(parsed);
          }
          return parsed;
        }
      }
    } catch (err) {
      console.error('[Store] Failed to load DB file, recreating initial seed:', err);
    }

    const fresh = createInitialDatabase();
    this.saveToDisk(fresh);
    return fresh;
  }

  private resolveSystemAdminAccount(preferred?: string): string {
    const candidates = [
      preferred ? normalizeAccount(preferred) : this.configuredAdminAccount,
      'YADMIN',
      'ADMIN',
      'SUPER_ADMIN',
    ].filter((c) => /^[A-Za-z0-9_]{2,20}$/.test(c));
    for (const candidate of candidates) {
      if (!this.db.users.some((u) => normalizeAccount(u.account) === candidate)) {
        return candidate;
      }
    }
    return `SYS_ADMIN_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  }

  private resolveSystemAdminNickname(): string {
    const candidates = ['超级管理员', '系统超级管理员', '园区超管'];
    for (const nick of candidates) {
      if (!this.db.users.some((u) => u.nickname.trim().toLowerCase() === nick.toLowerCase())) {
        return nick;
      }
    }
    return `超级管理员_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  }

  private ensureAdminInitialization(): void {
    let changed = false;
    const prevMigrationVersion = this.db.adminMigrationVersion ?? 0;

    if (prevMigrationVersion < 1) {
      for (const user of this.db.users) {
        if (!user.role) {
          user.role = 'player';
        }
        if (user.hiddenFromRoster === undefined) {
          user.hiddenFromRoster = false;
        }
        user.isDefaultPassword = verifyPassword(
          DEFAULT_INITIAL_PASSWORD,
          user.passwordSalt,
          user.passwordHash,
        );
      }
      changed = true;
    }

    const existingSuperAdmin = this.db.users.find(
      (u) => u.role === 'super_admin' && u.hiddenFromRoster,
    );

    if (!existingSuperAdmin) {
      const { salt, hash } = hashPassword(this.configuredAdminPassword);
      const adminUser: StoredUser = {
        id: 'system_super_admin',
        account: this.resolveSystemAdminAccount(),
        nickname: this.resolveSystemAdminNickname(),
        jerseyNumber: '00',
        avatarBg: '#C60100',
        role: 'super_admin',
        hiddenFromRoster: true,
        isDefaultPassword: this.configuredAdminPassword === DEFAULT_INITIAL_PASSWORD,
        tokenVersion: 0,
        createdAt: new Date().toISOString(),
        passwordSalt: salt,
        passwordHash: hash,
      };
      this.db.users.unshift(adminUser);
      changed = true;
    } else if (prevMigrationVersion < CURRENT_ADMIN_MIGRATION_VERSION) {
      // One-time v2 migration: switch legacy v1 ADMIN super_admin to configured yadmin / yqhp
      const { salt, hash } = hashPassword(this.configuredAdminPassword);
      const otherUsers = this.db.users.filter((u) => u.id !== existingSuperAdmin.id);
      if (!otherUsers.some((u) => normalizeAccount(u.account) === this.configuredAdminAccount)) {
        existingSuperAdmin.account = this.configuredAdminAccount;
      }
      existingSuperAdmin.passwordSalt = salt;
      existingSuperAdmin.passwordHash = hash;
      existingSuperAdmin.isDefaultPassword =
        this.configuredAdminPassword === DEFAULT_INITIAL_PASSWORD;
      existingSuperAdmin.tokenVersion = (existingSuperAdmin.tokenVersion ?? 0) + 1;
      delete (existingSuperAdmin as StoredUser & { claimedViaSetup?: boolean }).claimedViaSetup;
      changed = true;
    }

    if (this.db.adminMigrationVersion !== CURRENT_ADMIN_MIGRATION_VERSION) {
      this.db.adminMigrationVersion = CURRENT_ADMIN_MIGRATION_VERSION;
      changed = true;
    }

    if (changed) {
      this.saveToDisk();
    }
  }

  private writeSnapshotSync(data: DatabaseSchema = this.db): void {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
    const tmpFile = `${this.dbFile}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(data), 'utf-8');
    fs.renameSync(tmpFile, this.dbFile);
  }

  private drainAsyncWrites(): void {
    if (this.writeInFlight) return;
    this.writeInFlight = true;
    this.writeQueued = false;
    const payload = JSON.stringify(this.db);
    const tmpFile = `${this.dbFile}.${process.pid}.tmp`;
    void fs.promises
      .mkdir(this.dataDir, { recursive: true })
      .then(() => fs.promises.writeFile(tmpFile, payload, 'utf-8'))
      .then(() => fs.promises.rename(tmpFile, this.dbFile))
      .catch((err) => {
        console.error('Async DB persistence failed:', err);
      })
      .finally(() => {
        this.writeInFlight = false;
        if (this.writeQueued) {
          this.drainAsyncWrites();
        }
      });
  }

  private saveToDisk(data?: DatabaseSchema): void {
    if (!this.asyncPersistence || (data && data !== this.db)) {
      this.writeSnapshotSync(data ?? this.db);
      return;
    }
    this.writeQueued = true;
    if (!this.writeInFlight) {
      // Defer to next tick so HTTP response flushes before serialization/disk write
      setImmediate(() => {
        if (this.writeQueued && !this.writeInFlight) {
          this.drainAsyncWrites();
        }
      });
    }
  }

  public flushSync(): void {
    if (this.writeQueued || this.writeInFlight) {
      this.writeQueued = false;
      this.writeSnapshotSync(this.db);
    }
  }

  private nextJerseyNumber(): string {
    const rosterUsers = this.db.users.filter((u) => isRosterUser(u));
    const occupied = new Set<string>();
    for (const u of rosterUsers) {
      const formatted = formatJerseyNumber(u.jerseyNumber);
      if (/^\d{2}$/.test(formatted)) {
        occupied.add(formatted);
      }
    }
    for (let n = 0; n < 100; n += 1) {
      const candidate = String(n).padStart(2, '0');
      if (!occupied.has(candidate)) {
        return candidate;
      }
    }
    return formatJerseyNumber((rosterUsers.length + 1) % 100);
  }

  private cacheWeeklyArchive(archive: WeeklyArchive): void {
    if (this.archiveCache.has(archive.weekKey)) {
      this.archiveCache.delete(archive.weekKey);
    }
    this.archiveCache.set(archive.weekKey, archive);
    while (this.archiveCache.size > MAX_ARCHIVE_CACHE_SIZE) {
      const oldestKey = this.archiveCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.archiveCache.delete(oldestKey);
      } else {
        break;
      }
    }
  }

  private buildAndWriteWeeklyArchive(
    prevWeekKey: string,
  ): {
    archive: WeeklyArchive;
    settlementTargets: Array<{ playerId: string; playerNickname: string; rank: number; averageScore: number }>;
  } | null {
    if (!ARCHIVE_WEEK_KEY_RE.test(prevWeekKey)) return null;
    if (this.db.ratings.length === 0 && this.db.comments.length === 0) return null;

    const archiveFile = path.join(this.archivesDir, `${prevWeekKey}.json`);
    if (fs.existsSync(archiveFile)) {
      return null;
    }

    const usersById = new Map(this.db.users.map((u) => [u.id, u]));
    const rosterUsers = this.db.users.filter((u) => isRosterUser(u));
    const ratingsByPlayer = new Map<string, PlayerRatingRecord[]>();
    const distinctRaters = new Set<string>();
    for (const r of this.db.ratings) {
      distinctRaters.add(r.authorId);
      const list = ratingsByPlayer.get(r.playerId) ?? [];
      list.push(r);
      ratingsByPlayer.set(r.playerId, list);
    }

    const commentsByPlayer: Record<string, CommentRecord[]> = {};
    const flatComments: CommentSnapshot[] = [];
    for (const u of rosterUsers) {
      commentsByPlayer[u.id] = [];
    }
    for (const c of this.db.comments) {
      const targetUser = usersById.get(c.playerId);
      if (!targetUser || !isRosterUser(targetUser)) continue;
      if (!commentsByPlayer[c.playerId]) {
        commentsByPlayer[c.playerId] = [];
      }
      const sanitizedComment: CommentRecord = {
        ...c,
        authorId: c.anonymous ? 'anonymous' : c.authorId,
        authorNickname: c.anonymous ? ANONYMOUS_DISPLAY_NAME : c.authorNickname,
        authorStars: c.anonymous ? null : c.authorStars,
        replies: c.replies.map((rep) => ({
          ...rep,
          authorId: rep.anonymous ? 'anonymous' : rep.authorId,
          authorNickname: rep.anonymous ? ANONYMOUS_DISPLAY_NAME : rep.authorNickname,
        })),
      };
      commentsByPlayer[c.playerId].push(sanitizedComment);
      flatComments.push({
        id: c.id,
        playerId: c.playerId,
        playerNickname: targetUser.nickname,
        authorNickname: c.anonymous ? ANONYMOUS_DISPLAY_NAME : c.authorNickname,
        anonymous: Boolean(c.anonymous),
        content: c.content,
        likeCount: c.likedBy.length,
        createdAt: c.createdAt,
      });
    }

    const summaries = rosterUsers.map((u) =>
      computePlayerSummary(
        toPublicPlayer(u),
        ratingsByPlayer.get(u.id) ?? [],
        commentsByPlayer[u.id] ?? [],
        null,
        this.db.currentDate,
      ),
    );
    const rankedPlayers = sortLeaderboard(summaries, 'highest');

    const topComments = flatComments
      .sort((a, b) => {
        if (b.likeCount !== a.likeCount) return b.likeCount - a.likeCount;
        return b.createdAt.localeCompare(a.createdAt);
      })
      .slice(0, 10);

    const archive: WeeklyArchive = {
      weekKey: prevWeekKey,
      range: getShanghaiWeekRange(prevWeekKey),
      raterCount: distinctRaters.size,
      ratingCount: this.db.ratings.length,
      players: rankedPlayers,
      topComments,
    };

    if (!fs.existsSync(this.archivesDir)) {
      fs.mkdirSync(this.archivesDir, { recursive: true });
    }
    const tmpFile = `${archiveFile}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(archive), 'utf-8');
    fs.renameSync(tmpFile, archiveFile);

    this.archiveIndexCache = null;
    this.cacheWeeklyArchive(archive);

    const settlementTargets: Array<{
      playerId: string;
      playerNickname: string;
      rank: number;
      averageScore: number;
    }> = [];
    let qualifiedRank = 0;
    for (const p of rankedPlayers) {
      if (!p.belowThreshold && p.ratingCount >= MIN_RANKED_RATINGS && p.averageScore !== null) {
        qualifiedRank += 1;
        settlementTargets.push({
          playerId: p.id,
          playerNickname: p.nickname,
          rank: qualifiedRank,
          averageScore: p.averageScore,
        });
      }
    }

    return { archive, settlementTargets };
  }

  public listWeeklyArchives(): WeeklyArchiveIndexItem[] {
    if (this.archiveIndexCache) {
      return [...this.archiveIndexCache];
    }
    if (!fs.existsSync(this.archivesDir)) {
      this.archiveIndexCache = [];
      return [];
    }
    const entries = fs.readdirSync(this.archivesDir);
    const items: WeeklyArchiveIndexItem[] = [];
    for (const file of entries) {
      if (!file.endsWith('.json')) continue;
      const weekKey = file.slice(0, -5);
      if (!ARCHIVE_WEEK_KEY_RE.test(weekKey)) continue;
      try {
        const raw = fs.readFileSync(path.join(this.archivesDir, file), 'utf-8');
        const parsed = JSON.parse(raw) as Partial<WeeklyArchive>;
        items.push({
          weekKey,
          range:
            parsed.range && typeof parsed.range.start === 'string' && typeof parsed.range.end === 'string'
              ? parsed.range
              : getShanghaiWeekRange(weekKey),
          ratingCount: typeof parsed.ratingCount === 'number' ? parsed.ratingCount : 0,
        });
      } catch {
        // Ignore malformed archive files
      }
    }
    items.sort((a, b) => b.weekKey.localeCompare(a.weekKey));
    this.archiveIndexCache = items;
    return [...items];
  }

  public getWeeklyArchive(weekKey: string): WeeklyArchive | null {
    const cleanKey = String(weekKey ?? '').trim();
    if (!ARCHIVE_WEEK_KEY_RE.test(cleanKey)) {
      return null;
    }
    const cached = this.archiveCache.get(cleanKey);
    if (cached) {
      // Refresh LRU position
      this.cacheWeeklyArchive(cached);
      return cached;
    }
    const archiveFile = path.join(this.archivesDir, `${cleanKey}.json`);
    if (!fs.existsSync(archiveFile)) {
      return null;
    }
    try {
      const raw = fs.readFileSync(archiveFile, 'utf-8');
      const parsed = JSON.parse(raw) as WeeklyArchive;
      if (!parsed || parsed.weekKey !== cleanKey || !Array.isArray(parsed.players)) {
        return null;
      }
      this.cacheWeeklyArchive(parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  public ensureDailyFreshness(now: Date = new Date()): boolean {
    let changed = false;

    if (!Array.isArray(this.db.roomHistory)) {
      this.db.roomHistory = [];
    }
    if (!Array.isArray(this.db.notifications)) {
      this.db.notifications = [];
    }

    const todayKey = getShanghaiDateKey(now);
    // 每周一 0 点先永久归档上周榜单快照，再清空评分、评论、回复、点赞与旧提醒，最后向达标球手推送周榜结算通知
    if (shouldResetWeeklyData(this.db.currentDate, now)) {
      const prevWeekKey = getShanghaiWeekKeyFromDateKey(this.db.currentDate);
      const archivedResult = prevWeekKey ? this.buildAndWriteWeeklyArchive(prevWeekKey) : null;

      const activeRoomIds = new Set(this.db.rooms.map((r) => r.id));
      this.db.currentDate = todayKey;
      this.db.ratings = [];
      this.db.comments = [];
      // 周一 0 点重置时保留仍处于活跃 rooms 中的房间邀请/申请通知
      this.db.notifications = (this.db.notifications ?? []).filter(
        (n) =>
          (n.kind === 'room_invite' || n.kind === 'dining_application') &&
          Boolean(n.roomId) &&
          activeRoomIds.has(n.roomId!),
      );

      if (archivedResult && archivedResult.settlementTargets.length > 0) {
        const nowIso = now.toISOString();
        for (const target of archivedResult.settlementTargets) {
          this.pushNotification({
            recipientId: target.playerId,
            kind: 'weekly_settlement',
            actorId: 'system_settlement',
            actorNickname: '周榜结算',
            playerId: target.playerId,
            playerNickname: target.playerNickname,
            weekKey: prevWeekKey,
            rank: target.rank,
            averageScore: target.averageScore,
            content: `上周你排第 ${target.rank}，均分 ${target.averageScore.toFixed(1)}`,
            createdAt: nowIso,
          });
        }
      }
      changed = true;
    } else if (this.db.currentDate !== todayKey) {
      this.db.currentDate = todayKey;
      changed = true;
    }

    // 开打满 2 小时后自动结束并归档到约球记录，不再删除
    const { activeRooms, archivedRooms } = archiveExpiredRooms(this.db.rooms, now);
    if (archivedRooms.length > 0) {
      this.db.rooms = activeRooms;
      const existingIds = new Set(this.db.roomHistory.map((r) => r.id));
      const merged = [
        ...archivedRooms.filter((r) => !existingIds.has(r.id)),
        ...this.db.roomHistory,
      ];
      merged.sort((a, b) =>
        (b.endedAt ?? b.scheduledAt ?? b.createdAt).localeCompare(
          a.endedAt ?? a.scheduledAt ?? a.createdAt,
        ),
      );
      this.db.roomHistory = merged.slice(0, 80);
      for (const archivedRoom of archivedRooms) {
        this.removePendingRoomNotifications(archivedRoom.id);
        this.pushPostMatchRateNotifications(
          archivedRoom,
          archivedRoom.endedAt ?? now.toISOString(),
        );
      }
      changed = true;
    }

    // 到达预计开打时间后自动切换为进行中，锁定邀请并记录开打时间
    for (const room of this.db.rooms) {
      if (shouldAutoStartRoom(room, now)) {
        room.status = 'playing';
        room.startedAt = room.startedAt ?? room.scheduledAt ?? now.toISOString();
        room.invites = [];
        this.removePendingRoomNotifications(room.id);
        changed = true;
      }
    }

    if (changed) {
      this.saveToDisk();
    }
    return changed;
  }

  public resolveSession(
    token: string | undefined,
    nowMs: number = Date.now(),
  ): { user: PublicPlayer; payload: VerifiedSessionPayload; refreshedToken?: string } | null {
    if (!token) return null;
    const payload = verifySignedSessionToken(token, nowMs);
    if (!payload) return null;
    if (this.revokedSessions.has(payload.jti)) return null;
    const user = this.db.users.find((u) => u.id === payload.uid);
    if (!user) return null;
    if ((payload.tv ?? 0) !== (user.tokenVersion ?? 0)) return null;
    const refreshedToken = shouldRefreshSession(payload, nowMs)
      ? refreshSignedSessionToken(payload, nowMs).token
      : undefined;
    return {
      user: toPublicPlayer(user, { includeSelfMeta: true }),
      payload,
      refreshedToken,
    };
  }

  public getUserByToken(token: string | undefined, nowMs: number = Date.now()): PublicPlayer | null {
    return this.resolveSession(token, nowMs)?.user ?? null;
  }

  public createSession(userId: string, tokenVersion: number = 0, nowMs: number = Date.now()): string {
    const { token } = createSignedSessionToken(userId, nowMs, undefined, undefined, tokenVersion);
    return token;
  }

  public deleteSession(token: string | undefined, nowMs: number = Date.now()): void {
    if (!token) return;
    const payload = verifySignedSessionToken(token, nowMs);
    if (payload) {
      const existingExp = this.revokedSessions.get(payload.jti) ?? 0;
      this.revokedSessions.set(payload.jti, Math.max(existingExp, payload.exp));
    }
  }

  public login(
    accountInput: string,
    passwordInput: string,
  ): { ok: true; token: string; user: PublicPlayer } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const cleanAccount = normalizeAccount(accountInput ?? '');
    const password = String(passwordInput ?? '');
    if (!cleanAccount || !password) {
      return { ok: false, error: '请输入账号和密码' };
    }

    const user = this.db.users.find((u) => normalizeAccount(u.account) === cleanAccount);
    if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      return { ok: false, error: '账号或密码不正确' };
    }

    const token = this.createSession(user.id, user.tokenVersion ?? 0);
    return { ok: true, token, user: toPublicPlayer(user, { includeSelfMeta: true }) };
  }

  /**
   * Local development-only one-click login for rapid testing (hard-blocked in production).
   */
  public devQuickLogin(
    target: 'super_admin' | 'player',
  ): { ok: true; token: string; user: PublicPlayer } | { ok: false; error: string } {
    if (process.env.NODE_ENV === 'production') {
      return { ok: false, error: '生产环境禁止快速登录' };
    }
    this.ensureDailyFreshness();

    const user =
      target === 'super_admin'
        ? this.db.users.find((u) => u.role === 'super_admin')
        : this.db.users.find(
            (u) =>
              normalizeAccount(u.account) === 'YY01' &&
              (u.role ?? 'player') === 'player' &&
              !u.hiddenFromRoster,
          ) ??
          this.db.users.find(
            (u) => (u.role ?? 'player') === 'player' && !u.hiddenFromRoster,
          );

    if (!user) {
      return {
        ok: false,
        error: target === 'super_admin' ? '未找到管理员账号' : '未找到普通测试球手账号',
      };
    }

    const token = this.createSession(user.id, user.tokenVersion ?? 0);
    return { ok: true, token, user: toPublicPlayer(user, { includeSelfMeta: true }) };
  }

  public register(input: {
    nickname: string;
    account: string;
    password: string;
    registerAs?: 'player' | 'spectator';
    avatarBg?: string;
    avatarPreset?: string;
  }): { ok: true; token: string; user: PublicPlayer } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const check = validateRegistrationInput(input, this.db.users);
    if (!check.valid) {
      return { ok: false, error: check.error ?? '注册信息有误' };
    }
    if (input.avatarBg !== undefined && input.avatarBg.trim() !== '' && !isValidAvatarBg(input.avatarBg)) {
      return { ok: false, error: '请选择有效的头像背景色' };
    }
    if (
      input.avatarPreset !== undefined &&
      input.avatarPreset.trim() !== '' &&
      !isValidAnyAvatarPreset(input.avatarPreset)
    ) {
      return { ok: false, error: '请选择有效的头像样式' };
    }

    const cleanNickname = input.nickname.trim().replace(/\s+/g, ' ');
    const cleanAccount = normalizeAccount(input.account);
    const { salt, hash } = hashPassword(input.password);
    const isSpectator = input.registerAs === 'spectator';
    const nextNumber = isSpectator ? '--' : this.nextJerseyNumber();
    const avatarBg =
      input.avatarBg && input.avatarBg.trim() !== ''
        ? normalizeAvatarBg(input.avatarBg)
        : undefined;
    const avatarPreset = isSpectator
      ? normalizeAnyAvatarPreset(input.avatarPreset) ?? pickRandomSpectatorAvatarPreset()
      : normalizeCustomAvatarPreset(input.avatarPreset);

    const newUser: StoredUser = {
      id: `player_${crypto.randomUUID().slice(0, 8)}`,
      account: cleanAccount,
      nickname: cleanNickname,
      jerseyNumber: nextNumber,
      avatarBg,
      avatarPreset,
      role: isSpectator ? 'spectator' : 'player',
      hiddenFromRoster: false,
      canCreateDining: false,
      isDefaultPassword: input.password === DEFAULT_INITIAL_PASSWORD,
      createdAt: new Date().toISOString(),
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 0,
    };

    this.db.users.push(newUser);
    this.saveToDisk();

    const token = this.createSession(newUser.id, newUser.tokenVersion ?? 0);
    return { ok: true, token, user: toPublicPlayer(newUser, { includeSelfMeta: true }) };
  }

  public switchToPlayer(
    user: PublicPlayer,
  ): { ok: true; user: PublicPlayer } | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    const stored = this.db.users.find((u) => u.id === user.id);
    if (!stored) {
      return { ok: false, status: 404, error: '用户不存在' };
    }
    if (stored.role !== 'spectator') {
      return { ok: false, status: 400, error: '当前账号已是球员身份，无需重复加入' };
    }

    stored.role = 'player';
    stored.jerseyNumber = this.nextJerseyNumber();
    stored.avatarPreset = isUploadedAvatarPreset(stored.avatarPreset)
      ? normalizeUploadedAvatarPreset(stored.avatarPreset)
      : undefined;
    this.syncUserDisplayReferences(stored);
    this.saveToDisk();
    return { ok: true, user: toPublicPlayer(stored, { includeSelfMeta: true }) };
  }

  private syncUserDisplayReferences(stored: StoredUser): void {
    const resolvedPreset = resolveUserAvatarPreset(stored);
    const resolvedRole: UserRole = stored.role ?? 'player';

    // Sync nickname inside non-anonymous comments and replies
    for (const comment of this.db.comments) {
      if (comment.authorId === stored.id && !comment.anonymous) {
        comment.authorNickname = stored.nickname;
      }
      for (const reply of comment.replies) {
        if (reply.authorId === stored.id && !reply.anonymous) {
          reply.authorNickname = stored.nickname;
        }
        if (reply.replyToUserId === stored.id) {
          reply.replyToNickname = stored.nickname;
        }
      }
    }

    // Sync nickname, jerseyNumber, avatarBg, avatarPreset, and role inside active rooms and archived room history
    for (const room of [...this.db.rooms, ...(this.db.roomHistory ?? [])]) {
      if (room.creatorId === stored.id) {
        room.creatorNickname = stored.nickname;
      }
      for (const slot of room.redTeam) {
        if (slot && slot.userId === stored.id) {
          slot.nickname = stored.nickname;
          slot.jerseyNumber = stored.jerseyNumber;
          slot.avatarBg = stored.avatarBg;
          slot.avatarPreset = resolvedPreset;
        }
      }
      for (const slot of room.blueTeam) {
        if (slot && slot.userId === stored.id) {
          slot.nickname = stored.nickname;
          slot.jerseyNumber = stored.jerseyNumber;
          slot.avatarBg = stored.avatarBg;
          slot.avatarPreset = resolvedPreset;
        }
      }
      for (const extraTeam of room.extraTeams ?? []) {
        for (const slot of extraTeam) {
          if (slot && slot.userId === stored.id) {
            slot.nickname = stored.nickname;
            slot.jerseyNumber = stored.jerseyNumber;
            slot.avatarBg = stored.avatarBg;
            slot.avatarPreset = resolvedPreset;
          }
        }
      }
      for (const sub of room.bench) {
        if (sub.userId === stored.id) {
          sub.nickname = stored.nickname;
          sub.jerseyNumber = stored.jerseyNumber;
          sub.avatarBg = stored.avatarBg;
          sub.avatarPreset = resolvedPreset;
        }
      }
      for (const member of room.diningMembers ?? []) {
        if (member.userId === stored.id) {
          member.nickname = stored.nickname;
          member.jerseyNumber = stored.jerseyNumber;
          member.avatarBg = stored.avatarBg;
          member.avatarPreset = resolvedPreset;
          member.role = resolvedRole;
        }
      }
      for (const req of room.joinRequests ?? []) {
        if (req.userId === stored.id) {
          req.nickname = stored.nickname;
          req.jerseyNumber = stored.jerseyNumber;
          req.avatarBg = stored.avatarBg;
          req.avatarPreset = resolvedPreset;
          req.role = resolvedRole;
        }
      }
      for (const inv of room.invites ?? []) {
        if (inv.inviterId === stored.id) {
          inv.inviterNickname = stored.nickname;
        }
        if (inv.inviteeId === stored.id) {
          inv.inviteeNickname = stored.nickname;
          inv.inviteeJerseyNumber = stored.jerseyNumber;
        }
      }
    }
  }

  private cleanupUnusedUploadedAvatar(previousPreset?: string): void {
    const normalized = normalizeUploadedAvatarPreset(previousPreset);
    if (!normalized) return;
    const stillReferenced = this.db.users.some(
      (u) => normalizeUploadedAvatarPreset(u.avatarPreset) === normalized,
    );
    if (!stillReferenced) {
      this.avatarFiles.remove(normalized);
    }
  }

  public readUploadedAvatar(filename: string) {
    return this.avatarFiles.read(filename);
  }

  public uploadUserAvatar(
    user: PublicPlayer,
    imageBuffer: Buffer,
  ):
    | { ok: true; user: PublicPlayer; avatar: StoredAvatarResult }
    | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    const stored = this.db.users.find((u) => u.id === user.id);
    if (!stored) {
      return { ok: false, status: 404, error: '用户不存在' };
    }
    if (stored.hiddenFromRoster) {
      return { ok: false, status: 403, error: '系统超级管理员使用专属徽章，暂不支持自定义上传头像' };
    }

    const saved = this.avatarFiles.save(imageBuffer);
    if (!saved.ok) {
      return saved;
    }

    const previousPreset = stored.avatarPreset;
    stored.avatarPreset = saved.avatar.preset;
    this.syncUserDisplayReferences(stored);
    this.saveToDisk();
    this.cleanupUnusedUploadedAvatar(previousPreset);

    return {
      ok: true,
      user: toPublicPlayer(stored, { includeSelfMeta: true }),
      avatar: saved.avatar,
    };
  }

  public updateProfile(
    user: PublicPlayer,
    input: {
      nickname?: string;
      account?: string;
      currentPassword?: string;
      password?: string;
      jerseyNumber?: string;
      avatarBg?: string;
      avatarPreset?: string;
    },
  ): { ok: true; user: PublicPlayer; token?: string } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const stored = this.db.users.find((u) => u.id === user.id);
    if (!stored) {
      return { ok: false, error: '用户不存在' };
    }

    const keepingOwnUploadedAvatar =
      input.avatarPreset !== undefined &&
      isUploadedAvatarPreset(input.avatarPreset) &&
      normalizeUploadedAvatarPreset(input.avatarPreset) ===
        normalizeUploadedAvatarPreset(stored.avatarPreset);

    if (
      input.avatarPreset !== undefined &&
      isUploadedAvatarPreset(input.avatarPreset) &&
      !keepingOwnUploadedAvatar
    ) {
      return { ok: false, error: '请通过头像上传入口更换自定义头像' };
    }

    const check = validateProfileUpdateInput(
      keepingOwnUploadedAvatar ? { ...input, avatarPreset: undefined } : input,
      this.db.users,
      stored.id,
    );
    if (!check.valid) {
      return { ok: false, error: check.error ?? '资料格式有误' };
    }

    const changingPassword = input.password !== undefined && input.password.length > 0;
    if (changingPassword) {
      const currentPwd = String(input.currentPassword ?? '');
      if (!currentPwd || !verifyPassword(currentPwd, stored.passwordSalt, stored.passwordHash)) {
        return { ok: false, error: '当前密码不正确，无法修改密码' };
      }
    }

    const previousAvatarPreset = stored.avatarPreset;

    if (input.nickname !== undefined) {
      stored.nickname = input.nickname.trim().replace(/\s+/g, ' ');
    }
    if (input.account !== undefined) {
      stored.account = normalizeAccount(input.account);
    }

    let rotatedToken: string | undefined;
    if (changingPassword && input.password) {
      const { salt, hash } = hashPassword(input.password);
      stored.passwordSalt = salt;
      stored.passwordHash = hash;
      stored.isDefaultPassword = input.password === DEFAULT_INITIAL_PASSWORD;
      stored.tokenVersion = (stored.tokenVersion ?? 0) + 1;
      rotatedToken = this.createSession(stored.id, stored.tokenVersion);
    }
    if (input.jerseyNumber !== undefined && stored.role !== 'spectator') {
      stored.jerseyNumber = formatJerseyNumber(input.jerseyNumber);
    }
    if (input.avatarBg !== undefined) {
      stored.avatarBg = input.avatarBg.trim() === '' ? undefined : normalizeAvatarBg(input.avatarBg);
    }
    if (input.avatarPreset !== undefined && !keepingOwnUploadedAvatar) {
      if (stored.role === 'spectator') {
        stored.avatarPreset =
          input.avatarPreset.trim() === ''
            ? getDefaultSpectatorAvatarPreset(stored.id || stored.nickname)
            : normalizeAnyAvatarPreset(input.avatarPreset);
      } else if (!stored.hiddenFromRoster) {
        stored.avatarPreset =
          input.avatarPreset.trim() === ''
            ? undefined
            : normalizeCustomAvatarPreset(input.avatarPreset);
      }
    }

    this.syncUserDisplayReferences(stored);

    this.saveToDisk();
    if (previousAvatarPreset !== stored.avatarPreset) {
      this.cleanupUnusedUploadedAvatar(previousAvatarPreset);
    }
    return { ok: true, user: toPublicPlayer(stored, { includeSelfMeta: true }), token: rotatedToken };
  }

  public getBootstrap(
    currentUser: PublicPlayer | null,
    now: Date = new Date(),
  ): BootstrapResponse {
    this.ensureDailyFreshness(now);
    const todayKey = getShanghaiDateKey(now);
    const currentUserId = currentUser?.id ?? null;
    const latestCurrentUser = currentUserId
      ? this.db.users.find((u) => u.id === currentUserId) ?? null
      : null;
    const usersById = new Map(this.db.users.map((u) => [u.id, u]));

    const ratingsByPlayer = new Map<string, PlayerRatingRecord[]>();
    for (const r of this.db.ratings) {
      const list = ratingsByPlayer.get(r.playerId) ?? [];
      list.push(r);
      ratingsByPlayer.set(r.playerId, list);
    }

    const isSuperAdminViewer = Boolean(
      latestCurrentUser && isSuperAdminRole(latestCurrentUser.role),
    );
    const enrichCommentForClient = (c: CommentRecord): CommentRecord => {
      const commentAuthor = !c.anonymous ? usersById.get(c.authorId) : undefined;
      const canDeleteComment = Boolean(
        currentUserId && (c.authorId === currentUserId || isSuperAdminViewer),
      );
      return {
        ...c,
        authorId: c.anonymous ? 'anonymous' : c.authorId,
        authorNickname: c.anonymous ? ANONYMOUS_DISPLAY_NAME : commentAuthor?.nickname ?? c.authorNickname,
        authorJerseyNumber: c.anonymous
          ? undefined
          : commentAuthor
            ? formatJerseyNumber(commentAuthor.jerseyNumber)
            : undefined,
        authorAvatarBg: c.anonymous ? undefined : commentAuthor?.avatarBg,
        authorAvatarPreset: c.anonymous ? undefined : resolveUserAvatarPreset(commentAuthor),
        authorRole: c.anonymous ? undefined : commentAuthor?.role ?? undefined,
        authorHiddenFromRoster: c.anonymous ? undefined : Boolean(commentAuthor?.hiddenFromRoster),
        authorStars: c.anonymous ? null : c.authorStars,
        ...(canDeleteComment ? { canDelete: true } : { canDelete: undefined }),
        replies: c.replies.map((rep) => {
          const replyAuthor = !rep.anonymous ? usersById.get(rep.authorId) : undefined;
          const canDeleteReply = Boolean(
            currentUserId && (rep.authorId === currentUserId || isSuperAdminViewer),
          );
          return {
            ...rep,
            authorId: rep.anonymous ? 'anonymous' : rep.authorId,
            authorNickname: rep.anonymous ? ANONYMOUS_DISPLAY_NAME : replyAuthor?.nickname ?? rep.authorNickname,
            authorJerseyNumber: rep.anonymous
              ? undefined
              : replyAuthor
                ? formatJerseyNumber(replyAuthor.jerseyNumber)
                : undefined,
            authorAvatarBg: rep.anonymous ? undefined : replyAuthor?.avatarBg,
            authorAvatarPreset: rep.anonymous ? undefined : resolveUserAvatarPreset(replyAuthor),
            authorRole: rep.anonymous ? undefined : replyAuthor?.role ?? undefined,
            authorHiddenFromRoster: rep.anonymous ? undefined : Boolean(replyAuthor?.hiddenFromRoster),
            ...(canDeleteReply ? { canDelete: true } : { canDelete: undefined }),
          };
        }),
      };
    };

    const rosterUsers = this.db.users.filter((u) => isRosterUser(u));
    const spectators = this.db.users
      .filter((u) => u.role === 'spectator' && !u.hiddenFromRoster)
      .map((u) => toPublicPlayer(u));
    const commentsByPlayer: Record<string, CommentRecord[]> = {};
    for (const u of rosterUsers) {
      commentsByPlayer[u.id] = [];
    }
    for (const c of this.db.comments) {
      const targetUser = usersById.get(c.playerId);
      if (!targetUser || !isRosterUser(targetUser)) continue;
      if (!commentsByPlayer[c.playerId]) {
        commentsByPlayer[c.playerId] = [];
      }
      commentsByPlayer[c.playerId].push(enrichCommentForClient(c));
    }

    const players = rosterUsers.map((u) =>
      computePlayerSummary(
        toPublicPlayer(u),
        ratingsByPlayer.get(u.id) ?? [],
        commentsByPlayer[u.id] ?? [],
        currentUserId,
        todayKey,
      ),
    );

    const enrichSlot = (slot: MatchRoom['redTeam'][number]) => {
      if (!slot) return null;
      const latest = usersById.get(slot.userId);
      return {
        ...slot,
        jerseyNumber: formatJerseyNumber(latest?.jerseyNumber ?? slot.jerseyNumber),
        avatarBg: latest?.avatarBg ?? slot.avatarBg,
        avatarPreset: latest ? resolveUserAvatarPreset(latest) : slot.avatarPreset,
        role: latest?.role ?? slot.role,
      };
    };

    const enrichRoom = (r: MatchRoom): MatchRoom => {
      const dining = isDiningRoom(r);
      const viewerCanManage = Boolean(latestCurrentUser && canManageRoom(latestCurrentUser, r));
      const visibleInvites = (r.invites ?? [])
        .filter((inv) => {
          if (!dining) return true;
          if (!currentUserId) return false;
          return viewerCanManage || inv.inviteeId === currentUserId;
        })
        .map((inv) => {
          const latest = usersById.get(inv.inviteeId);
          // Never expose secretToken in public bootstrap payloads
          const { secretToken: _stripped, ...publicInv } = inv;
          return {
            ...publicInv,
            inviteeJerseyNumber: formatJerseyNumber(
              latest?.jerseyNumber ?? inv.inviteeJerseyNumber,
            ),
          };
        });

      const visibleJoinRequests = dining
        ? (r.joinRequests ?? [])
            .filter((req) => {
              if (!currentUserId) return false;
              return viewerCanManage || req.userId === currentUserId;
            })
            .map((req) => {
              const latest = usersById.get(req.userId);
              return {
                ...req,
                nickname: latest?.nickname ?? req.nickname,
                jerseyNumber: formatJerseyNumber(latest?.jerseyNumber ?? req.jerseyNumber),
                avatarBg: latest?.avatarBg ?? req.avatarBg,
                avatarPreset: latest ? resolveUserAvatarPreset(latest) : req.avatarPreset,
                role: latest?.role ?? req.role,
              };
            })
        : undefined;

      const enrichedDiningMembers = dining
        ? getDiningMembers(r).map((member) => {
            const latest = usersById.get(member.userId);
            return {
              ...member,
              nickname: latest?.nickname ?? member.nickname,
              jerseyNumber: formatJerseyNumber(latest?.jerseyNumber ?? member.jerseyNumber),
              avatarBg: latest?.avatarBg ?? member.avatarBg,
              avatarPreset: latest ? resolveUserAvatarPreset(latest) : member.avatarPreset,
              role: latest?.role ?? member.role,
              isSystemAdmin: Boolean(latest?.hiddenFromRoster && latest?.role === 'super_admin'),
            };
          })
        : undefined;

      const {
        diningOpenInviteToken: _strippedOpenToken,
        matchRatings: _strippedMatchRatings,
        ...safeRoom
      } = r;

      let myMatchRatings: Record<string, number> | undefined;
      if (!dining && currentUserId && r.matchRatings?.[currentUserId]) {
        const mine: Record<string, number> = {};
        for (const [targetId, entry] of Object.entries(r.matchRatings[currentUserId])) {
          if (entry && typeof entry.stars === 'number' && Number.isFinite(entry.stars)) {
            mine[targetId] = normalizeStars(entry.stars);
          }
        }
        if (Object.keys(mine).length > 0) {
          myMatchRatings = mine;
        }
      }

      const normalizedTeamCount = dining ? undefined : getRoomTeamCount(r);
      const enrichedExtraTeams =
        !dining && Array.isArray(r.extraTeams) && r.extraTeams.length > 0
          ? r.extraTeams.map((team) => team.map(enrichSlot))
          : undefined;

      return {
        ...safeRoom,
        roomKind: dining ? 'dining' : 'basketball',
        ...(normalizedTeamCount !== undefined ? { teamCount: normalizedTeamCount } : {}),
        ...(myMatchRatings ? { myMatchRatings } : {}),
        redTeam: r.redTeam.map(enrichSlot),
        blueTeam: r.blueTeam.map(enrichSlot),
        ...(enrichedExtraTeams ? { extraTeams: enrichedExtraTeams } : {}),
        bench: r.bench.map((sub) => {
          const latest = usersById.get(sub.userId);
          return {
            ...sub,
            jerseyNumber: formatJerseyNumber(latest?.jerseyNumber ?? sub.jerseyNumber),
            avatarBg: latest?.avatarBg ?? sub.avatarBg,
            avatarPreset: latest ? resolveUserAvatarPreset(latest) : sub.avatarPreset,
            role: latest?.role ?? sub.role,
          };
        }),
        ...(dining
          ? {
              diningCapacity: getDiningCapacity(r),
              diningCostMode: r.diningCostMode ?? 'aa',
              diningJoinLocked: Boolean(r.diningJoinLocked),
              diningMembers: enrichedDiningMembers,
              joinRequests: visibleJoinRequests,
            }
          : {}),
        invites: visibleInvites,
        scheduledAt: r.scheduledAt ?? r.createdAt,
      };
    };

    const myNotifications: UserNotification[] = latestCurrentUser
      ? (this.db.notifications ?? [])
          .filter((n) => n.recipientId === latestCurrentUser.id)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 60)
          .map((n) => {
            const { likedActorIds: _strippedLikedActorIds, ...safeNotif } = n;
            const latestTarget = usersById.get(safeNotif.playerId);
            if (safeNotif.anonymous || safeNotif.actorId === 'anonymous') {
              return {
                ...safeNotif,
                actorId: 'anonymous',
                actorNickname: ANONYMOUS_DISPLAY_NAME,
                actorJerseyNumber: undefined,
                actorAvatarBg: undefined,
                actorAvatarPreset: undefined,
                actorRole: undefined,
                actorHiddenFromRoster: undefined,
                anonymous: true,
                playerNickname: latestTarget?.nickname ?? safeNotif.playerNickname,
              };
            }
            if (
              safeNotif.kind === 'weekly_settlement' ||
              safeNotif.kind === 'post_match_rate'
            ) {
              return {
                ...safeNotif,
                playerNickname: latestTarget?.nickname ?? safeNotif.playerNickname,
              };
            }
            const latestActor = usersById.get(safeNotif.actorId);
            return {
              ...safeNotif,
              actorNickname: latestActor?.nickname ?? safeNotif.actorNickname,
              actorJerseyNumber: latestActor
                ? formatJerseyNumber(latestActor.jerseyNumber)
                : safeNotif.actorJerseyNumber,
              actorAvatarBg: latestActor?.avatarBg ?? safeNotif.actorAvatarBg,
              actorAvatarPreset: latestActor
                ? resolveUserAvatarPreset(latestActor)
                : safeNotif.actorAvatarPreset,
              actorRole: latestActor?.role ?? safeNotif.actorRole,
              actorHiddenFromRoster: latestActor
                ? Boolean(latestActor.hiddenFromRoster)
                : safeNotif.actorHiddenFromRoster,
              playerNickname: latestTarget?.nickname ?? safeNotif.playerNickname,
            };
          })
      : [];
    const unreadNotificationCount = latestCurrentUser
      ? (this.db.notifications ?? []).filter(
          (n) => n.recipientId === latestCurrentUser.id && !n.read,
        ).length
      : 0;

    const resetAtDate = getShanghaiNextMondayMidnight(now);
    const bucketNowMs = Math.floor(now.getTime() / 300_000) * 300_000;
    const msUntilReset = Math.max(0, resetAtDate.getTime() - bucketNowMs);

    return {
      currentDate: todayKey,
      resetAt: resetAtDate.toISOString(),
      msUntilReset,
      onlineCount: this.getOnlineCount(),
      currentUser: latestCurrentUser
        ? toPublicPlayer(latestCurrentUser, { includeSelfMeta: true })
        : null,
      players,
      spectators,
      commentsByPlayer,
      rooms: sortActiveRoomsBySchedule(this.db.rooms.map(enrichRoom)),
      roomHistory: [...(this.db.roomHistory ?? [])]
        .map(enrichRoom)
        .sort((a, b) =>
          (b.endedAt ?? b.scheduledAt ?? b.createdAt).localeCompare(
            a.endedAt ?? a.scheduledAt ?? a.createdAt,
          ),
        ),
      notifications: myNotifications,
      unreadNotificationCount,
      weeklyArchives: this.listWeeklyArchives(),
      aiStatus: aiStore.getPublicStatus(latestCurrentUser?.id ?? null),
      trackingEnabled: this.analyticsStoreRef.isTrackingEnabled(),
      installBannerEnabled: this.isInstallBannerEnabled(),
    };
  }

  public getPlayerPatch(
    currentUser: PublicPlayer | null,
    playerId: string,
    now: Date = new Date(),
  ): PlayerPatchResponse | null {
    const targetUser = this.db.users.find((u) => u.id === playerId && isRosterUser(u));
    if (!targetUser) return null;
    const todayKey = getShanghaiDateKey(now);
    const currentUserId = currentUser?.id ?? null;
    const usersById = new Map(this.db.users.map((u) => [u.id, u]));

    const latestCurrentUser = currentUserId ? usersById.get(currentUserId) ?? null : null;
    const isSuperAdminViewer = Boolean(
      latestCurrentUser && isSuperAdminRole(latestCurrentUser.role),
    );
    const playerRatings = this.db.ratings.filter((r) => r.playerId === playerId);
    const playerComments: CommentRecord[] = [];
    for (const c of this.db.comments) {
      if (c.playerId !== playerId) continue;
      const commentAuthor = !c.anonymous ? usersById.get(c.authorId) : undefined;
      const canDeleteComment = Boolean(
        currentUserId && (c.authorId === currentUserId || isSuperAdminViewer),
      );
      playerComments.push({
        ...c,
        authorId: c.anonymous ? 'anonymous' : c.authorId,
        authorNickname: c.anonymous ? ANONYMOUS_DISPLAY_NAME : commentAuthor?.nickname ?? c.authorNickname,
        authorJerseyNumber: c.anonymous
          ? undefined
          : commentAuthor
            ? formatJerseyNumber(commentAuthor.jerseyNumber)
            : undefined,
        authorAvatarBg: c.anonymous ? undefined : commentAuthor?.avatarBg,
        authorAvatarPreset: c.anonymous ? undefined : resolveUserAvatarPreset(commentAuthor),
        authorRole: c.anonymous ? undefined : commentAuthor?.role ?? undefined,
        authorHiddenFromRoster: c.anonymous ? undefined : Boolean(commentAuthor?.hiddenFromRoster),
        authorStars: c.anonymous ? null : c.authorStars,
        ...(canDeleteComment ? { canDelete: true } : { canDelete: undefined }),
        replies: c.replies.map((rep) => {
          const replyAuthor = !rep.anonymous ? usersById.get(rep.authorId) : undefined;
          const canDeleteReply = Boolean(
            currentUserId && (rep.authorId === currentUserId || isSuperAdminViewer),
          );
          return {
            ...rep,
            authorId: rep.anonymous ? 'anonymous' : rep.authorId,
            authorNickname: rep.anonymous ? ANONYMOUS_DISPLAY_NAME : replyAuthor?.nickname ?? rep.authorNickname,
            authorJerseyNumber: rep.anonymous
              ? undefined
              : replyAuthor
                ? formatJerseyNumber(replyAuthor.jerseyNumber)
                : undefined,
            authorAvatarBg: rep.anonymous ? undefined : replyAuthor?.avatarBg,
            authorAvatarPreset: rep.anonymous ? undefined : resolveUserAvatarPreset(replyAuthor),
            authorRole: rep.anonymous ? undefined : replyAuthor?.role ?? undefined,
            authorHiddenFromRoster: rep.anonymous ? undefined : Boolean(replyAuthor?.hiddenFromRoster),
            ...(canDeleteReply ? { canDelete: true } : { canDelete: undefined }),
          };
        }),
      });
    }

    const player = computePlayerSummary(
      toPublicPlayer(targetUser),
      playerRatings,
      playerComments,
      currentUserId,
      todayKey,
    );

    return {
      patch: true,
      player,
      comments: playerComments,
    };
  }

  private pruneNotificationsCap(): void {
    if (!Array.isArray(this.db.notifications)) {
      this.db.notifications = [];
      return;
    }
    // Cap per recipient (100) and total (800) to avoid unbounded disk growth
    const perRecipientCount = new Map<string, number>();
    const pruned: UserNotification[] = [];
    for (const item of this.db.notifications) {
      const cnt = perRecipientCount.get(item.recipientId) ?? 0;
      if (cnt < 100) {
        perRecipientCount.set(item.recipientId, cnt + 1);
        pruned.push(item);
      }
      if (pruned.length >= 800) break;
    }
    this.db.notifications = pruned;
  }

  private pushNotification(input: Omit<UserNotification, 'id' | 'read'>): void {
    if (!input.recipientId || (!input.anonymous && input.recipientId === input.actorId)) {
      return;
    }
    if (!Array.isArray(this.db.notifications)) {
      this.db.notifications = [];
    }
    const sanitized: UserNotification = {
      ...input,
      id: `ntf_${crypto.randomUUID().slice(0, 10)}`,
      actorId: input.anonymous ? 'anonymous' : input.actorId,
      actorNickname: input.anonymous ? ANONYMOUS_DISPLAY_NAME : input.actorNickname,
      actorJerseyNumber: input.anonymous ? undefined : input.actorJerseyNumber,
      actorAvatarBg: input.anonymous ? undefined : input.actorAvatarBg,
      anonymous: input.anonymous ? true : undefined,
      read: false,
    };
    this.db.notifications.unshift(sanitized);
    this.pruneNotificationsCap();
  }

  private syncLikeNotification(params: {
    recipientId: string;
    actor: PublicPlayer;
    playerId: string;
    playerNickname: string;
    commentId: string;
    replyId?: string;
    targetType: 'comment' | 'reply';
    quoteContent: string;
    liked: boolean;
    nowIso: string;
  }): void {
    const {
      recipientId,
      actor,
      playerId,
      playerNickname,
      commentId,
      replyId,
      targetType,
      quoteContent,
      liked,
      nowIso,
    } = params;
    if (!recipientId || recipientId === 'anonymous' || recipientId === actor.id) {
      return;
    }
    if (!this.db.users.some((u) => u.id === recipientId)) {
      return;
    }
    if (!Array.isArray(this.db.notifications)) {
      this.db.notifications = [];
    }

    const existingIdx = this.db.notifications.findIndex(
      (n) =>
        n.kind === 'like' &&
        n.recipientId === recipientId &&
        n.commentId === commentId &&
        (targetType === 'reply' ? n.replyId === replyId : !n.replyId),
    );

    if (liked) {
      const storedActor = this.db.users.find((u) => u.id === actor.id);
      const actorNickname = storedActor?.nickname ?? actor.nickname;
      const actorJerseyNumber = storedActor
        ? formatJerseyNumber(storedActor.jerseyNumber)
        : formatJerseyNumber(actor.jerseyNumber);
      const actorAvatarBg = storedActor?.avatarBg ?? actor.avatarBg;
      const actorAvatarPreset = storedActor
        ? resolveUserAvatarPreset(storedActor)
        : actor.avatarPreset;
      const actorRole = storedActor?.role ?? actor.role;
      const actorHiddenFromRoster = storedActor
        ? Boolean(storedActor.hiddenFromRoster)
        : actor.hiddenFromRoster;

      if (existingIdx >= 0) {
        const existing = this.db.notifications[existingIdx];
        const prevIds = Array.isArray(existing.likedActorIds)
          ? existing.likedActorIds
          : existing.actorId
            ? [existing.actorId]
            : [];
        const nextIds = [actor.id, ...prevIds.filter((id) => id !== actor.id)];
        const updated: UserNotification = {
          ...existing,
          actorId: actor.id,
          actorNickname,
          actorJerseyNumber,
          actorAvatarBg,
          actorAvatarPreset,
          actorRole,
          actorHiddenFromRoster,
          playerId,
          playerNickname,
          commentId,
          ...(replyId ? { replyId } : {}),
          targetType,
          likeCount: nextIds.length,
          likedActorIds: nextIds,
          quoteContent: quoteContent.slice(0, 60),
          read: false,
          createdAt: nowIso,
        };
        this.db.notifications.splice(existingIdx, 1);
        this.db.notifications.unshift(updated);
      } else {
        const created: UserNotification = {
          id: `ntf_${crypto.randomUUID().slice(0, 10)}`,
          recipientId,
          kind: 'like',
          actorId: actor.id,
          actorNickname,
          actorJerseyNumber,
          actorAvatarBg,
          actorAvatarPreset,
          actorRole,
          actorHiddenFromRoster,
          playerId,
          playerNickname,
          commentId,
          ...(replyId ? { replyId } : {}),
          targetType,
          likeCount: 1,
          likedActorIds: [actor.id],
          quoteContent: quoteContent.slice(0, 60),
          read: false,
          createdAt: nowIso,
        };
        this.db.notifications.unshift(created);
        this.pruneNotificationsCap();
      }
      return;
    }

    if (existingIdx < 0) return;
    const existing = this.db.notifications[existingIdx];
    const prevIds = Array.isArray(existing.likedActorIds)
      ? existing.likedActorIds
      : existing.actorId
        ? [existing.actorId]
        : [];
    const nextIds = prevIds.filter((id) => id !== actor.id);
    const fallbackCount = Math.max(0, (existing.likeCount ?? prevIds.length) - 1);
    const nextCount = Array.isArray(existing.likedActorIds) ? nextIds.length : fallbackCount;

    if (nextCount <= 0) {
      this.db.notifications.splice(existingIdx, 1);
      return;
    }

    existing.likedActorIds = nextIds;
    existing.likeCount = nextCount;
    if (existing.actorId === actor.id && nextIds.length > 0) {
      const nextActor = this.db.users.find((u) => u.id === nextIds[0]);
      existing.actorId = nextIds[0];
      if (nextActor) {
        existing.actorNickname = nextActor.nickname;
        existing.actorJerseyNumber = formatJerseyNumber(nextActor.jerseyNumber);
        existing.actorAvatarBg = nextActor.avatarBg;
        existing.actorAvatarPreset = resolveUserAvatarPreset(nextActor);
        existing.actorRole = nextActor.role;
        existing.actorHiddenFromRoster = Boolean(nextActor.hiddenFromRoster);
      }
    }
  }

  private removePendingRoomNotifications(
    roomId: string,
    options?: { inviteId?: string; applicantUserId?: string },
  ): void {
    if (!Array.isArray(this.db.notifications) || this.db.notifications.length === 0) return;
    this.db.notifications = this.db.notifications.filter((n) => {
      if (n.roomId !== roomId) return true;
      if (options?.inviteId) {
        return !(n.kind === 'room_invite' && n.inviteId === options.inviteId && !n.read);
      }
      if (options?.applicantUserId) {
        return !(
          n.kind === 'dining_application' &&
          n.applicationStatus === 'pending' &&
          n.actorId === options.applicantUserId &&
          !n.read
        );
      }
      if (n.kind === 'room_invite' && !n.read) return false;
      if (n.kind === 'dining_application' && n.applicationStatus === 'pending' && !n.read) {
        return false;
      }
      return true;
    });
  }

  private markRoomInviteNotificationsRead(
    recipientId: string,
    roomId: string,
    inviteId?: string,
  ): void {
    if (!Array.isArray(this.db.notifications)) return;
    for (const n of this.db.notifications) {
      if (
        n.kind === 'room_invite' &&
        n.recipientId === recipientId &&
        n.roomId === roomId &&
        (!inviteId || n.inviteId === inviteId)
      ) {
        n.read = true;
      }
    }
  }

  private markDiningApplicationPendingRead(
    roomId: string,
    requestId: string,
    applicantUserId: string,
  ): void {
    if (!Array.isArray(this.db.notifications)) return;
    for (const n of this.db.notifications) {
      if (
        n.kind === 'dining_application' &&
        n.applicationStatus === 'pending' &&
        n.roomId === roomId &&
        (n.requestId === requestId || n.actorId === applicantUserId)
      ) {
        n.read = true;
      }
    }
  }

  private pushPostMatchRateNotifications(room: MatchRoom, nowIso: string): void {
    if (isDiningRoom(room)) return;
    const participantIdSet = new Set<string>();
    for (const slot of room.redTeam ?? []) {
      if (slot?.userId) participantIdSet.add(slot.userId);
    }
    for (const slot of room.blueTeam ?? []) {
      if (slot?.userId) participantIdSet.add(slot.userId);
    }
    for (const team of room.extraTeams ?? []) {
      for (const slot of team ?? []) {
        if (slot?.userId) participantIdSet.add(slot.userId);
      }
    }
    for (const sub of room.bench ?? []) {
      if (sub?.userId) participantIdSet.add(sub.userId);
    }

    const usersById = new Map(this.db.users.map((u) => [u.id, u]));
    const rosterParticipants: StoredUser[] = [];
    for (const id of participantIdSet) {
      const user = usersById.get(id);
      if (user && isRosterUser(user)) {
        rosterParticipants.push(user);
      }
    }
    if (rosterParticipants.length < 2) return;

    if (!Array.isArray(this.db.notifications)) {
      this.db.notifications = [];
    }

    for (const participant of rosterParticipants) {
      const teammates = rosterParticipants.filter((u) => u.id !== participant.id);
      const savedRatings = room.matchRatings?.[participant.id] ?? {};
      const unratedCount = teammates.filter((tm) => {
        const entry = savedRatings[tm.id];
        return !(entry && typeof entry.stars === 'number' && Number.isFinite(entry.stars));
      }).length;
      if (unratedCount === 0) continue;

      const alreadySent = this.db.notifications.some(
        (n) =>
          n.kind === 'post_match_rate' &&
          n.recipientId === participant.id &&
          n.roomId === room.id,
      );
      if (alreadySent) continue;

      this.pushNotification({
        recipientId: participant.id,
        kind: 'post_match_rate',
        actorId: 'system_match',
        actorNickname: '球局赛后互评',
        playerId: participant.id,
        playerNickname: participant.nickname,
        roomId: room.id,
        roomTitle: room.title,
        roomKind: 'basketball',
        content: `「${room.title}」已结束，还有 ${unratedCount} 位队友等你赛后评分`,
        createdAt: nowIso,
      });
    }
  }

  public markNotificationsRead(
    actor: PublicPlayer,
    options: { notificationId?: string; notificationIds?: string[]; all?: boolean },
  ):
    | { ok: true; markedCount: number; markedIds: string[]; unreadNotificationCount: number }
    | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    if (!Array.isArray(this.db.notifications)) {
      this.db.notifications = [];
    }
    const notificationsList = this.db.notifications;
    const countActorUnread = (): number => {
      let unread = 0;
      for (const n of notificationsList) {
        if (n.recipientId === actor.id && !n.read) unread += 1;
      }
      return unread;
    };

    const markedIds: string[] = [];
    if (options.all) {
      for (const n of this.db.notifications) {
        if (n.recipientId === actor.id && !n.read) {
          n.read = true;
          markedIds.push(n.id);
        }
      }
      if (markedIds.length > 0) this.saveToDisk();
      return {
        ok: true,
        markedCount: markedIds.length,
        markedIds,
        unreadNotificationCount: countActorUnread(),
      };
    }

    if (Array.isArray(options.notificationIds)) {
      const idSet = new Set<string>();
      for (const rawId of options.notificationIds) {
        if (typeof rawId !== 'string') continue;
        const clean = rawId.trim();
        if (clean) idSet.add(clean);
        if (idSet.size >= 100) break;
      }
      if (idSet.size === 0) {
        return {
          ok: true,
          markedCount: 0,
          markedIds: [],
          unreadNotificationCount: countActorUnread(),
        };
      }
      for (const n of this.db.notifications) {
        if (idSet.has(n.id) && n.recipientId === actor.id && !n.read) {
          n.read = true;
          markedIds.push(n.id);
        }
      }
      if (markedIds.length > 0) this.saveToDisk();
      return {
        ok: true,
        markedCount: markedIds.length,
        markedIds,
        unreadNotificationCount: countActorUnread(),
      };
    }

    const cleanId = String(options.notificationId ?? '').trim();
    if (!cleanId) {
      return { ok: false, status: 400, error: '请指定要标记的消息' };
    }
    const target = this.db.notifications.find((n) => n.id === cleanId);
    if (!target) {
      return { ok: false, status: 404, error: '消息不存在' };
    }
    if (target.recipientId !== actor.id) {
      return { ok: false, status: 403, error: '无权操作他人的消息提醒' };
    }
    if (!target.read) {
      target.read = true;
      markedIds.push(target.id);
      this.saveToDisk();
    }
    return {
      ok: true,
      markedCount: markedIds.length,
      markedIds,
      unreadNotificationCount: countActorUnread(),
    };
  }

  /**
   * 为当前登录用户一键生成一组覆盖多种类型与时间分区的模拟消息提醒（isMock: true），
   * 方便快速预览和体验通知交互，不影响其他用户，也可随时一键清空。
   */
  public simulateNotifications(
    actor: PublicPlayer,
  ): { ok: true; createdCount: number } | { ok: false; error: string } {
    if (process.env.NODE_ENV === 'production') {
      return { ok: false, error: '生产环境禁止模拟消息' };
    }
    this.ensureDailyFreshness();
    if (!Array.isArray(this.db.notifications)) {
      this.db.notifications = [];
    }

    const visiblePlayers = this.db.users.filter(
      (u) => !u.hiddenFromRoster && u.role !== 'spectator',
    );
    const selfOnRoster = visiblePlayers.find((u) => u.id === actor.id);
    const targetPlayer = selfOnRoster ?? visiblePlayers[0] ?? null;
    const targetPlayerId = targetPlayer?.id ?? actor.id;
    const targetPlayerNickname = targetPlayer?.nickname ?? actor.nickname;

    const teammates = visiblePlayers.filter((u) => u.id !== actor.id);
    const pickTeammate = (idx: number, fallbackNickname: string, fallbackJersey: string) => {
      const mate = teammates[idx % Math.max(1, teammates.length)];
      if (mate) {
        return {
          actorId: mate.id,
          actorNickname: mate.nickname,
          actorJerseyNumber: formatJerseyNumber(mate.jerseyNumber),
          actorAvatarBg: mate.avatarBg,
          actorAvatarPreset: resolveUserAvatarPreset(mate),
          actorRole: mate.role,
          actorHiddenFromRoster: Boolean(mate.hiddenFromRoster),
        };
      }
      return {
        actorId: `mock_actor_${idx + 1}`,
        actorNickname: fallbackNickname,
        actorJerseyNumber: fallbackJersey,
        actorAvatarBg: '#1D2432',
      };
    };

    const mateA = pickTeammate(0, '园区汤神', '11');
    const mateB = pickTeammate(1, '地板流老陈', '03');
    const mateC = pickTeammate(2, '东门艾弗森', '07');

    const now = new Date();
    const nowMs = now.getTime();
    const yesterdayEvening = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 1,
      21,
      15,
      0,
    );
    const earlierDay = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 3,
      20,
      30,
      0,
    );

    const makeId = () => `ntf_mock_${crypto.randomUUID().slice(0, 8)}`;

    const mockItems: UserNotification[] = [
      {
        id: makeId(),
        recipientId: actor.id,
        kind: 'rating',
        ...mateA,
        playerId: targetPlayerId,
        playerNickname: targetPlayerNickname,
        stars: 4.5,
        read: false,
        isMock: true,
        createdAt: new Date(nowMs - 15 * 1000).toISOString(),
      },
      {
        id: makeId(),
        recipientId: actor.id,
        kind: 'comment',
        ...mateB,
        playerId: targetPlayerId,
        playerNickname: targetPlayerNickname,
        content: '今天底角三分手感滚烫，第四节关键两记直接终结悬念！',
        read: false,
        isMock: true,
        createdAt: new Date(nowMs - 18 * 60 * 1000).toISOString(),
      },
      {
        id: makeId(),
        recipientId: actor.id,
        kind: 'reply',
        actorId: 'anonymous',
        actorNickname: ANONYMOUS_DISPLAY_NAME,
        anonymous: true,
        playerId: targetPlayerId,
        playerNickname: targetPlayerNickname,
        content: '确实稳，最后那记后撤步干拔把防守人晃飞了',
        quoteContent: '今晚手感还行，明天继续约全场 5v5',
        read: false,
        isMock: true,
        createdAt: new Date(nowMs - 2 * 60 * 60 * 1000).toISOString(),
      },
      {
        id: makeId(),
        recipientId: actor.id,
        kind: 'rating',
        ...mateC,
        playerId: targetPlayerId,
        playerNickname: targetPlayerNickname,
        stars: 4,
        read: false,
        isMock: true,
        createdAt: yesterdayEvening.toISOString(),
      },
      {
        id: makeId(),
        recipientId: actor.id,
        kind: 'weekly_settlement',
        actorId: 'system',
        actorNickname: '园区虎扑周榜',
        playerId: targetPlayerId,
        playerNickname: targetPlayerNickname,
        weekKey: getShanghaiDateKey(earlierDay),
        content: '上周综合评分 8.8 分，位列园区热度榜第 2 名，状态火热！',
        read: true,
        isMock: true,
        createdAt: earlierDay.toISOString(),
      },
    ];

    this.db.notifications = [...mockItems, ...this.db.notifications];

    // Enforce existing recipient/global cap to keep storage bounded
    const perRecipientCount = new Map<string, number>();
    const pruned: UserNotification[] = [];
    for (const item of this.db.notifications) {
      const cnt = perRecipientCount.get(item.recipientId) ?? 0;
      if (cnt < 100) {
        perRecipientCount.set(item.recipientId, cnt + 1);
        pruned.push(item);
      }
      if (pruned.length >= 800) break;
    }
    this.db.notifications = pruned;
    this.saveToDisk();

    return { ok: true, createdCount: mockItems.length };
  }

  /**
   * 仅清空当前登录用户自己的模拟提醒（isMock: true），保留所有真实业务提醒
   */
  public clearSimulatedNotifications(actor: PublicPlayer): {
    ok: true;
    removedCount: number;
  } {
    this.ensureDailyFreshness();
    if (!Array.isArray(this.db.notifications)) {
      this.db.notifications = [];
      return { ok: true, removedCount: 0 };
    }
    const before = this.db.notifications.length;
    this.db.notifications = this.db.notifications.filter(
      (n) => !(n.recipientId === actor.id && n.isMock),
    );
    const removedCount = before - this.db.notifications.length;
    if (removedCount > 0) {
      this.saveToDisk();
    }
    return { ok: true, removedCount };
  }

  public getUserPublicById(userId: string): PublicPlayer | null {
    const found = this.db.users.find((u) => u.id === userId);
    return found ? toPublicPlayer(found) : null;
  }

  private findRoomById(roomId: string): MatchRoom | undefined {
    return (
      this.db.rooms.find((r) => r.id === roomId) ??
      (this.db.roomHistory ?? []).find((r) => r.id === roomId)
    );
  }

  public ratePlayer(
    author: PublicPlayer,
    playerId: string,
    stars: number,
    commentContent?: string,
    anonymous = false,
    now: Date = new Date(),
    roomId?: string,
  ): { ok: true; countedInWeekly?: boolean } | { ok: false; error: string } {
    this.ensureDailyFreshness(now);
    if (author.id === playerId) {
      return { ok: false, error: '不能给自己打分' };
    }
    const target = this.db.users.find((u) => u.id === playerId);
    if (!target || !isRosterUser(target)) {
      return { ok: false, error: '球员不存在' };
    }
    if (!Number.isFinite(stars) || stars < 0 || stars > 5 || !Number.isInteger(stars * 2)) {
      return { ok: false, error: '请选择 0 至 10 分评分' };
    }

    const trimmedComment = (commentContent ?? '').trim();
    if (trimmedComment.length > 240) {
      return { ok: false, error: '评论不能超过 240 字' };
    }

    const cleanRoomId = typeof roomId === 'string' && roomId.trim() ? roomId.trim() : undefined;
    let targetRoom: MatchRoom | undefined;
    if (cleanRoomId) {
      targetRoom = this.findRoomById(cleanRoomId);
      if (!targetRoom) {
        return { ok: false, error: '未找到对应球局' };
      }
      if (isDiningRoom(targetRoom)) {
        return { ok: false, error: '约饭局不支持赛后打分' };
      }
      if (getMemberRoomTeam(targetRoom, playerId) === null) {
        return { ok: false, error: '该球手不在本场球局中' };
      }
    }

    const todayKey = getShanghaiDateKey(now);
    const nowIso = now.toISOString();
    const normalizedStars = normalizeStars(stars);

    let countedInWeekly = true;
    let syncTodayComments = true;

    if (targetRoom) {
      if (!targetRoom.matchRatings) {
        targetRoom.matchRatings = {};
      }
      if (!targetRoom.matchRatings[author.id]) {
        targetRoom.matchRatings[author.id] = {};
      }
      targetRoom.matchRatings[author.id][playerId] = {
        stars: normalizedStars,
        updatedAt: nowIso,
      };

      const matchDateKey = getRoomMatchDateKey(targetRoom, todayKey);
      const isCurrentWeekMatch =
        getShanghaiWeekKeyFromDateKey(matchDateKey) === getShanghaiWeekKeyFromDateKey(todayKey);

      if (isCurrentWeekMatch) {
        const existing =
          this.db.ratings.find(
            (r) =>
              r.playerId === playerId && r.authorId === author.id && r.roomId === targetRoom!.id,
          ) ??
          this.db.ratings.find(
            (r) =>
              r.playerId === playerId &&
              r.authorId === author.id &&
              !r.roomId &&
              getRatingDateKey(r) === matchDateKey,
          );
        if (existing) {
          existing.stars = normalizedStars;
          existing.anonymous = false;
          existing.ratingDate = matchDateKey;
          existing.roomId = targetRoom.id;
          existing.updatedAt = nowIso;
        } else {
          this.db.ratings.push({
            id: `rat_${crypto.randomUUID().slice(0, 10)}`,
            playerId,
            authorId: author.id,
            stars: normalizedStars,
            anonymous: false,
            ratingDate: matchDateKey,
            roomId: targetRoom.id,
            updatedAt: nowIso,
          });
        }
        syncTodayComments = matchDateKey === todayKey;
      } else {
        countedInWeekly = false;
        syncTodayComments = false;
      }
    } else {
      const existing = this.db.ratings.find(
        (r) => r.playerId === playerId && r.authorId === author.id && getRatingDateKey(r) === todayKey,
      );
      if (existing) {
        existing.stars = normalizedStars;
        existing.anonymous = false;
        existing.ratingDate = todayKey;
        existing.updatedAt = nowIso;
      } else {
        this.db.ratings.push({
          id: `rat_${crypto.randomUUID().slice(0, 10)}`,
          playerId,
          authorId: author.id,
          stars: normalizedStars,
          anonymous: false,
          ratingDate: todayKey,
          updatedAt: nowIso,
        });
      }
    }

    // Only sync authorStars on non-anonymous comments posted on the same Beijing calendar day
    if (syncTodayComments) {
      for (const c of this.db.comments) {
        if (
          c.playerId === playerId &&
          c.authorId === author.id &&
          !c.anonymous &&
          getShanghaiDateKey(new Date(c.createdAt)) === todayKey
        ) {
          c.authorStars = normalizedStars;
        }
      }
    }

    // Notify target player about today's/current-week rating (update existing unread rating notification from same author today to avoid duplicates)
    if (countedInWeekly && author.id !== target.id) {
      const storedAuthor = this.db.users.find((u) => u.id === author.id);
      if (!Array.isArray(this.db.notifications)) {
        this.db.notifications = [];
      }
      const existingUnreadRatingNotif = this.db.notifications.find(
        (n) =>
          n.recipientId === target.id &&
          n.kind === 'rating' &&
          n.actorId === author.id &&
          !n.read &&
          getShanghaiDateKey(new Date(n.createdAt)) === todayKey,
      );
      if (existingUnreadRatingNotif) {
        existingUnreadRatingNotif.stars = normalizedStars;
        existingUnreadRatingNotif.createdAt = nowIso;
      } else {
        this.pushNotification({
          recipientId: target.id,
          kind: 'rating',
          actorId: author.id,
          actorNickname: storedAuthor?.nickname ?? author.nickname,
          actorJerseyNumber: storedAuthor
            ? formatJerseyNumber(storedAuthor.jerseyNumber)
            : formatJerseyNumber(author.jerseyNumber),
          actorAvatarBg: storedAuthor?.avatarBg ?? author.avatarBg,
          playerId: target.id,
          playerNickname: target.nickname,
          stars: normalizedStars,
          createdAt: nowIso,
        });
      }
    }

    if (trimmedComment.length > 0) {
      const createdComment: CommentRecord = {
        id: `cmt_${crypto.randomUUID().slice(0, 10)}`,
        playerId,
        authorId: author.id,
        authorNickname: anonymous ? ANONYMOUS_DISPLAY_NAME : author.nickname,
        anonymous: Boolean(anonymous),
        authorStars: anonymous ? null : normalizedStars,
        content: trimmedComment,
        likedBy: [],
        replies: [],
        createdAt: nowIso,
      };
      this.db.comments.unshift(createdComment);

      if (author.id !== target.id) {
        const storedAuthor = this.db.users.find((u) => u.id === author.id);
        this.pushNotification({
          recipientId: target.id,
          kind: 'comment',
          actorId: author.id,
          actorNickname: storedAuthor?.nickname ?? author.nickname,
          actorJerseyNumber: storedAuthor
            ? formatJerseyNumber(storedAuthor.jerseyNumber)
            : formatJerseyNumber(author.jerseyNumber),
          actorAvatarBg: storedAuthor?.avatarBg ?? author.avatarBg,
          anonymous: Boolean(anonymous),
          playerId: target.id,
          playerNickname: target.nickname,
          commentId: createdComment.id,
          content: trimmedComment,
          createdAt: nowIso,
        });
      }
    }

    this.saveToDisk();
    return { ok: true, countedInWeekly };
  }

  public deletePlayerRating(
    author: PublicPlayer,
    playerId: string,
    now: Date = new Date(),
    roomId?: string,
  ): { ok: true; deleted: boolean } | { ok: false; error: string } {
    this.ensureDailyFreshness(now);
    if (author.id === playerId) {
      return { ok: false, error: '不能操作自己的评分' };
    }
    const target = this.db.users.find((u) => u.id === playerId);
    if (!target || !isRosterUser(target)) {
      return { ok: false, error: '球员不存在' };
    }

    const todayKey = getShanghaiDateKey(now);
    const cleanRoomId = typeof roomId === 'string' && roomId.trim() ? roomId.trim() : undefined;
    let deletedFromRoom = false;
    let deletedTodayRating = false;
    let deletedAnyRating = false;

    if (cleanRoomId) {
      const targetRoom = this.findRoomById(cleanRoomId);
      if (targetRoom?.matchRatings?.[author.id]?.[playerId] !== undefined) {
        delete targetRoom.matchRatings[author.id][playerId];
        if (Object.keys(targetRoom.matchRatings[author.id]).length === 0) {
          delete targetRoom.matchRatings[author.id];
        }
        if (Object.keys(targetRoom.matchRatings).length === 0) {
          delete targetRoom.matchRatings;
        }
        deletedFromRoom = true;
      }

      const prevLength = this.db.ratings.length;
      this.db.ratings = this.db.ratings.filter((r) => {
        const isMatch =
          r.playerId === playerId && r.authorId === author.id && r.roomId === cleanRoomId;
        if (isMatch && getRatingDateKey(r) === todayKey) {
          deletedTodayRating = true;
        }
        return !isMatch;
      });
      deletedAnyRating = this.db.ratings.length < prevLength;
    } else {
      const prevLength = this.db.ratings.length;
      this.db.ratings = this.db.ratings.filter(
        (r) => !(r.playerId === playerId && r.authorId === author.id && getRatingDateKey(r) === todayKey),
      );
      deletedAnyRating = this.db.ratings.length < prevLength;
      deletedTodayRating = deletedAnyRating;
    }

    const deleted = deletedFromRoom || deletedAnyRating;

    if (deleted) {
      if (deletedTodayRating) {
        for (const c of this.db.comments) {
          if (
            c.playerId === playerId &&
            c.authorId === author.id &&
            !c.anonymous &&
            getShanghaiDateKey(new Date(c.createdAt)) === todayKey
          ) {
            c.authorStars = null;
          }
        }

        if (Array.isArray(this.db.notifications)) {
          this.db.notifications = this.db.notifications.filter(
            (n) =>
              !(
                n.recipientId === target.id &&
                n.kind === 'rating' &&
                n.actorId === author.id &&
                !n.read &&
                getShanghaiDateKey(new Date(n.createdAt)) === todayKey
              ),
          );
        }
      }

      this.saveToDisk();
    }

    return { ok: true, deleted };
  }

  public addComment(
    author: PublicPlayer,
    playerId: string,
    contentInput: string,
    anonymous = false,
    now: Date = new Date(),
  ): { ok: true; comment: CommentRecord } | { ok: false; error: string } {
    this.ensureDailyFreshness(now);
    const target = this.db.users.find((u) => u.id === playerId);
    if (!target || !isRosterUser(target)) {
      return { ok: false, error: '球员不存在' };
    }
    const content = contentInput.trim();
    if (content.length < 1 || content.length > 240) {
      return { ok: false, error: '评论需为 1-240 字' };
    }

    const todayKey = getShanghaiDateKey(now);
    const authorRating = this.db.ratings.find(
      (r) => r.playerId === playerId && r.authorId === author.id && getRatingDateKey(r) === todayKey,
    );

    const comment: CommentRecord = {
      id: `cmt_${crypto.randomUUID().slice(0, 10)}`,
      playerId,
      authorId: author.id,
      authorNickname: anonymous ? ANONYMOUS_DISPLAY_NAME : author.nickname,
      anonymous: Boolean(anonymous),
      authorStars: anonymous ? null : authorRating ? authorRating.stars : null,
      content,
      likedBy: [],
      replies: [],
      createdAt: now.toISOString(),
    };

    this.db.comments.unshift(comment);

    if (author.id !== target.id) {
      const storedAuthor = this.db.users.find((u) => u.id === author.id);
      this.pushNotification({
        recipientId: target.id,
        kind: 'comment',
        actorId: author.id,
        actorNickname: storedAuthor?.nickname ?? author.nickname,
        actorJerseyNumber: storedAuthor
          ? formatJerseyNumber(storedAuthor.jerseyNumber)
          : formatJerseyNumber(author.jerseyNumber),
        actorAvatarBg: storedAuthor?.avatarBg ?? author.avatarBg,
        anonymous: Boolean(anonymous),
        playerId: target.id,
        playerNickname: target.nickname,
        commentId: comment.id,
        content,
        createdAt: comment.createdAt,
      });
    }

    this.saveToDisk();
    return { ok: true, comment };
  }

  public toggleCommentLike(
    author: PublicPlayer,
    commentId: string,
  ): { ok: true; liked: boolean; count: number; playerId: string } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const comment = this.db.comments.find((c) => c.id === commentId);
    if (!comment) {
      return { ok: false, error: '评论不存在或已于周一0点重置' };
    }

    const idx = comment.likedBy.indexOf(author.id);
    let liked = false;
    if (idx >= 0) {
      comment.likedBy.splice(idx, 1);
      liked = false;
    } else {
      comment.likedBy.push(author.id);
      liked = true;
    }

    const targetPlayer = this.db.users.find((u) => u.id === comment.playerId);
    this.syncLikeNotification({
      recipientId: comment.authorId,
      actor: author,
      playerId: comment.playerId,
      playerNickname: targetPlayer?.nickname ?? '球手',
      commentId: comment.id,
      targetType: 'comment',
      quoteContent: comment.content,
      liked,
      nowIso: new Date().toISOString(),
    });

    this.saveToDisk();
    return { ok: true, liked, count: comment.likedBy.length, playerId: comment.playerId };
  }

  public addReply(
    author: PublicPlayer,
    commentId: string,
    contentInput: string,
    replyToUserId?: string,
    replyToNickname?: string,
    anonymous = false,
  ): { ok: true; reply: ReplyRecord } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const comment = this.db.comments.find((c) => c.id === commentId);
    if (!comment) {
      return { ok: false, error: '原评论不存在或已于周一0点重置' };
    }
    const content = contentInput.trim();
    if (content.length < 1 || content.length > 200) {
      return { ok: false, error: '回复需为 1-200 字' };
    }

    const reply: ReplyRecord = {
      id: `rep_${crypto.randomUUID().slice(0, 10)}`,
      commentId: comment.id,
      playerId: comment.playerId,
      authorId: author.id,
      authorNickname: anonymous ? ANONYMOUS_DISPLAY_NAME : author.nickname,
      anonymous: Boolean(anonymous),
      replyToUserId: replyToUserId?.trim() || undefined,
      replyToNickname: replyToNickname?.trim() || undefined,
      content,
      likedBy: [],
      createdAt: new Date().toISOString(),
    };

    comment.replies.push(reply);

    const targetPlayer = this.db.users.find((u) => u.id === comment.playerId);
    const storedAuthor = this.db.users.find((u) => u.id === author.id);
    const directRecipientId =
      reply.replyToUserId && reply.replyToUserId !== 'anonymous'
        ? reply.replyToUserId
        : comment.authorId;
    const notifiedIds = new Set<string>();

    const notifyReplyRecipient = (recipientId: string, quoteText: string) => {
      if (!recipientId || recipientId === 'anonymous' || recipientId === author.id) return;
      if (notifiedIds.has(recipientId)) return;
      const recipientExists = this.db.users.some((u) => u.id === recipientId);
      if (!recipientExists) return;
      notifiedIds.add(recipientId);
      this.pushNotification({
        recipientId,
        kind: 'reply',
        actorId: author.id,
        actorNickname: storedAuthor?.nickname ?? author.nickname,
        actorJerseyNumber: storedAuthor
          ? formatJerseyNumber(storedAuthor.jerseyNumber)
          : formatJerseyNumber(author.jerseyNumber),
        actorAvatarBg: storedAuthor?.avatarBg ?? author.avatarBg,
        anonymous: Boolean(anonymous),
        playerId: comment.playerId,
        playerNickname: targetPlayer?.nickname ?? '球手',
        commentId: comment.id,
        replyId: reply.id,
        content,
        quoteContent: quoteText.slice(0, 60),
        createdAt: reply.createdAt,
      });
    };

    notifyReplyRecipient(directRecipientId, comment.content);
    if (comment.playerId !== directRecipientId) {
      notifyReplyRecipient(comment.playerId, comment.content);
    }

    this.saveToDisk();
    return { ok: true, reply };
  }

  public toggleReplyLike(
    author: PublicPlayer,
    replyId: string,
  ): { ok: true; liked: boolean; count: number; playerId: string } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    for (const comment of this.db.comments) {
      const reply = comment.replies.find((r) => r.id === replyId);
      if (reply) {
        const idx = reply.likedBy.indexOf(author.id);
        let liked = false;
        if (idx >= 0) {
          reply.likedBy.splice(idx, 1);
          liked = false;
        } else {
          reply.likedBy.push(author.id);
          liked = true;
        }
        const targetPlayer = this.db.users.find((u) => u.id === comment.playerId);
        this.syncLikeNotification({
          recipientId: reply.authorId,
          actor: author,
          playerId: comment.playerId,
          playerNickname: targetPlayer?.nickname ?? '球手',
          commentId: comment.id,
          replyId: reply.id,
          targetType: 'reply',
          quoteContent: reply.content,
          liked,
          nowIso: new Date().toISOString(),
        });
        this.saveToDisk();
        return { ok: true, liked, count: reply.likedBy.length, playerId: comment.playerId };
      }
    }
    return { ok: false, error: '回复不存在或已于周一0点重置' };
  }

  public deleteComment(
    actor: PublicPlayer,
    commentId: string,
  ):
    | { ok: true; deletedCommentId: string; playerId: string }
    | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    const storedActor = this.db.users.find((u) => u.id === actor.id);
    if (!storedActor) {
      return { ok: false, status: 403, error: '账号无效或已失效' };
    }
    const cleanId = String(commentId ?? '').trim();
    if (!cleanId) {
      return { ok: false, status: 400, error: '无效的评论编号' };
    }
    const idx = this.db.comments.findIndex((c) => c.id === cleanId);
    if (idx < 0) {
      return { ok: false, status: 404, error: '评论不存在或已被删除' };
    }
    const target = this.db.comments[idx];
    if (target.authorId !== storedActor.id && !isSuperAdminRole(storedActor.role)) {
      return { ok: false, status: 403, error: '仅评论作者本人或系统超级管理员可删除评论' };
    }
    const playerId = target.playerId;
    this.db.comments.splice(idx, 1);
    if (Array.isArray(this.db.notifications)) {
      this.db.notifications = this.db.notifications.filter((n) => n.commentId !== cleanId);
    }
    this.saveToDisk();
    return { ok: true, deletedCommentId: cleanId, playerId };
  }

  public deleteReply(
    actor: PublicPlayer,
    replyId: string,
  ):
    | { ok: true; deletedReplyId: string; playerId: string }
    | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    const storedActor = this.db.users.find((u) => u.id === actor.id);
    if (!storedActor) {
      return { ok: false, status: 403, error: '账号无效或已失效' };
    }
    const cleanId = String(replyId ?? '').trim();
    if (!cleanId) {
      return { ok: false, status: 400, error: '无效的回复编号' };
    }
    for (const comment of this.db.comments) {
      const idx = comment.replies.findIndex((r) => r.id === cleanId);
      if (idx >= 0) {
        const targetReply = comment.replies[idx];
        if (targetReply.authorId !== storedActor.id && !isSuperAdminRole(storedActor.role)) {
          return { ok: false, status: 403, error: '仅回复作者本人或系统超级管理员可删除回复' };
        }
        comment.replies.splice(idx, 1);
        if (Array.isArray(this.db.notifications)) {
          this.db.notifications = this.db.notifications.filter((n) => n.replyId !== cleanId);
        }
        this.saveToDisk();
        return { ok: true, deletedReplyId: cleanId, playerId: comment.playerId };
      }
    }
    return { ok: false, status: 404, error: '回复不存在或已被删除' };
  }

  public createRoom(
    creator: PublicPlayer,
    input: {
      title: string;
      courtNote?: string;
      mode: RoomMode;
      teamCount?: number;
      benchLimit?: number;
      scheduledAt?: string;
      diningCapacity?: number;
      diningCostMode?: DiningCostMode;
    },
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const cfg = ROOM_MODE_CONFIGS[input.mode];
    if (!cfg) {
      return { ok: false, error: '不支持的房间模式', status: 400 };
    }

    const isDining = input.mode === 'dining';
    const liveCreator = this.db.users.find((u) => u.id === creator.id);
    if (isDining) {
      if (!canCreateDiningRoom(liveCreator)) {
        return {
          ok: false,
          error: '暂无创建约饭权限，请联系系统超级管理员开通',
          status: 403,
        };
      }
    } else if (liveCreator?.role === 'spectator' || creator.role === 'spectator') {
      return {
        ok: false,
        error: '游客身份不能上场，先在“我的”一键加入球员榜',
        status: 403,
      };
    }

    const cleanTitle =
      (input.title ?? '').trim() ||
      (isDining ? `${creator.nickname}的约饭局` : `${creator.nickname}的${cfg.label}房间`);
    if (cleanTitle.length > 28) {
      return { ok: false, error: '房间名称不能超过 28 字', status: 400 };
    }
    const cleanCourt =
      (input.courtNote ?? '').trim().slice(0, 32) || (isDining ? '待定餐厅' : '园区篮球场');

    let scheduledIso = getDefaultRoomScheduledAt().toISOString();
    if (input.scheduledAt && input.scheduledAt.trim()) {
      const parsedMs = Date.parse(input.scheduledAt);
      if (!Number.isFinite(parsedMs)) {
        return { ok: false, error: isDining ? '开饭时间格式无效' : '开打时间格式无效', status: 400 };
      }
      if (parsedMs < Date.now() - 90 * 60_000) {
        return {
          ok: false,
          error: isDining ? '开饭时间不能早于当前太多，请重新选择' : '开打时间不能早于当前太多，请重新选择',
          status: 400,
        };
      }
      scheduledIso = new Date(parsedMs).toISOString();
    }

    const nowIso = new Date().toISOString();
    const initialStatus: RoomStatus =
      Date.parse(scheduledIso) <= Date.now() ? 'playing' : 'recruiting';

    if (isDining) {
      const rawCap =
        input.diningCapacity === undefined || input.diningCapacity === null
          ? DINING_DEFAULT_CAPACITY
          : Number(input.diningCapacity);
      if (!Number.isInteger(rawCap) || rawCap < DINING_MIN_CAPACITY || rawCap > DINING_MAX_CAPACITY) {
        return {
          ok: false,
          error: `约饭人数上限需为 ${DINING_MIN_CAPACITY}-${DINING_MAX_CAPACITY} 人`,
          status: 400,
        };
      }
      const allowedCostModes: DiningCostMode[] = ['aa', 'host_treat', 'tbd'];
      const costMode: DiningCostMode =
        input.diningCostMode && allowedCostModes.includes(input.diningCostMode)
          ? input.diningCostMode
          : 'aa';

      const room: MatchRoom = {
        id: `room_${crypto.randomUUID().slice(0, 8)}`,
        roomKind: 'dining',
        title: cleanTitle,
        courtNote: cleanCourt,
        courtType: 'dining',
        mode: 'dining',
        teamSize: 0,
        benchLimit: 0,
        status: initialStatus,
        creatorId: creator.id,
        creatorNickname: creator.nickname,
        redTeam: [],
        blueTeam: [],
        bench: [],
        diningCapacity: rawCap,
        diningCostMode: costMode,
        diningJoinLocked: false,
        diningMembers: [
          {
            userId: creator.id,
            nickname: creator.nickname,
            jerseyNumber: creator.jerseyNumber,
            avatarBg: creator.avatarBg,
            joinedAt: nowIso,
          },
        ],
        joinRequests: [],
        invites: [],
        scheduledAt: scheduledIso,
        startedAt: initialStatus === 'playing' ? scheduledIso : undefined,
        createdAt: nowIso,
      };

      this.db.rooms.unshift(room);
      this.saveToDisk();
      return { ok: true, room };
    }

    let requestedTeamCount = ROOM_TEAM_COUNT_DEFAULT;
    if (input.teamCount !== undefined) {
      const parsedTeamCount = Number(input.teamCount);
      if (!isValidTeamCount(parsedTeamCount, input.mode)) {
        return {
          ok: false,
          error: cfg.allowMultiTeam
            ? `队伍数量需为 ${ROOM_TEAM_COUNT_MIN}-${ROOM_TEAM_COUNT_MAX} 队`
            : `${cfg.label}仅支持 2 队对局`,
          status: 400,
        };
      }
      requestedTeamCount = parsedTeamCount;
    }

    const parsedBench = Number(input.benchLimit);
    const requestedBench = cfg.allowBench
      ? isValidBenchLimit(parsedBench)
        ? parsedBench
        : BENCH_DEFAULT_PER_TEAM * 2
      : 0;

    const slots = createEmptyRoomSlots(input.mode, requestedTeamCount);
    slots.redTeam[0] = {
      userId: creator.id,
      nickname: creator.nickname,
      jerseyNumber: creator.jerseyNumber,
      avatarBg: creator.avatarBg,
      joinedAt: nowIso,
    };

    const room: MatchRoom = {
      id: `room_${crypto.randomUUID().slice(0, 8)}`,
      roomKind: 'basketball',
      title: cleanTitle,
      courtNote: cleanCourt,
      courtType: slots.courtType,
      mode: input.mode,
      teamSize: slots.teamSize,
      teamCount: slots.teamCount,
      benchLimit: requestedBench,
      status: initialStatus,
      creatorId: creator.id,
      creatorNickname: creator.nickname,
      redTeam: slots.redTeam,
      blueTeam: slots.blueTeam,
      ...(slots.extraTeams ? { extraTeams: slots.extraTeams } : {}),
      bench: [],
      invites: [],
      scheduledAt: scheduledIso,
      startedAt: initialStatus === 'playing' ? scheduledIso : undefined,
      createdAt: nowIso,
    };

    this.db.rooms.unshift(room);
    this.saveToDisk();
    return { ok: true, room };
  }

  public joinRoom(
    user: PublicPlayer,
    roomId: string,
    team: RoomTeamSlot,
    slotIndex?: number,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散', status: 400 };
    }
    if (isDiningRoom(this.db.rooms[idx])) {
      return {
        ok: false,
        error: '约饭局不可直接加入，请向房主提交入局申请或使用本人专属邀请链接',
        status: 403,
      };
    }
    const liveUser = this.db.users.find((u) => u.id === user.id);
    if (liveUser?.role === 'spectator' || user.role === 'spectator') {
      return {
        ok: false,
        error: '游客身份不能上场，先在“我的”一键加入球员榜',
        status: 403,
      };
    }
    if (isRoomStarted(this.db.rooms[idx])) {
      return { ok: false, error: '房间已开打，暂不支持加入或换位', status: 400 };
    }
    if (!isStarterTeamSlot(team) && !isBenchTeamSlot(team)) {
      return { ok: false, error: '无效的报名位置', status: 400 };
    }

    const result = joinRoomSlot(
      this.db.rooms[idx],
      {
        userId: user.id,
        nickname: user.nickname,
        jerseyNumber: user.jerseyNumber,
        avatarBg: user.avatarBg,
        joinedAt: new Date().toISOString(),
      },
      team,
      slotIndex,
    );

    if (!result.ok) {
      return { ok: false, error: result.error, status: 400 };
    }

    this.db.rooms[idx] = result.room;
    this.saveToDisk();
    return { ok: true, room: result.room };
  }

  public leaveRoom(
    user: PublicPlayer,
    roomId: string,
  ):
    | {
        ok: true;
        dissolved: boolean;
        room?: MatchRoom;
        newCreator?: { userId: string; nickname: string };
      }
    | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散', status: 400 };
    }
    const room = this.db.rooms[idx];

    if (isDiningRoom(room)) {
      if (isRoomStarted(room)) {
        return {
          ok: false,
          error: room.status === 'ended' ? '该约饭局已结束' : '该约饭局已开饭，暂不支持退出',
          status: 400,
        };
      }
      if (room.creatorId === user.id) {
        return {
          ok: false,
          error: '约饭房主权限不可自动转让，如需取消请点击「结束」或「解散饭局」',
          status: 400,
        };
      }
      if (!getDiningMembers(room).some((m) => m.userId === user.id)) {
        return { ok: false, error: '你不在当前约饭局中' };
      }
      const nextRoom: MatchRoom = {
        ...room,
        diningMembers: getDiningMembers(room).filter((m) => m.userId !== user.id),
      };
      this.db.rooms[idx] = nextRoom;
      this.saveToDisk();
      return { ok: true, dissolved: false, room: nextRoom };
    }

    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，暂不支持退出，如需取消请联系房主或管理员删除' };
    }

    const result = leaveRoomWithHostTransfer(room, user.id);
    if (result.dissolved || !result.room) {
      this.db.rooms.splice(idx, 1);
      this.saveToDisk();
      return { ok: true, dissolved: true };
    }

    this.db.rooms[idx] = result.room;
    this.saveToDisk();
    return {
      ok: true,
      dissolved: false,
      room: result.room,
      newCreator: result.newCreator,
    };
  }

  private resolveRoomActor(actor: PublicPlayer): PublicPlayer {
    const stored = this.db.users.find((u) => u.id === actor.id);
    if (!stored) {
      return { ...actor, role: 'player' };
    }
    return toPublicPlayer(stored);
  }

  public kickRoomMember(
    actor: PublicPlayer,
    roomId: string,
    targetUserId: string,
  ):
    | {
        ok: true;
        dissolved: boolean;
        room?: MatchRoom;
        kickedMember: { userId: string; nickname: string };
        newCreator?: { userId: string; nickname: string };
      }
    | { ok: false; error: string; status?: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(actor);
    const cleanTargetId = targetUserId.trim();
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散', status: 404 };
    }
    const room = this.db.rooms[idx];

    if (isDiningRoom(room)) {
      if (!canManageRoom(liveActor, room)) {
        return { ok: false, error: '约饭局仅房主或超级管理员可请离成员', status: 403 };
      }
      if (isRoomStarted(room)) {
        return {
          ok: false,
          error: room.status === 'ended' ? '该约饭局已结束' : '该约饭局已开饭，暂不支持请离成员',
          status: 400,
        };
      }
      if (!cleanTargetId || cleanTargetId === liveActor.id) {
        return { ok: false, error: '不能请离自己，请使用结束或解散饭局', status: 400 };
      }
      if (cleanTargetId === room.creatorId) {
        return {
          ok: false,
          error: '约饭房主不可被单独请离，如需取消请使用结束或解散饭局',
          status: 400,
        };
      }
      const targetMember = getDiningMembers(room).find((m) => m.userId === cleanTargetId);
      if (!targetMember) {
        return { ok: false, error: '该成员不在当前约饭局中', status: 400 };
      }
      const cleanedRoom: MatchRoom = {
        ...room,
        diningMembers: getDiningMembers(room).filter((m) => m.userId !== cleanTargetId),
        invites: (room.invites ?? []).filter((inv) => inv.inviteeId !== cleanTargetId),
        joinRequests: (room.joinRequests ?? []).filter((req) => req.userId !== cleanTargetId),
      };
      this.db.rooms[idx] = cleanedRoom;
      this.saveToDisk();
      return {
        ok: true,
        dissolved: false,
        room: cleanedRoom,
        kickedMember: { userId: cleanTargetId, nickname: targetMember.nickname },
      };
    }

    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或管理员可移出房间成员', status: 403 };
    }
    if (isRoomStarted(room)) {
      return {
        ok: false,
        error: '房间已开打，暂不支持移出成员，如需取消请联系房主或管理员删除',
        status: 400,
      };
    }
    if (!cleanTargetId || cleanTargetId === liveActor.id) {
      return { ok: false, error: '不能移出自己，请使用退出房间', status: 400 };
    }
    if (getMemberRoomTeam(room, cleanTargetId) === null) {
      return { ok: false, error: '该球手不在当前房间中', status: 400 };
    }

    const targetSlot =
      getRoomAllStarterMembers(room).find((s) => s.userId === cleanTargetId) ??
      room.bench.find((b) => b.userId === cleanTargetId);
    const kickedMember = {
      userId: cleanTargetId,
      nickname: targetSlot?.nickname ?? '球手',
    };

    const result = leaveRoomWithHostTransfer(room, cleanTargetId);
    if (result.dissolved || !result.room) {
      this.db.rooms.splice(idx, 1);
      this.saveToDisk();
      return { ok: true, dissolved: true, kickedMember };
    }

    const cleanedRoom: MatchRoom = {
      ...result.room,
      invites: (result.room.invites ?? []).filter((inv) => inv.inviteeId !== cleanTargetId),
    };
    this.db.rooms[idx] = cleanedRoom;
    this.saveToDisk();
    return {
      ok: true,
      dissolved: false,
      room: cleanedRoom,
      kickedMember,
      newCreator: result.newCreator,
    };
  }

  public setRoomCaptain(
    actor: PublicPlayer,
    roomId: string,
    side: RoomCaptainSide,
    targetUserId: string | null,
  ):
    | { ok: true; room: MatchRoom; assignedUserId: string | null }
    | { ok: false; error: string; status?: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(actor);
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散', status: 404 };
    }
    const room = this.db.rooms[idx];
    if (isDiningRoom(room)) {
      return { ok: false, error: '约饭局不支持设置队长', status: 400 };
    }
    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或管理员可设置队长', status: 403 };
    }
    if (side !== 'red' && side !== 'blue') {
      return { ok: false, error: '无效的队伍方向', status: 400 };
    }

    const result = setRoomCaptainInRoom(room, side, targetUserId);
    if (!result.ok) {
      return { ok: false, error: result.error, status: 400 };
    }

    this.db.rooms[idx] = result.room;
    this.saveToDisk();
    return { ok: true, room: result.room, assignedUserId: result.assignedUserId };
  }

  public updateRoom(
    user: PublicPlayer,
    roomId: string,
    input: {
      title?: string;
      courtNote?: string;
      scheduledAt?: string;
      mode?: RoomMode;
      teamCount?: number;
      benchLimit?: number;
      diningCapacity?: number;
      diningCostMode?: DiningCostMode;
      diningJoinLocked?: boolean;
    },
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(user);
    const roomIdx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (roomIdx === -1) {
      return { ok: false, error: '房间不存在或已解散', status: 400 };
    }
    const room = this.db.rooms[roomIdx];

    if (isDiningRoom(room)) {
      if (!canManageRoom(liveActor, room)) {
        return { ok: false, error: '仅房主或超级管理员可编辑约饭局信息', status: 403 };
      }
      if (isRoomStarted(room)) {
        return {
          ok: false,
          error:
            room.status === 'ended'
              ? '该约饭局已结束，不可再修改'
              : '该约饭局已开饭，不可再修改信息或锁定状态',
          status: 400,
        };
      }

      let nextTitle = room.title;
      if (input.title !== undefined) {
        const cleanTitle = input.title.trim();
        if (cleanTitle.length < 1 || cleanTitle.length > 28) {
          return { ok: false, error: '饭局标题需为 1-28 字', status: 400 };
        }
        nextTitle = cleanTitle;
      }

      let nextCourtNote = room.courtNote;
      if (input.courtNote !== undefined) {
        nextCourtNote = input.courtNote.trim().slice(0, 32) || '待定餐厅';
      }

      let nextScheduledAt = room.scheduledAt;
      let nextStatus = room.status;
      let nextStartedAt = room.startedAt;
      if (input.scheduledAt !== undefined && input.scheduledAt.trim()) {
        const parsedMs = Date.parse(input.scheduledAt);
        if (!Number.isFinite(parsedMs)) {
          return { ok: false, error: '开饭时间格式无效', status: 400 };
        }
        if (parsedMs < Date.now() - 90 * 60_000) {
          return { ok: false, error: '开饭时间不能早于当前太多，请重新选择', status: 400 };
        }
        nextScheduledAt = new Date(parsedMs).toISOString();
        if (parsedMs <= Date.now()) {
          nextStatus = 'playing';
          nextStartedAt = nextScheduledAt;
        } else if (room.status !== 'playing') {
          nextStatus = 'recruiting';
          nextStartedAt = undefined;
        }
      }

      let nextCapacity = getDiningCapacity(room);
      if (input.diningCapacity !== undefined) {
        const parsedCap = Number(input.diningCapacity);
        if (
          !Number.isInteger(parsedCap) ||
          parsedCap < DINING_MIN_CAPACITY ||
          parsedCap > DINING_MAX_CAPACITY
        ) {
          return {
            ok: false,
            error: `约饭人数上限需为 ${DINING_MIN_CAPACITY}-${DINING_MAX_CAPACITY} 人`,
            status: 400,
          };
        }
        const currentCount = getDiningMembers(room).length;
        if (parsedCap < currentCount) {
          return {
            ok: false,
            error: `当前已有 ${currentCount} 人入席，人数上限不能低于当前人数`,
            status: 400,
          };
        }
        nextCapacity = parsedCap;
      }

      let nextCostMode: DiningCostMode = room.diningCostMode ?? 'aa';
      if (input.diningCostMode !== undefined) {
        if (!['aa', 'host_treat', 'tbd'].includes(input.diningCostMode)) {
          return { ok: false, error: '消费方式无效', status: 400 };
        }
        nextCostMode = input.diningCostMode;
      }

      const nextJoinLocked =
        input.diningJoinLocked !== undefined
          ? Boolean(input.diningJoinLocked)
          : Boolean(room.diningJoinLocked);

      const updatedRoom: MatchRoom = {
        ...room,
        title: nextTitle,
        courtNote: nextCourtNote,
        scheduledAt: nextScheduledAt,
        status: nextStatus,
        startedAt: nextStartedAt,
        diningCapacity: nextCapacity,
        diningCostMode: nextCostMode,
        diningJoinLocked: nextJoinLocked,
      };
      this.db.rooms[roomIdx] = updatedRoom;
      this.saveToDisk();
      return { ok: true, room: updatedRoom };
    }

    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或管理员可编辑房间信息', status: 403 };
    }
    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，不可再修改房间信息', status: 400 };
    }

    let nextTitle = room.title;
    if (input.title !== undefined) {
      const cleanTitle = input.title.trim();
      if (cleanTitle.length < 1 || cleanTitle.length > 28) {
        return { ok: false, error: '房间标题需为 1-28 字', status: 400 };
      }
      nextTitle = cleanTitle;
    }

    let nextCourtNote = room.courtNote;
    if (input.courtNote !== undefined) {
      nextCourtNote = input.courtNote.trim().slice(0, 32) || '园区篮球场';
    }

    let nextScheduledAt = room.scheduledAt;
    let nextStatus = room.status;
    let nextStartedAt = room.startedAt;
    if (input.scheduledAt !== undefined && input.scheduledAt.trim()) {
      const parsedMs = Date.parse(input.scheduledAt);
      if (!Number.isFinite(parsedMs)) {
        return { ok: false, error: '开打时间格式无效', status: 400 };
      }
      if (parsedMs < Date.now() - 90 * 60_000) {
        return { ok: false, error: '开打时间不能早于当前太多，请重新选择', status: 400 };
      }
      nextScheduledAt = new Date(parsedMs).toISOString();
      if (parsedMs <= Date.now()) {
        nextStatus = 'playing';
        nextStartedAt = nextScheduledAt;
      } else {
        nextStatus = 'recruiting';
        nextStartedAt = undefined;
      }
    }

    const modeResult = updateRoomModeAndBench(room, {
      mode: input.mode,
      benchLimit: input.benchLimit,
      teamCount: input.teamCount,
    });
    if (!modeResult.ok) {
      return { ok: false, error: modeResult.error, status: 400 };
    }

    const updatedRoom: MatchRoom = {
      ...modeResult.room,
      title: nextTitle,
      courtNote: nextCourtNote,
      scheduledAt: nextScheduledAt,
      status: nextStatus,
      startedAt: nextStartedAt,
      invites: nextStatus === 'playing' ? [] : modeResult.room.invites,
    };

    this.db.rooms[roomIdx] = updatedRoom;
    if (nextStatus === 'playing') {
      this.removePendingRoomNotifications(updatedRoom.id);
    }
    this.saveToDisk();
    return { ok: true, room: updatedRoom };
  }

  public updateRoomStatus(
    user: PublicPlayer,
    roomId: string,
    status: RoomStatus,
    scoreInput?: { scoreRed?: number | null; scoreBlue?: number | null },
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(user);
    const roomIdx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (roomIdx === -1) {
      return { ok: false, error: '房间不存在', status: 400 };
    }
    const room = this.db.rooms[roomIdx];

    if (isDiningRoom(room)) {
      if (!canManageRoom(liveActor, room)) {
        return { ok: false, error: '仅房主或超级管理员可切换约饭局状态', status: 403 };
      }
      if (status === 'ended') {
        if (!isRoomStarted(room)) {
          return { ok: false, error: '约饭局尚未开饭，无法结束（可直接解散）', status: 400 };
        }
        const nowIso = new Date().toISOString();
        const { diningOpenInviteToken: _strippedOpenToken, ...cleanRoom } = room;
        const archived: MatchRoom = {
          ...cleanRoom,
          status: 'ended',
          startedAt: room.startedAt ?? nowIso,
          endedAt: nowIso,
          invites: [],
          joinRequests: [],
        };
        this.db.rooms.splice(roomIdx, 1);
        this.db.roomHistory = [archived, ...(this.db.roomHistory ?? [])].slice(0, 60);
        this.removePendingRoomNotifications(room.id);
        this.saveToDisk();
        return { ok: true, room: archived };
      }
      if (status === 'playing') {
        if (isRoomStarted(room)) {
          return { ok: false, error: '该约饭局已经开饭了', status: 400 };
        }
        room.status = 'playing';
        room.startedAt = new Date().toISOString();
        room.invites = [];
        room.joinRequests = [];
        this.removePendingRoomNotifications(room.id);
        this.saveToDisk();
        return { ok: true, room };
      }
      return { ok: false, error: '不支持的约饭状态变更', status: 400 };
    }

    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或管理员可切换房间状态', status: 403 };
    }
    if (status === 'ended') {
      if (!isRoomStarted(room)) {
        return { ok: false, error: '房间尚未开打，无法结束（可直接删除）', status: 400 };
      }
      let nextScoreRed = room.scoreRed;
      let nextScoreBlue = room.scoreBlue;
      if (
        scoreInput &&
        (scoreInput.scoreRed !== undefined || scoreInput.scoreBlue !== undefined)
      ) {
        if (room.mode !== 'full_5v5') {
          return { ok: false, error: '仅全场 5v5 支持记录比分', status: 400 };
        }
        const parsedScore = parseRoomScoreUpdate(scoreInput.scoreRed, scoreInput.scoreBlue);
        if (!parsedScore.ok) {
          return { ok: false, error: parsedScore.error, status: 400 };
        }
        if (parsedScore.clear) {
          nextScoreRed = undefined;
          nextScoreBlue = undefined;
        } else {
          nextScoreRed = parsedScore.scoreRed;
          nextScoreBlue = parsedScore.scoreBlue;
        }
      }
      const nowIso = new Date().toISOString();
      const archived: MatchRoom = {
        ...room,
        status: 'ended',
        scoreRed: nextScoreRed,
        scoreBlue: nextScoreBlue,
        startedAt: room.startedAt ?? nowIso,
        endedAt: nowIso,
        invites: [],
      };
      this.db.rooms.splice(roomIdx, 1);
      this.db.roomHistory = [archived, ...(this.db.roomHistory ?? [])].slice(0, 60);
      this.removePendingRoomNotifications(room.id);
      this.pushPostMatchRateNotifications(archived, nowIso);
      this.saveToDisk();
      return { ok: true, room: archived };
    }
    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，状态已锁定', status: 400 };
    }
    if (status !== 'playing') {
      return { ok: false, error: '仅支持将未开打房间切换为开打中', status: 400 };
    }
    room.status = 'playing';
    room.startedAt = new Date().toISOString();
    room.invites = [];
    this.removePendingRoomNotifications(room.id);
    this.saveToDisk();
    return { ok: true, room };
  }

  public updateRoomScore(
    user: PublicPlayer,
    roomId: string,
    scoreRed: number | null,
    scoreBlue: number | null,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(user);
    const activeRoom = this.db.rooms.find((r) => r.id === roomId);
    const historyRoom = !activeRoom
      ? (this.db.roomHistory ?? []).find((r) => r.id === roomId)
      : undefined;
    const room = activeRoom ?? historyRoom;
    if (!room) {
      return { ok: false, error: '房间不存在', status: 404 };
    }
    if (room.mode !== 'full_5v5') {
      return { ok: false, error: '仅全场 5v5 房间支持记录比分', status: 400 };
    }
    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或管理员可记录或修改比分', status: 403 };
    }
    if (room.status !== 'playing' && room.status !== 'ended' && !isRoomStarted(room)) {
      return { ok: false, error: '球局开打后或结束后才可记录比分', status: 400 };
    }

    const parsed = parseRoomScoreUpdate(scoreRed, scoreBlue);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error, status: 400 };
    }
    if (parsed.clear) {
      delete room.scoreRed;
      delete room.scoreBlue;
    } else {
      room.scoreRed = parsed.scoreRed;
      room.scoreBlue = parsed.scoreBlue;
    }
    this.saveToDisk();
    return { ok: true, room };
  }

  public deleteRoom(
    user: PublicPlayer,
    roomId: string,
  ): { ok: true } | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(user);
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在', status: 400 };
    }
    const room = this.db.rooms[idx];
    if (isDiningRoom(room)) {
      if (!canManageRoom(liveActor, room)) {
        return { ok: false, error: '仅房主或超级管理员可解散该约饭局', status: 403 };
      }
      if (isRoomStarted(room)) {
        return { ok: false, error: '已开饭的约饭局不能解散，请先结束饭局', status: 400 };
      }
      this.db.rooms.splice(idx, 1);
      this.removePendingRoomNotifications(room.id);
      this.saveToDisk();
      return { ok: true };
    }
    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或管理员可删除房间', status: 403 };
    }
    if (isRoomStarted(room)) {
      return { ok: false, error: '进行中的球局不能删除，请先结束球局', status: 400 };
    }
    this.db.rooms.splice(idx, 1);
    this.removePendingRoomNotifications(room.id);
    this.saveToDisk();
    return { ok: true };
  }

  public deleteRoomHistory(
    actor: PublicPlayer,
    roomId: string,
  ): { ok: true; deletedRoomId: string } | { ok: false; error: string; status: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(actor);
    if (!isSuperAdminRole(liveActor.role)) {
      return { ok: false, error: '仅系统超级管理员可删除历史房间记录', status: 403 };
    }
    const cleanId = String(roomId ?? '').trim();
    if (!cleanId) {
      return { ok: false, error: '无效的历史记录编号', status: 400 };
    }
    const history = this.db.roomHistory ?? [];
    const idx = history.findIndex((r) => r.id === cleanId);
    if (idx === -1) {
      return { ok: false, error: '历史记录不存在或已被删除', status: 404 };
    }
    history.splice(idx, 1);
    this.db.roomHistory = history;
    this.saveToDisk();
    return { ok: true, deletedRoomId: cleanId };
  }

  public inviteToRoom(
    inviter: PublicPlayer,
    roomId: string,
    targetPlayerId: string,
    team: RoomTeamSlot,
  ): { ok: true; room: MatchRoom; inviteId: string } | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const liveInviter = this.resolveRoomActor(inviter);
    if (liveInviter.role === 'spectator') {
      return { ok: false, error: '游客身份无权发送房间邀请', status: 403 };
    }
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散', status: 400 };
    }
    const room = this.db.rooms[idx];
    const targetUser = this.db.users.find((u) => u.id === targetPlayerId);
    if (!targetUser || targetUser.hiddenFromRoster) {
      return { ok: false, error: '目标球手不存在', status: 400 };
    }
    if (!isDiningRoom(room) && !isRosterUser(targetUser)) {
      return { ok: false, error: '游客身份暂不可受邀进入篮球局', status: 400 };
    }

    if (isDiningRoom(room)) {
      if (!canManageRoom(liveInviter, room)) {
        return { ok: false, error: '约饭局仅限房主或超级管理员发送邀请', status: 403 };
      }
      if (isRoomStarted(room)) {
        return {
          ok: false,
          error:
            room.status === 'ended'
              ? '该约饭局已结束，暂不支持发送邀请'
              : '该约饭局已开饭，暂不支持发送邀请',
          status: 400,
        };
      }
      if (targetUser.id === liveInviter.id) {
        return { ok: false, error: '不能邀请自己', status: 400 };
      }
      if (getDiningMembers(room).some((m) => m.userId === targetUser.id)) {
        return { ok: false, error: `${targetUser.nickname} 已在本次约饭局中`, status: 400 };
      }
      if (getDiningMembers(room).length >= getDiningCapacity(room)) {
        return { ok: false, error: '约饭席位已满，请先提高人数上限再邀请', status: 400 };
      }

      const existing = (room.invites ?? []).find((inv) => inv.inviteeId === targetUser.id);
      if (existing) {
        if (!existing.secretToken) {
          existing.secretToken = generateDiningInviteToken();
          this.saveToDisk();
        }
        return { ok: true, room, inviteId: existing.id };
      }

      const nowIso = new Date().toISOString();
      const invite: RoomInviteRecord = {
        id: `inv_${crypto.randomUUID().slice(0, 10)}`,
        inviterId: liveInviter.id,
        inviterNickname: liveInviter.nickname,
        inviteeId: targetUser.id,
        inviteeNickname: targetUser.nickname,
        inviteeJerseyNumber: targetUser.jerseyNumber,
        targetTeam: 'dining',
        secretToken: generateDiningInviteToken(),
        createdAt: nowIso,
      };
      const updatedRoom: MatchRoom = {
        ...room,
        invites: [invite, ...(room.invites ?? [])],
      };
      this.db.rooms[idx] = updatedRoom;
      this.pushNotification({
        recipientId: targetUser.id,
        kind: 'room_invite',
        actorId: liveInviter.id,
        actorNickname: liveInviter.nickname,
        actorJerseyNumber: formatJerseyNumber(liveInviter.jerseyNumber),
        actorAvatarBg: liveInviter.avatarBg,
        playerId: targetUser.id,
        playerNickname: targetUser.nickname,
        roomId: updatedRoom.id,
        roomTitle: updatedRoom.title,
        roomKind: 'dining',
        inviteId: invite.id,
        content: `邀请你加入约饭局「${updatedRoom.title}」`,
        createdAt: nowIso,
      });
      this.saveToDisk();
      return { ok: true, room: updatedRoom, inviteId: invite.id };
    }

    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，暂不支持发送邀请', status: 400 };
    }
    if (!isStarterTeamSlot(team) && !isBenchTeamSlot(team)) {
      return { ok: false, error: '无效的目标队伍', status: 400 };
    }

    const nowIso = new Date().toISOString();

    const invite: RoomInviteRecord = {
      id: `inv_${crypto.randomUUID().slice(0, 10)}`,
      inviterId: liveInviter.id,
      inviterNickname: liveInviter.nickname,
      inviteeId: targetUser.id,
      inviteeNickname: targetUser.nickname,
      inviteeJerseyNumber: targetUser.jerseyNumber,
      targetTeam: team,
      createdAt: nowIso,
    };

    const result = addRoomInvite(room, invite);
    if (!result.ok) {
      return { ok: false, error: result.error, status: 400 };
    }

    this.db.rooms[idx] = result.room;
    this.pushNotification({
      recipientId: targetUser.id,
      kind: 'room_invite',
      actorId: liveInviter.id,
      actorNickname: liveInviter.nickname,
      actorJerseyNumber: formatJerseyNumber(liveInviter.jerseyNumber),
      actorAvatarBg: liveInviter.avatarBg,
      playerId: targetUser.id,
      playerNickname: targetUser.nickname,
      roomId: result.room.id,
      roomTitle: result.room.title,
      roomKind: 'basketball',
      inviteId: invite.id,
      content: `邀请你加入球局「${result.room.title}」`,
      createdAt: nowIso,
    });
    this.saveToDisk();
    return { ok: true, room: result.room, inviteId: invite.id };
  }

  public getDiningInviteToken(
    actor: PublicPlayer,
    roomId: string,
    inviteId: string,
  ):
    | { ok: true; token: string; invite: RoomInviteRecord; room: MatchRoom }
    | { ok: false; error: string; status: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(actor);
    if (liveActor.role === 'spectator') {
      return { ok: false, error: '游客身份无权生成或复制房间邀请链接', status: 403 };
    }
    const room = this.db.rooms.find((r) => r.id === roomId);
    if (!room) {
      return { ok: false, error: '约饭局不存在或已解散', status: 404 };
    }
    if (!isDiningRoom(room)) {
      return { ok: false, error: '仅约饭局支持专属链接', status: 400 };
    }
    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或超级管理员可生成和复制约饭专属邀请链接', status: 403 };
    }
    if (isRoomStarted(room)) {
      return {
        ok: false,
        error: room.status === 'ended' ? '该约饭局已结束' : '该约饭局已开饭，暂不支持生成邀请链接',
        status: 400,
      };
    }
    const invite = (room.invites ?? []).find((inv) => inv.id === inviteId);
    if (!invite) {
      return { ok: false, error: '该邀请已失效或已被撤回', status: 404 };
    }
    if (!invite.secretToken) {
      invite.secretToken = generateDiningInviteToken();
      this.saveToDisk();
    }
    const { secretToken: _stripped, ...publicInvite } = invite;
    return { ok: true, token: invite.secretToken, invite: publicInvite, room };
  }

  public getDiningOpenInviteToken(
    actor: PublicPlayer,
    roomId: string,
  ):
    | { ok: true; token: string; room: MatchRoom }
    | { ok: false; error: string; status: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(actor);
    if (liveActor.role === 'spectator') {
      return { ok: false, error: '游客身份无权生成或复制房间邀请链接', status: 403 };
    }
    const room = this.db.rooms.find((r) => r.id === roomId);
    if (!room) {
      return { ok: false, error: '约饭局不存在或已解散', status: 404 };
    }
    if (!isDiningRoom(room)) {
      return { ok: false, error: '仅约饭局支持该邀请链接', status: 400 };
    }
    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或超级管理员可生成和复制约饭邀请链接', status: 403 };
    }
    if (isRoomStarted(room)) {
      return {
        ok: false,
        error: room.status === 'ended' ? '该约饭局已结束' : '该约饭局已开饭，暂不支持生成邀请链接',
        status: 400,
      };
    }
    if (!room.diningOpenInviteToken) {
      room.diningOpenInviteToken = generateDiningInviteToken();
      this.saveToDisk();
    }
    return { ok: true, token: room.diningOpenInviteToken, room };
  }

  public requestJoinDining(
    user: PublicPlayer,
    roomId: string,
    note?: string,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '约饭局不存在或已解散', status: 404 };
    }
    const room = this.db.rooms[idx];
    if (!isDiningRoom(room)) {
      return { ok: false, error: '该房间不是约饭局', status: 400 };
    }
    if (isRoomStarted(room)) {
      return {
        ok: false,
        error: room.status === 'ended' ? '该约饭局已结束' : '该约饭局已开饭，暂不支持申请加入',
        status: 400,
      };
    }
    if (getDiningMembers(room).some((m) => m.userId === user.id)) {
      return { ok: false, error: '你已在本次约饭局中', status: 400 };
    }
    if (room.diningJoinLocked) {
      return { ok: false, error: '房主已锁定外部申请，暂不接受新报名', status: 403 };
    }
    if (getDiningMembers(room).length >= getDiningCapacity(room)) {
      return { ok: false, error: '本次约饭席位已满', status: 400 };
    }
    if ((room.joinRequests ?? []).some((req) => req.userId === user.id)) {
      return { ok: false, error: '你已提交入局申请，请等待房主审批', status: 400 };
    }

    const cleanNote = typeof note === 'string' ? note.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
    const request: DiningJoinRequest = {
      id: `req_${crypto.randomUUID().slice(0, 10)}`,
      userId: user.id,
      nickname: user.nickname,
      jerseyNumber: user.jerseyNumber,
      avatarBg: user.avatarBg,
      note: cleanNote || undefined,
      createdAt: new Date().toISOString(),
    };

    const updated: MatchRoom = {
      ...room,
      joinRequests: [request, ...(room.joinRequests ?? [])],
    };
    this.db.rooms[idx] = updated;
    const storedApplicant = this.db.users.find((u) => u.id === user.id);
    this.pushNotification({
      recipientId: room.creatorId,
      kind: 'dining_application',
      actorId: user.id,
      actorNickname: storedApplicant?.nickname ?? user.nickname,
      actorJerseyNumber: storedApplicant
        ? formatJerseyNumber(storedApplicant.jerseyNumber)
        : formatJerseyNumber(user.jerseyNumber),
      actorAvatarBg: storedApplicant?.avatarBg ?? user.avatarBg,
      playerId: room.creatorId,
      playerNickname: room.creatorNickname,
      roomId: updated.id,
      roomTitle: updated.title,
      roomKind: 'dining',
      requestId: request.id,
      applicationStatus: 'pending',
      content: cleanNote || `申请加入约饭局「${updated.title}」`,
      createdAt: request.createdAt,
    });
    this.saveToDisk();
    return { ok: true, room: updated };
  }

  public withdrawDiningJoinRequest(
    user: PublicPlayer,
    roomId: string,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 404 } {
    this.ensureDailyFreshness();
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '约饭局不存在或已解散', status: 404 };
    }
    const room = this.db.rooms[idx];
    if (!isDiningRoom(room)) {
      return { ok: false, error: '该房间不是约饭局', status: 400 };
    }
    const prev = room.joinRequests ?? [];
    if (!prev.some((req) => req.userId === user.id)) {
      return { ok: false, error: '你当前没有待审批的入局申请', status: 400 };
    }
    const updated: MatchRoom = {
      ...room,
      joinRequests: prev.filter((req) => req.userId !== user.id),
    };
    this.db.rooms[idx] = updated;
    this.removePendingRoomNotifications(room.id, { applicantUserId: user.id });
    this.saveToDisk();
    return { ok: true, room: updated };
  }

  public respondDiningJoinRequest(
    actor: PublicPlayer,
    roomId: string,
    requestId: string,
    action: 'approve' | 'reject',
  ): { ok: true; room: MatchRoom; applicantNickname: string } | { ok: false; error: string; status?: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(actor);
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '约饭局不存在或已解散', status: 404 };
    }
    const room = this.db.rooms[idx];
    if (!isDiningRoom(room)) {
      return { ok: false, error: '该房间不是约饭局', status: 400 };
    }
    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或超级管理员可审批约饭入局申请', status: 403 };
    }
    const req = (room.joinRequests ?? []).find((r) => r.id === requestId);
    if (!req) {
      return { ok: false, error: '该申请不存在或已被撤回', status: 404 };
    }

    if (action === 'reject') {
      const updated: MatchRoom = {
        ...room,
        joinRequests: (room.joinRequests ?? []).filter((r) => r.id !== requestId),
      };
      this.db.rooms[idx] = updated;
      this.markDiningApplicationPendingRead(room.id, requestId, req.userId);
      this.pushNotification({
        recipientId: req.userId,
        kind: 'dining_application',
        actorId: liveActor.id,
        actorNickname: liveActor.nickname,
        actorJerseyNumber: formatJerseyNumber(liveActor.jerseyNumber),
        actorAvatarBg: liveActor.avatarBg,
        playerId: req.userId,
        playerNickname: req.nickname,
        roomId: updated.id,
        roomTitle: updated.title,
        roomKind: 'dining',
        requestId,
        applicationStatus: 'rejected',
        content: `婉拒了你的约饭局「${updated.title}」入局申请`,
        createdAt: new Date().toISOString(),
      });
      this.saveToDisk();
      return { ok: true, room: updated, applicantNickname: req.nickname };
    }

    if (isRoomStarted(room)) {
      return {
        ok: false,
        error: room.status === 'ended' ? '该约饭局已结束' : '该约饭局已开饭，无法再同意入局申请',
        status: 400,
      };
    }
    const members = getDiningMembers(room);
    if (members.some((m) => m.userId === req.userId)) {
      const updated: MatchRoom = {
        ...room,
        joinRequests: (room.joinRequests ?? []).filter((r) => r.id !== requestId),
      };
      this.db.rooms[idx] = updated;
      this.markDiningApplicationPendingRead(room.id, requestId, req.userId);
      this.saveToDisk();
      return { ok: true, room: updated, applicantNickname: req.nickname };
    }
    if (members.length >= getDiningCapacity(room)) {
      return { ok: false, error: '当前席位已满，请先提高人数上限或请离成员', status: 400 };
    }

    const latestUser = this.db.users.find((u) => u.id === req.userId);
    if (!latestUser || latestUser.hiddenFromRoster) {
      return { ok: false, error: '申请账号已注销或无效', status: 400 };
    }

    const nowIso = new Date().toISOString();
    const updated: MatchRoom = {
      ...room,
      diningMembers: [
        ...members,
        {
          userId: latestUser.id,
          nickname: latestUser.nickname,
          jerseyNumber: formatJerseyNumber(latestUser.jerseyNumber),
          avatarBg: latestUser.avatarBg,
          joinedAt: nowIso,
        },
      ],
      joinRequests: (room.joinRequests ?? []).filter((r) => r.userId !== latestUser.id),
      invites: (room.invites ?? []).filter((inv) => inv.inviteeId !== latestUser.id),
    };
    this.db.rooms[idx] = updated;
    this.markDiningApplicationPendingRead(room.id, requestId, latestUser.id);
    this.markRoomInviteNotificationsRead(latestUser.id, room.id);
    this.pushNotification({
      recipientId: latestUser.id,
      kind: 'dining_application',
      actorId: liveActor.id,
      actorNickname: liveActor.nickname,
      actorJerseyNumber: formatJerseyNumber(liveActor.jerseyNumber),
      actorAvatarBg: liveActor.avatarBg,
      playerId: latestUser.id,
      playerNickname: latestUser.nickname,
      roomId: updated.id,
      roomTitle: updated.title,
      roomKind: 'dining',
      requestId,
      applicationStatus: 'approved',
      content: `已通过你的约饭局「${updated.title}」入局申请`,
      createdAt: nowIso,
    });
    this.saveToDisk();
    return { ok: true, room: updated, applicantNickname: latestUser.nickname };
  }

  private findDiningInviteByToken(rawToken: string):
    | {
        kind: 'personal';
        roomIdx: number;
        room: MatchRoom;
        invite: RoomInviteRecord;
      }
    | {
        kind: 'open';
        roomIdx: number;
        room: MatchRoom;
      }
    | null {
    const cleanToken = rawToken.trim();
    if (!/^[A-Za-z0-9_-]{16,96}$/.test(cleanToken)) {
      return null;
    }
    let matched:
      | {
          kind: 'personal';
          roomIdx: number;
          room: MatchRoom;
          invite: RoomInviteRecord;
        }
      | {
          kind: 'open';
          roomIdx: number;
          room: MatchRoom;
        }
      | null = null;
    for (let i = 0; i < this.db.rooms.length; i++) {
      const room = this.db.rooms[i];
      if (!isDiningRoom(room)) continue;
      if (room.diningOpenInviteToken && timingSafeTokenEquals(room.diningOpenInviteToken, cleanToken)) {
        matched = { kind: 'open', roomIdx: i, room };
      }
      for (const inv of room.invites ?? []) {
        if (inv.secretToken && timingSafeTokenEquals(inv.secretToken, cleanToken)) {
          matched = { kind: 'personal', roomIdx: i, room, invite: inv };
        }
      }
    }
    return matched;
  }

  public resolveDiningInviteByToken(
    currentUser: PublicPlayer | null,
    rawToken: string,
  ): DiningInviteResolveResponse {
    this.ensureDailyFreshness();
    const found = this.findDiningInviteByToken(rawToken);
    if (!found) {
      return {
        status: 'invalid',
        error: '该约饭邀请链接无效、已被使用或已失效',
      };
    }

    if (!currentUser) {
      return {
        status: 'auth_required',
        openInvite: found.kind === 'open',
      };
    }

    if (found.kind === 'open') {
      const { room } = found;
      const sanitizedRoom = this.getBootstrap(currentUser).rooms.find((r) => r.id === room.id);
      if (isRoomStarted(room)) {
        return {
          status: 'room_ended',
          openInvite: true,
          error: room.status === 'ended' ? '该约饭局已结束' : '该约饭局已开饭，暂不支持再加入',
          room: sanitizedRoom,
        };
      }
      if (getDiningMembers(room).some((m) => m.userId === currentUser.id)) {
        return {
          status: 'already_joined',
          openInvite: true,
          room: sanitizedRoom,
        };
      }
      if (getDiningMembers(room).length >= getDiningCapacity(room)) {
        return {
          status: 'room_full',
          openInvite: true,
          error: '该约饭局席位已满，请联系房主调整人数上限',
          room: sanitizedRoom,
        };
      }
      return {
        status: 'valid',
        openInvite: true,
        room: sanitizedRoom,
      };
    }

    const { room, invite } = found;
    if (invite.inviteeId !== currentUser.id) {
      return {
        status: 'forbidden',
        error: '该约饭邀请链接仅限受邀本人使用，无法转用或通过修改链接加入',
      };
    }

    const { secretToken: _stripped, ...publicInvite } = invite;
    const sanitizedRoom = this.getBootstrap(currentUser).rooms.find((r) => r.id === room.id);

    if (isRoomStarted(room)) {
      return {
        status: 'room_ended',
        error: room.status === 'ended' ? '该约饭局已结束' : '该约饭局已开饭，暂不支持再加入',
        room: sanitizedRoom,
        invite: publicInvite,
      };
    }

    if (getDiningMembers(room).some((m) => m.userId === currentUser.id)) {
      return {
        status: 'already_joined',
        room: sanitizedRoom,
        invite: publicInvite,
      };
    }

    if (getDiningMembers(room).length >= getDiningCapacity(room)) {
      return {
        status: 'room_full',
        error: '该约饭局席位已满，请联系房主调整人数上限',
        room: sanitizedRoom,
        invite: publicInvite,
      };
    }

    return {
      status: 'valid',
      room: sanitizedRoom,
      invite: publicInvite,
    };
  }

  public respondDiningInviteByToken(
    user: PublicPlayer,
    rawToken: string,
    action: 'accept' | 'decline',
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const found = this.findDiningInviteByToken(rawToken);
    if (!found) {
      return {
        ok: false,
        error: '该约饭邀请链接无效、已被使用或已失效',
        status: 404,
      };
    }

    if (found.kind === 'open') {
      const { roomIdx, room } = found;
      if (action === 'decline') {
        return { ok: true, room };
      }
      if (isRoomStarted(room)) {
        return {
          ok: false,
          error:
            room.status === 'ended' ? '该约饭局已结束，无法加入' : '该约饭局已开饭，暂不支持接受邀请',
          status: 400,
        };
      }
      const members = getDiningMembers(room);
      if (members.some((m) => m.userId === user.id)) {
        return { ok: true, room };
      }
      if (members.length >= getDiningCapacity(room)) {
        return { ok: false, error: '当前约饭席位已满，请联系房主调整人数上限', status: 400 };
      }
      const updated: MatchRoom = {
        ...room,
        diningMembers: [
          ...members,
          {
            userId: user.id,
            nickname: user.nickname,
            jerseyNumber: formatJerseyNumber(user.jerseyNumber),
            avatarBg: user.avatarBg,
            joinedAt: new Date().toISOString(),
          },
        ],
        invites: (room.invites ?? []).filter((inv) => inv.inviteeId !== user.id),
        joinRequests: (room.joinRequests ?? []).filter((req) => req.userId !== user.id),
      };
      this.db.rooms[roomIdx] = updated;
      this.markRoomInviteNotificationsRead(user.id, room.id);
      this.saveToDisk();
      return { ok: true, room: updated };
    }

    const { roomIdx, room, invite } = found;
    if (invite.inviteeId !== user.id) {
      return {
        ok: false,
        error: '该约饭邀请链接仅限受邀本人使用，无法转用或通过修改链接加入',
        status: 403,
      };
    }

    if (action === 'decline') {
      const updated = removeRoomInvite(room, invite.id);
      this.db.rooms[roomIdx] = updated;
      this.markRoomInviteNotificationsRead(user.id, room.id, invite.id);
      this.saveToDisk();
      return { ok: true, room: updated };
    }

    if (isRoomStarted(room)) {
      return {
        ok: false,
        error:
          room.status === 'ended' ? '该约饭局已结束，无法加入' : '该约饭局已开饭，暂不支持接受邀请',
        status: 400,
      };
    }
    const members = getDiningMembers(room);
    if (members.some((m) => m.userId === user.id)) {
      const cleaned = removeRoomInvite(room, invite.id);
      this.db.rooms[roomIdx] = cleaned;
      this.markRoomInviteNotificationsRead(user.id, room.id, invite.id);
      this.saveToDisk();
      return { ok: true, room: cleaned };
    }
    if (members.length >= getDiningCapacity(room)) {
      return { ok: false, error: '当前约饭席位已满，请联系房主调整人数上限', status: 400 };
    }

    const updated: MatchRoom = {
      ...room,
      diningMembers: [
        ...members,
        {
          userId: user.id,
          nickname: user.nickname,
          jerseyNumber: formatJerseyNumber(user.jerseyNumber),
          avatarBg: user.avatarBg,
          joinedAt: new Date().toISOString(),
        },
      ],
      invites: (room.invites ?? []).filter((inv) => inv.id !== invite.id && inv.inviteeId !== user.id),
      joinRequests: (room.joinRequests ?? []).filter((req) => req.userId !== user.id),
    };
    this.db.rooms[roomIdx] = updated;
    this.markRoomInviteNotificationsRead(user.id, room.id, invite.id);
    this.saveToDisk();
    return { ok: true, room: updated };
  }

  public respondToRoomInvite(
    user: PublicPlayer,
    roomId: string,
    inviteId: string,
    action: 'accept' | 'decline',
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散', status: 400 };
    }

    const room = this.db.rooms[idx];
    const invite = (room.invites ?? []).find((inv) => inv.id === inviteId);
    if (!invite) {
      return { ok: false, error: '邀请已失效或被撤回', status: 400 };
    }
    if (invite.inviteeId !== user.id) {
      return { ok: false, error: '只能回应发给自己的邀请', status: 403 };
    }

    if (action === 'decline') {
      this.db.rooms[idx] = removeRoomInvite(room, inviteId);
      this.markRoomInviteNotificationsRead(user.id, room.id, inviteId);
      this.saveToDisk();
      return { ok: true, room: this.db.rooms[idx] };
    }


    if (isDiningRoom(room)) {
      if (isRoomStarted(room)) {
        return {
          ok: false,
          error:
            room.status === 'ended'
              ? '该约饭局已结束，暂不支持接受邀请'
              : '该约饭局已开饭，暂不支持接受邀请',
          status: 400,
        };
      }
      const members = getDiningMembers(room);
      if (!members.some((m) => m.userId === user.id) && members.length >= getDiningCapacity(room)) {
        return { ok: false, error: '当前约饭席位已满，请联系房主调整人数上限', status: 400 };
      }
      const nextMembers = members.some((m) => m.userId === user.id)
        ? members
        : [
            ...members,
            {
              userId: user.id,
              nickname: user.nickname,
              jerseyNumber: formatJerseyNumber(user.jerseyNumber),
              avatarBg: user.avatarBg,
              joinedAt: new Date().toISOString(),
            },
          ];
      const updated: MatchRoom = {
        ...room,
        diningMembers: nextMembers,
        invites: (room.invites ?? []).filter((inv) => inv.id !== inviteId && inv.inviteeId !== user.id),
        joinRequests: (room.joinRequests ?? []).filter((req) => req.userId !== user.id),
      };
      this.db.rooms[idx] = updated;
      this.markRoomInviteNotificationsRead(user.id, room.id, inviteId);
      this.saveToDisk();
      return { ok: true, room: updated };
    }

    const liveResponder = this.db.users.find((u) => u.id === user.id);
    if (liveResponder?.role === 'spectator' || user.role === 'spectator') {
      return {
        ok: false,
        error: '游客身份不能上场，先在“我的”一键加入球员榜',
        status: 403,
      };
    }

    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，暂不支持接受邀请', status: 400 };
    }

    const accepted = acceptRoomInvite(room, inviteId, {
      userId: user.id,
      nickname: user.nickname,
      jerseyNumber: user.jerseyNumber,
      avatarBg: user.avatarBg,
      joinedAt: new Date().toISOString(),
    });
    if (!accepted.ok) {
      return { ok: false, error: accepted.error, status: 400 };
    }

    this.db.rooms[idx] = accepted.room;
    this.markRoomInviteNotificationsRead(user.id, room.id, inviteId);
    this.saveToDisk();
    return { ok: true, room: accepted.room };
  }

  public cancelRoomInvite(
    user: PublicPlayer,
    roomId: string,
    inviteId: string,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(user);
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散', status: 400 };
    }

    const room = this.db.rooms[idx];
    const invite = (room.invites ?? []).find((inv) => inv.id === inviteId);
    if (!invite) {
      return { ok: false, error: '邀请不存在或已处理', status: 400 };
    }
    if (isDiningRoom(room)) {
      if (!canManageRoom(liveActor, room) && invite.inviteeId !== liveActor.id) {
        return { ok: false, error: '约饭局仅房主或超级管理员可撤回邀请', status: 403 };
      }
    } else if (
      invite.inviterId !== liveActor.id &&
      !canManageRoom(liveActor, room) &&
      invite.inviteeId !== liveActor.id
    ) {
      return { ok: false, error: '无权撤回该邀请', status: 403 };
    }

    this.db.rooms[idx] = removeRoomInvite(room, inviteId);
    this.removePendingRoomNotifications(room.id, { inviteId });
    this.saveToDisk();
    return { ok: true, room: this.db.rooms[idx] };
  }

  public listUsersForAdmin(
    actor: PublicPlayer,
  ): { ok: true; users: AdminUserAccount[] } | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    if (!isAdminRole(actor.role)) {
      return { ok: false, status: 403, error: '仅管理员可查看账号管理列表' };
    }

    // Prune stale presence before checking online flags
    this.getOnlineCount();

    const receivedRatingsMap = new Map<string, number>();
    for (const r of this.db.ratings) {
      receivedRatingsMap.set(r.playerId, (receivedRatingsMap.get(r.playerId) ?? 0) + 1);
    }

    const authoredCommentsMap = new Map<string, number>();
    for (const c of this.db.comments) {
      authoredCommentsMap.set(c.authorId, (authoredCommentsMap.get(c.authorId) ?? 0) + 1);
      for (const rep of c.replies) {
        authoredCommentsMap.set(rep.authorId, (authoredCommentsMap.get(rep.authorId) ?? 0) + 1);
      }
    }

    const joinedRoomsMap = new Map<string, number>();
    for (const room of this.db.rooms) {
      const participants = new Set<string>();
      for (const slot of getRoomAllStarterMembers(room)) {
        participants.add(slot.userId);
      }
      for (const sub of room.bench) {
        participants.add(sub.userId);
      }
      for (const member of room.diningMembers ?? []) {
        participants.add(member.userId);
      }
      for (const uid of participants) {
        joinedRoomsMap.set(uid, (joinedRoomsMap.get(uid) ?? 0) + 1);
      }
    }

    const roleOrder: Record<UserRole, number> = {
      super_admin: 0,
      admin: 1,
      player: 2,
      spectator: 3,
    };

    const users: AdminUserAccount[] = this.db.users
      .map((u) => {
        const pub = toPublicPlayer(u);
        const role: UserRole = pub.role ?? 'player';
        return {
          ...pub,
          role,
          hiddenFromRoster: Boolean(u.hiddenFromRoster),
          canCreateDining: Boolean(u.canCreateDining),
          isDefaultPassword: Boolean(u.isDefaultPassword),
          isOnline: this.onlinePresence.has(`user:${u.id}`),
          receivedRatingsCount: receivedRatingsMap.get(u.id) ?? 0,
          authoredCommentsCount: authoredCommentsMap.get(u.id) ?? 0,
          joinedRoomsCount: joinedRoomsMap.get(u.id) ?? 0,
        };
      })
      .sort((a, b) => {
        if (roleOrder[a.role] !== roleOrder[b.role]) {
          return roleOrder[a.role] - roleOrder[b.role];
        }
        return a.account.localeCompare(b.account);
      });

    return { ok: true, users };
  }

  public getUserActivityForAdmin(
    actor: PublicPlayer,
    targetUserId: string,
  ):
    | { ok: true; activity: AdminUserActivityResponse }
    | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    if (!isAdminRole(actor.role)) {
      return { ok: false, status: 403, error: '仅管理员可查看球员活动记录' };
    }

    const listResult = this.listUsersForAdmin(actor);
    if (!listResult.ok) {
      return listResult;
    }

    const targetAccount = listResult.users.find((u) => u.id === targetUserId);
    if (!targetAccount) {
      return { ok: false, status: 404, error: '目标账号不存在' };
    }

    const usersById = new Map(this.db.users.map((u) => [u.id, u]));
    const resolvePlayerInfo = (uid: string) => {
      const found = usersById.get(uid);
      return {
        nickname: found?.nickname ?? DELETED_PLAYER_DISPLAY_NAME,
        jerseyNumber: formatJerseyNumber(found?.jerseyNumber ?? '00'),
      };
    };

    const givenRatings: AdminActivityRatingItem[] = [];
    const receivedRatings: AdminActivityRatingItem[] = [];
    for (const r of this.db.ratings) {
      const ratingDate = getRatingDateKey(r);
      if (r.authorId === targetUserId) {
        const info = resolvePlayerInfo(r.playerId);
        givenRatings.push({
          id: r.id,
          direction: 'given',
          counterpartyId: r.playerId,
          counterpartyNickname: info.nickname,
          counterpartyJerseyNumber: info.jerseyNumber,
          stars: r.stars,
          ratingDate,
          updatedAt: r.updatedAt,
        });
      }
      if (r.playerId === targetUserId) {
        const info = resolvePlayerInfo(r.authorId);
        receivedRatings.push({
          id: r.id,
          direction: 'received',
          counterpartyId: r.authorId,
          counterpartyNickname: info.nickname,
          counterpartyJerseyNumber: info.jerseyNumber,
          stars: r.stars,
          ratingDate,
          updatedAt: r.updatedAt,
        });
      }
    }
    givenRatings.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    receivedRatings.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const authoredComments: AdminActivityCommentItem[] = [];
    const receivedComments: AdminActivityCommentItem[] = [];
    for (const c of this.db.comments) {
      const targetInfo = resolvePlayerInfo(c.playerId);
      if (c.authorId === targetUserId) {
        authoredComments.push({
          id: c.id,
          kind: 'comment',
          direction: 'authored',
          targetPlayerId: c.playerId,
          targetPlayerNickname: targetInfo.nickname,
          authorNickname: targetAccount.nickname,
          anonymous: Boolean(c.anonymous),
          content: c.content,
          likeCount: c.likedBy.length,
          createdAt: c.createdAt,
        });
      }
      if (c.playerId === targetUserId) {
        receivedComments.push({
          id: c.id,
          kind: 'comment',
          direction: 'received',
          targetPlayerId: c.playerId,
          targetPlayerNickname: targetAccount.nickname,
          authorNickname: c.anonymous ? ANONYMOUS_DISPLAY_NAME : c.authorNickname,
          anonymous: Boolean(c.anonymous),
          content: c.content,
          likeCount: c.likedBy.length,
          createdAt: c.createdAt,
        });
      }
      for (const rep of c.replies) {
        if (rep.authorId === targetUserId) {
          authoredComments.push({
            id: rep.id,
            kind: 'reply',
            direction: 'authored',
            targetPlayerId: c.playerId,
            targetPlayerNickname: targetInfo.nickname,
            authorNickname: targetAccount.nickname,
            anonymous: Boolean(rep.anonymous),
            replyToNickname: rep.replyToNickname,
            content: rep.content,
            likeCount: rep.likedBy.length,
            createdAt: rep.createdAt,
          });
        }
      }
    }
    authoredComments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    receivedComments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const joinedRooms: AdminActivityRoomItem[] = [];
    for (const room of [...this.db.rooms, ...(this.db.roomHistory ?? [])]) {
      const memberTeam = getMemberRoomTeam(room, targetUserId);
      const isHost = room.creatorId === targetUserId;
      if (memberTeam !== null || isHost) {
        const roleLabel = isDiningRoom(room)
          ? isHost
            ? '约饭房主'
            : '约饭入席'
          : memberTeam !== null
            ? getRoomTeamLabel(memberTeam, getRoomTeamCount(room))
            : '房主';
        joinedRooms.push({
          roomId: room.id,
          title: room.title,
          courtNote: room.courtNote,
          mode: room.mode,
          status: room.status,
          scheduledAt: room.scheduledAt ?? room.createdAt,
          roleLabel,
          isHost,
        });
      }
    }
    joinedRooms.sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt));

    return {
      ok: true,
      activity: {
        user: targetAccount,
        currentDate: this.db.currentDate,
        givenRatings,
        receivedRatings,
        authoredComments,
        receivedComments,
        joinedRooms,
      },
    };
  }

  public getPublicPlayerActivity(
    targetUserId: string,
  ):
    | { ok: true; activity: PublicUserActivityResponse }
    | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    const target = this.db.users.find((u) => u.id === targetUserId);
    if (!target || target.hiddenFromRoster) {
      return { ok: false, status: 404, error: '用户不存在' };
    }

    const usersById = new Map(this.db.users.map((u) => [u.id, u]));
    const resolvePlayerInfo = (uid: string) => {
      const found = usersById.get(uid);
      return {
        nickname: found?.nickname ?? DELETED_PLAYER_DISPLAY_NAME,
        jerseyNumber: formatJerseyNumber(found?.jerseyNumber ?? '00'),
      };
    };

    const givenRatings: AdminActivityRatingItem[] = [];
    const receivedRatings: AdminActivityRatingItem[] = [];
    for (const r of this.db.ratings) {
      const ratingDate = getRatingDateKey(r);
      if (r.authorId === targetUserId) {
        const targetPlayer = usersById.get(r.playerId);
        if (!targetPlayer || !isRosterUser(targetPlayer)) continue;
        const info = resolvePlayerInfo(r.playerId);
        givenRatings.push({
          id: r.id,
          direction: 'given',
          counterpartyId: r.playerId,
          counterpartyNickname: info.nickname,
          counterpartyJerseyNumber: info.jerseyNumber,
          stars: r.stars,
          ratingDate,
          updatedAt: r.updatedAt,
        });
      }
      if (r.playerId === targetUserId) {
        const info = resolvePlayerInfo(r.authorId);
        receivedRatings.push({
          id: r.id,
          direction: 'received',
          counterpartyId: r.authorId,
          counterpartyNickname: info.nickname,
          counterpartyJerseyNumber: info.jerseyNumber,
          stars: r.stars,
          ratingDate,
          updatedAt: r.updatedAt,
        });
      }
    }
    givenRatings.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    receivedRatings.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    // Strictly hide anonymous comments/replies authored by targetUser to prevent de-anonymization
    const authoredComments: AdminActivityCommentItem[] = [];
    const receivedComments: AdminActivityCommentItem[] = [];
    for (const c of this.db.comments) {
      const pagePlayer = usersById.get(c.playerId);
      if (!pagePlayer || !isRosterUser(pagePlayer)) continue;
      const targetInfo = resolvePlayerInfo(c.playerId);

      if (c.authorId === targetUserId && !c.anonymous) {
        authoredComments.push({
          id: c.id,
          kind: 'comment',
          direction: 'authored',
          targetPlayerId: c.playerId,
          targetPlayerNickname: targetInfo.nickname,
          authorNickname: target.nickname,
          anonymous: false,
          content: c.content,
          likeCount: c.likedBy.length,
          createdAt: c.createdAt,
        });
      }
      if (c.playerId === targetUserId) {
        receivedComments.push({
          id: c.id,
          kind: 'comment',
          direction: 'received',
          targetPlayerId: c.playerId,
          targetPlayerNickname: target.nickname,
          authorNickname: c.anonymous ? ANONYMOUS_DISPLAY_NAME : c.authorNickname,
          anonymous: Boolean(c.anonymous),
          content: c.content,
          likeCount: c.likedBy.length,
          createdAt: c.createdAt,
        });
      }
      for (const rep of c.replies) {
        if (rep.authorId === targetUserId && !rep.anonymous) {
          authoredComments.push({
            id: rep.id,
            kind: 'reply',
            direction: 'authored',
            targetPlayerId: c.playerId,
            targetPlayerNickname: targetInfo.nickname,
            authorNickname: target.nickname,
            anonymous: false,
            replyToNickname: rep.replyToNickname,
            content: rep.content,
            likeCount: rep.likedBy.length,
            createdAt: rep.createdAt,
          });
        }
      }
    }
    authoredComments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    receivedComments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const joinedRooms: AdminActivityRoomItem[] = [];
    for (const room of [...this.db.rooms, ...(this.db.roomHistory ?? [])]) {
      const memberTeam = getMemberRoomTeam(room, targetUserId);
      const isHost = room.creatorId === targetUserId;
      if (memberTeam !== null || isHost) {
        const roleLabel = isDiningRoom(room)
          ? isHost
            ? '约饭房主'
            : '约饭入席'
          : memberTeam !== null
            ? getRoomTeamLabel(memberTeam, getRoomTeamCount(room))
            : '房主';
        joinedRooms.push({
          roomId: room.id,
          title: room.title,
          courtNote: room.courtNote,
          mode: room.mode,
          status: room.status,
          scheduledAt: room.scheduledAt ?? room.createdAt,
          roleLabel,
          isHost,
        });
      }
    }
    joinedRooms.sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt));

    return {
      ok: true,
      activity: {
        user: {
          id: target.id,
          nickname: target.nickname,
          jerseyNumber: formatJerseyNumber(target.jerseyNumber),
          avatarBg: target.avatarBg,
          avatarPreset: resolveUserAvatarPreset(target),
          ...(target.role === 'spectator'
            ? {
                isSpectator: true,
              }
            : {}),
        },
        currentDate: this.db.currentDate,
        givenRatings,
        receivedRatings,
        authoredComments,
        receivedComments,
        joinedRooms,
      },
    };
  }

  public adminCreateUser(
    actor: PublicPlayer,
    input: {
      nickname: string;
      account: string;
      password: string;
      jerseyNumber?: string;
      avatarBg?: string;
      avatarPreset?: string;
      role?: UserRole;
      canCreateDining?: boolean;
    },
  ): { ok: true; user: PublicPlayer } | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    if (!isAdminRole(actor.role)) {
      return { ok: false, status: 403, error: '仅管理员可新增账号' };
    }

    const requestedRole: UserRole = input.role ?? 'player';
    if (requestedRole === 'super_admin') {
      return { ok: false, status: 403, error: '不支持创建额外的系统超级管理员账号' };
    }
    if (requestedRole !== 'player' && requestedRole !== 'admin' && requestedRole !== 'spectator') {
      return { ok: false, status: 400, error: '无效的账号角色' };
    }
    if (requestedRole === 'admin' && actor.role !== 'super_admin') {
      return { ok: false, status: 403, error: '仅系统超级管理员可创建管理员账号' };
    }
    if (input.canCreateDining !== undefined && actor.role !== 'super_admin') {
      return { ok: false, status: 403, error: '仅系统超级管理员可指定约饭创建权限' };
    }
    if (requestedRole === 'spectator' && input.canCreateDining) {
      return { ok: false, status: 400, error: '游客身份不可开通约饭发起权限' };
    }

    const check = validateAdminCreateUserInput(
      {
        ...input,
        jerseyNumber: requestedRole === 'spectator' ? undefined : input.jerseyNumber,
      },
      this.db.users,
    );
    if (!check.valid) {
      return { ok: false, status: 400, error: check.error ?? '账号信息有误' };
    }

    const cleanNickname = input.nickname.trim().replace(/\s+/g, ' ');
    const cleanAccount = normalizeAccount(input.account);
    const { salt, hash } = hashPassword(input.password);
    const jerseyNumber =
      requestedRole === 'spectator'
        ? '--'
        : input.jerseyNumber !== undefined && input.jerseyNumber.trim() !== ''
          ? formatJerseyNumber(input.jerseyNumber)
          : this.nextJerseyNumber();
    const avatarBg =
      input.avatarBg && input.avatarBg.trim() !== ''
        ? normalizeAvatarBg(input.avatarBg)
        : undefined;
    const avatarPreset =
      requestedRole === 'spectator'
        ? normalizeAnyAvatarPreset(input.avatarPreset) ?? pickRandomSpectatorAvatarPreset()
        : normalizeCustomAvatarPreset(input.avatarPreset);

    const newUser: StoredUser = {
      id: `player_${crypto.randomUUID().slice(0, 8)}`,
      account: cleanAccount,
      nickname: cleanNickname,
      jerseyNumber,
      avatarBg,
      avatarPreset,
      role: requestedRole,
      hiddenFromRoster: false,
      canCreateDining:
        requestedRole === 'spectator'
          ? false
          : actor.role === 'super_admin'
            ? Boolean(input.canCreateDining)
            : false,
      isDefaultPassword: input.password === DEFAULT_INITIAL_PASSWORD,
      createdAt: new Date().toISOString(),
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 0,
    };

    this.db.users.push(newUser);
    this.saveToDisk();
    return { ok: true, user: toPublicPlayer(newUser) };
  }

  public adminUpdateUser(
    actor: PublicPlayer,
    targetUserId: string,
    input: {
      nickname?: string;
      account?: string;
      password?: string;
      jerseyNumber?: string;
      avatarBg?: string;
      avatarPreset?: string;
      role?: UserRole;
      canCreateDining?: boolean;
    },
  ):
    | { ok: true; user: PublicPlayer; token?: string; passwordReset: boolean }
    | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    if (!isAdminRole(actor.role)) {
      return { ok: false, status: 403, error: '仅管理员可修改账号信息' };
    }

    const target = this.db.users.find((u) => u.id === targetUserId);
    if (!target) {
      return { ok: false, status: 404, error: '目标账号不存在' };
    }

    const editPermission = canManageTargetAccount(actor, target, 'edit');
    if (!editPermission.allowed) {
      return { ok: false, status: 403, error: editPermission.reason ?? '无权修改该账号' };
    }

    const currentRole: UserRole = target.role ?? 'player';
    const changingRole = input.role !== undefined && input.role !== currentRole;
    if (changingRole) {
      const rolePermission = canManageTargetAccount(actor, target, 'change_role');
      if (!rolePermission.allowed) {
        return {
          ok: false,
          status: 403,
          error: rolePermission.reason ?? '无权变更该账号角色',
        };
      }
      if (input.role !== 'admin' && input.role !== 'player' && input.role !== 'spectator') {
        return { ok: false, status: 400, error: '仅支持在球员、游客与管理员之间切换身份' };
      }
    }

    const effectiveNextRole: UserRole = changingRole && input.role ? input.role : currentRole;

    if (effectiveNextRole === 'spectator' && input.canCreateDining === true) {
      return { ok: false, status: 400, error: '游客身份不可开通约饭发起权限' };
    }

    const changingDiningPermission =
      input.canCreateDining !== undefined &&
      Boolean(input.canCreateDining) !== Boolean(target.canCreateDining);
    if (changingDiningPermission) {
      if (actor.role !== 'super_admin') {
        return { ok: false, status: 403, error: '仅系统超级管理员可分配或撤销约饭创建权限' };
      }
      if (target.hiddenFromRoster) {
        return { ok: false, status: 400, error: '系统超级管理员不参与球手花名册约饭创建' };
      }
    }

    const keepingTargetUploadedAvatar =
      input.avatarPreset !== undefined &&
      isUploadedAvatarPreset(input.avatarPreset) &&
      normalizeUploadedAvatarPreset(input.avatarPreset) ===
        normalizeUploadedAvatarPreset(target.avatarPreset);

    if (
      input.avatarPreset !== undefined &&
      isUploadedAvatarPreset(input.avatarPreset) &&
      !keepingTargetUploadedAvatar
    ) {
      return { ok: false, status: 400, error: '不支持直接指定其他用户的自定义上传头像' };
    }

    const validationInput = {
      ...input,
      avatarPreset: keepingTargetUploadedAvatar ? undefined : input.avatarPreset,
      jerseyNumber:
        effectiveNextRole === 'spectator' || input.jerseyNumber === '--'
          ? undefined
          : input.jerseyNumber,
    };

    // Atomic validation before mutating any field
    const check = validateProfileUpdateInput(validationInput, this.db.users, target.id);
    if (!check.valid) {
      return { ok: false, status: 400, error: check.error ?? '资料格式有误' };
    }

    const previousAvatarPreset = target.avatarPreset;

    if (input.nickname !== undefined) {
      target.nickname = input.nickname.trim().replace(/\s+/g, ' ');
    }
    if (input.account !== undefined) {
      target.account = normalizeAccount(input.account);
    }
    if (input.avatarBg !== undefined) {
      target.avatarBg = input.avatarBg.trim() === '' ? undefined : normalizeAvatarBg(input.avatarBg);
    }
    if (changingRole && (input.role === 'admin' || input.role === 'player' || input.role === 'spectator')) {
      target.role = input.role;
    }
    if (effectiveNextRole === 'spectator') {
      target.jerseyNumber = '--';
      target.canCreateDining = false;
      if (input.avatarPreset !== undefined && !keepingTargetUploadedAvatar) {
        target.avatarPreset =
          input.avatarPreset.trim() === ''
            ? getDefaultSpectatorAvatarPreset(target.id || target.nickname)
            : normalizeAnyAvatarPreset(input.avatarPreset);
      } else if (!isUploadedAvatarPreset(target.avatarPreset) && !normalizeAnyAvatarPreset(target.avatarPreset)) {
        target.avatarPreset = getDefaultSpectatorAvatarPreset(target.id || target.nickname);
      }

      // When downgraded to spectator, remove from active basketball room seats & pending basketball invites
      if (changingRole) {
        const nextRooms: MatchRoom[] = [];
        for (const room of this.db.rooms) {
          if (isDiningRoom(room)) {
            nextRooms.push(room);
            continue;
          }
          const cleanedInvites = (room.invites ?? []).filter(
            (inv) => inv.inviterId !== target.id && inv.inviteeId !== target.id,
          );
          const roomWithCleanInvites: MatchRoom = {
            ...room,
            invites: cleanedInvites,
          };
          const isInRoom =
            roomWithCleanInvites.creatorId === target.id ||
            getMemberRoomTeam(roomWithCleanInvites, target.id) !== null;
          if (isInRoom) {
            const transfer = leaveRoomWithHostTransfer(roomWithCleanInvites, target.id);
            if (!transfer.dissolved && transfer.room) {
              nextRooms.push(transfer.room);
            }
          } else {
            nextRooms.push(roomWithCleanInvites);
          }
        }
        this.db.rooms = nextRooms;
      }
    } else {
      if (input.avatarPreset !== undefined && !keepingTargetUploadedAvatar) {
        target.avatarPreset =
          input.avatarPreset.trim() === ''
            ? undefined
            : normalizeCustomAvatarPreset(input.avatarPreset);
      } else if (changingRole && !isUploadedAvatarPreset(target.avatarPreset)) {
        target.avatarPreset = normalizeCustomAvatarPreset(target.avatarPreset);
      }
      if (input.jerseyNumber !== undefined && input.jerseyNumber !== '--') {
        target.jerseyNumber = formatJerseyNumber(input.jerseyNumber);
      } else if (formatJerseyNumber(target.jerseyNumber) === '--') {
        target.jerseyNumber = this.nextJerseyNumber();
      }
      if (changingDiningPermission && actor.role === 'super_admin' && !target.hiddenFromRoster) {
        target.canCreateDining = Boolean(input.canCreateDining);
      }
    }

    let rotatedToken: string | undefined;
    const passwordReset = input.password !== undefined && input.password.length > 0;
    if (passwordReset && input.password) {
      const { salt, hash } = hashPassword(input.password);
      target.passwordSalt = salt;
      target.passwordHash = hash;
      target.isDefaultPassword = input.password === DEFAULT_INITIAL_PASSWORD;
      target.tokenVersion = (target.tokenVersion ?? 0) + 1;
      if (target.id === actor.id) {
        rotatedToken = this.createSession(target.id, target.tokenVersion);
      }
    }

    this.syncUserDisplayReferences(target);
    this.saveToDisk();
    if (previousAvatarPreset !== target.avatarPreset) {
      this.cleanupUnusedUploadedAvatar(previousAvatarPreset);
    }

    return {
      ok: true,
      user: toPublicPlayer(target),
      token: rotatedToken,
      passwordReset,
    };
  }

  public adminDeleteUser(
    actor: PublicPlayer,
    targetUserId: string,
  ):
    | { ok: true; deletedUserId: string; deletedNickname: string }
    | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    if (!isAdminRole(actor.role)) {
      return { ok: false, status: 403, error: '仅管理员可删除账号' };
    }

    const targetIdx = this.db.users.findIndex((u) => u.id === targetUserId);
    if (targetIdx === -1) {
      return { ok: false, status: 404, error: '目标账号不存在' };
    }
    const target = this.db.users[targetIdx];

    const deletePermission = canManageTargetAccount(actor, target, 'delete');
    if (!deletePermission.allowed) {
      const status = target.id === actor.id ? 400 : 403;
      return { ok: false, status, error: deletePermission.reason ?? '无权删除该账号' };
    }

    // 1. Clean room invites, join requests & remove user from all match/dining rooms
    const nextRooms: MatchRoom[] = [];
    for (const room of this.db.rooms) {
      const cleanedInvites = (room.invites ?? []).filter(
        (inv) => inv.inviterId !== target.id && inv.inviteeId !== target.id,
      );
      const cleanedJoinRequests = (room.joinRequests ?? []).filter(
        (req) => req.userId !== target.id,
      );
      const roomWithCleanInvites: MatchRoom = {
        ...room,
        invites: cleanedInvites,
        ...(isDiningRoom(room) ? { joinRequests: cleanedJoinRequests } : {}),
      };

      const isInRoom =
        roomWithCleanInvites.creatorId === target.id ||
        getMemberRoomTeam(roomWithCleanInvites, target.id) !== null;

      if (isInRoom) {
        const transfer = leaveRoomWithHostTransfer(roomWithCleanInvites, target.id);
        if (!transfer.dissolved && transfer.room) {
          nextRooms.push(transfer.room);
        }
      } else {
        nextRooms.push(roomWithCleanInvites);
      }
    }
    this.db.rooms = nextRooms;

    // 1b. Anonymize deleted user inside historical archived rooms without deleting match/dining history
    if (Array.isArray(this.db.roomHistory)) {
      this.db.roomHistory = this.db.roomHistory.map((room) => ({
        ...room,
        creatorId: room.creatorId === target.id ? 'deleted' : room.creatorId,
        creatorNickname:
          room.creatorId === target.id ? DELETED_PLAYER_DISPLAY_NAME : room.creatorNickname,
        redTeam: room.redTeam.map((slot) =>
          slot && slot.userId === target.id
            ? { ...slot, userId: 'deleted', nickname: DELETED_PLAYER_DISPLAY_NAME }
            : slot,
        ),
        blueTeam: room.blueTeam.map((slot) =>
          slot && slot.userId === target.id
            ? { ...slot, userId: 'deleted', nickname: DELETED_PLAYER_DISPLAY_NAME }
            : slot,
        ),
        ...(Array.isArray(room.extraTeams)
          ? {
              extraTeams: room.extraTeams.map((team) =>
                team.map((slot) =>
                  slot && slot.userId === target.id
                    ? { ...slot, userId: 'deleted', nickname: DELETED_PLAYER_DISPLAY_NAME }
                    : slot,
                ),
              ),
            }
          : {}),
        bench: room.bench.map((sub) =>
          sub.userId === target.id
            ? { ...sub, userId: 'deleted', nickname: DELETED_PLAYER_DISPLAY_NAME }
            : sub,
        ),
        ...(Array.isArray(room.diningMembers)
          ? {
              diningMembers: room.diningMembers.map((member) =>
                member.userId === target.id
                  ? {
                      ...member,
                      userId: 'deleted',
                      nickname: DELETED_PLAYER_DISPLAY_NAME,
                      avatarBg: undefined,
                      avatarPreset: undefined,
                      role: undefined,
                      isSystemAdmin: undefined,
                    }
                  : member,
              ),
            }
          : {}),
        ...(room.matchRatings
          ? (() => {
              const cleaned: NonNullable<MatchRoom['matchRatings']> = {};
              for (const [raterId, targets] of Object.entries(room.matchRatings)) {
                if (raterId === target.id) continue;
                const filteredTargets: Record<string, { stars: number; updatedAt: string }> = {};
                for (const [tId, entry] of Object.entries(targets)) {
                  if (tId !== target.id) {
                    filteredTargets[tId] = entry;
                  }
                }
                if (Object.keys(filteredTargets).length > 0) {
                  cleaned[raterId] = filteredTargets;
                }
              }
              return Object.keys(cleaned).length > 0 ? { matchRatings: cleaned } : { matchRatings: undefined };
            })()
          : {}),
      }));
    }

    // 2. Delete ratings received on target user's own page (preserve ratings target gave to others)
    this.db.ratings = this.db.ratings.filter((r) => r.playerId !== target.id);

    // 3. Delete comments on target's own page; preserve & anonymize comments/replies on others' pages
    this.db.comments = this.db.comments
      .filter((c) => c.playerId !== target.id)
      .map((c) => {
        const nextComment: CommentRecord =
          c.authorId === target.id
            ? {
                ...c,
                authorId: 'deleted',
                authorNickname: c.anonymous ? ANONYMOUS_DISPLAY_NAME : DELETED_PLAYER_DISPLAY_NAME,
              }
            : { ...c };

        nextComment.replies = c.replies.map((rep) => {
          let updated = rep;
          if (rep.authorId === target.id) {
            updated = {
              ...updated,
              authorId: 'deleted',
              authorNickname: rep.anonymous ? ANONYMOUS_DISPLAY_NAME : DELETED_PLAYER_DISPLAY_NAME,
            };
          }
          if (rep.replyToUserId === target.id) {
            updated = {
              ...updated,
              replyToUserId: 'deleted',
              replyToNickname: DELETED_PLAYER_DISPLAY_NAME,
            };
          }
          return updated;
        });

        return nextComment;
      });

    // 3b. Clean notifications targeting or received by deleted user; anonymize notifications authored by deleted user
    if (Array.isArray(this.db.notifications)) {
      this.db.notifications = this.db.notifications
        .filter((n) => n.recipientId !== target.id && n.playerId !== target.id)
        .map((n) =>
          n.actorId === target.id
            ? {
                ...n,
                actorId: 'deleted',
                actorNickname: n.anonymous ? ANONYMOUS_DISPLAY_NAME : DELETED_PLAYER_DISPLAY_NAME,
                actorJerseyNumber: undefined,
                actorAvatarBg: undefined,
                actorAvatarPreset: undefined,
                actorRole: undefined,
                actorHiddenFromRoster: undefined,
              }
            : n,
        );
    }

    // 4. Remove user & presence (all old session tokens immediately fail getUserByToken)
    this.db.users.splice(targetIdx, 1);
    this.onlinePresence.delete(`user:${target.id}`);

    this.saveToDisk();
    this.cleanupUnusedUploadedAvatar(target.avatarPreset);
    return {
      ok: true,
      deletedUserId: target.id,
      deletedNickname: target.nickname,
    };
  }

  public isInstallBannerEnabled(): boolean {
    return this.db.installBannerEnabled !== false;
  }

  public setInstallBannerEnabled(
    actor: PublicPlayer,
    enabled: boolean,
  ):
    | { ok: true; installBannerEnabled: boolean }
    | { ok: false; status: number; error: string } {
    const liveActor = this.db.users.find((u) => u.id === actor.id);
    if (!liveActor || !isSuperAdminRole(liveActor.role)) {
      return { ok: false, status: 403, error: '仅系统超级管理员可执行此操作' };
    }
    this.db.installBannerEnabled = Boolean(enabled);
    this.saveToDisk();
    return {
      ok: true,
      installBannerEnabled: this.isInstallBannerEnabled(),
    };
  }
}

export const store = new ParkHupuStore({ asyncPersistence: true });
