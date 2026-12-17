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
import { aiStore, type AiStore } from './aiStore';
import { analyticsStore, type AnalyticsStore } from './analyticsStore';
import { AvatarFileStore, type StoredAvatarResult } from './avatarStore';
import {
  finalizeBallSpinRoomOnAutoStart,
  needsBallSpinAutoFinalize,
} from './ballSpinAutoAssign';
import { CommentImageFileStore } from './commentImageStore';
import { getHighlightsActivity } from './highlightsActivity';
import { notifyPlayerCommentMentionsInTx } from './mentionNotifyService';
import { isCommentImageReferenced, recordCommentImagesUsageInTx } from './stickerStore';
import {
  buildFallbackSummaryLeadIn,
  generateSummaryLeadInWithAi,
} from './summaryDigestService';
import { migrateMainJsonToSqlite } from './db/legacyMigration';
import {
  getAppMeta,
  getMainDbPath,
  initMainSchema,
  setAppMeta,
  upsertRoomInTx,
} from './db/mainSchema';
import {
  checkpointAndClose,
  checkpointPassive,
  openSqliteDatabase,
  toPlainRow,
  toPlainRows,
  withImmediateTransaction,
  type SqliteDb,
} from './db/sqlite';
import {
  isUploadedAvatarPreset,
  normalizeUploadedAvatarPreset,
} from '../src/shared/avatarRules';
import {
  COMMENT_IMAGE_MAX_COUNT,
  isValidCommentImageFilename,
} from '../src/shared/commentImageRules';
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
  getPreviousShanghaiDateKey,
  getRatingDateKey,
  getRoomAllStarterMembers,
  getRoomMatchDateKey,
  getRoomTeamCount,
  getRoomTeamLabel,
  getRoomTeams,
  getRoomTotalStarterSlots,
  getShanghaiClockParts,
  getShanghaiDateKey,
  getShanghaiNextMondayMidnight,
  getShanghaiWeekKeyFromDateKey,
  getShanghaiWeekRange,
  isAdminRole,
  isBenchTeamSlot,
  isDiningRoom,
  isHalfCourtBallSpinEligible,
  isRoomInBallSpinCollectingOrSelf,
  isRoomStarted,
  isRosterUser,
  isStarterTeamSlot,
  isSuperAdminRole,
  isUserInBallSpinPool,
  isValidAnyAvatarPreset,
  isValidAvatarBg,
  isValidBenchLimit,
  isValidSpectatorAvatarPreset,
  isValidTeamCount,
  isWeeklyVoteWindowOpen,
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
  repositionRoomMember,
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
  type RoomRepositionTarget,
} from '../src/shared/scoring';
import type {
  AdminActivityCommentItem,
  AdminActivityRatingItem,
  AdminActivityRoomItem,
  AdminUserAccount,
  AdminUserActivityResponse,
  BootstrapResponse,
  CommentImageRecord,
  CommentRecord,
  CommentSnapshot,
  DiningCostMode,
  DiningInviteResolveResponse,
  DiningJoinRequest,
  MatchRoom,
  PlayerPatchResponse,
  PlayerRatingRecord,
  PlayerSummary,
  PublicPlayer,
  PublicUserActivityResponse,
  ReplyRecord,
  RoomBallSpinReveal,
  RoomBallSpinSlotAssignment,
  RoomGroupingMode,
  RoomInviteRecord,
  RoomMode,
  RoomSlotMember,
  RoomStarterTeamSlot,
  RoomStatus,
  RoomTeamSlot,
  SiteFeatureFlagKey,
  SiteFeatureFlags,
  SummaryDigestCommentItem,
  SummaryDigestKind,
  SummaryDigestPersonalStats,
  SummaryDigestRecord,
  SummaryDigestRoomsSummary,
  SummaryDigestSpotlightItem,
  SummaryDigestStarBucket,
  SummaryDigestTopPlayer,
  UserNotification,
  UserRole,
  WeeklyArchive,
  WeeklyArchiveIndexItem,
  WeeklyVoteBoard,
  WeeklyVoteCandidateSummary,
  WeeklyVoteCategory,
  WeeklyVoteSummary,
  WeeklyVoteVoterInfo,
  WeeklyVoteWinnerSnapshot,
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

type UserDbRow = {
  id: string;
  account: string;
  account_norm: string;
  nickname: string;
  jersey_number: string;
  avatar_bg: string | null;
  avatar_preset: string | null;
  role: string;
  hidden_from_roster: number;
  can_create_dining: number;
  is_default_password: number;
  token_version: number;
  password_salt: string;
  password_hash: string;
  created_at: string;
};

type RatingDbRow = {
  id: string;
  week_key: string;
  rating_date: string;
  player_id: string;
  author_id: string;
  stars: number;
  anonymous: number;
  room_id: string | null;
  updated_at: string;
};

type CommentDbRow = {
  id: string;
  week_key: string;
  player_id: string;
  author_id: string;
  author_nickname: string;
  anonymous: number;
  author_stars: number | null;
  content: string;
  images_json?: string | null;
  created_at: string;
};

type ReplyDbRow = {
  id: string;
  comment_id: string;
  week_key: string;
  player_id: string;
  author_id: string;
  author_nickname: string;
  anonymous: number;
  reply_to_user_id: string | null;
  reply_to_nickname: string | null;
  content: string;
  images_json?: string | null;
  created_at: string;
};

const PER_RECIPIENT_NOTIFICATION_CAP = 100;
const BOOTSTRAP_ROOM_HISTORY_LIMIT = 80;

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
  private readonly dbPath: string;
  private readonly sqlite: SqliteDb;
  private readonly avatarFiles: AvatarFileStore;
  private readonly commentImages: CommentImageFileStore;
  private readonly analyticsStoreRef: Pick<AnalyticsStore, 'isTrackingEnabled'>;
  private readonly configuredAdminAccount: string;
  private readonly configuredAdminPassword: string;
  private readonly asyncPersistence: boolean;
  private onlinePresence = new Map<string, number>(); // presenceKey -> lastSeenMs
  private archiveIndexCache: WeeklyArchiveIndexItem[] | null = null;
  private archiveCache = new Map<string, WeeklyArchive>();
  private backgroundTimer: ReturnType<typeof setInterval> | null = null;
  private summaryDigestRunning = false;
  private closed = false;

  constructor(options?: {
    dataDir?: string;
    enableBackgroundTimer?: boolean;
    asyncPersistence?: boolean;
    adminAccount?: string;
    adminPassword?: string;
    analyticsStore?: Pick<AnalyticsStore, 'isTrackingEnabled'>;
  }) {
    this.dataDir = options?.dataDir ? path.resolve(options.dataDir) : DATA_DIR;
    this.dbPath = getMainDbPath(this.dataDir);
    this.avatarFiles = new AvatarFileStore(path.join(this.dataDir, 'avatars'));
    this.commentImages = new CommentImageFileStore(path.join(this.dataDir, 'comment-images'));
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

    // Open SQLite with Fail-Fast corruption check & WAL pragmas (never silently overwrite corrupted DB)
    this.sqlite = openSqliteDatabase(this.dbPath);
    initMainSchema(this.sqlite);
    this.initializeDatabase();
    this.ensureAdminInitialization();
    this.ensureDailyFreshness();
    if (options?.enableBackgroundTimer !== false) {
      void this.maybeRunScheduledSummaryDigest();
      this.backgroundTimer = setInterval(() => {
        if (this.closed) return;
        this.ensureDailyFreshness();
        void this.maybeRunScheduledSummaryDigest();
        const nowMs = Date.now();
        pruneAndCountOnlinePresence(this.onlinePresence, nowMs);
        this.pruneRevokedSessions(nowMs);
      }, 30_000);
      this.backgroundTimer.unref();
    }
  }

  private getCurrentDateKey(): string {
    return getAppMeta(this.sqlite, 'current_date') ?? getShanghaiDateKey();
  }

  private getCurrentWeekKey(dateKey?: string): string {
    const resolved = dateKey ?? this.getCurrentDateKey();
    return (
      getShanghaiWeekKeyFromDateKey(resolved) ||
      getShanghaiWeekKeyFromDateKey(getShanghaiDateKey())
    );
  }

  private mapUserRow(row: UserDbRow): StoredUser {
    return {
      id: row.id,
      account: row.account,
      nickname: row.nickname,
      jerseyNumber: row.jersey_number,
      ...(row.avatar_bg ? { avatarBg: row.avatar_bg } : {}),
      ...(row.avatar_preset ? { avatarPreset: row.avatar_preset } : {}),
      role: (row.role || 'player') as UserRole,
      hiddenFromRoster: Boolean(row.hidden_from_roster),
      canCreateDining: Boolean(row.can_create_dining),
      isDefaultPassword: Boolean(row.is_default_password),
      tokenVersion: Number(row.token_version ?? 0),
      passwordSalt: row.password_salt,
      passwordHash: row.password_hash,
      createdAt: row.created_at,
    };
  }

  private getAllUsers(): StoredUser[] {
    const rows = toPlainRows<UserDbRow>(
      this.sqlite.prepare('SELECT * FROM users ORDER BY rowid ASC').all(),
    );
    return rows.map((r) => this.mapUserRow(r));
  }

  private getUserById(userId: string): StoredUser | null {
    const row = toPlainRow<UserDbRow>(
      this.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(userId),
    );
    return row ? this.mapUserRow(row) : null;
  }

  private getUserByAccount(accountNorm: string): StoredUser | null {
    const row = toPlainRow<UserDbRow>(
      this.sqlite.prepare('SELECT * FROM users WHERE account_norm = ?').get(accountNorm),
    );
    return row ? this.mapUserRow(row) : null;
  }

  private upsertUserInTx(user: StoredUser): void {
    this.sqlite
      .prepare(
        `INSERT INTO users (
          id, account, account_norm, nickname, jersey_number, avatar_bg, avatar_preset,
          role, hidden_from_roster, can_create_dining, is_default_password, token_version,
          password_salt, password_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          account = excluded.account,
          account_norm = excluded.account_norm,
          nickname = excluded.nickname,
          jersey_number = excluded.jersey_number,
          avatar_bg = excluded.avatar_bg,
          avatar_preset = excluded.avatar_preset,
          role = excluded.role,
          hidden_from_roster = excluded.hidden_from_roster,
          can_create_dining = excluded.can_create_dining,
          is_default_password = excluded.is_default_password,
          token_version = excluded.token_version,
          password_salt = excluded.password_salt,
          password_hash = excluded.password_hash,
          created_at = excluded.created_at`,
      )
      .run(
        user.id,
        user.account,
        normalizeAccount(user.account),
        user.nickname,
        user.jerseyNumber,
        user.avatarBg ?? null,
        user.avatarPreset ?? null,
        user.role ?? 'player',
        user.hiddenFromRoster ? 1 : 0,
        user.canCreateDining ? 1 : 0,
        user.isDefaultPassword ? 1 : 0,
        typeof user.tokenVersion === 'number' ? Math.trunc(user.tokenVersion) : 0,
        user.passwordSalt,
        user.passwordHash,
        user.createdAt,
      );
  }

  private mapRatingRow(row: RatingDbRow): PlayerRatingRecord {
    return {
      id: row.id,
      playerId: row.player_id,
      authorId: row.author_id,
      stars: Number(row.stars),
      anonymous: Boolean(row.anonymous),
      ratingDate: row.rating_date,
      ...(row.room_id ? { roomId: row.room_id } : {}),
      updatedAt: row.updated_at,
    };
  }

  private getRatingsForWeek(weekKey: string): PlayerRatingRecord[] {
    const rows = toPlainRows<RatingDbRow>(
      this.sqlite
        .prepare('SELECT * FROM ratings WHERE week_key = ? ORDER BY rowid ASC')
        .all(weekKey),
    );
    return rows.map((r) => this.mapRatingRow(r));
  }

  private getPlayerRatingsForWeek(weekKey: string, playerId: string): PlayerRatingRecord[] {
    const rows = toPlainRows<RatingDbRow>(
      this.sqlite
        .prepare('SELECT * FROM ratings WHERE week_key = ? AND player_id = ? ORDER BY rowid ASC')
        .all(weekKey, playerId),
    );
    return rows.map((r) => this.mapRatingRow(r));
  }

  private upsertRatingInTx(rating: PlayerRatingRecord, weekKey: string): void {
    this.sqlite
      .prepare(
        `INSERT INTO ratings (
          id, week_key, rating_date, player_id, author_id, stars, anonymous, room_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          week_key = excluded.week_key,
          rating_date = excluded.rating_date,
          player_id = excluded.player_id,
          author_id = excluded.author_id,
          stars = excluded.stars,
          anonymous = excluded.anonymous,
          room_id = excluded.room_id,
          updated_at = excluded.updated_at`,
      )
      .run(
        rating.id,
        weekKey,
        getRatingDateKey(rating),
        rating.playerId,
        rating.authorId,
        rating.stars,
        rating.anonymous ? 1 : 0,
        rating.roomId ?? null,
        rating.updatedAt,
      );
  }

  private loadCommentsForWeek(weekKey: string, playerId?: string): CommentRecord[] {
    const commentRows = playerId
      ? toPlainRows<CommentDbRow>(
          this.sqlite
            .prepare(
              'SELECT * FROM comments WHERE week_key = ? AND player_id = ? ORDER BY created_at DESC, rowid DESC',
            )
            .all(weekKey, playerId),
        )
      : toPlainRows<CommentDbRow>(
          this.sqlite
            .prepare(
              'SELECT * FROM comments WHERE week_key = ? ORDER BY created_at DESC, rowid DESC',
            )
            .all(weekKey),
        );

    if (commentRows.length === 0) {
      return [];
    }

    const commentLikeRows = playerId
      ? toPlainRows<{ comment_id: string; user_id: string }>(
          this.sqlite
            .prepare(
              `SELECT cl.comment_id, cl.user_id
               FROM comment_likes cl
               JOIN comments c ON c.id = cl.comment_id
               WHERE c.week_key = ? AND c.player_id = ?
               ORDER BY cl.rowid ASC`,
            )
            .all(weekKey, playerId),
        )
      : toPlainRows<{ comment_id: string; user_id: string }>(
          this.sqlite
            .prepare(
              `SELECT cl.comment_id, cl.user_id
               FROM comment_likes cl
               JOIN comments c ON c.id = cl.comment_id
               WHERE c.week_key = ?
               ORDER BY cl.rowid ASC`,
            )
            .all(weekKey),
        );

    const commentLikesMap = new Map<string, string[]>();
    for (const row of commentLikeRows) {
      const list = commentLikesMap.get(row.comment_id) ?? [];
      list.push(row.user_id);
      commentLikesMap.set(row.comment_id, list);
    }

    const replyRows = playerId
      ? toPlainRows<ReplyDbRow>(
          this.sqlite
            .prepare(
              'SELECT * FROM replies WHERE week_key = ? AND player_id = ? ORDER BY created_at ASC, rowid ASC',
            )
            .all(weekKey, playerId),
        )
      : toPlainRows<ReplyDbRow>(
          this.sqlite
            .prepare('SELECT * FROM replies WHERE week_key = ? ORDER BY created_at ASC, rowid ASC')
            .all(weekKey),
        );

    const replyLikesMap = new Map<string, string[]>();
    if (replyRows.length > 0) {
      const replyLikeRows = playerId
        ? toPlainRows<{ reply_id: string; user_id: string }>(
            this.sqlite
              .prepare(
                `SELECT rl.reply_id, rl.user_id
                 FROM reply_likes rl
                 JOIN replies r ON r.id = rl.reply_id
                 WHERE r.week_key = ? AND r.player_id = ?
                 ORDER BY rl.rowid ASC`,
              )
              .all(weekKey, playerId),
          )
        : toPlainRows<{ reply_id: string; user_id: string }>(
            this.sqlite
              .prepare(
                `SELECT rl.reply_id, rl.user_id
                 FROM reply_likes rl
                 JOIN replies r ON r.id = rl.reply_id
                 WHERE r.week_key = ?
                 ORDER BY rl.rowid ASC`,
              )
              .all(weekKey),
          );
      for (const row of replyLikeRows) {
        const list = replyLikesMap.get(row.reply_id) ?? [];
        list.push(row.user_id);
        replyLikesMap.set(row.reply_id, list);
      }
    }

    const parseImagesJson = (raw?: string | null): CommentImageRecord[] | undefined => {
      if (!raw || typeof raw !== 'string') return undefined;
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
        const valid = parsed
          .filter(
            (img): img is CommentImageRecord =>
              Boolean(img) &&
              typeof img === 'object' &&
              isValidCommentImageFilename((img as CommentImageRecord).filename),
          )
          .slice(0, COMMENT_IMAGE_MAX_COUNT);
        return valid.length > 0 ? valid : undefined;
      } catch {
        return undefined;
      }
    };

    const repliesByComment = new Map<string, ReplyRecord[]>();
    for (const rep of replyRows) {
      const list = repliesByComment.get(rep.comment_id) ?? [];
      const repImages = parseImagesJson(rep.images_json);
      list.push({
        id: rep.id,
        commentId: rep.comment_id,
        playerId: rep.player_id,
        authorId: rep.author_id,
        authorNickname: rep.author_nickname,
        anonymous: Boolean(rep.anonymous),
        ...(rep.reply_to_user_id ? { replyToUserId: rep.reply_to_user_id } : {}),
        ...(rep.reply_to_nickname ? { replyToNickname: rep.reply_to_nickname } : {}),
        content: rep.content,
        ...(repImages ? { images: repImages } : {}),
        likedBy: replyLikesMap.get(rep.id) ?? [],
        createdAt: rep.created_at,
      });
      repliesByComment.set(rep.comment_id, list);
    }

    return commentRows.map((c) => {
      const cImages = parseImagesJson(c.images_json);
      return {
        id: c.id,
        playerId: c.player_id,
        authorId: c.author_id,
        authorNickname: c.author_nickname,
        anonymous: Boolean(c.anonymous),
        authorStars: c.author_stars !== null ? Number(c.author_stars) : null,
        content: c.content,
        ...(cImages ? { images: cImages } : {}),
        likedBy: commentLikesMap.get(c.id) ?? [],
        replies: repliesByComment.get(c.id) ?? [],
        createdAt: c.created_at,
      };
    });
  }

  private getActiveRooms(): MatchRoom[] {
    const rows = toPlainRows<{ payload_json: string }>(
      this.sqlite
        .prepare("SELECT payload_json FROM rooms WHERE status != 'ended' ORDER BY rowid DESC")
        .all(),
    );
    return rows.map((r) => JSON.parse(r.payload_json) as MatchRoom);
  }

  private getHistoryRooms(limit?: number): MatchRoom[] {
    const rows =
      typeof limit === 'number'
        ? toPlainRows<{ payload_json: string }>(
            this.sqlite
              .prepare(
                "SELECT payload_json FROM rooms WHERE status = 'ended' ORDER BY sort_ts DESC, rowid DESC LIMIT ?",
              )
              .all(limit),
          )
        : toPlainRows<{ payload_json: string }>(
            this.sqlite
              .prepare(
                "SELECT payload_json FROM rooms WHERE status = 'ended' ORDER BY sort_ts DESC, rowid DESC",
              )
              .all(),
          );
    return rows.map((r) => JSON.parse(r.payload_json) as MatchRoom);
  }

  private getActiveRoomById(roomId: string): MatchRoom | null {
    const row = toPlainRow<{ payload_json: string }>(
      this.sqlite
        .prepare("SELECT payload_json FROM rooms WHERE id = ? AND status != 'ended'")
        .get(roomId),
    );
    return row ? (JSON.parse(row.payload_json) as MatchRoom) : null;
  }

  private getEndedRoomById(roomId: string): MatchRoom | null {
    const row = toPlainRow<{ payload_json: string }>(
      this.sqlite
        .prepare("SELECT payload_json FROM rooms WHERE id = ? AND status = 'ended'")
        .get(roomId),
    );
    return row ? (JSON.parse(row.payload_json) as MatchRoom) : null;
  }

  private saveRoomInTx(room: MatchRoom): void {
    upsertRoomInTx(this.sqlite, room);
  }

  private deleteRoomRowInTx(roomId: string): void {
    this.sqlite.prepare('DELETE FROM rooms WHERE id = ?').run(roomId);
  }

  private parseNotificationRow(row: { read: number; payload_json: string }): UserNotification {
    const parsed = JSON.parse(row.payload_json) as UserNotification;
    parsed.read = Boolean(row.read);
    return parsed;
  }

  private upsertNotificationRowInTx(n: UserNotification): void {
    this.sqlite
      .prepare(
        `INSERT INTO notifications (
          id, recipient_id, kind, actor_id, player_id, room_id, comment_id, reply_id,
          week_key, post_id, read, is_mock, created_at, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          recipient_id = excluded.recipient_id,
          kind = excluded.kind,
          actor_id = excluded.actor_id,
          player_id = excluded.player_id,
          room_id = excluded.room_id,
          comment_id = excluded.comment_id,
          reply_id = excluded.reply_id,
          week_key = excluded.week_key,
          post_id = excluded.post_id,
          read = excluded.read,
          is_mock = excluded.is_mock,
          created_at = excluded.created_at,
          payload_json = excluded.payload_json`,
      )
      .run(
        n.id,
        n.recipientId,
        n.kind,
        n.actorId,
        n.playerId,
        n.roomId ?? null,
        n.commentId ?? null,
        n.replyId ?? null,
        n.weekKey ?? null,
        n.postId ?? null,
        n.read ? 1 : 0,
        n.isMock ? 1 : 0,
        n.createdAt,
        JSON.stringify(n),
      );
  }

  private pruneRecipientNotificationsInTx(recipientId: string): void {
    this.sqlite
      .prepare(
        `DELETE FROM notifications
         WHERE recipient_id = ?
           AND id NOT IN (
             SELECT id FROM notifications
             WHERE recipient_id = ?
             ORDER BY created_at DESC, rowid DESC
             LIMIT ?
           )`,
      )
      .run(recipientId, recipientId, PER_RECIPIENT_NOTIFICATION_CAP);
  }

  private countUnreadNotifications(recipientId: string): number {
    const row = toPlainRow<{ cnt: number }>(
      this.sqlite
        .prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE recipient_id = ? AND read = 0')
        .get(recipientId),
    );
    return Number(row?.cnt ?? 0);
  }

  private pruneRevokedSessions(nowMs: number = Date.now()): void {
    if (this.closed) return;
    this.sqlite.prepare('DELETE FROM revoked_sessions WHERE exp_ms <= ?').run(nowMs);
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

  private seedInitialDatabaseInTx(fresh: DatabaseSchema): void {
    const currentDate = fresh.currentDate || getShanghaiDateKey();
    const currentWeekKey =
      getShanghaiWeekKeyFromDateKey(currentDate) ||
      getShanghaiWeekKeyFromDateKey(getShanghaiDateKey());

    setAppMeta(this.sqlite, 'current_date', currentDate);
    setAppMeta(
      this.sqlite,
      'jersey_seed_version',
      String(fresh.jerseySeedVersion ?? CURRENT_JERSEY_SEED_VERSION),
    );
    setAppMeta(
      this.sqlite,
      'install_banner_enabled',
      fresh.installBannerEnabled === false ? '0' : '1',
    );

    for (const u of fresh.users) {
      this.upsertUserInTx(u);
    }

    for (const r of fresh.ratings) {
      const rDate = getRatingDateKey(r);
      const rWeek = getShanghaiWeekKeyFromDateKey(rDate) || currentWeekKey;
      this.upsertRatingInTx({ ...r, ratingDate: rDate }, rWeek);
    }

    const insertComment = this.sqlite.prepare(
      `INSERT OR REPLACE INTO comments (
        id, week_key, player_id, author_id, author_nickname, anonymous, author_stars, content, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertCommentLike = this.sqlite.prepare(
      'INSERT OR IGNORE INTO comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)',
    );
    const insertReply = this.sqlite.prepare(
      `INSERT OR REPLACE INTO replies (
        id, comment_id, week_key, player_id, author_id, author_nickname, anonymous,
        reply_to_user_id, reply_to_nickname, content, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertReplyLike = this.sqlite.prepare(
      'INSERT OR IGNORE INTO reply_likes (reply_id, user_id, created_at) VALUES (?, ?, ?)',
    );

    for (let i = fresh.comments.length - 1; i >= 0; i -= 1) {
      const c = fresh.comments[i];
      insertComment.run(
        c.id,
        currentWeekKey,
        c.playerId,
        c.authorId,
        c.authorNickname,
        c.anonymous ? 1 : 0,
        typeof c.authorStars === 'number' ? c.authorStars : null,
        c.content,
        c.createdAt,
      );
      for (const uid of c.likedBy ?? []) {
        if (uid) insertCommentLike.run(c.id, uid, c.createdAt);
      }
      for (const rep of c.replies ?? []) {
        insertReply.run(
          rep.id,
          c.id,
          currentWeekKey,
          rep.playerId ?? c.playerId,
          rep.authorId,
          rep.authorNickname,
          rep.anonymous ? 1 : 0,
          rep.replyToUserId ?? null,
          rep.replyToNickname ?? null,
          rep.content,
          rep.createdAt,
        );
        for (const uid of rep.likedBy ?? []) {
          if (uid) insertReplyLike.run(rep.id, uid, rep.createdAt);
        }
      }
    }

    for (let i = fresh.rooms.length - 1; i >= 0; i -= 1) {
      this.saveRoomInTx(fresh.rooms[i]);
    }
    for (const hist of fresh.roomHistory ?? []) {
      const normalized = hist.status === 'ended' ? hist : { ...hist, status: 'ended' as const };
      this.saveRoomInTx(normalized);
    }

    const notifs = fresh.notifications ?? [];
    for (let i = notifs.length - 1; i >= 0; i -= 1) {
      this.upsertNotificationRowInTx(notifs[i]);
    }
    setAppMeta(this.sqlite, 'migrated_main_json', '1');
    setAppMeta(this.sqlite, 'migrated_archives_json', '1');
  }

  private migrateJerseySeeds(): void {
    const currentVer = Number(getAppMeta(this.sqlite, 'jersey_seed_version') ?? '0');
    if (currentVer === CURRENT_JERSEY_SEED_VERSION) {
      return;
    }

    withImmediateTransaction(this.sqlite, () => {
      const users = this.getAllUsers();
      for (const seed of DEFAULT_PLAYER_SEEDS) {
        const existing = users.find(
          (u) =>
            u.nickname.trim().toLowerCase() === seed.nickname.trim().toLowerCase() ||
            normalizeAccount(u.account) === normalizeAccount(seed.account),
        );
        if (existing) {
          existing.jerseyNumber = formatJerseyNumber(seed.jerseyNumber);
          this.upsertUserInTx(existing);
        } else {
          const { salt, hash } = hashPassword(DEFAULT_INITIAL_PASSWORD);
          const created: StoredUser = {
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
          };
          users.push(created);
          this.upsertUserInTx(created);
        }
      }

      for (const user of users) {
        const formatted = formatJerseyNumber(user.jerseyNumber);
        if (user.jerseyNumber !== formatted) {
          user.jerseyNumber = formatted;
          this.upsertUserInTx(user);
        }
      }

      const byId = new Map(users.map((u) => [u.id, u]));
      for (const room of this.getActiveRooms()) {
        let touched = false;
        for (const slot of room.redTeam) {
          if (slot && byId.has(slot.userId)) {
            slot.jerseyNumber = byId.get(slot.userId)!.jerseyNumber;
            touched = true;
          }
        }
        for (const slot of room.blueTeam) {
          if (slot && byId.has(slot.userId)) {
            slot.jerseyNumber = byId.get(slot.userId)!.jerseyNumber;
            touched = true;
          }
        }
        for (const extraTeam of room.extraTeams ?? []) {
          for (const slot of extraTeam) {
            if (slot && byId.has(slot.userId)) {
              slot.jerseyNumber = byId.get(slot.userId)!.jerseyNumber;
              touched = true;
            }
          }
        }
        for (const sub of room.bench) {
          if (byId.has(sub.userId)) {
            sub.jerseyNumber = byId.get(sub.userId)!.jerseyNumber;
            touched = true;
          }
        }
        for (const inv of room.invites ?? []) {
          if (byId.has(inv.inviteeId)) {
            inv.inviteeJerseyNumber = byId.get(inv.inviteeId)!.jerseyNumber;
            touched = true;
          }
        }
        if (touched) {
          this.saveRoomInTx(room);
        }
      }

      setAppMeta(this.sqlite, 'jersey_seed_version', String(CURRENT_JERSEY_SEED_VERSION));
    });
  }

  private initializeDatabase(): void {
    // Idempotently auto-migrate legacy park-hupu-db.json & archives/*.json if present
    migrateMainJsonToSqlite(this.sqlite, this.dataDir);

    const countRow = toPlainRow<{ cnt: number }>(
      this.sqlite.prepare('SELECT COUNT(*) AS cnt FROM users').get(),
    );
    const userCount = Number(countRow?.cnt ?? 0);

    if (userCount === 0) {
      const fresh = createInitialDatabase();
      withImmediateTransaction(this.sqlite, () => {
        this.seedInitialDatabaseInTx(fresh);
      });
      return;
    }

    if (
      !getAppMeta(this.sqlite, 'current_date') ||
      getAppMeta(this.sqlite, 'migrated_main_json') !== '1' ||
      getAppMeta(this.sqlite, 'migrated_archives_json') !== '1'
    ) {
      withImmediateTransaction(this.sqlite, () => {
        if (!getAppMeta(this.sqlite, 'current_date')) {
          setAppMeta(this.sqlite, 'current_date', getShanghaiDateKey());
        }
        setAppMeta(this.sqlite, 'migrated_main_json', '1');
        setAppMeta(this.sqlite, 'migrated_archives_json', '1');
      });
    }
    this.migrateJerseySeeds();
  }

  private resolveSystemAdminAccount(users: StoredUser[], preferred?: string): string {
    const candidates = [
      preferred ? normalizeAccount(preferred) : this.configuredAdminAccount,
      'YADMIN',
      'ADMIN',
      'SUPER_ADMIN',
    ].filter((c) => /^[A-Za-z0-9_]{2,20}$/.test(c));
    for (const candidate of candidates) {
      if (!users.some((u) => normalizeAccount(u.account) === candidate)) {
        return candidate;
      }
    }
    return `SYS_ADMIN_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  }

  private resolveSystemAdminNickname(users: StoredUser[]): string {
    const candidates = ['超级管理员', '系统超级管理员', '园区超管'];
    for (const nick of candidates) {
      if (!users.some((u) => u.nickname.trim().toLowerCase() === nick.toLowerCase())) {
        return nick;
      }
    }
    return `超级管理员_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  }

  private ensureAdminInitialization(): void {
    const prevMigrationVersion = Number(getAppMeta(this.sqlite, 'admin_migration_version') ?? '0');
    const existingSuperRow = toPlainRow<UserDbRow>(
      this.sqlite
        .prepare("SELECT * FROM users WHERE role = 'super_admin' AND hidden_from_roster = 1 LIMIT 1")
        .get(),
    );

    if (prevMigrationVersion === CURRENT_ADMIN_MIGRATION_VERSION && existingSuperRow) {
      return;
    }

    withImmediateTransaction(this.sqlite, () => {
      const users = this.getAllUsers();

      if (prevMigrationVersion < 1) {
        for (const user of users) {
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
          this.upsertUserInTx(user);
        }
      }

      const existingSuperAdmin = users.find(
        (u) => u.role === 'super_admin' && u.hiddenFromRoster,
      );

      if (!existingSuperAdmin) {
        const { salt, hash } = hashPassword(this.configuredAdminPassword);
        const adminUser: StoredUser = {
          id: 'system_super_admin',
          account: this.resolveSystemAdminAccount(users),
          nickname: this.resolveSystemAdminNickname(users),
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
        this.upsertUserInTx(adminUser);
      } else if (prevMigrationVersion < CURRENT_ADMIN_MIGRATION_VERSION) {
        const { salt, hash } = hashPassword(this.configuredAdminPassword);
        const otherUsers = users.filter((u) => u.id !== existingSuperAdmin.id);
        if (!otherUsers.some((u) => normalizeAccount(u.account) === this.configuredAdminAccount)) {
          existingSuperAdmin.account = this.configuredAdminAccount;
        }
        existingSuperAdmin.passwordSalt = salt;
        existingSuperAdmin.passwordHash = hash;
        existingSuperAdmin.isDefaultPassword =
          this.configuredAdminPassword === DEFAULT_INITIAL_PASSWORD;
        existingSuperAdmin.tokenVersion = (existingSuperAdmin.tokenVersion ?? 0) + 1;
        this.upsertUserInTx(existingSuperAdmin);
      }

      setAppMeta(this.sqlite, 'admin_migration_version', String(CURRENT_ADMIN_MIGRATION_VERSION));
    });
  }

  public flushSync(): void {
    if (this.closed) return;
    checkpointPassive(this.sqlite);
  }

  public getSqliteDb(): SqliteDb {
    return this.sqlite;
  }

  public getDataDir(): string {
    return this.dataDir;
  }

  public getPublicUserSnapshot(userId: string): PublicPlayer | null {
    const u = this.getUserById(userId);
    return u ? toPublicPlayer(u) : null;
  }

  public getPublicUserSnapshotMap(userIds: Iterable<string>): Map<string, PublicPlayer> {
    const map = new Map<string, PublicPlayer>();
    for (const id of userIds) {
      if (!id || id === 'anonymous' || map.has(id)) continue;
      const u = this.getUserById(id);
      if (u) map.set(id, toPublicPlayer(u));
    }
    return map;
  }

  public validateHighlightCommentImages(
    rawImages?: CommentImageRecord[],
  ): { ok: true; images: CommentImageRecord[] } | { ok: false; error: string } {
    return this.sanitizeIncomingCommentImages(rawImages);
  }

  public getCommentImageStore(): CommentImageFileStore {
    return this.commentImages;
  }

  public removeCommentImageFile(filename?: string | null): void {
    if (!filename) return;
    if (isCommentImageReferenced(this.sqlite, filename)) return;
    this.commentImages.remove(filename);
  }

  public pushHighlightNotificationInTx(input: Omit<UserNotification, 'id' | 'read'>): void {
    this.pushNotification(input);
  }

  public syncHighlightLikeNotificationInTx(params: {
    recipientId: string;
    actor: PublicPlayer;
    postId: string;
    postTitle: string;
    commentId?: string;
    replyId?: string;
    targetType: 'post' | 'comment' | 'reply';
    quoteContent: string;
    liked: boolean;
    nowIso: string;
  }): void {
    const {
      recipientId,
      actor,
      postId,
      postTitle,
      commentId,
      replyId,
      targetType,
      quoteContent,
      liked,
      nowIso,
    } = params;
    if (!recipientId || recipientId === 'anonymous' || recipientId === actor.id) return;
    if (!this.getUserById(recipientId)) return;

    const existingRow =
      targetType === 'reply'
        ? toPlainRow<{ read: number; payload_json: string }>(
            this.sqlite
              .prepare(
                `SELECT read, payload_json FROM notifications
                 WHERE recipient_id = ? AND kind = 'highlight_like' AND post_id = ? AND comment_id = ? AND reply_id = ?
                 ORDER BY created_at DESC, rowid DESC LIMIT 1`,
              )
              .get(recipientId, postId, commentId ?? '', replyId ?? ''),
          )
        : targetType === 'comment'
          ? toPlainRow<{ read: number; payload_json: string }>(
              this.sqlite
                .prepare(
                  `SELECT read, payload_json FROM notifications
                   WHERE recipient_id = ? AND kind = 'highlight_like' AND post_id = ? AND comment_id = ? AND reply_id IS NULL
                   ORDER BY created_at DESC, rowid DESC LIMIT 1`,
                )
                .get(recipientId, postId, commentId ?? ''),
            )
          : toPlainRow<{ read: number; payload_json: string }>(
              this.sqlite
                .prepare(
                  `SELECT read, payload_json FROM notifications
                   WHERE recipient_id = ? AND kind = 'highlight_like' AND post_id = ? AND comment_id IS NULL AND reply_id IS NULL
                   ORDER BY created_at DESC, rowid DESC LIMIT 1`,
                )
                .get(recipientId, postId),
            );

    if (liked) {
      const storedActor = this.getUserById(actor.id);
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

      if (existingRow) {
        const existing = this.parseNotificationRow(existingRow);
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
          postId,
          postTitle,
          ...(commentId ? { commentId } : {}),
          ...(replyId ? { replyId } : {}),
          targetType,
          likeCount: nextIds.length,
          likedActorIds: nextIds,
          quoteContent: quoteContent.slice(0, 60),
          read: false,
          createdAt: nowIso,
        };
        this.sqlite.prepare('DELETE FROM notifications WHERE id = ?').run(existing.id);
        this.upsertNotificationRowInTx(updated);
      } else {
        const created: UserNotification = {
          id: `ntf_${crypto.randomUUID().slice(0, 10)}`,
          recipientId,
          kind: 'highlight_like',
          actorId: actor.id,
          actorNickname,
          actorJerseyNumber,
          actorAvatarBg,
          actorAvatarPreset,
          actorRole,
          actorHiddenFromRoster,
          playerId: '',
          playerNickname: '',
          postId,
          postTitle,
          ...(commentId ? { commentId } : {}),
          ...(replyId ? { replyId } : {}),
          targetType,
          likeCount: 1,
          likedActorIds: [actor.id],
          quoteContent: quoteContent.slice(0, 60),
          read: false,
          createdAt: nowIso,
        };
        this.upsertNotificationRowInTx(created);
        this.pruneRecipientNotificationsInTx(recipientId);
      }
      return;
    }

    if (!existingRow) return;
    const existing = this.parseNotificationRow(existingRow);
    const prevIds = Array.isArray(existing.likedActorIds)
      ? existing.likedActorIds
      : existing.actorId
        ? [existing.actorId]
        : [];
    const nextIds = prevIds.filter((id) => id !== actor.id);
    const nextCount = Array.isArray(existing.likedActorIds)
      ? nextIds.length
      : Math.max(0, (existing.likeCount ?? prevIds.length) - 1);
    if (nextCount <= 0) {
      this.sqlite.prepare('DELETE FROM notifications WHERE id = ?').run(existing.id);
      return;
    }
    existing.likedActorIds = nextIds;
    existing.likeCount = nextCount;
    if (existing.actorId === actor.id && nextIds.length > 0) {
      const nextActor = this.getUserById(nextIds[0]);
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
    this.upsertNotificationRowInTx(existing);
  }

  public deleteHighlightNotificationsInTx(
    postId: string,
    options?: { commentId?: string; replyId?: string },
  ): void {
    if (options?.replyId) {
      this.sqlite
        .prepare('DELETE FROM notifications WHERE post_id = ? AND reply_id = ?')
        .run(postId, options.replyId);
      return;
    }
    if (options?.commentId) {
      this.sqlite
        .prepare('DELETE FROM notifications WHERE post_id = ? AND comment_id = ?')
        .run(postId, options.commentId);
      return;
    }
    this.sqlite.prepare('DELETE FROM notifications WHERE post_id = ?').run(postId);
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.backgroundTimer) {
      clearInterval(this.backgroundTimer);
      this.backgroundTimer = null;
    }
    checkpointAndClose(this.sqlite);
  }

  private nextJerseyNumber(): string {
    const rosterUsers = this.getAllUsers().filter((u) => isRosterUser(u));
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

  private buildAndWriteWeeklyArchiveInTx(
    prevWeekKey: string,
    prevDateKey: string,
  ): {
    archive: WeeklyArchive;
    settlementTargets: Array<{ playerId: string; playerNickname: string; rank: number; averageScore: number }>;
  } | null {
    if (!ARCHIVE_WEEK_KEY_RE.test(prevWeekKey)) return null;

    const existingArchive = this.sqlite
      .prepare('SELECT 1 FROM weekly_archives WHERE week_key = ? LIMIT 1')
      .get(prevWeekKey);
    if (existingArchive) {
      return null;
    }

    const prevRatings = this.getRatingsForWeek(prevWeekKey);
    const prevComments = this.loadCommentsForWeek(prevWeekKey);
    const prevVoteCountRow = toPlainRow<{ cnt: number }>(
      this.sqlite
        .prepare('SELECT COUNT(1) AS cnt FROM weekly_votes WHERE week_key = ?')
        .get(prevWeekKey),
    );
    const prevVoteCount = prevVoteCountRow?.cnt ?? 0;
    if (prevRatings.length === 0 && prevComments.length === 0 && prevVoteCount === 0) return null;

    const allUsers = this.getAllUsers();
    const usersById = new Map(allUsers.map((u) => [u.id, u]));
    const rosterUsers = allUsers.filter((u) => isRosterUser(u));
    const ratingsByPlayer = new Map<string, PlayerRatingRecord[]>();
    const distinctRaters = new Set<string>();
    for (const r of prevRatings) {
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
    for (const c of prevComments) {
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
        ...(c.images && c.images.length > 0 ? { images: c.images } : {}),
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
        prevDateKey,
      ),
    );
    const rankedPlayers = sortLeaderboard(summaries, 'highest');

    const topComments = flatComments
      .sort((a, b) => {
        if (b.likeCount !== a.likeCount) return b.likeCount - a.likeCount;
        return b.createdAt.localeCompare(a.createdAt);
      })
      .slice(0, 10);

    const voteSnapshot = this.buildWeeklyVoteArchiveSnapshotInTx(prevWeekKey, summaries, usersById);

    const range = getShanghaiWeekRange(prevWeekKey);
    const archive: WeeklyArchive = {
      weekKey: prevWeekKey,
      range,
      raterCount: distinctRaters.size,
      ratingCount: prevRatings.length,
      players: rankedPlayers,
      topComments,
      ...(voteSnapshot ? { weeklyVotes: voteSnapshot } : {}),
    };

    this.sqlite
      .prepare(
        `INSERT OR IGNORE INTO weekly_archives (
          week_key, range_start, range_end, rater_count, rating_count, archive_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        prevWeekKey,
        range.start,
        range.end,
        archive.raterCount,
        archive.ratingCount,
        JSON.stringify(archive),
        new Date().toISOString(),
      );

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
    const rows = toPlainRows<{
      week_key: string;
      range_start: string;
      range_end: string;
      rating_count: number;
    }>(
      this.sqlite
        .prepare(
          'SELECT week_key, range_start, range_end, rating_count FROM weekly_archives ORDER BY week_key DESC',
        )
        .all(),
    );
    const items: WeeklyArchiveIndexItem[] = rows.map((row) => ({
      weekKey: row.week_key,
      range: { start: row.range_start, end: row.range_end },
      ratingCount: Number(row.rating_count ?? 0),
    }));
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
      this.cacheWeeklyArchive(cached);
      return cached;
    }
    const row = toPlainRow<{ archive_json: string }>(
      this.sqlite
        .prepare('SELECT archive_json FROM weekly_archives WHERE week_key = ?')
        .get(cleanKey),
    );
    if (!row?.archive_json) {
      return null;
    }
    try {
      const parsed = JSON.parse(row.archive_json) as WeeklyArchive;
      if (!parsed || parsed.weekKey !== cleanKey || !Array.isArray(parsed.players)) {
        return null;
      }
      this.cacheWeeklyArchive(parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  public getPreviousWeeklyArchive(): WeeklyArchive | null {
    const index = this.listWeeklyArchives();
    if (index.length === 0) return null;
    return this.getWeeklyArchive(index[0].weekKey);
  }

  public getRecentComments(options?: {
    days?: number;
    playerId?: string;
    limit?: number;
  }): CommentRecord[] {
    const days = Math.max(1, Math.min(90, Math.trunc(options?.days ?? 14)));
    const limit = Math.max(1, Math.min(500, Math.trunc(options?.limit ?? 200)));
    const cutoffIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const playerId = typeof options?.playerId === 'string' ? options.playerId.trim() : '';

    interface RecentCommentRow {
      id: string;
      player_id: string;
      author_id: string;
      author_nickname: string;
      anonymous: number;
      author_stars: number | null;
      content: string;
      created_at: string;
    }

    const rows = playerId
      ? toPlainRows<RecentCommentRow>(
          this.sqlite
            .prepare(
              `SELECT id, player_id, author_id, author_nickname, anonymous, author_stars, content, created_at
               FROM comments
               WHERE player_id = ? AND created_at >= ?
               ORDER BY created_at DESC
               LIMIT ?`,
            )
            .all(playerId, cutoffIso, limit),
        )
      : toPlainRows<RecentCommentRow>(
          this.sqlite
            .prepare(
              `SELECT id, player_id, author_id, author_nickname, anonymous, author_stars, content, created_at
               FROM comments
               WHERE created_at >= ?
               ORDER BY created_at DESC
               LIMIT ?`,
            )
            .all(cutoffIso, limit),
        );

    if (rows.length === 0) return [];

    const likeStmt = this.sqlite.prepare('SELECT user_id FROM comment_likes WHERE comment_id = ?');
    return rows.map((row) => {
      const anonymous = Boolean(row.anonymous);
      const likes = toPlainRows<{ user_id: string }>(likeStmt.all(row.id)).map((r) => r.user_id);
      return {
        id: row.id,
        playerId: row.player_id,
        authorId: anonymous ? 'anonymous' : row.author_id,
        authorNickname: anonymous ? ANONYMOUS_DISPLAY_NAME : row.author_nickname,
        anonymous,
        authorStars: typeof row.author_stars === 'number' ? row.author_stars : null,
        content: row.content,
        createdAt: row.created_at,
        likedBy: likes,
        replies: [],
      };
    });
  }

  public ensureDailyFreshness(now: Date = new Date()): boolean {
    const todayKey = getShanghaiDateKey(now);
    const storedDateBefore = this.getCurrentDateKey();
    const needsWeeklyReset = shouldResetWeeklyData(storedDateBefore, now);
    const needsDateAdvance = !needsWeeklyReset && storedDateBefore !== todayKey;

    const activeRoomsProbe = this.getActiveRooms();
    const expiredProbe = archiveExpiredRooms(activeRoomsProbe, now);
    const hasAutoStart = expiredProbe.activeRooms.some((room) => shouldAutoStartRoom(room, now));

    if (!needsWeeklyReset && !needsDateAdvance && expiredProbe.archivedRooms.length === 0 && !hasAutoStart) {
      return false;
    }

    let committedArchive: WeeklyArchive | null = null;
    const txChanged = withImmediateTransaction(this.sqlite, () => {
      let changed = false;
      const storedCurrentDate = this.getCurrentDateKey();

      // 每周一 0 点先永久归档上周榜单快照，保留原始 ratings/comments 永久入库（按 week_key 隔离），
      // 仅更新 current_date、清理旧非活跃通知并向达标球手推送周榜结算通知
      if (shouldResetWeeklyData(storedCurrentDate, now)) {
        const prevWeekKey = getShanghaiWeekKeyFromDateKey(storedCurrentDate);
        const archivedResult = prevWeekKey
          ? this.buildAndWriteWeeklyArchiveInTx(prevWeekKey, storedCurrentDate)
          : null;
        if (archivedResult) {
          committedArchive = archivedResult.archive;
        }

        setAppMeta(this.sqlite, 'current_date', todayKey);

        // 周一 0 点重置时保留仍处于活跃 rooms 中的房间邀请/申请通知，以及永久集锦社区通知；
        // 周一结算通知已合并升级至周一 06:00「上周评分总结」（含 AI 导语与周最佳/周最黑），避免 0 点与 6 点重复打扰
        this.sqlite
          .prepare(
            `DELETE FROM notifications
             WHERE NOT (
               (
                 kind IN ('room_invite', 'dining_application')
                 AND room_id IS NOT NULL
                 AND EXISTS (
                   SELECT 1 FROM rooms r WHERE r.id = notifications.room_id AND r.status != 'ended'
                 )
               )
               OR kind IN ('highlight_like', 'highlight_comment', 'highlight_reply', 'highlight_mention')
             )`,
          )
          .run();

        changed = true;
      } else if (storedCurrentDate !== todayKey) {
        setAppMeta(this.sqlite, 'current_date', todayKey);
        changed = true;
      }

      // 开打满 2 小时后自动结束并归档到约球记录（全量永久留存，不再截断）
      const activeRoomsNow = this.getActiveRooms();
      const { activeRooms, archivedRooms } = archiveExpiredRooms(activeRoomsNow, now);
      const nowIso = now.toISOString();
      if (archivedRooms.length > 0) {
        for (const archivedRoom of archivedRooms) {
          const finalArchived = needsBallSpinAutoFinalize(archivedRoom)
            ? finalizeBallSpinRoomOnAutoStart(
                archivedRoom,
                archivedRoom.startedAt ?? nowIso,
              )
            : archivedRoom;
          this.saveRoomInTx(finalArchived);
          this.removePendingRoomNotifications(finalArchived.id);
          this.pushPostMatchRateNotifications(
            finalArchived,
            finalArchived.endedAt ?? nowIso,
          );
        }
        changed = true;
      }

      // 到达预计开打时间后自动切换为进行中（半场转球房同步自动分队），并对已开打但仍残留大池的存量房自动自愈
      for (const room of activeRooms) {
        const autoStarting = shouldAutoStartRoom(room, now);
        const needsSpinHeal =
          (autoStarting || room.status === 'playing') && needsBallSpinAutoFinalize(room);
        if (autoStarting || needsSpinHeal) {
          let nextRoom = needsSpinHeal ? finalizeBallSpinRoomOnAutoStart(room, nowIso) : room;
          if (autoStarting) {
            nextRoom = {
              ...nextRoom,
              status: 'playing',
              startedAt: nextRoom.startedAt ?? nextRoom.scheduledAt ?? nowIso,
              invites: [],
            };
          }
          this.saveRoomInTx(nextRoom);
          if (autoStarting) {
            this.removePendingRoomNotifications(nextRoom.id);
          }
          changed = true;
        }
      }

      return changed;
    });

    if (committedArchive) {
      this.archiveIndexCache = null;
      this.cacheWeeklyArchive(committedArchive);
    }

    return txChanged;
  }

  public resolveSession(
    token: string | undefined,
    nowMs: number = Date.now(),
  ): { user: PublicPlayer; payload: VerifiedSessionPayload; refreshedToken?: string } | null {
    if (!token) return null;
    const payload = verifySignedSessionToken(token, nowMs);
    if (!payload) return null;
    const revoked = this.sqlite
      .prepare('SELECT 1 FROM revoked_sessions WHERE jti = ? AND exp_ms > ? LIMIT 1')
      .get(payload.jti, nowMs);
    if (revoked) return null;
    const user = this.getUserById(payload.uid);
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
      this.sqlite
        .prepare(
          `INSERT INTO revoked_sessions (jti, exp_ms) VALUES (?, ?)
           ON CONFLICT(jti) DO UPDATE SET exp_ms = MAX(revoked_sessions.exp_ms, excluded.exp_ms)`,
        )
        .run(payload.jti, payload.exp);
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

    const user = this.getUserByAccount(cleanAccount);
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

    const users = this.getAllUsers();
    const user =
      target === 'super_admin'
        ? users.find((u) => u.role === 'super_admin')
        : users.find(
            (u) =>
              normalizeAccount(u.account) === 'YY01' &&
              (u.role ?? 'player') === 'player' &&
              !u.hiddenFromRoster,
          ) ??
          users.find(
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
    const existingUsers = this.getAllUsers();
    const check = validateRegistrationInput(input, existingUsers);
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

    withImmediateTransaction(this.sqlite, () => {
      this.upsertUserInTx(newUser);
    });

    const token = this.createSession(newUser.id, newUser.tokenVersion ?? 0);
    return { ok: true, token, user: toPublicPlayer(newUser, { includeSelfMeta: true }) };
  }

  public switchToPlayer(
    user: PublicPlayer,
  ): { ok: true; user: PublicPlayer } | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    const stored = this.getUserById(user.id);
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

    withImmediateTransaction(this.sqlite, () => {
      this.upsertUserInTx(stored);
      this.syncUserDisplayReferences(stored);
    });
    return { ok: true, user: toPublicPlayer(stored, { includeSelfMeta: true }) };
  }

  private syncUserDisplayReferences(stored: StoredUser): void {
    const resolvedPreset = resolveUserAvatarPreset(stored);
    const resolvedRole: UserRole = stored.role ?? 'player';

    // Sync nickname inside non-anonymous comments and replies
    this.sqlite
      .prepare('UPDATE comments SET author_nickname = ? WHERE author_id = ? AND anonymous = 0')
      .run(stored.nickname, stored.id);
    this.sqlite
      .prepare('UPDATE replies SET author_nickname = ? WHERE author_id = ? AND anonymous = 0')
      .run(stored.nickname, stored.id);
    this.sqlite
      .prepare('UPDATE replies SET reply_to_nickname = ? WHERE reply_to_user_id = ?')
      .run(stored.nickname, stored.id);

    // Sync nickname, jerseyNumber, avatarBg, avatarPreset, and role inside active rooms and archived rooms involving this user
    const candidateRows = toPlainRows<{ payload_json: string }>(
      this.sqlite
        .prepare(
          `SELECT payload_json FROM rooms
           WHERE status != 'ended'
              OR id IN (SELECT room_id FROM room_participants WHERE user_id = ?)`,
        )
        .all(stored.id),
    );

    for (const row of candidateRows) {
      const room = JSON.parse(row.payload_json) as MatchRoom;
      let touched = false;

      if (room.creatorId === stored.id) {
        room.creatorNickname = stored.nickname;
        touched = true;
      }
      for (const slot of room.redTeam) {
        if (slot && slot.userId === stored.id) {
          slot.nickname = stored.nickname;
          slot.jerseyNumber = stored.jerseyNumber;
          slot.avatarBg = stored.avatarBg;
          slot.avatarPreset = resolvedPreset;
          touched = true;
        }
      }
      for (const slot of room.blueTeam) {
        if (slot && slot.userId === stored.id) {
          slot.nickname = stored.nickname;
          slot.jerseyNumber = stored.jerseyNumber;
          slot.avatarBg = stored.avatarBg;
          slot.avatarPreset = resolvedPreset;
          touched = true;
        }
      }
      for (const extraTeam of room.extraTeams ?? []) {
        for (const slot of extraTeam) {
          if (slot && slot.userId === stored.id) {
            slot.nickname = stored.nickname;
            slot.jerseyNumber = stored.jerseyNumber;
            slot.avatarBg = stored.avatarBg;
            slot.avatarPreset = resolvedPreset;
            touched = true;
          }
        }
      }
      for (const sub of room.bench) {
        if (sub.userId === stored.id) {
          sub.nickname = stored.nickname;
          sub.jerseyNumber = stored.jerseyNumber;
          sub.avatarBg = stored.avatarBg;
          sub.avatarPreset = resolvedPreset;
          touched = true;
        }
      }
      for (const member of room.diningMembers ?? []) {
        if (member.userId === stored.id) {
          member.nickname = stored.nickname;
          member.jerseyNumber = stored.jerseyNumber;
          member.avatarBg = stored.avatarBg;
          member.avatarPreset = resolvedPreset;
          member.role = resolvedRole;
          touched = true;
        }
      }
      for (const req of room.joinRequests ?? []) {
        if (req.userId === stored.id) {
          req.nickname = stored.nickname;
          req.jerseyNumber = stored.jerseyNumber;
          req.avatarBg = stored.avatarBg;
          req.avatarPreset = resolvedPreset;
          req.role = resolvedRole;
          touched = true;
        }
      }
      for (const inv of room.invites ?? []) {
        if (inv.inviterId === stored.id) {
          inv.inviterNickname = stored.nickname;
          touched = true;
        }
        if (inv.inviteeId === stored.id) {
          inv.inviteeNickname = stored.nickname;
          inv.inviteeJerseyNumber = stored.jerseyNumber;
          touched = true;
        }
      }

      if (touched) {
        this.saveRoomInTx(room);
      }
    }
  }

  private cleanupUnusedUploadedAvatar(previousPreset?: string): void {
    const normalized = normalizeUploadedAvatarPreset(previousPreset);
    if (!normalized) return;
    const rows = toPlainRows<{ avatar_preset: string | null }>(
      this.sqlite.prepare('SELECT avatar_preset FROM users WHERE avatar_preset IS NOT NULL').all(),
    );
    const stillReferenced = rows.some(
      (r) => normalizeUploadedAvatarPreset(r.avatar_preset ?? undefined) === normalized,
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
    const stored = this.getUserById(user.id);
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
    try {
      withImmediateTransaction(this.sqlite, () => {
        this.upsertUserInTx(stored);
        this.syncUserDisplayReferences(stored);
      });
    } catch (err) {
      this.avatarFiles.remove(saved.avatar.preset);
      throw err;
    }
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
    const allUsers = this.getAllUsers();
    const stored = allUsers.find((u) => u.id === user.id);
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
      allUsers,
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

    withImmediateTransaction(this.sqlite, () => {
      this.upsertUserInTx(stored);
      this.syncUserDisplayReferences(stored);
    });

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
    const currentWeekKey = getShanghaiWeekKeyFromDateKey(todayKey);
    const currentUserId = currentUser?.id ?? null;

    const allUsers = this.getAllUsers();
    const usersById = new Map(allUsers.map((u) => [u.id, u]));
    const latestCurrentUser = currentUserId ? usersById.get(currentUserId) ?? null : null;

    const weekRatings = this.getRatingsForWeek(currentWeekKey);
    const ratingsByPlayer = new Map<string, PlayerRatingRecord[]>();
    for (const r of weekRatings) {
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

    const rosterUsers = allUsers.filter((u) => isRosterUser(u));
    const spectators = allUsers
      .filter((u) => u.role === 'spectator' && !u.hiddenFromRoster)
      .map((u) => toPublicPlayer(u));
    const commentsByPlayer: Record<string, CommentRecord[]> = {};
    for (const u of rosterUsers) {
      commentsByPlayer[u.id] = [];
    }
    const weekComments = this.loadCommentsForWeek(currentWeekKey);
    for (const c of weekComments) {
      const targetUser = usersById.get(c.playerId);
      if (!targetUser || !isRosterUser(targetUser)) continue;
      if (!commentsByPlayer[c.playerId]) {
        commentsByPlayer[c.playerId] = [];
      }
      commentsByPlayer[c.playerId].push(enrichCommentForClient(c));
    }

    const attachTopCommentMyLiked = (
      summary: PlayerSummary,
      comments: CommentRecord[],
    ): PlayerSummary => {
      if (!summary.topComment) return summary;
      const matched = comments.find((c) => c.id === summary.topComment!.id);
      const myLiked = Boolean(currentUserId && matched && matched.likedBy.includes(currentUserId));
      return {
        ...summary,
        topComment: {
          ...summary.topComment,
          myLiked,
        },
      };
    };

    const players = rosterUsers.map((u) => {
      const playerComments = commentsByPlayer[u.id] ?? [];
      return attachTopCommentMyLiked(
        computePlayerSummary(
          toPublicPlayer(u),
          ratingsByPlayer.get(u.id) ?? [],
          playerComments,
          currentUserId,
          todayKey,
        ),
        playerComments,
      );
    });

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

      // Strip server-only selfSpinQueue before returning ballSpin state to clients
      let safeBallSpin: MatchRoom['ballSpin'];
      if (!dining && isHalfCourtBallSpinEligible(r) && r.ballSpin) {
        const { selfSpinQueue: _strippedQueue, ...publicSpin } = r.ballSpin;
        safeBallSpin = {
          ...publicSpin,
          pool: (publicSpin.pool ?? []).map((member) => {
            const latest = usersById.get(member.userId);
            return {
              ...member,
              nickname: latest?.nickname ?? member.nickname,
              jerseyNumber: formatJerseyNumber(latest?.jerseyNumber ?? member.jerseyNumber),
              avatarBg: latest?.avatarBg ?? member.avatarBg,
              avatarPreset: latest ? resolveUserAvatarPreset(latest) : member.avatarPreset,
              role: latest?.role ?? member.role,
            };
          }),
          selfSpinReveals: (publicSpin.selfSpinReveals ?? []).map((rev) => {
            const latest = usersById.get(rev.userId);
            return {
              ...rev,
              nickname: latest?.nickname ?? rev.nickname,
              jerseyNumber: formatJerseyNumber(latest?.jerseyNumber ?? rev.jerseyNumber),
              avatarBg: latest?.avatarBg ?? rev.avatarBg,
              avatarPreset: latest ? resolveUserAvatarPreset(latest) : rev.avatarPreset,
            };
          }),
        };
      }

      return {
        ...safeRoom,
        roomKind: dining ? 'dining' : 'basketball',
        ...(normalizedTeamCount !== undefined ? { teamCount: normalizedTeamCount } : {}),
        ...(myMatchRatings ? { myMatchRatings } : {}),
        redTeam: r.redTeam.map(enrichSlot),
        blueTeam: r.blueTeam.map(enrichSlot),
        ...(enrichedExtraTeams ? { extraTeams: enrichedExtraTeams } : {}),
        ...(safeBallSpin ? { ballSpin: safeBallSpin } : { ballSpin: undefined }),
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

    const myNotificationRows = latestCurrentUser
      ? toPlainRows<{ read: number; payload_json: string }>(
          this.sqlite
            .prepare(
              'SELECT read, payload_json FROM notifications WHERE recipient_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 60',
            )
            .all(latestCurrentUser.id),
        )
      : [];

    const myNotifications: UserNotification[] = myNotificationRows.map((row) => {
      const n = this.parseNotificationRow(row);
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
        safeNotif.kind === 'post_match_rate' ||
        safeNotif.kind === 'daily_summary' ||
        safeNotif.kind === 'weekly_summary'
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
    });
    const unreadNotificationCount = latestCurrentUser
      ? this.countUnreadNotifications(latestCurrentUser.id)
      : 0;

    const resetAtDate = getShanghaiNextMondayMidnight(now);
    const bucketNowMs = Math.floor(now.getTime() / 300_000) * 300_000;
    const msUntilReset = Math.max(0, resetAtDate.getTime() - bucketNowMs);
    const featureFlags = this.getFeatureFlags();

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
      rooms: sortActiveRoomsBySchedule(this.getActiveRooms().map(enrichRoom)),
      roomHistory: this.getHistoryRooms(BOOTSTRAP_ROOM_HISTORY_LIMIT)
        .map(enrichRoom)
        .sort((a, b) =>
          (b.endedAt ?? b.scheduledAt ?? b.createdAt).localeCompare(
            a.endedAt ?? a.scheduledAt ?? a.createdAt,
          ),
        ),
      notifications: myNotifications,
      unreadNotificationCount,
      weeklyArchives: this.listWeeklyArchives(),
      weeklyVotes: this.getWeeklyVoteSummary(latestCurrentUser, now, players, usersById, featureFlags),
      latestSummaryDigest: this.getLatestSummaryDigest(latestCurrentUser, now),
      highlightsActivity: getHighlightsActivity(this.sqlite, latestCurrentUser?.id ?? null, now),
      aiStatus: aiStore.getPublicStatus(latestCurrentUser?.id ?? null),
      trackingEnabled: this.analyticsStoreRef.isTrackingEnabled(),
      installBannerEnabled: featureFlags.installBannerEnabled,
      featureFlags,
    };
  }

  public getPlayerPatch(
    currentUser: PublicPlayer | null,
    playerId: string,
    now: Date = new Date(),
  ): PlayerPatchResponse | null {
    const targetUser = this.getUserById(playerId);
    if (!targetUser || !isRosterUser(targetUser)) return null;
    const todayKey = getShanghaiDateKey(now);
    const currentWeekKey = getShanghaiWeekKeyFromDateKey(todayKey);
    const currentUserId = currentUser?.id ?? null;

    const allUsers = this.getAllUsers();
    const usersById = new Map(allUsers.map((u) => [u.id, u]));

    const latestCurrentUser = currentUserId ? usersById.get(currentUserId) ?? null : null;
    const isSuperAdminViewer = Boolean(
      latestCurrentUser && isSuperAdminRole(latestCurrentUser.role),
    );
    const playerRatings = this.getPlayerRatingsForWeek(currentWeekKey, playerId);
    const rawComments = this.loadCommentsForWeek(currentWeekKey, playerId);
    const playerComments: CommentRecord[] = rawComments.map((c) => {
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
    });

    const basePlayer = computePlayerSummary(
      toPublicPlayer(targetUser),
      playerRatings,
      playerComments,
      currentUserId,
      todayKey,
    );
    const player: PlayerSummary = basePlayer.topComment
      ? {
          ...basePlayer,
          topComment: {
            ...basePlayer.topComment,
            myLiked: Boolean(
              currentUserId &&
                playerComments
                  .find((c) => c.id === basePlayer.topComment!.id)
                  ?.likedBy.includes(currentUserId),
            ),
          },
        }
      : basePlayer;

    return {
      patch: true,
      player,
      comments: playerComments,
    };
  }

  private pushNotification(input: Omit<UserNotification, 'id' | 'read'>): void {
    if (!input.recipientId || (!input.anonymous && input.recipientId === input.actorId)) {
      return;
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
    this.upsertNotificationRowInTx(sanitized);
    this.pruneRecipientNotificationsInTx(sanitized.recipientId);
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
    if (!this.getUserById(recipientId)) {
      return;
    }

    const existingRow =
      targetType === 'reply'
        ? toPlainRow<{ read: number; payload_json: string }>(
            this.sqlite
              .prepare(
                `SELECT read, payload_json FROM notifications
                 WHERE recipient_id = ? AND kind = 'like' AND comment_id = ? AND reply_id = ?
                 ORDER BY created_at DESC, rowid DESC LIMIT 1`,
              )
              .get(recipientId, commentId, replyId ?? ''),
          )
        : toPlainRow<{ read: number; payload_json: string }>(
            this.sqlite
              .prepare(
                `SELECT read, payload_json FROM notifications
                 WHERE recipient_id = ? AND kind = 'like' AND comment_id = ? AND reply_id IS NULL
                 ORDER BY created_at DESC, rowid DESC LIMIT 1`,
              )
              .get(recipientId, commentId),
          );

    if (liked) {
      const storedActor = this.getUserById(actor.id);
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

      if (existingRow) {
        const existing = this.parseNotificationRow(existingRow);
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
        // Delete & re-insert so rowid advances to match legacy splice+unshift ordering on equal timestamps
        this.sqlite.prepare('DELETE FROM notifications WHERE id = ?').run(existing.id);
        this.upsertNotificationRowInTx(updated);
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
        this.upsertNotificationRowInTx(created);
        this.pruneRecipientNotificationsInTx(recipientId);
      }
      return;
    }

    if (!existingRow) return;
    const existing = this.parseNotificationRow(existingRow);
    const prevIds = Array.isArray(existing.likedActorIds)
      ? existing.likedActorIds
      : existing.actorId
        ? [existing.actorId]
        : [];
    const nextIds = prevIds.filter((id) => id !== actor.id);
    const fallbackCount = Math.max(0, (existing.likeCount ?? prevIds.length) - 1);
    const nextCount = Array.isArray(existing.likedActorIds) ? nextIds.length : fallbackCount;

    if (nextCount <= 0) {
      this.sqlite.prepare('DELETE FROM notifications WHERE id = ?').run(existing.id);
      return;
    }

    existing.likedActorIds = nextIds;
    existing.likeCount = nextCount;
    if (existing.actorId === actor.id && nextIds.length > 0) {
      const nextActor = this.getUserById(nextIds[0]);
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
    this.upsertNotificationRowInTx(existing);
  }

  private removePendingRoomNotifications(
    roomId: string,
    options?: { inviteId?: string; applicantUserId?: string },
  ): void {
    const rows = toPlainRows<{ id: string; read: number; payload_json: string }>(
      this.sqlite
        .prepare('SELECT id, read, payload_json FROM notifications WHERE room_id = ? AND read = 0')
        .all(roomId),
    );
    if (rows.length === 0) return;

    const deleteStmt = this.sqlite.prepare('DELETE FROM notifications WHERE id = ?');
    for (const row of rows) {
      const n = this.parseNotificationRow(row);
      let shouldDelete = false;
      if (options?.inviteId) {
        shouldDelete = n.kind === 'room_invite' && n.inviteId === options.inviteId && !n.read;
      } else if (options?.applicantUserId) {
        shouldDelete =
          n.kind === 'dining_application' &&
          n.applicationStatus === 'pending' &&
          n.actorId === options.applicantUserId &&
          !n.read;
      } else {
        shouldDelete =
          (n.kind === 'room_invite' && !n.read) ||
          (n.kind === 'dining_application' && n.applicationStatus === 'pending' && !n.read);
      }
      if (shouldDelete) {
        deleteStmt.run(row.id);
      }
    }
  }

  private markRoomInviteNotificationsRead(
    recipientId: string,
    roomId: string,
    inviteId?: string,
  ): void {
    const rows = toPlainRows<{ read: number; payload_json: string }>(
      this.sqlite
        .prepare(
          `SELECT read, payload_json FROM notifications
           WHERE kind = 'room_invite' AND recipient_id = ? AND room_id = ? AND read = 0`,
        )
        .all(recipientId, roomId),
    );
    for (const row of rows) {
      const n = this.parseNotificationRow(row);
      if (!inviteId || n.inviteId === inviteId) {
        n.read = true;
        this.upsertNotificationRowInTx(n);
      }
    }
  }

  private markDiningApplicationPendingRead(
    roomId: string,
    requestId: string,
    applicantUserId: string,
  ): void {
    const rows = toPlainRows<{ read: number; payload_json: string }>(
      this.sqlite
        .prepare(
          `SELECT read, payload_json FROM notifications
           WHERE kind = 'dining_application' AND room_id = ? AND read = 0`,
        )
        .all(roomId),
    );
    for (const row of rows) {
      const n = this.parseNotificationRow(row);
      if (
        n.applicationStatus === 'pending' &&
        (n.requestId === requestId || n.actorId === applicantUserId)
      ) {
        n.read = true;
        this.upsertNotificationRowInTx(n);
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

    const usersById = new Map(this.getAllUsers().map((u) => [u.id, u]));
    const rosterParticipants: StoredUser[] = [];
    for (const id of participantIdSet) {
      const user = usersById.get(id);
      if (user && isRosterUser(user)) {
        rosterParticipants.push(user);
      }
    }
    if (rosterParticipants.length < 2) return;

    const existsStmt = this.sqlite.prepare(
      `SELECT 1 FROM notifications
       WHERE kind = 'post_match_rate' AND recipient_id = ? AND room_id = ? LIMIT 1`,
    );

    for (const participant of rosterParticipants) {
      const teammates = rosterParticipants.filter((u) => u.id !== participant.id);
      const savedRatings = room.matchRatings?.[participant.id] ?? {};
      const unratedCount = teammates.filter((tm) => {
        const entry = savedRatings[tm.id];
        return !(entry && typeof entry.stars === 'number' && Number.isFinite(entry.stars));
      }).length;
      if (unratedCount === 0) continue;

      if (existsStmt.get(participant.id, room.id)) continue;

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

    const markedIds: string[] = [];
    if (options.all) {
      withImmediateTransaction(this.sqlite, () => {
        const unreadRows = toPlainRows<{ read: number; payload_json: string }>(
          this.sqlite
            .prepare('SELECT read, payload_json FROM notifications WHERE recipient_id = ? AND read = 0')
            .all(actor.id),
        );
        for (const row of unreadRows) {
          const n = this.parseNotificationRow(row);
          n.read = true;
          this.upsertNotificationRowInTx(n);
          markedIds.push(n.id);
        }
      });
      return {
        ok: true,
        markedCount: markedIds.length,
        markedIds,
        unreadNotificationCount: this.countUnreadNotifications(actor.id),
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
          unreadNotificationCount: this.countUnreadNotifications(actor.id),
        };
      }
      withImmediateTransaction(this.sqlite, () => {
        const selectStmt = this.sqlite.prepare(
          'SELECT read, payload_json FROM notifications WHERE id = ? AND recipient_id = ? AND read = 0',
        );
        for (const id of idSet) {
          const row = toPlainRow<{ read: number; payload_json: string }>(
            selectStmt.get(id, actor.id),
          );
          if (row) {
            const n = this.parseNotificationRow(row);
            n.read = true;
            this.upsertNotificationRowInTx(n);
            markedIds.push(n.id);
          }
        }
      });
      return {
        ok: true,
        markedCount: markedIds.length,
        markedIds,
        unreadNotificationCount: this.countUnreadNotifications(actor.id),
      };
    }

    const cleanId = String(options.notificationId ?? '').trim();
    if (!cleanId) {
      return { ok: false, status: 400, error: '请指定要标记的消息' };
    }
    const row = toPlainRow<{ recipient_id: string; read: number; payload_json: string }>(
      this.sqlite
        .prepare('SELECT recipient_id, read, payload_json FROM notifications WHERE id = ?')
        .get(cleanId),
    );
    if (!row) {
      return { ok: false, status: 404, error: '消息不存在' };
    }
    if (row.recipient_id !== actor.id) {
      return { ok: false, status: 403, error: '无权操作他人的消息提醒' };
    }
    if (!row.read) {
      withImmediateTransaction(this.sqlite, () => {
        const n = this.parseNotificationRow(row);
        n.read = true;
        this.upsertNotificationRowInTx(n);
        markedIds.push(n.id);
      });
    }
    return {
      ok: true,
      markedCount: markedIds.length,
      markedIds,
      unreadNotificationCount: this.countUnreadNotifications(actor.id),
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

    const visiblePlayers = this.getAllUsers().filter(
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

    withImmediateTransaction(this.sqlite, () => {
      for (let i = mockItems.length - 1; i >= 0; i -= 1) {
        this.upsertNotificationRowInTx(mockItems[i]);
      }
      this.pruneRecipientNotificationsInTx(actor.id);
    });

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
    const res = this.sqlite
      .prepare('DELETE FROM notifications WHERE recipient_id = ? AND is_mock = 1')
      .run(actor.id);
    return { ok: true, removedCount: Number(res.changes ?? 0) };
  }

  public getUserPublicById(userId: string): PublicPlayer | null {
    const found = this.getUserById(userId);
    return found ? toPublicPlayer(found) : null;
  }

  private findRoomById(roomId: string): MatchRoom | undefined {
    const row = toPlainRow<{ payload_json: string }>(
      this.sqlite.prepare('SELECT payload_json FROM rooms WHERE id = ?').get(roomId),
    );
    return row ? (JSON.parse(row.payload_json) as MatchRoom) : undefined;
  }

  public ratePlayer(
    author: PublicPlayer,
    playerId: string,
    stars: number,
    commentContent?: string,
    anonymous = false,
    now: Date = new Date(),
    roomId?: string,
    images?: CommentImageRecord[],
  ): { ok: true; countedInWeekly?: boolean } | { ok: false; error: string } {
    this.ensureDailyFreshness(now);
    if (author.id === playerId) {
      return { ok: false, error: '不能给自己打分' };
    }
    const target = this.getUserById(playerId);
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
    const sanitizedImgRes = this.sanitizeIncomingCommentImages(images);
    if (!sanitizedImgRes.ok) {
      return { ok: false, error: sanitizedImgRes.error };
    }
    const safeImages = sanitizedImgRes.images;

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
    const currentWeekKey = getShanghaiWeekKeyFromDateKey(todayKey);
    const nowIso = now.toISOString();
    const normalizedStars = normalizeStars(stars);

    let countedInWeekly = true;
    let syncTodayComments = true;

    withImmediateTransaction(this.sqlite, () => {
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
        this.saveRoomInTx(targetRoom);

        const matchDateKey = getRoomMatchDateKey(targetRoom, todayKey);
        const isCurrentWeekMatch =
          getShanghaiWeekKeyFromDateKey(matchDateKey) === currentWeekKey;

        if (isCurrentWeekMatch) {
          const existingByRoom = toPlainRow<RatingDbRow>(
            this.sqlite
              .prepare(
                `SELECT * FROM ratings
                 WHERE week_key = ? AND player_id = ? AND author_id = ? AND room_id = ?
                 ORDER BY rowid ASC LIMIT 1`,
              )
              .get(currentWeekKey, playerId, author.id, targetRoom.id),
          );
          const existingRow =
            existingByRoom ??
            toPlainRow<RatingDbRow>(
              this.sqlite
                .prepare(
                  `SELECT * FROM ratings
                   WHERE week_key = ? AND player_id = ? AND author_id = ? AND room_id IS NULL AND rating_date = ?
                   ORDER BY rowid ASC LIMIT 1`,
                )
                .get(currentWeekKey, playerId, author.id, matchDateKey),
            );
          if (existingRow) {
            const updated: PlayerRatingRecord = {
              id: existingRow.id,
              playerId,
              authorId: author.id,
              stars: normalizedStars,
              anonymous: false,
              ratingDate: matchDateKey,
              roomId: targetRoom.id,
              updatedAt: nowIso,
            };
            this.upsertRatingInTx(updated, currentWeekKey);
          } else {
            this.upsertRatingInTx(
              {
                id: `rat_${crypto.randomUUID().slice(0, 10)}`,
                playerId,
                authorId: author.id,
                stars: normalizedStars,
                anonymous: false,
                ratingDate: matchDateKey,
                roomId: targetRoom.id,
                updatedAt: nowIso,
              },
              currentWeekKey,
            );
          }
          syncTodayComments = matchDateKey === todayKey;
        } else {
          countedInWeekly = false;
          syncTodayComments = false;
        }
      } else {
        const existingRow = toPlainRow<RatingDbRow>(
          this.sqlite
            .prepare(
              `SELECT * FROM ratings
               WHERE week_key = ? AND player_id = ? AND author_id = ? AND rating_date = ?
               ORDER BY rowid ASC LIMIT 1`,
            )
            .get(currentWeekKey, playerId, author.id, todayKey),
        );
        if (existingRow) {
          this.upsertRatingInTx(
            {
              id: existingRow.id,
              playerId,
              authorId: author.id,
              stars: normalizedStars,
              anonymous: false,
              ratingDate: todayKey,
              ...(existingRow.room_id ? { roomId: existingRow.room_id } : {}),
              updatedAt: nowIso,
            },
            currentWeekKey,
          );
        } else {
          this.upsertRatingInTx(
            {
              id: `rat_${crypto.randomUUID().slice(0, 10)}`,
              playerId,
              authorId: author.id,
              stars: normalizedStars,
              anonymous: false,
              ratingDate: todayKey,
              updatedAt: nowIso,
            },
            currentWeekKey,
          );
        }
      }

      // Only sync authorStars on non-anonymous comments posted on the same Beijing calendar day
      if (syncTodayComments) {
        const candidateComments = toPlainRows<{ id: string; created_at: string }>(
          this.sqlite
            .prepare(
              `SELECT id, created_at FROM comments
               WHERE week_key = ? AND player_id = ? AND author_id = ? AND anonymous = 0`,
            )
            .all(currentWeekKey, playerId, author.id),
        );
        const updateCommentStars = this.sqlite.prepare(
          'UPDATE comments SET author_stars = ? WHERE id = ?',
        );
        for (const c of candidateComments) {
          if (getShanghaiDateKey(new Date(c.created_at)) === todayKey) {
            updateCommentStars.run(normalizedStars, c.id);
          }
        }
      }

      // Notify target player about today's/current-week rating (update existing unread rating notification from same author today to avoid duplicates)
      if (countedInWeekly && author.id !== target.id) {
        const storedAuthor = this.getUserById(author.id);
        const unreadRatingRows = toPlainRows<{ read: number; payload_json: string }>(
          this.sqlite
            .prepare(
              `SELECT read, payload_json FROM notifications
               WHERE recipient_id = ? AND kind = 'rating' AND actor_id = ? AND read = 0
               ORDER BY created_at DESC, rowid DESC`,
            )
            .all(target.id, author.id),
        );
        let existingUnreadRatingNotif: UserNotification | null = null;
        for (const row of unreadRatingRows) {
          const parsed = this.parseNotificationRow(row);
          if (getShanghaiDateKey(new Date(parsed.createdAt)) === todayKey) {
            existingUnreadRatingNotif = parsed;
            break;
          }
        }
        if (existingUnreadRatingNotif) {
          existingUnreadRatingNotif.stars = normalizedStars;
          existingUnreadRatingNotif.createdAt = nowIso;
          this.upsertNotificationRowInTx(existingUnreadRatingNotif);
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

      if (trimmedComment.length > 0 || safeImages.length > 0) {
        const commentId = `cmt_${crypto.randomUUID().slice(0, 10)}`;
        const authorNickname = anonymous ? ANONYMOUS_DISPLAY_NAME : author.nickname;
        const authorStars = anonymous ? null : normalizedStars;
        this.sqlite
          .prepare(
            `INSERT INTO comments (
              id, week_key, player_id, author_id, author_nickname, anonymous, author_stars, content, images_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            commentId,
            currentWeekKey,
            playerId,
            author.id,
            authorNickname,
            anonymous ? 1 : 0,
            authorStars,
            trimmedComment,
            safeImages.length > 0 ? JSON.stringify(safeImages) : null,
            nowIso,
          );

      if (safeImages.length > 0) {
          recordCommentImagesUsageInTx(this.sqlite, author.id, safeImages, nowIso);
        }

        if (author.id !== target.id) {
          const storedAuthor = this.getUserById(author.id);
          const notifContent =
            trimmedComment ||
            (safeImages.length > 1 ? `[图片×${safeImages.length}]` : '[图片]');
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
            commentId,
            content: notifContent,
            createdAt: nowIso,
          });
        }
        if (trimmedComment.includes('@')) {
          const storedAuthor = this.getUserById(author.id);
          notifyPlayerCommentMentionsInTx({
            db: this.sqlite,
            pushNotification: (n) => this.pushNotification(n),
            actor: storedAuthor ? toPublicPlayer(storedAuthor) : author,
            anonymous: Boolean(anonymous),
            text: trimmedComment,
            targetPlayerId: target.id,
            targetPlayerNickname: target.nickname,
            commentId,
            excludeUserIds: [target.id],
            createdAt: nowIso,
          });
        }
      }
    });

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
    const target = this.getUserById(playerId);
    if (!target || !isRosterUser(target)) {
      return { ok: false, error: '球员不存在' };
    }

    const todayKey = getShanghaiDateKey(now);
    const currentWeekKey = getShanghaiWeekKeyFromDateKey(todayKey);
    const cleanRoomId = typeof roomId === 'string' && roomId.trim() ? roomId.trim() : undefined;

    const deleted = withImmediateTransaction(this.sqlite, () => {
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
          this.saveRoomInTx(targetRoom);
          deletedFromRoom = true;
        }

        const matchedRatings = toPlainRows<{ id: string; rating_date: string }>(
          this.sqlite
            .prepare(
              `SELECT id, rating_date FROM ratings
               WHERE week_key = ? AND player_id = ? AND author_id = ? AND room_id = ?`,
            )
            .all(currentWeekKey, playerId, author.id, cleanRoomId),
        );
        if (matchedRatings.length > 0) {
          for (const row of matchedRatings) {
            if (row.rating_date === todayKey) {
              deletedTodayRating = true;
            }
          }
          this.sqlite
            .prepare(
              `DELETE FROM ratings
               WHERE week_key = ? AND player_id = ? AND author_id = ? AND room_id = ?`,
            )
            .run(currentWeekKey, playerId, author.id, cleanRoomId);
          deletedAnyRating = true;
        }
      } else {
        const res = this.sqlite
          .prepare(
            `DELETE FROM ratings
             WHERE week_key = ? AND player_id = ? AND author_id = ? AND rating_date = ?`,
          )
          .run(currentWeekKey, playerId, author.id, todayKey);
        deletedAnyRating = Number(res.changes ?? 0) > 0;
        deletedTodayRating = deletedAnyRating;
      }

      const anyDeleted = deletedFromRoom || deletedAnyRating;
      if (anyDeleted && deletedTodayRating) {
        const candidateComments = toPlainRows<{ id: string; created_at: string }>(
          this.sqlite
            .prepare(
              `SELECT id, created_at FROM comments
               WHERE week_key = ? AND player_id = ? AND author_id = ? AND anonymous = 0`,
            )
            .all(currentWeekKey, playerId, author.id),
        );
        const clearStars = this.sqlite.prepare(
          'UPDATE comments SET author_stars = NULL WHERE id = ?',
        );
        for (const c of candidateComments) {
          if (getShanghaiDateKey(new Date(c.created_at)) === todayKey) {
            clearStars.run(c.id);
          }
        }

        const unreadRatingRows = toPlainRows<{ id: string; created_at: string }>(
          this.sqlite
            .prepare(
              `SELECT id, created_at FROM notifications
               WHERE recipient_id = ? AND kind = 'rating' AND actor_id = ? AND read = 0`,
            )
            .all(target.id, author.id),
        );
        const delNotif = this.sqlite.prepare('DELETE FROM notifications WHERE id = ?');
        for (const n of unreadRatingRows) {
          if (getShanghaiDateKey(new Date(n.created_at)) === todayKey) {
            delNotif.run(n.id);
          }
        }
      }
      return anyDeleted;
    });

    return { ok: true, deleted };
  }

  private sanitizeIncomingCommentImages(
    rawImages?: CommentImageRecord[],
  ): { ok: true; images: CommentImageRecord[] } | { ok: false; error: string } {
    if (!rawImages || rawImages.length === 0) {
      return { ok: true, images: [] };
    }
    if (!Array.isArray(rawImages)) {
      return { ok: false, error: '图片参数格式无效' };
    }
    if (rawImages.length > COMMENT_IMAGE_MAX_COUNT) {
      return { ok: false, error: `每条最多附带 ${COMMENT_IMAGE_MAX_COUNT} 张图片` };
    }
    const seen = new Set<string>();
    const clean: CommentImageRecord[] = [];
    for (const item of rawImages) {
      const filename = typeof item?.filename === 'string' ? item.filename.trim().toLowerCase() : '';
      if (!isValidCommentImageFilename(filename) || seen.has(filename)) {
        return { ok: false, error: '包含无效的图片文件，请重新上传' };
      }
      if (!this.commentImages.exists(filename)) {
        return { ok: false, error: '部分图片已失效或未上传成功，请重新选择' };
      }
      seen.add(filename);
      const width = Number.isFinite(item.width) && item.width > 0 ? Math.round(item.width) : 0;
      const height = Number.isFinite(item.height) && item.height > 0 ? Math.round(item.height) : 0;
      const mimeType =
        item.mimeType === 'image/png' ||
        item.mimeType === 'image/webp' ||
        item.mimeType === 'image/gif'
          ? item.mimeType
          : filename.endsWith('.gif')
            ? 'image/gif'
            : 'image/jpeg';
      clean.push({
        filename,
        width,
        height,
        mimeType,
        ...(typeof item.bytes === 'number' && item.bytes > 0 ? { bytes: Math.round(item.bytes) } : {}),
      });
    }
    return { ok: true, images: clean };
  }

  public uploadCommentImage(
    user: PublicPlayer,
    buffer: Buffer,
  ): { ok: true; image: CommentImageRecord } | { ok: false; status: number; error: string } {
    const storedUser = this.getUserById(user.id);
    if (!storedUser) {
      return { ok: false, status: 403, error: '账号无效或已失效' };
    }
    return this.commentImages.save(buffer);
  }

  public readCommentImage(filename: string): { buffer: Buffer; mimeType: string } | null {
    return this.commentImages.read(filename);
  }

  public addComment(
    author: PublicPlayer,
    playerId: string,
    contentInput: string,
    anonymous = false,
    now: Date = new Date(),
    imagesInput?: CommentImageRecord[],
  ): { ok: true; comment: CommentRecord } | { ok: false; error: string } {
    this.ensureDailyFreshness(now);
    const target = this.getUserById(playerId);
    if (!target || !isRosterUser(target)) {
      return { ok: false, error: '球员不存在' };
    }
    const imgValidation = this.sanitizeIncomingCommentImages(imagesInput);
    if (!imgValidation.ok) {
      return imgValidation;
    }
    const images = imgValidation.images;
    const content = contentInput.trim();
    if (content.length === 0 && images.length === 0) {
      return { ok: false, error: '请输入评论内容或上传图片' };
    }
    if (content.length > 240) {
      return { ok: false, error: '评论不能超过 240 字' };
    }

    const todayKey = getShanghaiDateKey(now);
    const currentWeekKey = getShanghaiWeekKeyFromDateKey(todayKey);

    const comment = withImmediateTransaction(this.sqlite, () => {
      const authorRatingRow = toPlainRow<{ stars: number }>(
        this.sqlite
          .prepare(
            `SELECT stars FROM ratings
             WHERE week_key = ? AND player_id = ? AND author_id = ? AND rating_date = ?
             ORDER BY rowid ASC LIMIT 1`,
          )
          .get(currentWeekKey, playerId, author.id, todayKey),
      );

      const created: CommentRecord = {
        id: `cmt_${crypto.randomUUID().slice(0, 10)}`,
        playerId,
        authorId: author.id,
        authorNickname: anonymous ? ANONYMOUS_DISPLAY_NAME : author.nickname,
        anonymous: Boolean(anonymous),
        authorStars: anonymous ? null : authorRatingRow ? Number(authorRatingRow.stars) : null,
        content,
        ...(images.length > 0 ? { images } : {}),
        likedBy: [],
        replies: [],
        createdAt: now.toISOString(),
      };

      this.sqlite
        .prepare(
          `INSERT INTO comments (
            id, week_key, player_id, author_id, author_nickname, anonymous, author_stars, content, images_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          created.id,
          currentWeekKey,
          created.playerId,
          created.authorId,
          created.authorNickname,
          created.anonymous ? 1 : 0,
          created.authorStars,
          created.content,
          images.length > 0 ? JSON.stringify(images) : null,
          created.createdAt,
        );

      if (images.length > 0) {
        recordCommentImagesUsageInTx(this.sqlite, author.id, images, created.createdAt);
      }

      if (author.id !== target.id) {
        const storedAuthor = this.getUserById(author.id);
        const notifContent =
          content || (images.length > 1 ? `[分享了 ${images.length} 张图片]` : '[分享了图片]');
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
          commentId: created.id,
          content: notifContent,
          createdAt: created.createdAt,
        });
      }

      if (content.includes('@')) {
        const storedAuthor = this.getUserById(author.id);
        notifyPlayerCommentMentionsInTx({
          db: this.sqlite,
          pushNotification: (n) => this.pushNotification(n),
          actor: storedAuthor ? toPublicPlayer(storedAuthor) : author,
          anonymous: Boolean(anonymous),
          text: content,
          targetPlayerId: target.id,
          targetPlayerNickname: target.nickname,
          commentId: created.id,
          excludeUserIds: [target.id],
          createdAt: created.createdAt,
        });
      }

      return created;
    });

    return { ok: true, comment };
  }

  public toggleCommentLike(
    author: PublicPlayer,
    commentId: string,
  ): { ok: true; liked: boolean; count: number; playerId: string } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const currentWeekKey = this.getCurrentWeekKey();

    return withImmediateTransaction(this.sqlite, () => {
      const comment = toPlainRow<CommentDbRow>(
        this.sqlite
          .prepare('SELECT * FROM comments WHERE id = ? AND week_key = ?')
          .get(commentId, currentWeekKey),
      );
      if (!comment) {
        return { ok: false as const, error: '评论不存在或已于周一0点重置' };
      }

      const existing = this.sqlite
        .prepare('SELECT 1 FROM comment_likes WHERE comment_id = ? AND user_id = ? LIMIT 1')
        .get(commentId, author.id);

      let liked = false;
      const nowIso = new Date().toISOString();
      if (existing) {
        this.sqlite
          .prepare('DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?')
          .run(commentId, author.id);
        liked = false;
      } else {
        this.sqlite
          .prepare('INSERT INTO comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)')
          .run(commentId, author.id, nowIso);
        liked = true;
      }

      const countRow = toPlainRow<{ cnt: number }>(
        this.sqlite
          .prepare('SELECT COUNT(*) AS cnt FROM comment_likes WHERE comment_id = ?')
          .get(commentId),
      );
      const count = Number(countRow?.cnt ?? 0);

      const targetPlayer = this.getUserById(comment.player_id);
      this.syncLikeNotification({
        recipientId: comment.author_id,
        actor: author,
        playerId: comment.player_id,
        playerNickname: targetPlayer?.nickname ?? '球手',
        commentId: comment.id,
        targetType: 'comment',
        quoteContent: comment.content || (comment.images_json ? '[图片评论]' : ''),
        liked,
        nowIso,
      });

      return { ok: true as const, liked, count, playerId: comment.player_id };
    });
  }

  public addReply(
    author: PublicPlayer,
    commentId: string,
    contentInput: string,
    replyToUserId?: string,
    replyToNickname?: string,
    anonymous = false,
    imagesInput?: CommentImageRecord[],
  ): { ok: true; reply: ReplyRecord } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const currentWeekKey = this.getCurrentWeekKey();
    const imgValidation = this.sanitizeIncomingCommentImages(imagesInput);
    if (!imgValidation.ok) {
      return imgValidation;
    }
    const images = imgValidation.images;
    const content = contentInput.trim();
    if (content.length === 0 && images.length === 0) {
      return { ok: false, error: '请输入回复内容或上传图片' };
    }
    if (content.length > 200) {
      return { ok: false, error: '回复不能超过 200 字' };
    }

    return withImmediateTransaction(this.sqlite, () => {
      const comment = toPlainRow<CommentDbRow>(
        this.sqlite
          .prepare('SELECT * FROM comments WHERE id = ? AND week_key = ?')
          .get(commentId, currentWeekKey),
      );
      if (!comment) {
        return { ok: false as const, error: '原评论不存在或已于周一0点重置' };
      }

      const reply: ReplyRecord = {
        id: `rep_${crypto.randomUUID().slice(0, 10)}`,
        commentId: comment.id,
        playerId: comment.player_id,
        authorId: author.id,
        authorNickname: anonymous ? ANONYMOUS_DISPLAY_NAME : author.nickname,
        anonymous: Boolean(anonymous),
        replyToUserId: replyToUserId?.trim() || undefined,
        replyToNickname: replyToNickname?.trim() || undefined,
        content,
        ...(images.length > 0 ? { images } : {}),
        likedBy: [],
        createdAt: new Date().toISOString(),
      };

      this.sqlite
        .prepare(
          `INSERT INTO replies (
            id, comment_id, week_key, player_id, author_id, author_nickname, anonymous,
            reply_to_user_id, reply_to_nickname, content, images_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          reply.id,
          reply.commentId,
          comment.week_key,
          reply.playerId,
          reply.authorId,
          reply.authorNickname,
          reply.anonymous ? 1 : 0,
          reply.replyToUserId ?? null,
          reply.replyToNickname ?? null,
          reply.content,
          images.length > 0 ? JSON.stringify(images) : null,
          reply.createdAt,
        );

      const targetPlayer = this.getUserById(comment.player_id);
      const storedAuthor = this.getUserById(author.id);
      const directRecipientId =
        reply.replyToUserId && reply.replyToUserId !== 'anonymous'
          ? reply.replyToUserId
          : comment.author_id;
      const notifiedIds = new Set<string>();
      const notifContent =
        content || (images.length > 1 ? `[回复了 ${images.length} 张图片]` : '[回复了图片]');

      const notifyReplyRecipient = (recipientId: string, quoteText: string) => {
        if (!recipientId || recipientId === 'anonymous' || recipientId === author.id) return;
        if (notifiedIds.has(recipientId)) return;
        if (!this.getUserById(recipientId)) return;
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
          playerId: comment.player_id,
          playerNickname: targetPlayer?.nickname ?? '球手',
          commentId: comment.id,
          replyId: reply.id,
          content: notifContent,
          quoteContent: (quoteText || '[图片评论]').slice(0, 60),
          createdAt: reply.createdAt,
        });
      };

      if (images.length > 0) {
        recordCommentImagesUsageInTx(this.sqlite, author.id, images, reply.createdAt);
      }

      notifyReplyRecipient(directRecipientId, comment.content);
      if (comment.player_id !== directRecipientId) {
        notifyReplyRecipient(comment.player_id, comment.content);
      }

      if (content.includes('@')) {
        notifyPlayerCommentMentionsInTx({
          db: this.sqlite,
          pushNotification: (n) => this.pushNotification(n),
          actor: storedAuthor ? toPublicPlayer(storedAuthor) : author,
          anonymous: Boolean(anonymous),
          text: content,
          targetPlayerId: comment.player_id,
          targetPlayerNickname: targetPlayer?.nickname ?? '球手',
          commentId: comment.id,
          replyId: reply.id,
          excludeUserIds: notifiedIds,
          createdAt: reply.createdAt,
        });
      }

      return { ok: true as const, reply };
    });
  }

  public toggleReplyLike(
    author: PublicPlayer,
    replyId: string,
  ): { ok: true; liked: boolean; count: number; playerId: string } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const currentWeekKey = this.getCurrentWeekKey();

    return withImmediateTransaction(this.sqlite, () => {
      const reply = toPlainRow<ReplyDbRow>(
        this.sqlite
          .prepare('SELECT * FROM replies WHERE id = ? AND week_key = ?')
          .get(replyId, currentWeekKey),
      );
      if (!reply) {
        return { ok: false as const, error: '回复不存在或已于周一0点重置' };
      }

      const existing = this.sqlite
        .prepare('SELECT 1 FROM reply_likes WHERE reply_id = ? AND user_id = ? LIMIT 1')
        .get(replyId, author.id);

      let liked = false;
      const nowIso = new Date().toISOString();
      if (existing) {
        this.sqlite
          .prepare('DELETE FROM reply_likes WHERE reply_id = ? AND user_id = ?')
          .run(replyId, author.id);
        liked = false;
      } else {
        this.sqlite
          .prepare('INSERT INTO reply_likes (reply_id, user_id, created_at) VALUES (?, ?, ?)')
          .run(replyId, author.id, nowIso);
        liked = true;
      }

      const countRow = toPlainRow<{ cnt: number }>(
        this.sqlite
          .prepare('SELECT COUNT(*) AS cnt FROM reply_likes WHERE reply_id = ?')
          .get(replyId),
      );
      const count = Number(countRow?.cnt ?? 0);

      const targetPlayer = this.getUserById(reply.player_id);
      this.syncLikeNotification({
        recipientId: reply.author_id,
        actor: author,
        playerId: reply.player_id,
        playerNickname: targetPlayer?.nickname ?? '球手',
        commentId: reply.comment_id,
        replyId: reply.id,
        targetType: 'reply',
        quoteContent: reply.content || (reply.images_json ? '[图片回复]' : ''),
        liked,
        nowIso,
      });

      return { ok: true as const, liked, count, playerId: reply.player_id };
    });
  }

  public deleteComment(
    actor: PublicPlayer,
    commentId: string,
  ):
    | { ok: true; deletedCommentId: string; playerId: string }
    | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    const storedActor = this.getUserById(actor.id);
    if (!storedActor) {
      return { ok: false, status: 403, error: '账号无效或已失效' };
    }
    const cleanId = String(commentId ?? '').trim();
    if (!cleanId) {
      return { ok: false, status: 400, error: '无效的评论编号' };
    }
    const currentWeekKey = this.getCurrentWeekKey();

    return withImmediateTransaction(this.sqlite, () => {
      const target = toPlainRow<CommentDbRow>(
        this.sqlite
          .prepare('SELECT * FROM comments WHERE id = ? AND week_key = ?')
          .get(cleanId, currentWeekKey),
      );
      if (!target) {
        return { ok: false as const, status: 404, error: '评论不存在或已被删除' };
      }
      if (target.author_id !== storedActor.id && !isSuperAdminRole(storedActor.role)) {
        return {
          ok: false as const,
          status: 403,
          error: '仅评论作者本人或系统超级管理员可删除评论',
        };
      }
      const childReplies = toPlainRows<{ images_json?: string | null }>(
        this.sqlite.prepare('SELECT images_json FROM replies WHERE comment_id = ?').all(cleanId),
      );
      this.sqlite.prepare('DELETE FROM comments WHERE id = ?').run(cleanId);
      this.sqlite.prepare('DELETE FROM notifications WHERE comment_id = ?').run(cleanId);

      // Clean up disk image files referenced by deleted comment and its cascaded replies
      const imagesToCleanup = [target.images_json, ...childReplies.map((r) => r.images_json)];
      for (const rawJson of imagesToCleanup) {
        if (!rawJson) continue;
        try {
          const arr = JSON.parse(rawJson) as CommentImageRecord[];
          if (Array.isArray(arr)) {
            for (const img of arr) {
              if (img?.filename) this.removeCommentImageFile(img.filename);
            }
          }
        } catch {
          // Ignore malformed JSON
        }
      }
      return { ok: true as const, deletedCommentId: cleanId, playerId: target.player_id };
    });
  }

  public deleteReply(
    actor: PublicPlayer,
    replyId: string,
  ):
    | { ok: true; deletedReplyId: string; playerId: string }
    | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    const storedActor = this.getUserById(actor.id);
    if (!storedActor) {
      return { ok: false, status: 403, error: '账号无效或已失效' };
    }
    const cleanId = String(replyId ?? '').trim();
    if (!cleanId) {
      return { ok: false, status: 400, error: '无效的回复编号' };
    }
    const currentWeekKey = this.getCurrentWeekKey();

    return withImmediateTransaction(this.sqlite, () => {
      const targetReply = toPlainRow<ReplyDbRow>(
        this.sqlite
          .prepare('SELECT * FROM replies WHERE id = ? AND week_key = ?')
          .get(cleanId, currentWeekKey),
      );
      if (!targetReply) {
        return { ok: false as const, status: 404, error: '回复不存在或已被删除' };
      }
      if (targetReply.author_id !== storedActor.id && !isSuperAdminRole(storedActor.role)) {
        return {
          ok: false as const,
          status: 403,
          error: '仅回复作者本人或系统超级管理员可删除回复',
        };
      }
      this.sqlite.prepare('DELETE FROM replies WHERE id = ?').run(cleanId);
      this.sqlite.prepare('DELETE FROM notifications WHERE reply_id = ?').run(cleanId);
      if (targetReply.images_json) {
        try {
          const arr = JSON.parse(targetReply.images_json) as CommentImageRecord[];
          if (Array.isArray(arr)) {
            for (const img of arr) {
              if (img?.filename) this.removeCommentImageFile(img.filename);
            }
          }
        } catch {
          // Ignore malformed JSON
        }
      }
      return { ok: true as const, deletedReplyId: cleanId, playerId: targetReply.player_id };
    });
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
      groupingMode?: RoomGroupingMode;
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
    const liveCreator = this.getUserById(creator.id) ?? undefined;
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

      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(room);
      });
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
    const useBallSpin = slots.courtType === 'half' && input.groupingMode === 'spin';
    const creatorMember: RoomSlotMember = {
      userId: creator.id,
      nickname: creator.nickname,
      jerseyNumber: creator.jerseyNumber,
      avatarBg: creator.avatarBg,
      joinedAt: nowIso,
    };

    if (!useBallSpin) {
      slots.redTeam[0] = creatorMember;
    }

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
      ...(useBallSpin
        ? {
            ballSpin: {
              mode: 'spin' as const,
              phase: 'collecting' as const,
              pool: [creatorMember],
              spinCount: 0,
              selfSpinReveals: [],
            },
          }
        : {}),
      invites: [],
      scheduledAt: scheduledIso,
      startedAt: initialStatus === 'playing' ? scheduledIso : undefined,
      createdAt: nowIso,
    };

    const finalRoom =
      initialStatus === 'playing' && needsBallSpinAutoFinalize(room)
        ? finalizeBallSpinRoomOnAutoStart(room, nowIso)
        : room;

    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(finalRoom);
    });
    return { ok: true, room: finalRoom };
  }

  public joinRoom(
    user: PublicPlayer,
    roomId: string,
    team: RoomTeamSlot,
    slotIndex?: number,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 400 };
    }
    if (isDiningRoom(room)) {
      return {
        ok: false,
        error: '约饭局不可直接加入，请向房主提交入局申请或使用本人专属邀请链接',
        status: 403,
      };
    }
    const liveUser = this.getUserById(user.id);
    if (liveUser?.role === 'spectator' || user.role === 'spectator') {
      return {
        ok: false,
        error: '游客身份不能上场，先在“我的”一键加入球员榜',
        status: 403,
      };
    }
    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，暂不支持加入或换位', status: 400 };
    }
    if (isRoomInBallSpinCollectingOrSelf(room)) {
      return {
        ok: false,
        error:
          room.ballSpin?.phase === 'spinning_self'
            ? '当前正在进行全员自抽转球，暂不支持直接选队'
            : '当前半场房间处于待分组大池模式，请直接加入待分组大池',
        status: 400,
      };
    }
    if (!isStarterTeamSlot(team) && !isBenchTeamSlot(team)) {
      return { ok: false, error: '无效的报名位置', status: 400 };
    }

    const result = joinRoomSlot(
      room,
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

    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(result.room);
    });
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
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 400 };
    }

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
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(nextRoom);
      });
      return { ok: true, dissolved: false, room: nextRoom };
    }

    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，暂不支持退出，如需取消请联系房主或管理员删除' };
    }

    if (room.ballSpin && isUserInBallSpinPool(room, user.id)) {
      const nextPool = (room.ballSpin.pool ?? []).filter((m) => m.userId !== user.id);
      const nextQueue =
        room.ballSpin.phase === 'spinning_self' && Array.isArray(room.ballSpin.selfSpinQueue)
          ? room.ballSpin.selfSpinQueue.slice(0, nextPool.length)
          : room.ballSpin.selfSpinQueue;
      const otherMembers = [...getRoomAllStarterMembers(room), ...(room.bench ?? []), ...nextPool];
      if (otherMembers.length === 0) {
        withImmediateTransaction(this.sqlite, () => {
          this.deleteRoomRowInTx(room.id);
        });
        return { ok: true, dissolved: true };
      }
      const nextCreator =
        room.creatorId === user.id
          ? { userId: otherMembers[0].userId, nickname: otherMembers[0].nickname }
          : undefined;
      const nextRoom: MatchRoom = {
        ...room,
        ...(nextCreator
          ? { creatorId: nextCreator.userId, creatorNickname: nextCreator.nickname }
          : {}),
        ballSpin: {
          ...room.ballSpin,
          pool: nextPool,
          ...(nextPool.length === 0 && room.ballSpin.phase === 'spinning_self'
            ? { phase: 'assigned' as const, selfSpinQueue: undefined }
            : { selfSpinQueue: nextQueue }),
        },
      };
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(nextRoom);
      });
      return {
        ok: true,
        dissolved: false,
        room: nextRoom,
        ...(nextCreator ? { newCreator: nextCreator } : {}),
      };
    }

    const result = leaveRoomWithHostTransfer(room, user.id);
    if (result.dissolved || !result.room) {
      withImmediateTransaction(this.sqlite, () => {
        this.deleteRoomRowInTx(room.id);
      });
      return { ok: true, dissolved: true };
    }

    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(result.room!);
    });
    return {
      ok: true,
      dissolved: false,
      room: result.room,
      newCreator: result.newCreator,
    };
  }

  private resolveRoomActor(actor: PublicPlayer): PublicPlayer {
    const stored = this.getUserById(actor.id);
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
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 404 };
    }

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
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(cleanedRoom);
      });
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
    if (room.ballSpin && isUserInBallSpinPool(room, cleanTargetId)) {
      const targetPoolMember = (room.ballSpin.pool ?? []).find((m) => m.userId === cleanTargetId);
      const nextPool = (room.ballSpin.pool ?? []).filter((m) => m.userId !== cleanTargetId);
      const nextQueue =
        room.ballSpin.phase === 'spinning_self' && Array.isArray(room.ballSpin.selfSpinQueue)
          ? room.ballSpin.selfSpinQueue.slice(0, nextPool.length)
          : room.ballSpin.selfSpinQueue;
      const kickedMember = {
        userId: cleanTargetId,
        nickname: targetPoolMember?.nickname ?? '球手',
      };
      const otherMembers = [...getRoomAllStarterMembers(room), ...(room.bench ?? []), ...nextPool];
      if (otherMembers.length === 0) {
        withImmediateTransaction(this.sqlite, () => {
          this.deleteRoomRowInTx(room.id);
        });
        return { ok: true, dissolved: true, kickedMember };
      }
      const nextCreator =
        room.creatorId === cleanTargetId
          ? { userId: otherMembers[0].userId, nickname: otherMembers[0].nickname }
          : undefined;
      const nextRoom: MatchRoom = {
        ...room,
        ...(nextCreator
          ? { creatorId: nextCreator.userId, creatorNickname: nextCreator.nickname }
          : {}),
        ballSpin: {
          ...room.ballSpin,
          pool: nextPool,
          ...(nextPool.length === 0 && room.ballSpin.phase === 'spinning_self'
            ? { phase: 'assigned' as const, selfSpinQueue: undefined }
            : { selfSpinQueue: nextQueue }),
        },
      };
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(nextRoom);
      });
      return {
        ok: true,
        dissolved: false,
        room: nextRoom,
        kickedMember,
        ...(nextCreator ? { newCreator: nextCreator } : {}),
      };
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
      withImmediateTransaction(this.sqlite, () => {
        this.deleteRoomRowInTx(room.id);
      });
      return { ok: true, dissolved: true, kickedMember };
    }

    const cleanedRoom: MatchRoom = {
      ...result.room,
      invites: (result.room.invites ?? []).filter((inv) => inv.inviteeId !== cleanTargetId),
    };
    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(cleanedRoom);
    });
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
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 404 };
    }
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

    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(result.room);
    });
    return { ok: true, room: result.room, assignedUserId: result.assignedUserId };
  }

  public repositionRoomMember(
    actor: PublicPlayer,
    roomId: string,
    sourceUserId: string,
    target: RoomRepositionTarget,
  ):
    | {
        ok: true;
        room: MatchRoom;
        action: 'moved' | 'swapped' | 'noop';
      }
    | { ok: false; error: string; status?: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(actor);
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 404 };
    }
    if (isDiningRoom(room)) {
      return { ok: false, error: '约饭局不支持调整球场位置', status: 400 };
    }
    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或管理员可调整人员位置', status: 403 };
    }

    const result = repositionRoomMember(room, sourceUserId, target, new Date());
    if (!result.ok) {
      return { ok: false, error: result.error, status: 400 };
    }
    if (result.action !== 'noop') {
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(result.room);
      });
    }
    return { ok: true, room: result.room, action: result.action };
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
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 400 };
    }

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
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(updatedRoom);
      });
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
        if (isRoomInBallSpinCollectingOrSelf(room) && (room.ballSpin?.pool?.length ?? 0) > 0) {
          return {
            ok: false,
            error: `还有 ${room.ballSpin!.pool.length} 位球手待转球分队，请先完成转球分组再开打`,
            status: 400,
          };
        }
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

    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(updatedRoom);
      if (nextStatus === 'playing') {
        this.removePendingRoomNotifications(updatedRoom.id);
      }
    });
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
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在', status: 400 };
    }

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
        withImmediateTransaction(this.sqlite, () => {
          this.saveRoomInTx(archived);
          this.removePendingRoomNotifications(room.id);
        });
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
        withImmediateTransaction(this.sqlite, () => {
          this.saveRoomInTx(room);
          this.removePendingRoomNotifications(room.id);
        });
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
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(archived);
        this.removePendingRoomNotifications(room.id);
        this.pushPostMatchRateNotifications(archived, nowIso);
      });
      return { ok: true, room: archived };
    }
    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，状态已锁定', status: 400 };
    }
    if (status !== 'playing') {
      return { ok: false, error: '仅支持将未开打房间切换为开打中', status: 400 };
    }
    if (isRoomInBallSpinCollectingOrSelf(room) && (room.ballSpin?.pool?.length ?? 0) > 0) {
      return {
        ok: false,
        error: `还有 ${room.ballSpin!.pool.length} 位球手待转球分队，请先完成转球分组再开打`,
        status: 400,
      };
    }
    room.status = 'playing';
    room.startedAt = new Date().toISOString();
    room.invites = [];
    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(room);
      this.removePendingRoomNotifications(room.id);
    });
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
    const room = this.findRoomById(roomId);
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
    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(room);
    });
    return { ok: true, room };
  }

  public deleteRoom(
    user: PublicPlayer,
    roomId: string,
  ): { ok: true } | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(user);
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在', status: 400 };
    }
    if (isDiningRoom(room)) {
      if (!canManageRoom(liveActor, room)) {
        return { ok: false, error: '仅房主或超级管理员可解散该约饭局', status: 403 };
      }
      if (isRoomStarted(room)) {
        return { ok: false, error: '已开饭的约饭局不能解散，请先结束饭局', status: 400 };
      }
      withImmediateTransaction(this.sqlite, () => {
        this.deleteRoomRowInTx(room.id);
        this.removePendingRoomNotifications(room.id);
      });
      return { ok: true };
    }
    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或管理员可删除房间', status: 403 };
    }
    if (isRoomStarted(room)) {
      return { ok: false, error: '进行中的球局不能删除，请先结束球局', status: 400 };
    }
    withImmediateTransaction(this.sqlite, () => {
      this.deleteRoomRowInTx(room.id);
      this.removePendingRoomNotifications(room.id);
    });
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
    const ended = this.getEndedRoomById(cleanId);
    if (!ended) {
      return { ok: false, error: '历史记录不存在或已被删除', status: 404 };
    }
    withImmediateTransaction(this.sqlite, () => {
      this.deleteRoomRowInTx(cleanId);
    });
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
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 400 };
    }
    const targetUser = this.getUserById(targetPlayerId);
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
          withImmediateTransaction(this.sqlite, () => {
            this.saveRoomInTx(room);
          });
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
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(updatedRoom);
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
      });
      return { ok: true, room: updatedRoom, inviteId: invite.id };
    }

    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，暂不支持发送邀请', status: 400 };
    }
    if (isHalfCourtBallSpinEligible(room) && room.ballSpin?.phase === 'spinning_self') {
      return { ok: false, error: '当前正在进行全员自抽转球，暂不支持发送邀请', status: 400 };
    }
    if (!isStarterTeamSlot(team) && !isBenchTeamSlot(team)) {
      return { ok: false, error: '无效的目标队伍', status: 400 };
    }

    const nowIso = new Date().toISOString();

    if (isHalfCourtBallSpinEligible(room) && room.ballSpin?.phase === 'collecting') {
      if (targetUser.id === liveInviter.id) {
        return { ok: false, error: '不能邀请自己，直接加入待分组大池即可', status: 400 };
      }
      if (
        isUserInBallSpinPool(room, targetUser.id) ||
        getMemberRoomTeam(room, targetUser.id) !== null
      ) {
        return { ok: false, error: `${targetUser.nickname} 已在待分组大池中`, status: 400 };
      }
      const totalSlots = getRoomTotalStarterSlots(room);
      const currentCount = getRoomAllStarterMembers(room).length + (room.ballSpin.pool?.length ?? 0);
      if (currentCount >= totalSlots) {
        return { ok: false, error: '待分组大池已满员，无法发送邀请', status: 400 };
      }
      const invite: RoomInviteRecord = {
        id: `inv_${crypto.randomUUID().slice(0, 10)}`,
        inviterId: liveInviter.id,
        inviterNickname: liveInviter.nickname,
        inviteeId: targetUser.id,
        inviteeNickname: targetUser.nickname,
        inviteeJerseyNumber: targetUser.jerseyNumber,
        targetTeam: 'red',
        createdAt: nowIso,
      };
      const remainingInvites = (room.invites ?? []).filter((inv) => inv.inviteeId !== targetUser.id);
      const updatedRoom: MatchRoom = {
        ...room,
        invites: [invite, ...remainingInvites],
      };
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(updatedRoom);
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
          roomKind: 'basketball',
          inviteId: invite.id,
          content: `邀请你加入半场约球「${updatedRoom.title}」待分组大池`,
          createdAt: nowIso,
        });
      });
      return { ok: true, room: updatedRoom, inviteId: invite.id };
    }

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

    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(result.room);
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
    });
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
    const room = this.getActiveRoomById(roomId);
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
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(room);
      });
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
    const room = this.getActiveRoomById(roomId);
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
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(room);
      });
    }
    return { ok: true, token: room.diningOpenInviteToken, room };
  }

  public requestJoinDining(
    user: PublicPlayer,
    roomId: string,
    note?: string,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '约饭局不存在或已解散', status: 404 };
    }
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
    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(updated);
      const storedApplicant = this.getUserById(user.id);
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
    });
    return { ok: true, room: updated };
  }

  public withdrawDiningJoinRequest(
    user: PublicPlayer,
    roomId: string,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 404 } {
    this.ensureDailyFreshness();
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '约饭局不存在或已解散', status: 404 };
    }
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
    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(updated);
      this.removePendingRoomNotifications(room.id, { applicantUserId: user.id });
    });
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
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '约饭局不存在或已解散', status: 404 };
    }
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
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(updated);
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
      });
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
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(updated);
        this.markDiningApplicationPendingRead(room.id, requestId, req.userId);
      });
      return { ok: true, room: updated, applicantNickname: req.nickname };
    }
    if (members.length >= getDiningCapacity(room)) {
      return { ok: false, error: '当前席位已满，请先提高人数上限或请离成员', status: 400 };
    }

    const latestUser = this.getUserById(req.userId);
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
    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(updated);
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
    });
    return { ok: true, room: updated, applicantNickname: latestUser.nickname };
  }

  private findDiningInviteByToken(rawToken: string):
    | {
        kind: 'personal';
        room: MatchRoom;
        invite: RoomInviteRecord;
      }
    | {
        kind: 'open';
        room: MatchRoom;
      }
    | null {
    const cleanToken = rawToken.trim();
    if (!/^[A-Za-z0-9_-]{16,96}$/.test(cleanToken)) {
      return null;
    }
    const diningRows = toPlainRows<{ payload_json: string }>(
      this.sqlite
        .prepare(
          "SELECT payload_json FROM rooms WHERE status != 'ended' AND room_kind = 'dining' ORDER BY rowid DESC",
        )
        .all(),
    );
    let matched:
      | {
          kind: 'personal';
          room: MatchRoom;
          invite: RoomInviteRecord;
        }
      | {
          kind: 'open';
          room: MatchRoom;
        }
      | null = null;
    for (const row of diningRows) {
      const room = JSON.parse(row.payload_json) as MatchRoom;
      if (!isDiningRoom(room)) continue;
      if (room.diningOpenInviteToken && timingSafeTokenEquals(room.diningOpenInviteToken, cleanToken)) {
        matched = { kind: 'open', room };
      }
      for (const inv of room.invites ?? []) {
        if (inv.secretToken && timingSafeTokenEquals(inv.secretToken, cleanToken)) {
          matched = { kind: 'personal', room, invite: inv };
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
      const { room } = found;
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
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(updated);
        this.markRoomInviteNotificationsRead(user.id, room.id);
      });
      return { ok: true, room: updated };
    }

    const { room, invite } = found;
    if (invite.inviteeId !== user.id) {
      return {
        ok: false,
        error: '该约饭邀请链接仅限受邀本人使用，无法转用或通过修改链接加入',
        status: 403,
      };
    }

    if (action === 'decline') {
      const updated = removeRoomInvite(room, invite.id);
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(updated);
        this.markRoomInviteNotificationsRead(user.id, room.id, invite.id);
      });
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
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(cleaned);
        this.markRoomInviteNotificationsRead(user.id, room.id, invite.id);
      });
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
    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(updated);
      this.markRoomInviteNotificationsRead(user.id, room.id, invite.id);
    });
    return { ok: true, room: updated };
  }

  public respondToRoomInvite(
    user: PublicPlayer,
    roomId: string,
    inviteId: string,
    action: 'accept' | 'decline',
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 400 };
    }

    const invite = (room.invites ?? []).find((inv) => inv.id === inviteId);
    if (!invite) {
      return { ok: false, error: '邀请已失效或被撤回', status: 400 };
    }
    if (invite.inviteeId !== user.id) {
      return { ok: false, error: '只能回应发给自己的邀请', status: 403 };
    }

    if (action === 'decline') {
      const updated = removeRoomInvite(room, inviteId);
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(updated);
        this.markRoomInviteNotificationsRead(user.id, room.id, inviteId);
      });
      return { ok: true, room: updated };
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
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(updated);
        this.markRoomInviteNotificationsRead(user.id, room.id, inviteId);
      });
      return { ok: true, room: updated };
    }

    const liveResponder = this.getUserById(user.id);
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

    if (isHalfCourtBallSpinEligible(room) && room.ballSpin?.phase === 'spinning_self') {
      return { ok: false, error: '房间正在进行全员自抽转球，请等待本轮转球结束', status: 400 };
    }

    if (isHalfCourtBallSpinEligible(room) && room.ballSpin?.phase === 'collecting') {
      const alreadyInRoom =
        isUserInBallSpinPool(room, user.id) || getMemberRoomTeam(room, user.id) !== null;
      const totalSlots = getRoomTotalStarterSlots(room);
      const currentCount = getRoomAllStarterMembers(room).length + (room.ballSpin.pool?.length ?? 0);
      if (!alreadyInRoom && currentCount >= totalSlots) {
        return { ok: false, error: '待分组大池已满员', status: 400 };
      }
      const nextPool = alreadyInRoom
        ? room.ballSpin.pool
        : [
            ...room.ballSpin.pool,
            {
              userId: user.id,
              nickname: liveResponder?.nickname ?? user.nickname,
              jerseyNumber: liveResponder?.jerseyNumber ?? user.jerseyNumber,
              avatarBg: liveResponder?.avatarBg ?? user.avatarBg,
              avatarPreset: liveResponder ? resolveUserAvatarPreset(liveResponder) : user.avatarPreset,
              role: liveResponder?.role ?? user.role,
              joinedAt: new Date().toISOString(),
            },
          ];
      const updatedRoom: MatchRoom = {
        ...room,
        ballSpin: {
          ...room.ballSpin,
          pool: nextPool,
        },
        invites: (room.invites ?? []).filter((inv) => inv.id !== inviteId && inv.inviteeId !== user.id),
      };
      withImmediateTransaction(this.sqlite, () => {
        this.saveRoomInTx(updatedRoom);
        this.markRoomInviteNotificationsRead(user.id, room.id, inviteId);
      });
      return { ok: true, room: updatedRoom };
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

    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(accepted.room);
      this.markRoomInviteNotificationsRead(user.id, room.id, inviteId);
    });
    return { ok: true, room: accepted.room };
  }

  public cancelRoomInvite(
    user: PublicPlayer,
    roomId: string,
    inviteId: string,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(user);
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 400 };
    }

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

    const updated = removeRoomInvite(room, inviteId);
    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(updated);
      this.removePendingRoomNotifications(room.id, { inviteId });
    });
    return { ok: true, room: updated };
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

    const currentWeekKey = this.getCurrentWeekKey();

    const receivedRatingsMap = new Map<string, number>();
    for (const row of toPlainRows<{ player_id: string; cnt: number }>(
      this.sqlite
        .prepare('SELECT player_id, COUNT(*) AS cnt FROM ratings WHERE week_key = ? GROUP BY player_id')
        .all(currentWeekKey),
    )) {
      receivedRatingsMap.set(row.player_id, Number(row.cnt ?? 0));
    }

    const authoredCommentsMap = new Map<string, number>();
    for (const row of toPlainRows<{ author_id: string; cnt: number }>(
      this.sqlite
        .prepare('SELECT author_id, COUNT(*) AS cnt FROM comments WHERE week_key = ? GROUP BY author_id')
        .all(currentWeekKey),
    )) {
      authoredCommentsMap.set(row.author_id, (authoredCommentsMap.get(row.author_id) ?? 0) + Number(row.cnt ?? 0));
    }
    for (const row of toPlainRows<{ author_id: string; cnt: number }>(
      this.sqlite
        .prepare('SELECT author_id, COUNT(*) AS cnt FROM replies WHERE week_key = ? GROUP BY author_id')
        .all(currentWeekKey),
    )) {
      authoredCommentsMap.set(row.author_id, (authoredCommentsMap.get(row.author_id) ?? 0) + Number(row.cnt ?? 0));
    }

    const joinedRoomsMap = new Map<string, number>();
    for (const room of this.getActiveRooms()) {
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

    const users: AdminUserAccount[] = this.getAllUsers()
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

    const currentDate = this.getCurrentDateKey();
    const currentWeekKey = this.getCurrentWeekKey(currentDate);
    const allUsers = this.getAllUsers();
    const usersById = new Map(allUsers.map((u) => [u.id, u]));
    const resolvePlayerInfo = (uid: string) => {
      const found = usersById.get(uid);
      return {
        nickname: found?.nickname ?? DELETED_PLAYER_DISPLAY_NAME,
        jerseyNumber: formatJerseyNumber(found?.jerseyNumber ?? '00'),
      };
    };

    const userRatingRows = toPlainRows<RatingDbRow>(
      this.sqlite
        .prepare(
          'SELECT * FROM ratings WHERE week_key = ? AND (author_id = ? OR player_id = ?) ORDER BY rowid ASC',
        )
        .all(currentWeekKey, targetUserId, targetUserId),
    );
    const givenRatings: AdminActivityRatingItem[] = [];
    const receivedRatings: AdminActivityRatingItem[] = [];
    for (const row of userRatingRows) {
      const r = this.mapRatingRow(row);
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
    const formatActivityText = (text: string, imgCount: number): string => {
      if (text.trim()) return text;
      return imgCount > 1 ? `[图片×${imgCount}]` : imgCount === 1 ? '[图片]' : '';
    };
    for (const c of this.loadCommentsForWeek(currentWeekKey)) {
      const targetInfo = resolvePlayerInfo(c.playerId);
      const cText = formatActivityText(c.content, c.images?.length ?? 0);
      if (c.authorId === targetUserId) {
        authoredComments.push({
          id: c.id,
          kind: 'comment',
          direction: 'authored',
          targetPlayerId: c.playerId,
          targetPlayerNickname: targetInfo.nickname,
          authorNickname: targetAccount.nickname,
          anonymous: Boolean(c.anonymous),
          content: cText,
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
          content: cText,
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
            content: formatActivityText(rep.content, rep.images?.length ?? 0),
            likeCount: rep.likedBy.length,
            createdAt: rep.createdAt,
          });
        }
      }
    }
    authoredComments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    receivedComments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const joinedRoomRows = toPlainRows<{
      id: string;
      title: string;
      court_note: string;
      mode: string;
      status: string;
      scheduled_at: string | null;
      created_at: string;
      role_label: string;
      is_host: number;
    }>(
      this.sqlite
        .prepare(
          `SELECT r.id, r.title, r.court_note, r.mode, r.status, r.scheduled_at, r.created_at,
                  rp.role_label, rp.is_host
           FROM room_participants rp
           JOIN rooms r ON r.id = rp.room_id
           WHERE rp.user_id = ?`,
        )
        .all(targetUserId),
    );
    const joinedRooms: AdminActivityRoomItem[] = joinedRoomRows
      .map((r) => ({
        roomId: r.id,
        title: r.title,
        courtNote: r.court_note,
        mode: r.mode as RoomMode,
        status: r.status as RoomStatus,
        scheduledAt: r.scheduled_at ?? r.created_at,
        roleLabel: r.role_label,
        isHost: Boolean(r.is_host),
      }))
      .sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt));

    return {
      ok: true,
      activity: {
        user: targetAccount,
        currentDate,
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
    now: Date = new Date(),
  ):
    | { ok: true; activity: PublicUserActivityResponse }
    | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness(now);
    const target = this.getUserById(targetUserId);
    if (!target || target.hiddenFromRoster) {
      return { ok: false, status: 404, error: '用户不存在' };
    }

    const currentDate = this.getCurrentDateKey();
    const currentWeekKey = this.getCurrentWeekKey(currentDate);
    const allUsers = this.getAllUsers();
    const usersById = new Map(allUsers.map((u) => [u.id, u]));
    const resolvePlayerInfo = (uid: string) => {
      const found = usersById.get(uid);
      return {
        nickname: found?.nickname ?? DELETED_PLAYER_DISPLAY_NAME,
        jerseyNumber: formatJerseyNumber(found?.jerseyNumber ?? '00'),
      };
    };

    const userRatingRows = toPlainRows<RatingDbRow>(
      this.sqlite
        .prepare(
          'SELECT * FROM ratings WHERE week_key = ? AND (author_id = ? OR player_id = ?) ORDER BY rowid ASC',
        )
        .all(currentWeekKey, targetUserId, targetUserId),
    );
    const givenRatings: AdminActivityRatingItem[] = [];
    const receivedRatings: AdminActivityRatingItem[] = [];
    for (const row of userRatingRows) {
      const r = this.mapRatingRow(row);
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
    const formatPublicActivityText = (text: string, imgCount: number): string => {
      if (text.trim()) return text;
      return imgCount > 1 ? `[图片×${imgCount}]` : imgCount === 1 ? '[图片]' : '';
    };
    for (const c of this.loadCommentsForWeek(currentWeekKey)) {
      const pagePlayer = usersById.get(c.playerId);
      if (!pagePlayer || !isRosterUser(pagePlayer)) continue;
      const targetInfo = resolvePlayerInfo(c.playerId);
      const cText = formatPublicActivityText(c.content, c.images?.length ?? 0);

      if (c.authorId === targetUserId && !c.anonymous) {
        authoredComments.push({
          id: c.id,
          kind: 'comment',
          direction: 'authored',
          targetPlayerId: c.playerId,
          targetPlayerNickname: targetInfo.nickname,
          authorNickname: target.nickname,
          anonymous: false,
          content: cText,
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
          content: cText,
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
            content: formatPublicActivityText(rep.content, rep.images?.length ?? 0),
            likeCount: rep.likedBy.length,
            createdAt: rep.createdAt,
          });
        }
      }
    }
    authoredComments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    receivedComments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const joinedRoomRows = toPlainRows<{
      id: string;
      title: string;
      court_note: string;
      mode: string;
      status: string;
      scheduled_at: string | null;
      created_at: string;
      role_label: string;
      is_host: number;
    }>(
      this.sqlite
        .prepare(
          `SELECT r.id, r.title, r.court_note, r.mode, r.status, r.scheduled_at, r.created_at,
                  rp.role_label, rp.is_host
           FROM room_participants rp
           JOIN rooms r ON r.id = rp.room_id
           WHERE rp.user_id = ?`,
        )
        .all(targetUserId),
    );
    const joinedRooms: AdminActivityRoomItem[] = joinedRoomRows
      .map((r) => ({
        roomId: r.id,
        title: r.title,
        courtNote: r.court_note,
        mode: r.mode as RoomMode,
        status: r.status as RoomStatus,
        scheduledAt: r.scheduled_at ?? r.created_at,
        roleLabel: r.role_label,
        isHost: Boolean(r.is_host),
      }))
      .sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt));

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
        currentDate,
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

    const existingUsers = this.getAllUsers();
    const check = validateAdminCreateUserInput(
      {
        ...input,
        jerseyNumber: requestedRole === 'spectator' ? undefined : input.jerseyNumber,
      },
      existingUsers,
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

    withImmediateTransaction(this.sqlite, () => {
      this.upsertUserInTx(newUser);
    });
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

    const allUsers = this.getAllUsers();
    const target = allUsers.find((u) => u.id === targetUserId);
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
    const check = validateProfileUpdateInput(validationInput, allUsers, target.id);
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

    withImmediateTransaction(this.sqlite, () => {
      if (effectiveNextRole === 'spectator' && changingRole) {
        // When downgraded to spectator, remove from active basketball room seats & pending basketball invites
        for (const room of this.getActiveRooms()) {
          if (isDiningRoom(room)) continue;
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
            if (transfer.dissolved || !transfer.room) {
              this.deleteRoomRowInTx(room.id);
            } else {
              this.saveRoomInTx(transfer.room);
            }
          } else if (cleanedInvites.length !== (room.invites ?? []).length) {
            this.saveRoomInTx(roomWithCleanInvites);
          }
        }
      }

      this.upsertUserInTx(target);
      this.syncUserDisplayReferences(target);
    });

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

    const target = this.getUserById(targetUserId);
    if (!target) {
      return { ok: false, status: 404, error: '目标账号不存在' };
    }

    const deletePermission = canManageTargetAccount(actor, target, 'delete');
    if (!deletePermission.allowed) {
      const status = target.id === actor.id ? 400 : 403;
      return { ok: false, status, error: deletePermission.reason ?? '无权删除该账号' };
    }

    withImmediateTransaction(this.sqlite, () => {
      // 1. Clean room invites, join requests & remove user from all active match/dining rooms
      for (const room of this.getActiveRooms()) {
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
          if (transfer.dissolved || !transfer.room) {
            this.deleteRoomRowInTx(room.id);
          } else {
            this.saveRoomInTx(transfer.room);
          }
        } else if (
          cleanedInvites.length !== (room.invites ?? []).length ||
          cleanedJoinRequests.length !== (room.joinRequests ?? []).length
        ) {
          this.saveRoomInTx(roomWithCleanInvites);
        }
      }

      // 1b. Anonymize deleted user inside historical archived rooms without deleting match/dining history
      const affectedHistoryRows = toPlainRows<{ payload_json: string }>(
        this.sqlite
          .prepare(
            `SELECT payload_json FROM rooms
             WHERE status = 'ended'
               AND (
                 id IN (SELECT room_id FROM room_participants WHERE user_id = ?)
                 OR instr(payload_json, ?) > 0
               )`,
          )
          .all(target.id, target.id),
      );
      for (const row of affectedHistoryRows) {
        const room = JSON.parse(row.payload_json) as MatchRoom;
        const anonymized: MatchRoom = {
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
                return Object.keys(cleaned).length > 0
                  ? { matchRatings: cleaned }
                  : { matchRatings: undefined };
              })()
            : {}),
        };
        this.saveRoomInTx(anonymized);
      }

      // 2. Delete ratings received on target user's own page (preserve ratings target gave to others)
      this.sqlite.prepare('DELETE FROM ratings WHERE player_id = ?').run(target.id);
      this.sqlite
        .prepare('DELETE FROM weekly_votes WHERE voter_id = ? OR target_player_id = ?')
        .run(target.id, target.id);

      // 3. Delete comments on target's own page (cascades likes/replies); anonymize comments/replies on others' pages
      this.sqlite.prepare('DELETE FROM comments WHERE player_id = ?').run(target.id);
      this.sqlite
        .prepare(
          `UPDATE comments
           SET author_id = 'deleted',
               author_nickname = CASE WHEN anonymous = 1 THEN ? ELSE ? END
           WHERE author_id = ?`,
        )
        .run(ANONYMOUS_DISPLAY_NAME, DELETED_PLAYER_DISPLAY_NAME, target.id);
      this.sqlite
        .prepare(
          `UPDATE replies
           SET author_id = 'deleted',
               author_nickname = CASE WHEN anonymous = 1 THEN ? ELSE ? END
           WHERE author_id = ?`,
        )
        .run(ANONYMOUS_DISPLAY_NAME, DELETED_PLAYER_DISPLAY_NAME, target.id);
      this.sqlite
        .prepare(
          `UPDATE replies
           SET reply_to_user_id = 'deleted',
               reply_to_nickname = ?
           WHERE reply_to_user_id = ?`,
        )
        .run(DELETED_PLAYER_DISPLAY_NAME, target.id);

      // 3b. Clean notifications targeting or received by deleted user; anonymize notifications authored by deleted user
      this.sqlite
        .prepare('DELETE FROM notifications WHERE recipient_id = ? OR player_id = ?')
        .run(target.id, target.id);
      const actorNotifRows = toPlainRows<{ read: number; payload_json: string }>(
        this.sqlite
          .prepare('SELECT read, payload_json FROM notifications WHERE actor_id = ?')
          .all(target.id),
      );
      for (const row of actorNotifRows) {
        const n = this.parseNotificationRow(row);
        const anonymizedNotif: UserNotification = {
          ...n,
          actorId: 'deleted',
          actorNickname: n.anonymous ? ANONYMOUS_DISPLAY_NAME : DELETED_PLAYER_DISPLAY_NAME,
          actorJerseyNumber: undefined,
          actorAvatarBg: undefined,
          actorAvatarPreset: undefined,
          actorRole: undefined,
          actorHiddenFromRoster: undefined,
        };
        this.upsertNotificationRowInTx(anonymizedNotif);
      }

      // 4. Remove user (all old session tokens immediately fail getUserByToken)
      this.sqlite.prepare('DELETE FROM users WHERE id = ?').run(target.id);
    });

    this.onlinePresence.delete(`user:${target.id}`);
    this.cleanupUnusedUploadedAvatar(target.avatarPreset);
    return {
      ok: true,
      deletedUserId: target.id,
      deletedNickname: target.nickname,
    };
  }

  private static readonly FEATURE_FLAG_META_KEYS: Record<SiteFeatureFlagKey, string> = {
    aiHeaderRatings: 'flag_ai_header_ratings',
    aiHeaderLeaderboard: 'flag_ai_header_leaderboard',
    aiHeaderRooms: 'flag_ai_header_rooms',
    aiHeaderProfile: 'flag_ai_header_profile',
    aiPlayerDetailScout: 'flag_ai_player_detail_scout',
    aiCommentAssist: 'flag_ai_comment_assist',
    aiLeaderboardDigest: 'flag_ai_leaderboard_digest',
    leaderboardAwards: 'flag_leaderboard_awards',
    weeklyVoteWeekendOnly: 'flag_weekly_vote_weekend_only',
    weeklyVotePublic: 'flag_weekly_vote_public',
    installBannerEnabled: 'install_banner_enabled',
  };

  public getFeatureFlags(): SiteFeatureFlags {
    const keys = ParkHupuStore.FEATURE_FLAG_META_KEYS;
    return {
      aiHeaderRatings: getAppMeta(this.sqlite, keys.aiHeaderRatings) !== '0',
      aiHeaderLeaderboard: getAppMeta(this.sqlite, keys.aiHeaderLeaderboard) !== '0',
      aiHeaderRooms: getAppMeta(this.sqlite, keys.aiHeaderRooms) !== '0',
      aiHeaderProfile: getAppMeta(this.sqlite, keys.aiHeaderProfile) !== '0',
      aiPlayerDetailScout: getAppMeta(this.sqlite, keys.aiPlayerDetailScout) !== '0',
      aiCommentAssist: getAppMeta(this.sqlite, keys.aiCommentAssist) !== '0',
      aiLeaderboardDigest: getAppMeta(this.sqlite, keys.aiLeaderboardDigest) !== '0',
      leaderboardAwards: getAppMeta(this.sqlite, keys.leaderboardAwards) !== '0',
      weeklyVoteWeekendOnly: getAppMeta(this.sqlite, keys.weeklyVoteWeekendOnly) === '1',
      weeklyVotePublic: getAppMeta(this.sqlite, keys.weeklyVotePublic) === '1',
      installBannerEnabled: getAppMeta(this.sqlite, keys.installBannerEnabled) !== '0',
    };
  }

  public updateFeatureFlags(
    actor: PublicPlayer,
    patch: Partial<SiteFeatureFlags>,
  ):
    | { ok: true; installBannerEnabled: boolean; featureFlags: SiteFeatureFlags }
    | { ok: false; status: number; error: string } {
    const liveActor = this.getUserById(actor.id);
    if (!liveActor || !isSuperAdminRole(liveActor.role)) {
      return { ok: false, status: 403, error: '仅系统超级管理员可执行此操作' };
    }
    const entries: Array<[SiteFeatureFlagKey, boolean]> = [];
    for (const [rawKey, value] of Object.entries(patch)) {
      if (!Object.prototype.hasOwnProperty.call(ParkHupuStore.FEATURE_FLAG_META_KEYS, rawKey)) {
        continue;
      }
      if (typeof value !== 'boolean') {
        return { ok: false, status: 400, error: `${rawKey} 必须为布尔值` };
      }
      entries.push([rawKey as SiteFeatureFlagKey, value]);
    }
    if (entries.length === 0) {
      return { ok: false, status: 400, error: '未提供有效的功能开关配置项' };
    }
    withImmediateTransaction(this.sqlite, () => {
      for (const [key, value] of entries) {
        setAppMeta(this.sqlite, ParkHupuStore.FEATURE_FLAG_META_KEYS[key], value ? '1' : '0');
      }
    });
    const featureFlags = this.getFeatureFlags();
    return {
      ok: true,
      installBannerEnabled: featureFlags.installBannerEnabled,
      featureFlags,
    };
  }

  public isInstallBannerEnabled(): boolean {
    return getAppMeta(this.sqlite, 'install_banner_enabled') !== '0';
  }

  public setInstallBannerEnabled(
    actor: PublicPlayer,
    enabled: boolean,
  ):
    | { ok: true; installBannerEnabled: boolean }
    | { ok: false; status: number; error: string } {
    const res = this.updateFeatureFlags(actor, { installBannerEnabled: enabled });
    if (!res.ok) return res;
    return {
      ok: true,
      installBannerEnabled: res.installBannerEnabled,
    };
  }

  // ==================== Half-Court Online Ball-Spin Team Grouping (No Captains) ====================

  private cryptoShuffle<T>(items: T[]): T[] {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = crypto.randomInt(0, i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  private buildBalancedSlotAssignments(
    room: MatchRoom,
    memberCount: number,
  ): RoomBallSpinSlotAssignment[] {
    const teamCount = getRoomTeamCount(room);
    const teamSlots: RoomStarterTeamSlot[] = ['red', 'blue', 'team_3', 'team_4', 'team_5', 'team_6'].slice(
      0,
      teamCount,
    ) as RoomStarterTeamSlot[];
    const shuffledTeamOrder = this.cryptoShuffle(teamSlots);
    const assignments: RoomBallSpinSlotAssignment[] = [];
    const perTeamCursor = new Map<RoomStarterTeamSlot, number>();
    for (const t of teamSlots) perTeamCursor.set(t, 0);

    for (let i = 0; i < memberCount; i += 1) {
      const targetTeam = shuffledTeamOrder[i % shuffledTeamOrder.length];
      const cursor = perTeamCursor.get(targetTeam) ?? 0;
      if (cursor < room.teamSize) {
        assignments.push({ team: targetTeam, slotIndex: cursor });
        perTeamCursor.set(targetTeam, cursor + 1);
      }
    }
    return this.cryptoShuffle(assignments);
  }

  private placeMemberInTeamSlot(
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
      const extraIdx = ['team_3', 'team_4', 'team_5', 'team_6'].indexOf(team);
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

  public joinBallSpinPool(
    user: PublicPlayer,
    roomId: string,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 404 };
    }
    if (!isHalfCourtBallSpinEligible(room)) {
      return { ok: false, error: '仅半场约球房支持转球分组', status: 400 };
    }
    const liveUser = this.getUserById(user.id);
    if (liveUser?.role === 'spectator' || user.role === 'spectator') {
      return { ok: false, error: '游客身份不能上场，先在“我的”一键加入球员榜', status: 403 };
    }
    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，暂不支持加入', status: 400 };
    }
    if (!room.ballSpin || room.ballSpin.phase !== 'collecting') {
      return { ok: false, error: '当前房间不在待分组报名阶段，请直接选择队伍空位', status: 400 };
    }
    if (isUserInBallSpinPool(room, user.id) || getMemberRoomTeam(room, user.id) !== null) {
      return { ok: true, room };
    }

    const totalSlots = getRoomTotalStarterSlots(room);
    const currentCount = getRoomAllStarterMembers(room).length + room.ballSpin.pool.length;
    if (currentCount >= totalSlots) {
      return { ok: false, error: '待分组人数已满', status: 400 };
    }

    const member: RoomSlotMember = {
      userId: user.id,
      nickname: liveUser?.nickname ?? user.nickname,
      jerseyNumber: liveUser?.jerseyNumber ?? user.jerseyNumber,
      avatarBg: liveUser?.avatarBg ?? user.avatarBg,
      avatarPreset: liveUser ? resolveUserAvatarPreset(liveUser) : user.avatarPreset,
      role: liveUser?.role ?? user.role,
      joinedAt: new Date().toISOString(),
    };

    const matchedInvite = (room.invites ?? []).find((inv) => inv.inviteeId === user.id);
    const nextRoom: MatchRoom = {
      ...room,
      invites: (room.invites ?? []).filter((inv) => inv.inviteeId !== user.id),
      ballSpin: {
        ...room.ballSpin,
        pool: [...room.ballSpin.pool, member],
      },
    };
    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(nextRoom);
      if (matchedInvite) {
        this.markRoomInviteNotificationsRead(user.id, room.id, matchedInvite.id);
      }
    });
    return { ok: true, room: nextRoom };
  }

  public enterBallSpinCollecting(
    actor: PublicPlayer,
    roomId: string,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(actor);
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 404 };
    }
    if (!isHalfCourtBallSpinEligible(room)) {
      return { ok: false, error: '仅半场约球房支持转球分组', status: 400 };
    }
    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或管理员可发起转球重分', status: 403 };
    }
    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，无法重新转球分组', status: 400 };
    }

    const existingStarters = getRoomAllStarterMembers(room);
    const existingPool = room.ballSpin?.pool ?? [];
    const seenIds = new Set<string>();
    const mergedPool: RoomSlotMember[] = [];
    for (const m of [...existingPool, ...existingStarters]) {
      if (!m?.userId || seenIds.has(m.userId)) continue;
      seenIds.add(m.userId);
      mergedPool.push(m);
    }

    const emptySlots = createEmptyRoomSlots(room.mode, getRoomTeamCount(room));
    const nextRoom: MatchRoom = {
      ...room,
      redTeam: emptySlots.redTeam,
      blueTeam: emptySlots.blueTeam,
      ...(emptySlots.extraTeams ? { extraTeams: emptySlots.extraTeams } : { extraTeams: undefined }),
      redCaptainId: null,
      blueCaptainId: null,
      ballSpin: {
        mode: 'spin',
        phase: 'collecting',
        pool: mergedPool,
        spinCount: room.ballSpin?.spinCount ?? 0,
        lastSpinAt: room.ballSpin?.lastSpinAt,
        lastSpinMode: room.ballSpin?.lastSpinMode,
        selfSpinQueue: undefined,
        selfSpinReveals: [],
      },
    };
    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(nextRoom);
    });
    return { ok: true, room: nextRoom };
  }

  public executeBallSpinAll(
    actor: PublicPlayer,
    roomId: string,
  ):
    | { ok: true; room: MatchRoom; reveals: RoomBallSpinReveal[] }
    | { ok: false; error: string; status?: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(actor);
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 404 };
    }
    if (!isHalfCourtBallSpinEligible(room)) {
      return { ok: false, error: '仅半场约球房支持转球分组', status: 400 };
    }
    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或管理员可一键转球分组', status: 403 };
    }
    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，无法转球分组', status: 400 };
    }

    const seenIds = new Set<string>();
    const participants: RoomSlotMember[] = [];
    for (const m of [...(room.ballSpin?.pool ?? []), ...getRoomAllStarterMembers(room)]) {
      if (!m?.userId || seenIds.has(m.userId)) continue;
      seenIds.add(m.userId);
      participants.push(m);
    }
    if (participants.length < 2) {
      return { ok: false, error: '至少需要 2 位球手报名才能开始转球分组', status: 400 };
    }

    const shuffledMembers = this.cryptoShuffle(participants);
    const slotAssignments = this.buildBalancedSlotAssignments(room, shuffledMembers.length);
    const emptySlots = createEmptyRoomSlots(room.mode, getRoomTeamCount(room));
    const nowIso = new Date().toISOString();

    let nextRoom: MatchRoom = {
      ...room,
      redTeam: emptySlots.redTeam,
      blueTeam: emptySlots.blueTeam,
      ...(emptySlots.extraTeams ? { extraTeams: emptySlots.extraTeams } : { extraTeams: undefined }),
      redCaptainId: null,
      blueCaptainId: null,
    };

    const reveals: RoomBallSpinReveal[] = [];
    for (let i = 0; i < shuffledMembers.length && i < slotAssignments.length; i += 1) {
      const member = shuffledMembers[i];
      const slot = slotAssignments[i];
      nextRoom = this.placeMemberInTeamSlot(nextRoom, member, slot.team, slot.slotIndex);
      reveals.push({
        userId: member.userId,
        nickname: member.nickname,
        jerseyNumber: member.jerseyNumber,
        avatarBg: member.avatarBg,
        avatarPreset: member.avatarPreset,
        team: slot.team,
        slotIndex: slot.slotIndex,
        revealedAt: nowIso,
      });
    }

    nextRoom = {
      ...nextRoom,
      ballSpin: {
        mode: 'spin',
        phase: 'assigned',
        pool: [],
        spinCount: (room.ballSpin?.spinCount ?? 0) + 1,
        lastSpinAt: nowIso,
        lastSpinMode: 'all',
        selfSpinQueue: undefined,
        selfSpinReveals: reveals,
      },
    };

    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(nextRoom);
    });
    return { ok: true, room: nextRoom, reveals };
  }

  public startBallSpinSelf(
    actor: PublicPlayer,
    roomId: string,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string; status?: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(actor);
    const room = this.getActiveRoomById(roomId);
    if (!room) {
      return { ok: false, error: '房间不存在或已解散', status: 404 };
    }
    if (!isHalfCourtBallSpinEligible(room)) {
      return { ok: false, error: '仅半场约球房支持转球分组', status: 400 };
    }
    if (!canManageRoom(liveActor, room)) {
      return { ok: false, error: '仅房主或管理员可开启全员自抽转球', status: 403 };
    }
    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，无法开启转球', status: 400 };
    }

    const seenIds = new Set<string>();
    const participants: RoomSlotMember[] = [];
    for (const m of [...(room.ballSpin?.pool ?? []), ...getRoomAllStarterMembers(room)]) {
      if (!m?.userId || seenIds.has(m.userId)) continue;
      seenIds.add(m.userId);
      participants.push(m);
    }
    if (participants.length < 2) {
      return { ok: false, error: '至少需要 2 位球手报名才能开启全员自抽转球', status: 400 };
    }

    const queue = this.buildBalancedSlotAssignments(room, participants.length);
    const emptySlots = createEmptyRoomSlots(room.mode, getRoomTeamCount(room));
    const nowIso = new Date().toISOString();

    const nextRoom: MatchRoom = {
      ...room,
      redTeam: emptySlots.redTeam,
      blueTeam: emptySlots.blueTeam,
      ...(emptySlots.extraTeams ? { extraTeams: emptySlots.extraTeams } : { extraTeams: undefined }),
      redCaptainId: null,
      blueCaptainId: null,
      ballSpin: {
        mode: 'spin',
        phase: 'spinning_self',
        pool: participants,
        spinCount: (room.ballSpin?.spinCount ?? 0) + 1,
        lastSpinAt: nowIso,
        lastSpinMode: 'self',
        selfSpinQueue: queue,
        selfSpinReveals: [],
      },
    };

    withImmediateTransaction(this.sqlite, () => {
      this.saveRoomInTx(nextRoom);
    });
    return { ok: true, room: nextRoom };
  }

  public claimBallSpinSelf(
    user: PublicPlayer,
    roomId: string,
  ):
    | { ok: true; room: MatchRoom; reveal: RoomBallSpinReveal }
    | { ok: false; error: string; status?: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    return withImmediateTransaction(this.sqlite, () => {
      const room = this.getActiveRoomById(roomId);
      if (!room) {
        return { ok: false as const, error: '房间不存在或已解散', status: 404 as const };
      }
      if (!isHalfCourtBallSpinEligible(room) || !room.ballSpin || room.ballSpin.phase !== 'spinning_self') {
        return { ok: false as const, error: '当前房间未开启全员自抽转球', status: 400 as const };
      }
      if (isRoomStarted(room)) {
        return { ok: false as const, error: '房间已开打，无法继续转球', status: 400 as const };
      }
      const member = room.ballSpin.pool.find((m) => m.userId === user.id);
      if (!member) {
        return { ok: false as const, error: '你已完成转球或不在待抽池中', status: 400 as const };
      }
      const queue = [...(room.ballSpin.selfSpinQueue ?? [])];
      const assignedSlot = queue.shift();
      if (!assignedSlot) {
        return { ok: false as const, error: '当前签池已空，请刷新房间状态', status: 400 as const };
      }

      const nowIso = new Date().toISOString();
      const nextPool = room.ballSpin.pool.filter((m) => m.userId !== user.id);
      const reveal: RoomBallSpinReveal = {
        userId: member.userId,
        nickname: member.nickname,
        jerseyNumber: member.jerseyNumber,
        avatarBg: member.avatarBg,
        avatarPreset: member.avatarPreset,
        team: assignedSlot.team,
        slotIndex: assignedSlot.slotIndex,
        revealedAt: nowIso,
      };

      let nextRoom = this.placeMemberInTeamSlot(room, member, assignedSlot.team, assignedSlot.slotIndex);
      const finished = nextPool.length === 0;
      nextRoom = {
        ...nextRoom,
        ballSpin: {
          ...room.ballSpin,
          phase: finished ? 'assigned' : 'spinning_self',
          pool: nextPool,
          selfSpinQueue: finished ? undefined : queue,
          selfSpinReveals: [...(room.ballSpin.selfSpinReveals ?? []), reveal],
        },
      };
      this.saveRoomInTx(nextRoom);
      return { ok: true as const, room: nextRoom, reveal };
    });
  }

  public autoAssignRemainingBallSpin(
    actor: PublicPlayer,
    roomId: string,
  ):
    | { ok: true; room: MatchRoom; reveals: RoomBallSpinReveal[] }
    | { ok: false; error: string; status?: 400 | 403 | 404 } {
    this.ensureDailyFreshness();
    const liveActor = this.resolveRoomActor(actor);
    return withImmediateTransaction(this.sqlite, () => {
      const room = this.getActiveRoomById(roomId);
      if (!room) {
        return { ok: false as const, error: '房间不存在或已解散', status: 404 as const };
      }
      if (!isHalfCourtBallSpinEligible(room) || !room.ballSpin || room.ballSpin.phase !== 'spinning_self') {
        return { ok: false as const, error: '当前房间不在自抽进行中', status: 400 as const };
      }
      if (!canManageRoom(liveActor, room)) {
        return { ok: false as const, error: '仅房主或管理员可代转剩余球友', status: 403 as const };
      }
      if (isRoomStarted(room)) {
        return { ok: false as const, error: '房间已开打，无法继续转球', status: 400 as const };
      }

      const remainingPool = this.cryptoShuffle([...room.ballSpin.pool]);
      const queue = [...(room.ballSpin.selfSpinQueue ?? [])];
      const nowIso = new Date().toISOString();
      let nextRoom: MatchRoom = room;
      const newReveals: RoomBallSpinReveal[] = [];

      for (const member of remainingPool) {
        const slot = queue.shift();
        if (!slot) break;
        nextRoom = this.placeMemberInTeamSlot(nextRoom, member, slot.team, slot.slotIndex);
        newReveals.push({
          userId: member.userId,
          nickname: member.nickname,
          jerseyNumber: member.jerseyNumber,
          avatarBg: member.avatarBg,
          avatarPreset: member.avatarPreset,
          team: slot.team,
          slotIndex: slot.slotIndex,
          revealedAt: nowIso,
          autoAssigned: true,
        });
      }

      nextRoom = {
        ...nextRoom,
        ballSpin: {
          ...room.ballSpin,
          phase: 'assigned',
          pool: [],
          selfSpinQueue: undefined,
          selfSpinReveals: [...(room.ballSpin.selfSpinReveals ?? []), ...newReveals],
        },
      };
      this.saveRoomInTx(nextRoom);
      return { ok: true as const, room: nextRoom, reveals: newReveals };
    });
  }

  // ==================== Weekly MVP & Darkest Voting ====================

  private buildWeeklyVoteBoardForCategory(params: {
    weekKey: string;
    category: WeeklyVoteCategory;
    rosterPlayers: PlayerSummary[];
    usersById: Map<string, StoredUser>;
    isPublic: boolean;
  }): WeeklyVoteBoard {
    const rows = toPlainRows<{ voter_id: string; target_player_id: string }>(
      this.sqlite
        .prepare(
          'SELECT voter_id, target_player_id FROM weekly_votes WHERE week_key = ? AND category = ?',
        )
        .all(params.weekKey, params.category),
    );

    const rosterIds = new Set(params.rosterPlayers.map((p) => p.id));
    const votesByTarget = new Map<string, string[]>();
    const uniqueVoters = new Set<string>();
    let totalVotes = 0;

    for (const row of rows) {
      if (!rosterIds.has(row.target_player_id)) continue;
      if (!params.usersById.has(row.voter_id)) continue;
      uniqueVoters.add(row.voter_id);
      totalVotes += 1;
      const list = votesByTarget.get(row.target_player_id) ?? [];
      list.push(row.voter_id);
      votesByTarget.set(row.target_player_id, list);
    }

    const candidates: WeeklyVoteCandidateSummary[] = params.rosterPlayers
      .map((p) => {
        const voterIds = votesByTarget.get(p.id) ?? [];
        const voteCount = voterIds.length;
        const percent = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 1000) / 10 : 0;
        let voters: WeeklyVoteVoterInfo[] | undefined;
        if (params.isPublic && voterIds.length > 0) {
          voters = voterIds
            .map((uid) => params.usersById.get(uid))
            .filter((u): u is StoredUser => Boolean(u))
            .map((u) => ({
              userId: u.id,
              nickname: u.nickname,
              jerseyNumber: formatJerseyNumber(u.jerseyNumber),
              avatarBg: u.avatarBg,
              avatarPreset: resolveUserAvatarPreset(u),
            }));
        }
        return {
          playerId: p.id,
          nickname: p.nickname,
          jerseyNumber: formatJerseyNumber(p.jerseyNumber),
          avatarBg: p.avatarBg,
          avatarPreset: p.avatarPreset,
          role: p.role,
          averageScore: p.averageScore,
          ratingCount: p.ratingCount,
          heatScore: p.heatScore,
          voteCount,
          percent,
          ...(voters ? { voters } : {}),
        };
      })
      .sort((a, b) => {
        if (b.voteCount !== a.voteCount) return b.voteCount - a.voteCount;
        if (params.category === 'mvp') {
          const sa = a.averageScore ?? -1;
          const sb = b.averageScore ?? -1;
          if (sb !== sa) return sb - sa;
        } else {
          const sa = a.averageScore ?? 99;
          const sb = b.averageScore ?? 99;
          if (sa !== sb) return sa - sb;
        }
        if (b.heatScore !== a.heatScore) return b.heatScore - a.heatScore;
        return a.nickname.localeCompare(b.nickname, 'zh-CN');
      });

    const maxVotes = candidates.length > 0 ? candidates[0].voteCount : 0;
    const leaderIds =
      maxVotes > 0 ? candidates.filter((c) => c.voteCount === maxVotes).map((c) => c.playerId) : [];

    return {
      totalVotes,
      voterCount: uniqueVoters.size,
      leaderIds,
      candidates,
    };
  }

  private buildWeeklyVoteArchiveSnapshotInTx(
    weekKey: string,
    rosterPlayers: PlayerSummary[],
    usersById: Map<string, StoredUser>,
  ): WeeklyArchive['weeklyVotes'] | undefined {
    const isPublic = this.getFeatureFlags().weeklyVotePublic;
    const mvpBoard = this.buildWeeklyVoteBoardForCategory({
      weekKey,
      category: 'mvp',
      rosterPlayers,
      usersById,
      isPublic,
    });
    const darkestBoard = this.buildWeeklyVoteBoardForCategory({
      weekKey,
      category: 'darkest',
      rosterPlayers,
      usersById,
      isPublic,
    });
    if (mvpBoard.totalVotes === 0 && darkestBoard.totalVotes === 0) {
      return undefined;
    }
    const toWinner = (board: WeeklyVoteBoard): WeeklyVoteWinnerSnapshot | null => {
      const top = board.candidates[0];
      if (!top || top.voteCount <= 0) return null;
      return {
        playerId: top.playerId,
        nickname: top.nickname,
        jerseyNumber: top.jerseyNumber,
        avatarBg: top.avatarBg,
        avatarPreset: top.avatarPreset,
        voteCount: top.voteCount,
        percent: top.percent,
      };
    };
    return {
      mvpWinner: toWinner(mvpBoard),
      darkestWinner: toWinner(darkestBoard),
      mvpBoard,
      darkestBoard,
    };
  }

  public getWeeklyVoteSummary(
    currentUser: StoredUser | PublicPlayer | null,
    now: Date = new Date(),
    cachedPlayers?: PlayerSummary[],
    cachedUsersById?: Map<string, StoredUser>,
    cachedFlags?: SiteFeatureFlags,
  ): WeeklyVoteSummary {
    const todayKey = getShanghaiDateKey(now);
    const weekKey = getShanghaiWeekKeyFromDateKey(todayKey);
    const flags = cachedFlags ?? this.getFeatureFlags();
    const windowState = isWeeklyVoteWindowOpen(flags.weeklyVoteWeekendOnly, now);

    const usersById =
      cachedUsersById ?? new Map<string, StoredUser>(this.getAllUsers().map((u) => [u.id, u]));
    let rosterPlayers = cachedPlayers;
    if (!rosterPlayers) {
      const ratings = this.getRatingsForWeek(weekKey);
      const comments = this.loadCommentsForWeek(weekKey);
      const ratingsByPlayer = new Map<string, PlayerRatingRecord[]>();
      const commentsByPlayer = new Map<string, CommentRecord[]>();
      for (const r of ratings) {
        const list = ratingsByPlayer.get(r.playerId) ?? [];
        list.push(r);
        ratingsByPlayer.set(r.playerId, list);
      }
      for (const c of comments) {
        const list = commentsByPlayer.get(c.playerId) ?? [];
        list.push(c);
        commentsByPlayer.set(c.playerId, list);
      }
      rosterPlayers = Array.from(usersById.values())
        .filter(isRosterUser)
        .map((u) =>
          computePlayerSummary(
            toPublicPlayer(u),
            ratingsByPlayer.get(u.id) ?? [],
            commentsByPlayer.get(u.id) ?? [],
            currentUser?.id ?? null,
            todayKey,
          ),
        );
    }

    const mvp = this.buildWeeklyVoteBoardForCategory({
      weekKey,
      category: 'mvp',
      rosterPlayers,
      usersById,
      isPublic: flags.weeklyVotePublic,
    });
    const darkest = this.buildWeeklyVoteBoardForCategory({
      weekKey,
      category: 'darkest',
      rosterPlayers,
      usersById,
      isPublic: flags.weeklyVotePublic,
    });

    const myVotes: { mvp: string | null; darkest: string | null } = { mvp: null, darkest: null };
    if (currentUser) {
      const myRows = toPlainRows<{ category: string; target_player_id: string }>(
        this.sqlite
          .prepare('SELECT category, target_player_id FROM weekly_votes WHERE week_key = ? AND voter_id = ?')
          .all(weekKey, currentUser.id),
      );
      for (const row of myRows) {
        if (row.category === 'mvp') myVotes.mvp = row.target_player_id;
        if (row.category === 'darkest') myVotes.darkest = row.target_player_id;
      }
    }

    return {
      weekKey,
      isOpen: windowState.isOpen,
      weekendOnly: flags.weeklyVoteWeekendOnly,
      isPublic: flags.weeklyVotePublic,
      ...(windowState.opensAt ? { opensAt: windowState.opensAt } : {}),
      myVotes,
      mvp,
      darkest,
    };
  }

  public castWeeklyVote(
    voter: PublicPlayer,
    category: WeeklyVoteCategory,
    targetPlayerId: string | null,
    now: Date = new Date(),
  ): { ok: true; summary: WeeklyVoteSummary; action: 'voted' | 'cleared' } | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness(now);
    const liveVoter = this.getUserById(voter.id);
    if (!liveVoter) {
      return { ok: false, status: 403, error: '账号无效或已失效' };
    }
    if (category !== 'mvp' && category !== 'darkest') {
      return { ok: false, status: 400, error: '无效的票选榜单类型' };
    }
    const flags = this.getFeatureFlags();
    const windowState = isWeeklyVoteWindowOpen(flags.weeklyVoteWeekendOnly, now);
    if (!windowState.isOpen) {
      return { ok: false, status: 400, error: '当前已开启仅周末投票，将于本周六 00:00 开放' };
    }

    const weekKey = this.getCurrentWeekKey(getShanghaiDateKey(now));
    const cleanTarget = targetPlayerId ? targetPlayerId.trim() : null;

    if (cleanTarget) {
      const targetUser = this.getUserById(cleanTarget);
      if (!targetUser || !isRosterUser(targetUser)) {
        return { ok: false, status: 404, error: '所选球手不存在或不在现役榜中' };
      }
    }

    const outcome = withImmediateTransaction(this.sqlite, () => {
      const existing = toPlainRow<{ target_player_id: string }>(
        this.sqlite
          .prepare(
            'SELECT target_player_id FROM weekly_votes WHERE week_key = ? AND category = ? AND voter_id = ?',
          )
          .get(weekKey, category, liveVoter.id),
      );

      // Clear vote when targetPlayerId is null or re-clicking the same candidate
      if (!cleanTarget || existing?.target_player_id === cleanTarget) {
        this.sqlite
          .prepare('DELETE FROM weekly_votes WHERE week_key = ? AND category = ? AND voter_id = ?')
          .run(weekKey, category, liveVoter.id);
        return { ok: true as const, action: 'cleared' as const };
      }

      // Disallow voting the exact same player as both MVP and Darkest simultaneously
      const oppositeCategory: WeeklyVoteCategory = category === 'mvp' ? 'darkest' : 'mvp';
      const oppositeVote = toPlainRow<{ target_player_id: string }>(
        this.sqlite
          .prepare(
            'SELECT target_player_id FROM weekly_votes WHERE week_key = ? AND category = ? AND voter_id = ?',
          )
          .get(weekKey, oppositeCategory, liveVoter.id),
      );
      if (oppositeVote?.target_player_id === cleanTarget) {
        return {
          ok: false as const,
          status: 400,
          error:
            category === 'mvp'
              ? '你已将该球手投为「周最黑」，请先取消后再改投「周最佳」'
              : '你已将该球手投为「周最佳」，请先取消后再改投「周最黑」',
        };
      }

      this.sqlite
        .prepare(
          `INSERT INTO weekly_votes (week_key, category, voter_id, target_player_id, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(week_key, category, voter_id) DO UPDATE SET
             target_player_id = excluded.target_player_id,
             updated_at = excluded.updated_at`,
        )
        .run(weekKey, category, liveVoter.id, cleanTarget, now.toISOString());

      return { ok: true as const, action: 'voted' as const };
    });

    if (!outcome.ok) {
      return outcome;
    }

    return {
      ok: true,
      action: outcome.action,
      summary: this.getWeeklyVoteSummary(liveVoter, now),
    };
  }

  // ==================== 06:00 AM Daily & Weekly Summary Digests ====================

  private computePersonalDigestStats(
    digest: SummaryDigestRecord,
    userId: string | null,
  ): SummaryDigestPersonalStats | null {
    if (!userId) return null;
    if (digest.kind === 'weekly') {
      const archive = this.getWeeklyArchive(digest.periodKey);
      const givenRows = toPlainRows<{ stars: number }>(
        this.sqlite
          .prepare('SELECT stars FROM ratings WHERE week_key = ? AND author_id = ?')
          .all(digest.periodKey, userId),
      );
      const givenRatingCount = givenRows.length;
      const givenAverageScore =
        givenRatingCount > 0
          ? Math.round(
              (givenRows.reduce((s, r) => s + normalizeStars(Number(r.stars)) * 2, 0) /
                givenRatingCount) *
                10,
            ) / 10
          : null;

      if (archive) {
        const idx = archive.players.findIndex((p) => p.id === userId);
        const found = idx >= 0 ? archive.players[idx] : null;
        if (found && found.ratingCount > 0) {
          return {
            averageScore: found.averageScore,
            ratingCount: found.ratingCount,
            rank: idx + 1,
            commentCount: found.commentCount,
            givenRatingCount,
            givenAverageScore,
          };
        }
      }
      if (givenRatingCount > 0) {
        return {
          averageScore: null,
          ratingCount: 0,
          givenRatingCount,
          givenAverageScore,
        };
      }
      return null;
    }

    const dayKey = digest.periodKey;
    const rows = toPlainRows<{ stars: number }>(
      this.sqlite
        .prepare('SELECT stars FROM ratings WHERE rating_date = ? AND player_id = ?')
        .all(dayKey, userId),
    );
    const givenRows = toPlainRows<{ stars: number }>(
      this.sqlite
        .prepare('SELECT stars FROM ratings WHERE rating_date = ? AND author_id = ?')
        .all(dayKey, userId),
    );
    const givenRatingCount = givenRows.length;
    const givenAverageScore =
      givenRatingCount > 0
        ? Math.round(
            (givenRows.reduce((s, r) => s + normalizeStars(Number(r.stars)) * 2, 0) /
              givenRatingCount) *
              10,
          ) / 10
        : null;

    if (rows.length === 0 && givenRatingCount === 0) return null;
    const avg =
      rows.length > 0
        ? Math.round(
            (rows.reduce((sum, r) => sum + normalizeStars(Number(r.stars)) * 2, 0) / rows.length) *
              10,
          ) / 10
        : null;
    const weekKeyOfDay = getShanghaiWeekKeyFromDateKey(dayKey);
    const commentRows = toPlainRows<{ created_at: string }>(
      this.sqlite
        .prepare(
          `SELECT created_at FROM comments
           WHERE week_key = ? AND player_id = ?`,
        )
        .all(weekKeyOfDay, userId),
    );
    const exactDayComments = commentRows.filter(
      (c) => getShanghaiDateKey(new Date(c.created_at)) === dayKey,
    ).length;

    let rank: number | undefined;
    if (rows.length > 0 && digest.topPlayers.length > 0) {
      const topIdx = digest.topPlayers.findIndex((p) => p.playerId === userId);
      if (topIdx >= 0) rank = topIdx + 1;
    }

    return {
      averageScore: avg,
      ratingCount: rows.length,
      ...(rank !== undefined ? { rank } : {}),
      commentCount: exactDayComments,
      givenRatingCount,
      givenAverageScore,
    };
  }

  private computeSummaryDigestEnrichment(
    kind: SummaryDigestKind,
    periodKey: string,
    usersById?: Map<string, StoredUser>,
  ): {
    parkAverageScore: number | null;
    ratedPlayerCount: number;
    fullScoreCount: number;
    starDistribution: SummaryDigestStarBucket[];
    spotlights: SummaryDigestSpotlightItem[];
    topPlayers: SummaryDigestTopPlayer[];
    hotComments: SummaryDigestCommentItem[];
    roomsSummary: SummaryDigestRoomsSummary | null;
  } {
    const userMap =
      usersById ?? new Map<string, StoredUser>(this.getAllUsers().map((u) => [u.id, u]));

    const ratingRows = toPlainRows<{ player_id: string; author_id: string; stars: number }>(
      kind === 'weekly'
        ? this.sqlite
            .prepare('SELECT player_id, author_id, stars FROM ratings WHERE week_key = ?')
            .all(periodKey)
        : this.sqlite
            .prepare('SELECT player_id, author_id, stars FROM ratings WHERE rating_date = ?')
            .all(periodKey),
    );

    const bucketCounts: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    let totalScoreSum = 0;
    let fullScoreCount = 0;

    const playerStats = new Map<
      string,
      { sum: number; count: number; minScore: number; maxScore: number }
    >();
    const raterCounts = new Map<string, number>();

    for (const row of ratingRows) {
      const normStars = normalizeStars(Number(row.stars));
      const score = normStars * 2;
      totalScoreSum += score;
      if (normStars >= 5) fullScoreCount += 1;
      const bucket = Math.min(5, Math.max(1, Math.round(normStars)));
      bucketCounts[bucket] = (bucketCounts[bucket] ?? 0) + 1;

      raterCounts.set(row.author_id, (raterCounts.get(row.author_id) ?? 0) + 1);

      const cur = playerStats.get(row.player_id);
      if (!cur) {
        playerStats.set(row.player_id, {
          sum: score,
          count: 1,
          minScore: score,
          maxScore: score,
        });
      } else {
        cur.sum += score;
        cur.count += 1;
        cur.minScore = Math.min(cur.minScore, score);
        cur.maxScore = Math.max(cur.maxScore, score);
      }
    }

    const totalRatings = ratingRows.length;
    const parkAverageScore =
      totalRatings > 0 ? Math.round((totalScoreSum / totalRatings) * 10) / 10 : null;

    const starDistribution: SummaryDigestStarBucket[] = [5, 4, 3, 2, 1].map((stars) => ({
      stars,
      count: bucketCounts[stars] ?? 0,
      percent:
        totalRatings > 0 ? Math.round(((bucketCounts[stars] ?? 0) / totalRatings) * 100) : 0,
    }));

    const rosterEntries = Array.from(playerStats.entries())
      .map(([pid, st]) => {
        const u = userMap.get(pid);
        if (!u || !isRosterUser(u)) return null;
        return {
          user: u,
          averageScore: Math.round((st.sum / st.count) * 10) / 10,
          ratingCount: st.count,
          minScore: st.minScore,
          maxScore: st.maxScore,
          spread: Math.round((st.maxScore - st.minScore) * 10) / 10,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const sortedByScore = [...rosterEntries].sort((a, b) => {
      if (b.averageScore !== a.averageScore) return b.averageScore - a.averageScore;
      return b.ratingCount - a.ratingCount;
    });

    const topPlayers: SummaryDigestTopPlayer[] = sortedByScore.slice(0, 5).map((entry) => ({
      playerId: entry.user.id,
      nickname: entry.user.nickname,
      jerseyNumber: formatJerseyNumber(entry.user.jerseyNumber),
      avatarBg: entry.user.avatarBg,
      avatarPreset: resolveUserAvatarPreset(entry.user),
      averageScore: entry.averageScore,
      ratingCount: entry.ratingCount,
    }));

    const spotlights: SummaryDigestSpotlightItem[] = [];
    const buildSpotlight = (
      itemKind: SummaryDigestSpotlightItem['kind'],
      badge: string,
      u: StoredUser,
      metricText: string,
    ): SummaryDigestSpotlightItem => ({
      kind: itemKind,
      badge,
      playerId: u.id,
      nickname: u.nickname,
      jerseyNumber: formatJerseyNumber(u.jerseyNumber),
      avatarBg: u.avatarBg,
      avatarPreset: resolveUserAvatarPreset(u),
      metricText,
    });

    // 1. Most rated player (人气焦点)
    const mostRated = [...rosterEntries].sort((a, b) => {
      if (b.ratingCount !== a.ratingCount) return b.ratingCount - a.ratingCount;
      return b.averageScore - a.averageScore;
    })[0];
    if (mostRated && mostRated.ratingCount >= 2) {
      spotlights.push(
        buildSpotlight(
          'most_rated',
          '人气焦点',
          mostRated.user,
          `${mostRated.ratingCount}人打分 · 均分${mostRated.averageScore.toFixed(1)}`,
        ),
      );
    }

    // 2. Most active rater (最勤快裁判)
    const topRaterEntry = Array.from(raterCounts.entries())
      .map(([uid, count]) => ({ user: userMap.get(uid) ?? null, count }))
      .filter((x): x is { user: StoredUser; count: number } => Boolean(x.user && !x.user.hiddenFromRoster))
      .sort((a, b) => b.count - a.count)[0];
    if (topRaterEntry && topRaterEntry.count >= 2) {
      spotlights.push(
        buildSpotlight(
          'active_rater',
          '最勤快裁判',
          topRaterEntry.user,
          `出手 ${topRaterEntry.count} 次评分`,
        ),
      );
    }

    // 3. Most controversial (争议焦点) or most consistent (口碑最稳)
    const multiRated = rosterEntries.filter((e) => e.ratingCount >= 2);
    const mostControversial = [...multiRated].sort((a, b) => {
      if (b.spread !== a.spread) return b.spread - a.spread;
      return b.ratingCount - a.ratingCount;
    })[0];
    if (mostControversial && mostControversial.spread >= 2) {
      spotlights.push(
        buildSpotlight(
          'most_controversial',
          '争议焦点',
          mostControversial.user,
          `最高${mostControversial.maxScore.toFixed(0)} · 最低${mostControversial.minScore.toFixed(0)}`,
        ),
      );
    } else if (multiRated.length > 0) {
      const mostConsistent = [...multiRated].sort((a, b) => {
        if (a.spread !== b.spread) return a.spread - b.spread;
        if (b.averageScore !== a.averageScore) return b.averageScore - a.averageScore;
        return b.ratingCount - a.ratingCount;
      })[0];
      if (mostConsistent && mostConsistent.spread <= 1) {
        spotlights.push(
          buildSpotlight(
            'most_consistent',
            '口碑最稳',
            mostConsistent.user,
            `${mostConsistent.ratingCount}人齐赞 · 均分${mostConsistent.averageScore.toFixed(1)}`,
          ),
        );
      }
    }

    // 4. Needs warmup (待找回手感) — only when score <= 6.5 and not #1
    const lowestEntry = sortedByScore[sortedByScore.length - 1];
    if (
      lowestEntry &&
      sortedByScore.length >= 2 &&
      lowestEntry.user.id !== sortedByScore[0].user.id &&
      lowestEntry.averageScore <= 6.5
    ) {
      spotlights.push(
        buildSpotlight(
          'needs_warmup',
          '待找回手感',
          lowestEntry.user,
          `均分 ${lowestEntry.averageScore.toFixed(1)} · 下场反弹`,
        ),
      );
    }

    // Comments spotlight (up to 3)
    const targetWeekKey =
      kind === 'weekly' ? periodKey : getShanghaiWeekKeyFromDateKey(periodKey);
    const weekComments = this.loadCommentsForWeek(targetWeekKey);
    const periodComments =
      kind === 'weekly'
        ? weekComments
        : weekComments.filter((c) => getShanghaiDateKey(new Date(c.createdAt)) === periodKey);

    const hotComments: SummaryDigestCommentItem[] = [...periodComments]
      .sort((a, b) => {
        if (b.likedBy.length !== a.likedBy.length) return b.likedBy.length - a.likedBy.length;
        return b.createdAt.localeCompare(a.createdAt);
      })
      .slice(0, 3)
      .map((c) => {
        const target = userMap.get(c.playerId);
        return {
          playerId: c.playerId,
          playerNickname: target?.nickname ?? '球手',
          authorNickname: c.anonymous ? ANONYMOUS_DISPLAY_NAME : c.authorNickname,
          anonymous: Boolean(c.anonymous),
          content: c.content,
          imageCount: c.images?.length ?? 0,
          likeCount: c.likedBy.length,
        };
      });

    // Rooms activity summary for that period
    const roomRows = toPlainRows<{
      id: string;
      room_kind: string;
      status: string;
      scheduled_at: string | null;
      started_at: string | null;
      ended_at: string | null;
      created_at: string;
    }>(
      this.sqlite
        .prepare(
          `SELECT id, room_kind, status, scheduled_at, started_at, ended_at, created_at
           FROM rooms
           WHERE status != 'cancelled'`,
        )
        .all(),
    );

    const matchedRoomIds: string[] = [];
    let basketballCount = 0;
    let diningCount = 0;
    for (const r of roomRows) {
      const anchorIso = r.ended_at || r.started_at || r.scheduled_at || r.created_at;
      if (!anchorIso) continue;
      const anchorDate = getShanghaiDateKey(new Date(anchorIso));
      const matches =
        kind === 'weekly'
          ? getShanghaiWeekKeyFromDateKey(anchorDate) === periodKey
          : anchorDate === periodKey;
      if (!matches) continue;
      matchedRoomIds.push(r.id);
      if (r.room_kind === 'dining') diningCount += 1;
      else basketballCount += 1;
    }

    let roomsSummary: SummaryDigestRoomsSummary | null = null;
    if (matchedRoomIds.length > 0) {
      const placeholders = matchedRoomIds.map(() => '?').join(',');
      const countRow = toPlainRow<{ cnt: number }>(
        this.sqlite
          .prepare(
            `SELECT COUNT(*) AS cnt FROM room_participants WHERE room_id IN (${placeholders})`,
          )
          .get(...matchedRoomIds),
      );
      roomsSummary = {
        basketballCount,
        diningCount,
        participantCount: Number(countRow?.cnt ?? 0),
      };
    }

    return {
      parkAverageScore,
      ratedPlayerCount: rosterEntries.length,
      fullScoreCount,
      starDistribution,
      spotlights: spotlights.slice(0, 4),
      topPlayers,
      hotComments,
      roomsSummary,
    };
  }

  private hydrateSummaryDigestRecord(
    parsed: SummaryDigestRecord,
    currentUser: StoredUser | PublicPlayer | null,
  ): SummaryDigestRecord {
    const needsEnrichment =
      parsed.parkAverageScore === undefined ||
      parsed.starDistribution === undefined ||
      parsed.spotlights === undefined ||
      parsed.hotComments === undefined;

    let enriched = parsed;
    if (needsEnrichment && parsed.periodKey) {
      const extra = this.computeSummaryDigestEnrichment(parsed.kind, parsed.periodKey);
      enriched = {
        ...parsed,
        topPlayers:
          extra.topPlayers.length > parsed.topPlayers.length
            ? extra.topPlayers
            : parsed.topPlayers,
        parkAverageScore: parsed.parkAverageScore ?? extra.parkAverageScore,
        ratedPlayerCount: parsed.ratedPlayerCount ?? extra.ratedPlayerCount,
        fullScoreCount: parsed.fullScoreCount ?? extra.fullScoreCount,
        starDistribution: parsed.starDistribution ?? extra.starDistribution,
        spotlights: parsed.spotlights ?? extra.spotlights,
        hotComments:
          parsed.hotComments ??
          (extra.hotComments.length > 0
            ? extra.hotComments
            : parsed.brightestComment
              ? [parsed.brightestComment]
              : []),
        roomsSummary: parsed.roomsSummary !== undefined ? parsed.roomsSummary : extra.roomsSummary,
      };
    }

    return {
      ...enriched,
      myStats: this.computePersonalDigestStats(enriched, currentUser?.id ?? null),
    };
  }

  public getSummaryDigestById(
    digestId: string,
    currentUser: StoredUser | PublicPlayer | null,
  ): SummaryDigestRecord | null {
    const cleanId = String(digestId ?? '').trim();
    if (!cleanId) return null;
    const row = toPlainRow<{ payload_json: string }>(
      this.sqlite.prepare('SELECT payload_json FROM summary_digests WHERE id = ?').get(cleanId),
    );
    if (!row?.payload_json) return null;
    try {
      const parsed = JSON.parse(row.payload_json) as SummaryDigestRecord;
      return this.hydrateSummaryDigestRecord(parsed, currentUser);
    } catch {
      return null;
    }
  }

  public getLatestSummaryDigest(
    currentUser: StoredUser | PublicPlayer | null,
    now: Date = new Date(),
  ): SummaryDigestRecord | null {
    const clock = getShanghaiClockParts(now);
    const yesterdayKey = getPreviousShanghaiDateKey(clock.dateKey);
    const prevWeekAnchor = getPreviousShanghaiDateKey(clock.weekKey);
    const prevWeekKey = prevWeekAnchor ? getShanghaiWeekKeyFromDateKey(prevWeekAnchor) : '';

    // On Monday >= 06:00 prefer previous week's weekly summary; otherwise prefer yesterday's daily summary
    const candidateRows = toPlainRows<{ payload_json: string; kind: string; period_key: string }>(
      this.sqlite
        .prepare(
          `SELECT payload_json, kind, period_key FROM summary_digests
           WHERE (kind = 'weekly' AND period_key = ?)
              OR (kind = 'daily' AND period_key = ?)
           ORDER BY CASE WHEN kind = 'weekly' THEN 0 ELSE 1 END, generated_at DESC
           LIMIT 2`,
        )
        .all(prevWeekKey, yesterdayKey),
    );

    const chosen =
      clock.weekday === 1
        ? candidateRows.find((r) => r.kind === 'weekly') ?? null
        : candidateRows.find((r) => r.kind === 'daily') ?? null;

    if (!chosen?.payload_json) return null;
    try {
      const parsed = JSON.parse(chosen.payload_json) as SummaryDigestRecord;
      return this.hydrateSummaryDigestRecord(parsed, currentUser);
    } catch {
      return null;
    }
  }

  public async runScheduledSummaryDigest(options?: {
    now?: Date;
    forceKind?: SummaryDigestKind;
    aiStoreRef?: AiStore | null;
  }): Promise<{ created: boolean; skipped?: string; digest?: SummaryDigestRecord }> {
    const now = options?.now ?? new Date();
    this.ensureDailyFreshness(now);
    const clock = getShanghaiClockParts(now);

    if (!options?.forceKind && clock.hour < 6) {
      return { created: false, skipped: 'before_06_00' };
    }

    const kind: SummaryDigestKind = options?.forceKind ?? (clock.weekday === 1 ? 'weekly' : 'daily');
    let periodKey = '';
    if (kind === 'weekly') {
      const prevDay = getPreviousShanghaiDateKey(clock.weekKey);
      periodKey = prevDay ? getShanghaiWeekKeyFromDateKey(prevDay) : '';
    } else {
      periodKey = getPreviousShanghaiDateKey(clock.dateKey);
    }

    if (!periodKey) {
      return { created: false, skipped: 'invalid_period' };
    }

    const existing = toPlainRow<{ id: string; payload_json: string }>(
      this.sqlite
        .prepare('SELECT id, payload_json FROM summary_digests WHERE kind = ? AND period_key = ?')
        .get(kind, periodKey),
    );
    if (existing) {
      return {
        created: false,
        skipped: 'already_generated',
        digest: JSON.parse(existing.payload_json) as SummaryDigestRecord,
      };
    }

    const users = this.getAllUsers();
    const usersById = new Map<string, StoredUser>(users.map((u) => [u.id, u]));

    let baseDigest: Omit<SummaryDigestRecord, 'aiLeadIn' | 'aiSource'> | null = null;
    let weeklyArchiveForPersonalRank: WeeklyArchive | null = null;
    const enrichment = this.computeSummaryDigestEnrichment(kind, periodKey, usersById);

    if (kind === 'weekly') {
      const archive = this.getWeeklyArchive(periodKey);
      if (!archive || (archive.ratingCount <= 0 && !archive.weeklyVotes?.mvpWinner && !archive.weeklyVotes?.darkestWinner)) {
        return { created: false, skipped: 'empty_weekly_archive' };
      }
      weeklyArchiveForPersonalRank = archive;
      const topPlayers: SummaryDigestTopPlayer[] = archive.players
        .filter((p) => p.averageScore !== null && p.ratingCount > 0)
        .slice(0, 5)
        .map((p) => ({
          playerId: p.id,
          nickname: p.nickname,
          jerseyNumber: formatJerseyNumber(p.jerseyNumber),
          avatarBg: p.avatarBg,
          avatarPreset: p.avatarPreset,
          averageScore: p.averageScore!,
          ratingCount: p.ratingCount,
          heatScore: p.heatScore,
        }));
      const archiveComments: SummaryDigestCommentItem[] = archive.topComments
        .slice(0, 3)
        .map((topC) => ({
          playerId: topC.playerId,
          playerNickname: topC.playerNickname,
          authorNickname: topC.anonymous ? ANONYMOUS_DISPLAY_NAME : topC.authorNickname,
          anonymous: topC.anonymous,
          content: topC.content,
          imageCount: topC.images?.length ?? 0,
          likeCount: topC.likeCount,
        }));
      const mergedHotComments =
        archiveComments.length > 0 ? archiveComments : enrichment.hotComments;
      baseDigest = {
        id: `digest_weekly_${periodKey}`,
        kind: 'weekly',
        periodKey,
        rangeLabel: `${archive.range.start.slice(5)} ~ ${archive.range.end.slice(5)}`,
        generatedAt: now.toISOString(),
        totalRatings: archive.ratingCount,
        raterCount: archive.raterCount,
        totalComments: archive.players.reduce((s, p) => s + (p.commentCount ?? 0), 0),
        topPlayers,
        brightestComment: mergedHotComments[0] ?? null,
        hotComments: mergedHotComments,
        parkAverageScore: enrichment.parkAverageScore,
        ratedPlayerCount:
          enrichment.ratedPlayerCount ||
          archive.players.filter((p) => p.ratingCount > 0).length,
        fullScoreCount: enrichment.fullScoreCount,
        starDistribution: enrichment.starDistribution,
        spotlights: enrichment.spotlights,
        roomsSummary: enrichment.roomsSummary,
        weeklyMvpWinner: archive.weeklyVotes?.mvpWinner ?? null,
        weeklyDarkestWinner: archive.weeklyVotes?.darkestWinner ?? null,
      };
    } else {
      const dayRatings = toPlainRows<RatingDbRow>(
        this.sqlite.prepare('SELECT * FROM ratings WHERE rating_date = ?').all(periodKey),
      );
      if (dayRatings.length === 0) {
        return { created: false, skipped: 'zero_daily_ratings' };
      }
      const distinctRaters = new Set<string>();
      for (const r of dayRatings) {
        distinctRaters.add(r.author_id);
      }

      const weekKeyOfDay = getShanghaiWeekKeyFromDateKey(periodKey);
      const allWeekComments = this.loadCommentsForWeek(weekKeyOfDay);
      const dayComments = allWeekComments.filter(
        (c) => getShanghaiDateKey(new Date(c.createdAt)) === periodKey,
      );

      baseDigest = {
        id: `digest_daily_${periodKey}`,
        kind: 'daily',
        periodKey,
        rangeLabel: periodKey.slice(5),
        generatedAt: now.toISOString(),
        totalRatings: dayRatings.length,
        raterCount: distinctRaters.size,
        totalComments: dayComments.length,
        topPlayers: enrichment.topPlayers,
        brightestComment: enrichment.hotComments[0] ?? null,
        hotComments: enrichment.hotComments,
        parkAverageScore: enrichment.parkAverageScore,
        ratedPlayerCount: enrichment.ratedPlayerCount,
        fullScoreCount: enrichment.fullScoreCount,
        starDistribution: enrichment.starDistribution,
        spotlights: enrichment.spotlights,
        roomsSummary: enrichment.roomsSummary,
      };
    }

    const aiLead = await generateSummaryLeadInWithAi({
      digest: baseDigest,
      aiStore: options?.aiStoreRef === undefined ? aiStore : options.aiStoreRef,
    });

    const fullDigest: SummaryDigestRecord = {
      ...baseDigest,
      aiLeadIn: aiLead.aiLeadIn || buildFallbackSummaryLeadIn(baseDigest),
      aiSource: aiLead.aiSource,
    };

    const inserted = withImmediateTransaction(this.sqlite, () => {
      const check = this.sqlite
        .prepare('SELECT 1 FROM summary_digests WHERE kind = ? AND period_key = ? LIMIT 1')
        .get(kind, periodKey);
      if (check) return false;

      this.sqlite
        .prepare(
          `INSERT INTO summary_digests (id, kind, period_key, generated_at, payload_json)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(
          fullDigest.id,
          fullDigest.kind,
          fullDigest.periodKey,
          fullDigest.generatedAt,
          JSON.stringify(fullDigest),
        );

      const recipients = users.filter((u) => !u.hiddenFromRoster);
      const nowIso = now.toISOString();
      const notifKind = kind === 'weekly' ? 'weekly_summary' : 'daily_summary';

      for (const recipient of recipients) {
        let personalRank: number | undefined;
        let personalAvg: number | undefined;
        let notifText = fullDigest.aiLeadIn;

        if (kind === 'weekly' && weeklyArchiveForPersonalRank) {
          const idx = weeklyArchiveForPersonalRank.players.findIndex((p) => p.id === recipient.id);
          const pEntry = idx >= 0 ? weeklyArchiveForPersonalRank.players[idx] : null;
          if (pEntry && pEntry.averageScore !== null && pEntry.ratingCount > 0) {
            personalRank = idx + 1;
            personalAvg = pEntry.averageScore;
            notifText = `上周你排第 ${personalRank}（均分 ${personalAvg.toFixed(1)}）· ${fullDigest.aiLeadIn}`;
          }
        } else if (kind === 'daily') {
          const myStats = this.computePersonalDigestStats(fullDigest, recipient.id);
          if (myStats && myStats.averageScore !== null && myStats.ratingCount > 0) {
            personalAvg = myStats.averageScore;
            notifText = `昨日你收到 ${myStats.ratingCount} 评（均分 ${myStats.averageScore.toFixed(1)}）· ${fullDigest.aiLeadIn}`;
          }
        }

        this.pushNotification({
          recipientId: recipient.id,
          kind: notifKind,
          actorId: kind === 'weekly' ? 'system_weekly_summary' : 'system_daily_summary',
          actorNickname: kind === 'weekly' ? '上周评分周报' : '昨日评分早报',
          playerId: recipient.id,
          playerNickname: recipient.nickname,
          ...(kind === 'weekly' ? { weekKey: periodKey } : {}),
          digestId: fullDigest.id,
          digestPeriodKey: fullDigest.periodKey,
          digestKind: fullDigest.kind,
          ...(personalRank !== undefined ? { rank: personalRank } : {}),
          ...(personalAvg !== undefined ? { averageScore: personalAvg } : {}),
          content: notifText,
          createdAt: nowIso,
        });
      }

      return true;
    });

    return { created: inserted, digest: fullDigest };
  }

  public async maybeRunScheduledSummaryDigest(now: Date = new Date()): Promise<void> {
    if (this.summaryDigestRunning || this.closed) return;
    const clock = getShanghaiClockParts(now);
    if (clock.hour < 6) return;
    this.summaryDigestRunning = true;
    try {
      await this.runScheduledSummaryDigest({ now });
    } catch {
      // Non-blocking background summary generation
    } finally {
      this.summaryDigestRunning = false;
    }
  }
}

export const store = new ParkHupuStore({ asyncPersistence: true });
