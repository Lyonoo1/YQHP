import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  createSignedSessionToken,
  verifySignedSessionToken,
} from './session';
import { aiStore } from './aiStore';
import {
  ANONYMOUS_DISPLAY_NAME,
  DEFAULT_INITIAL_PASSWORD,
  DEFAULT_PLAYER_SEEDS,
  DELETED_PLAYER_DISPLAY_NAME,
  ROOM_MODE_CONFIGS,
  acceptRoomInvite,
  addRoomInvite,
  archiveExpiredRooms,
  canManageRoom,
  canManageTargetAccount,
  computePlayerSummary,
  createEmptyRoomSlots,
  formatJerseyNumber,
  getDefaultRoomScheduledAt,
  getMemberRoomTeam,
  getMsUntilShanghaiMondayMidnight,
  getRatingDateKey,
  getShanghaiDateKey,
  isAdminRole,
  isRoomStarted,
  joinRoomSlot,
  leaveRoomWithHostTransfer,
  normalizeAccount,
  normalizeAvatarBg,
  pruneAndCountOnlinePresence,
  removeRoomInvite,
  shouldAutoStartRoom,
  shouldResetWeeklyData,
  updateRoomModeAndBench,
  validateAdminCreateUserInput,
  validateProfileUpdateInput,
  validateRegistrationInput,
} from '../src/shared/scoring';
import type {
  AdminActivityCommentItem,
  AdminActivityRatingItem,
  AdminActivityRoomItem,
  AdminUserAccount,
  AdminUserActivityResponse,
  BootstrapResponse,
  CommentRecord,
  MatchRoom,
  PlayerRatingRecord,
  PublicPlayer,
  PublicUserActivityResponse,
  ReplyRecord,
  RoomInviteRecord,
  RoomMode,
  RoomStatus,
  RoomTeamSlot,
  UserRole,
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
  users: StoredUser[];
  ratings: PlayerRatingRecord[];
  comments: CommentRecord[];
  rooms: MatchRoom[];
  roomHistory?: MatchRoom[];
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

function toPublicPlayer(user: StoredUser): PublicPlayer {
  return {
    id: user.id,
    account: user.account,
    nickname: user.nickname,
    jerseyNumber: formatJerseyNumber(user.jerseyNumber),
    avatarBg: user.avatarBg,
    role: user.role ?? 'player',
    hiddenFromRoster: Boolean(user.hiddenFromRoster),
    createdAt: user.createdAt,
  };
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
      role: 'player',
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
    // 科比 YY08
    { id: 'seed_r1', playerId: uid('YY08'), authorId: uid('YY01'), stars: 5, updatedAt: nowIso },
    { id: 'seed_r2', playerId: uid('YY08'), authorId: uid('YY02'), stars: 5, updatedAt: nowIso },
    { id: 'seed_r3', playerId: uid('YY08'), authorId: uid('YY15'), stars: 4, updatedAt: nowIso },
    { id: 'seed_r4', playerId: uid('YY08'), authorId: uid('YY07'), stars: 5, updatedAt: nowIso },
    // 篮球之神 YY07
    { id: 'seed_r5', playerId: uid('YY07'), authorId: uid('YY08'), stars: 5, updatedAt: nowIso },
    { id: 'seed_r6', playerId: uid('YY07'), authorId: uid('YY05'), stars: 5, updatedAt: nowIso },
    { id: 'seed_r7', playerId: uid('YY07'), authorId: uid('YY09'), stars: 4, updatedAt: nowIso },
    // 老詹 YY15
    { id: 'seed_r8', playerId: uid('YY15'), authorId: uid('YY08'), stars: 5, updatedAt: nowIso },
    { id: 'seed_r9', playerId: uid('YY15'), authorId: uid('YY17'), stars: 4, updatedAt: nowIso },
    { id: 'seed_r10', playerId: uid('YY15'), authorId: uid('YY10'), stars: 5, updatedAt: nowIso },
    // 强哥 YY02
    { id: 'seed_r11', playerId: uid('YY02'), authorId: uid('YY01'), stars: 4, updatedAt: nowIso },
    { id: 'seed_r12', playerId: uid('YY02'), authorId: uid('YY04'), stars: 5, updatedAt: nowIso },
    // 篮板王 YY17
    { id: 'seed_r13', playerId: uid('YY17'), authorId: uid('YY02'), stars: 5, updatedAt: nowIso },
    { id: 'seed_r14', playerId: uid('YY17'), authorId: uid('YY15'), stars: 4, updatedAt: nowIso },
    // 假多夫 YY01
    { id: 'seed_r15', playerId: uid('YY01'), authorId: uid('YY02'), stars: 4, updatedAt: nowIso },
    { id: 'seed_r16', playerId: uid('YY01'), authorId: uid('YY06'), stars: 3, updatedAt: nowIso },
    // pg one YY03
    { id: 'seed_r17', playerId: uid('YY03'), authorId: uid('YY01'), stars: 3, updatedAt: nowIso },
    { id: 'seed_r18', playerId: uid('YY03'), authorId: uid('YY09'), stars: 2, updatedAt: nowIso },
    // 王总 YY05
    { id: 'seed_r19', playerId: uid('YY05'), authorId: uid('YY02'), stars: 5, updatedAt: nowIso },
    // 樊振东 YY16
    { id: 'seed_r20', playerId: uid('YY16'), authorId: uid('YY11'), stars: 4, updatedAt: nowIso },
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
      content: '中距离稳得像机器，只要给他半步空间就是两分，唯一缺点是太早下场买水了。',
      likedBy: [uid('YY05'), uid('YY09'), uid('YY12')],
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

  // 额外丰富的周榜评分数据（覆盖全部 18 位球手，避免与 seed_r1..20 重复）
  const existingRatingPairs = new Set(ratings.map((r) => `${r.playerId}::${r.authorId}`));
  const allAccounts = DEFAULT_PLAYER_SEEDS.map((s) => s.account);
  const starPatterns: Record<string, number[]> = {
    YY08: [5, 5, 5, 4, 5, 5],
    YY07: [5, 5, 4, 5, 5, 4],
    YY15: [5, 4, 5, 5, 4, 5],
    YY17: [5, 4, 5, 4, 5],
    YY02: [5, 4, 4, 5, 4],
    YY05: [5, 4, 5, 4, 4],
    YY01: [4, 4, 3, 5, 4],
    YY16: [4, 5, 4, 4, 3],
    YY04: [4, 4, 3, 5, 4],
    YY06: [4, 3, 4, 4, 5],
    YY09: [4, 3, 4, 3, 4],
    YY10: [5, 4, 4, 4, 3],
    YY11: [4, 4, 3, 4, 3],
    YY12: [3, 4, 4, 3, 4],
    YY13: [3, 4, 3, 4, 2],
    YY14: [4, 3, 4, 4, 3],
    YY18: [5, 4, 4, 5, 4],
    YY03: [3, 2, 3, 4, 2],
  };

  let mockRatingSeq = 1;
  allAccounts.forEach((targetAcc, tIdx) => {
    const pattern = starPatterns[targetAcc] ?? [4, 4, 3, 4];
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
      content: '无球跑动很勤快，底线反跑接球就投，体力真好。',
      likes: ['YY04', 'YY02'],
      offsetMin: 210,
    },
    {
      target: 'YY06',
      author: 'YY18',
      stars: 4,
      content: '协防盖帽太吓人了，突进禁区总要多看一眼他在不在弱侧。',
      likes: ['YY06', 'YY17'],
      offsetMin: 228,
    },
    {
      target: 'YY09',
      author: 'YY03',
      stars: 4,
      content: '今天45度打板中投连中四球，手感热起来拦不住。',
      likes: ['YY09', 'YY13'],
      offsetMin: 245,
    },
    {
      target: 'YY10',
      author: 'YY15',
      stars: 5,
      content: '三分线外两步就敢拔，关键时刻一点不手软，大心脏射手。',
      likes: ['YY10', 'YY08', 'YY04'],
      offsetMin: 275,
    },
    {
      target: 'YY11',
      author: 'YY16',
      stars: 4,
      content: '替补上场立刻提供能量，抢断反击两条龙直接把分差拉开。',
      likes: ['YY11', 'YY05'],
      offsetMin: 295,
    },
    {
      target: 'YY12',
      author: 'YY01',
      stars: 4,
      content: '篮板保护和传球都很稳，失误极少，打全场特别放心。',
      likes: ['YY12', 'YY06'],
      offsetMin: 320,
    },
    {
      target: 'YY13',
      author: 'YY09',
      stars: 3,
      content: '突破第一步很快，如果终结动作再稳一点就无敌了。',
      likes: ['YY13', 'YY03'],
      isAnonymous: true,
      offsetMin: 350,
    },
    {
      target: 'YY14',
      author: 'YY12',
      stars: 4,
      content: '低位小勾手手感柔和，背身策应也能找到空切队友。',
      likes: ['YY14', 'YY17'],
      offsetMin: 380,
    },
    {
      target: 'YY18',
      author: 'YY08',
      stars: 5,
      content: '对抗强度拉满还保持优雅动作，转换进攻终结效率极高。',
      likes: ['YY18', 'YY07', 'YY15'],
      offsetMin: 410,
      replies: [
        {
          author: 'YY18',
          replyTo: 'YY08',
          content: '跟科比哥同场必须拿出百分百状态！',
          likes: ['YY08'],
          offsetMin: 392,
        },
      ],
    },
    {
      target: 'YY03',
      author: 'YY13',
      stars: 3,
      content: '变向节奏确实花哨，就是传球偶尔太极限队友接不住哈哈。',
      likes: ['YY09', 'YY01'],
      isAnonymous: true,
      offsetMin: 435,
    },
    {
      target: 'YY07',
      author: 'YY18',
      stars: 5,
      content: '关键时刻一打一单吃从没失手，真正定海神针。',
      likes: ['YY07', 'YY08'],
      offsetMin: 520,
    },
    {
      target: 'YY15',
      author: 'YY05',
      stars: 5,
      content: '打球视野太开阔了，总能在底角最舒服的位置接到他的传球。',
      likes: ['YY15', 'YY10'],
      offsetMin: 560,
    },
    {
      target: 'YY17',
      author: 'YY04',
      stars: 4,
      content: '跟他抢篮板像撞在一堵墙上，卡位太扎实了。',
      likes: ['YY17', 'YY02'],
      isAnonymous: true,
      offsetMin: 615,
    },
    {
      target: 'YY02',
      author: 'YY11',
      stars: 4,
      content: '防守指挥很到位，一直提醒队友换防和补位。',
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

  const rooms: MatchRoom[] = [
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
      scheduledAt: new Date(nowMs + 60 * 60_000).toISOString(),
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
      scheduledAt: new Date(nowMs + 95 * 60_000).toISOString(),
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
      scheduledAt: new Date(nowMs - 48 * 60_000).toISOString(),
      startedAt: new Date(nowMs - 45 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 95 * 60_000).toISOString(),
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
      scheduledAt: new Date(nowMs + 35 * 60_000).toISOString(),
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

  const roomHistory: MatchRoom[] = [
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

  return {
    currentDate: today,
    jerseySeedVersion: CURRENT_JERSEY_SEED_VERSION,
    users,
    ratings,
    comments,
    rooms,
    roomHistory,
  };
}

export class ParkHupuStore {
  private readonly dataDir: string;
  private readonly dbFile: string;
  private readonly configuredAdminAccount: string;
  private readonly configuredAdminPassword: string;
  private db: DatabaseSchema;
  private revokedSessions = new Map<string, number>(); // jti -> expMs
  private onlinePresence = new Map<string, number>(); // presenceKey -> lastSeenMs

  constructor(options?: {
    dataDir?: string;
    enableBackgroundTimer?: boolean;
    adminAccount?: string;
    adminPassword?: string;
  }) {
    this.dataDir = options?.dataDir ? path.resolve(options.dataDir) : DATA_DIR;
    this.dbFile = path.join(this.dataDir, 'park-hupu-db.json');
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

  private saveToDisk(data: DatabaseSchema = this.db): void {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
    const tmpFile = `${this.dbFile}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpFile, this.dbFile);
  }

  public ensureDailyFreshness(now: Date = new Date()): boolean {
    let changed = false;

    if (!Array.isArray(this.db.roomHistory)) {
      this.db.roomHistory = [];
    }

    const todayKey = getShanghaiDateKey(now);
    // 每周一 0 点仅清空评分、评论、回复与点赞，不清空约球房间与约球记录
    if (shouldResetWeeklyData(this.db.currentDate, now)) {
      this.db.currentDate = todayKey;
      this.db.ratings = [];
      this.db.comments = [];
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
      changed = true;
    }

    // 到达预计开打时间后自动切换为进行中，锁定邀请并记录开打时间
    for (const room of this.db.rooms) {
      if (shouldAutoStartRoom(room, now)) {
        room.status = 'playing';
        room.startedAt = room.startedAt ?? room.scheduledAt ?? now.toISOString();
        room.invites = [];
        changed = true;
      }
    }

    if (changed) {
      this.saveToDisk();
    }
    return changed;
  }

  public getUserByToken(token: string | undefined): PublicPlayer | null {
    if (!token) return null;
    const payload = verifySignedSessionToken(token);
    if (!payload) return null;
    if (this.revokedSessions.has(payload.jti)) return null;
    const user = this.db.users.find((u) => u.id === payload.uid);
    if (!user) return null;
    if ((payload.tv ?? 0) !== (user.tokenVersion ?? 0)) return null;
    return toPublicPlayer(user);
  }

  public createSession(userId: string, tokenVersion: number = 0): string {
    const { token } = createSignedSessionToken(userId, undefined, undefined, undefined, tokenVersion);
    return token;
  }

  public deleteSession(token: string | undefined): void {
    if (!token) return;
    const payload = verifySignedSessionToken(token);
    if (payload) {
      this.revokedSessions.set(payload.jti, payload.exp);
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
    return { ok: true, token, user: toPublicPlayer(user) };
  }

  public register(input: {
    nickname: string;
    account: string;
    password: string;
  }): { ok: true; token: string; user: PublicPlayer } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const check = validateRegistrationInput(input, this.db.users);
    if (!check.valid) {
      return { ok: false, error: check.error ?? '注册信息有误' };
    }

    const cleanNickname = input.nickname.trim().replace(/\s+/g, ' ');
    const cleanAccount = normalizeAccount(input.account);
    const { salt, hash } = hashPassword(input.password);
    const rosterCount = this.db.users.filter((u) => !u.hiddenFromRoster).length;
    const nextNumber = formatJerseyNumber((rosterCount + 1) % 100);

    const newUser: StoredUser = {
      id: `player_${crypto.randomUUID().slice(0, 8)}`,
      account: cleanAccount,
      nickname: cleanNickname,
      jerseyNumber: nextNumber,
      role: 'player',
      hiddenFromRoster: false,
      isDefaultPassword: input.password === DEFAULT_INITIAL_PASSWORD,
      createdAt: new Date().toISOString(),
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 0,
    };

    this.db.users.push(newUser);
    this.saveToDisk();

    const token = this.createSession(newUser.id, newUser.tokenVersion ?? 0);
    return { ok: true, token, user: toPublicPlayer(newUser) };
  }

  private syncUserDisplayReferences(stored: StoredUser): void {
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

    // Sync nickname, jerseyNumber, and avatarBg inside active rooms and archived room history
    for (const room of [...this.db.rooms, ...(this.db.roomHistory ?? [])]) {
      if (room.creatorId === stored.id) {
        room.creatorNickname = stored.nickname;
      }
      for (const slot of room.redTeam) {
        if (slot && slot.userId === stored.id) {
          slot.nickname = stored.nickname;
          slot.jerseyNumber = stored.jerseyNumber;
          slot.avatarBg = stored.avatarBg;
        }
      }
      for (const slot of room.blueTeam) {
        if (slot && slot.userId === stored.id) {
          slot.nickname = stored.nickname;
          slot.jerseyNumber = stored.jerseyNumber;
          slot.avatarBg = stored.avatarBg;
        }
      }
      for (const sub of room.bench) {
        if (sub.userId === stored.id) {
          sub.nickname = stored.nickname;
          sub.jerseyNumber = stored.jerseyNumber;
          sub.avatarBg = stored.avatarBg;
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

  public updateProfile(
    user: PublicPlayer,
    input: {
      nickname?: string;
      account?: string;
      currentPassword?: string;
      password?: string;
      jerseyNumber?: string;
      avatarBg?: string;
    },
  ): { ok: true; user: PublicPlayer; token?: string } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const stored = this.db.users.find((u) => u.id === user.id);
    if (!stored) {
      return { ok: false, error: '用户不存在' };
    }

    const check = validateProfileUpdateInput(input, this.db.users, stored.id);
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
    if (input.jerseyNumber !== undefined) {
      stored.jerseyNumber = formatJerseyNumber(input.jerseyNumber);
    }
    if (input.avatarBg !== undefined) {
      stored.avatarBg = input.avatarBg.trim() === '' ? undefined : normalizeAvatarBg(input.avatarBg);
    }

    this.syncUserDisplayReferences(stored);

    this.saveToDisk();
    return { ok: true, user: toPublicPlayer(stored), token: rotatedToken };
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

    const rosterUsers = this.db.users.filter((u) => !u.hiddenFromRoster);
    const commentsByPlayer: Record<string, CommentRecord[]> = {};
    for (const u of rosterUsers) {
      commentsByPlayer[u.id] = [];
    }
    for (const c of this.db.comments) {
      const targetUser = usersById.get(c.playerId);
      if (targetUser?.hiddenFromRoster) continue;
      if (!commentsByPlayer[c.playerId]) {
        commentsByPlayer[c.playerId] = [];
      }
      const sanitizedComment: CommentRecord = {
        ...c,
        authorId: c.anonymous && c.authorId !== currentUserId ? 'anonymous' : c.authorId,
        authorNickname: c.anonymous ? ANONYMOUS_DISPLAY_NAME : c.authorNickname,
        authorStars: c.anonymous ? null : c.authorStars,
        replies: c.replies.map((rep) => ({
          ...rep,
          authorId: rep.anonymous && rep.authorId !== currentUserId ? 'anonymous' : rep.authorId,
          authorNickname: rep.anonymous ? ANONYMOUS_DISPLAY_NAME : rep.authorNickname,
        })),
      };
      commentsByPlayer[c.playerId].push(sanitizedComment);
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
      };
    };

    const enrichRoom = (r: MatchRoom): MatchRoom => ({
      ...r,
      redTeam: r.redTeam.map(enrichSlot),
      blueTeam: r.blueTeam.map(enrichSlot),
      bench: r.bench.map((sub) => {
        const latest = usersById.get(sub.userId);
        return {
          ...sub,
          jerseyNumber: formatJerseyNumber(latest?.jerseyNumber ?? sub.jerseyNumber),
          avatarBg: latest?.avatarBg ?? sub.avatarBg,
        };
      }),
      invites: (r.invites ?? []).map((inv) => {
        const latest = usersById.get(inv.inviteeId);
        return {
          ...inv,
          inviteeJerseyNumber: formatJerseyNumber(
            latest?.jerseyNumber ?? inv.inviteeJerseyNumber,
          ),
        };
      }),
      scheduledAt: r.scheduledAt ?? r.createdAt,
    });

    return {
      currentDate: todayKey,
      msUntilReset: getMsUntilShanghaiMondayMidnight(now),
      onlineCount: this.getOnlineCount(),
      currentUser: latestCurrentUser ? toPublicPlayer(latestCurrentUser) : null,
      players,
      commentsByPlayer,
      rooms: [...this.db.rooms]
        .map(enrichRoom)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      roomHistory: [...(this.db.roomHistory ?? [])]
        .map(enrichRoom)
        .sort((a, b) =>
          (b.endedAt ?? b.scheduledAt ?? b.createdAt).localeCompare(
            a.endedAt ?? a.scheduledAt ?? a.createdAt,
          ),
        ),
      aiStatus: aiStore.getPublicStatus(latestCurrentUser?.id ?? null),
    };
  }

  public getUserPublicById(userId: string): PublicPlayer | null {
    const found = this.db.users.find((u) => u.id === userId);
    return found ? toPublicPlayer(found) : null;
  }

  public ratePlayer(
    author: PublicPlayer,
    playerId: string,
    stars: number,
    commentContent?: string,
    anonymous = false,
    now: Date = new Date(),
  ): { ok: true } | { ok: false; error: string } {
    this.ensureDailyFreshness(now);
    const target = this.db.users.find((u) => u.id === playerId);
    if (!target || target.hiddenFromRoster) {
      return { ok: false, error: '球员不存在' };
    }
    if (!Number.isFinite(stars) || stars < 0 || stars > 5 || !Number.isInteger(stars * 2)) {
      return { ok: false, error: '请选择 0 至 10 分评分' };
    }

    const trimmedComment = (commentContent ?? '').trim();
    if (trimmedComment.length > 240) {
      return { ok: false, error: '评论不能超过 240 字' };
    }

    const todayKey = getShanghaiDateKey(now);
    const nowIso = now.toISOString();
    const existing = this.db.ratings.find(
      (r) => r.playerId === playerId && r.authorId === author.id && getRatingDateKey(r) === todayKey,
    );
    if (existing) {
      existing.stars = stars;
      existing.anonymous = false;
      existing.ratingDate = todayKey;
      existing.updatedAt = nowIso;
    } else {
      this.db.ratings.push({
        id: `rat_${crypto.randomUUID().slice(0, 10)}`,
        playerId,
        authorId: author.id,
        stars,
        anonymous: false,
        ratingDate: todayKey,
        updatedAt: nowIso,
      });
    }

    // Only sync authorStars on non-anonymous comments posted on the same Beijing calendar day
    for (const c of this.db.comments) {
      if (
        c.playerId === playerId &&
        c.authorId === author.id &&
        !c.anonymous &&
        getShanghaiDateKey(new Date(c.createdAt)) === todayKey
      ) {
        c.authorStars = stars;
      }
    }

    if (trimmedComment.length > 0) {
      this.db.comments.unshift({
        id: `cmt_${crypto.randomUUID().slice(0, 10)}`,
        playerId,
        authorId: author.id,
        authorNickname: anonymous ? ANONYMOUS_DISPLAY_NAME : author.nickname,
        anonymous: Boolean(anonymous),
        authorStars: anonymous ? null : stars,
        content: trimmedComment,
        likedBy: [],
        replies: [],
        createdAt: nowIso,
      });
    }

    this.saveToDisk();
    return { ok: true };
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
    if (!target || target.hiddenFromRoster) {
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
    this.saveToDisk();
    return { ok: true, comment };
  }

  public toggleCommentLike(
    author: PublicPlayer,
    commentId: string,
  ): { ok: true; liked: boolean; count: number } | { ok: false; error: string } {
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

    this.saveToDisk();
    return { ok: true, liked, count: comment.likedBy.length };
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
    this.saveToDisk();
    return { ok: true, reply };
  }

  public toggleReplyLike(
    author: PublicPlayer,
    replyId: string,
  ): { ok: true; liked: boolean; count: number } | { ok: false; error: string } {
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
        this.saveToDisk();
        return { ok: true, liked, count: reply.likedBy.length };
      }
    }
    return { ok: false, error: '回复不存在或已于周一0点重置' };
  }

  public deleteComment(
    actor: PublicPlayer,
    commentId: string,
  ): { ok: true; deletedCommentId: string } | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    const storedActor = this.db.users.find((u) => u.id === actor.id);
    if (!storedActor || storedActor.role !== 'super_admin') {
      return { ok: false, status: 403, error: '仅系统超级管理员可删除评论' };
    }
    const cleanId = String(commentId ?? '').trim();
    if (!cleanId) {
      return { ok: false, status: 400, error: '无效的评论编号' };
    }
    const idx = this.db.comments.findIndex((c) => c.id === cleanId);
    if (idx < 0) {
      return { ok: false, status: 404, error: '评论不存在或已被删除' };
    }
    this.db.comments.splice(idx, 1);
    this.saveToDisk();
    return { ok: true, deletedCommentId: cleanId };
  }

  public deleteReply(
    actor: PublicPlayer,
    replyId: string,
  ): { ok: true; deletedReplyId: string } | { ok: false; status: number; error: string } {
    this.ensureDailyFreshness();
    const storedActor = this.db.users.find((u) => u.id === actor.id);
    if (!storedActor || storedActor.role !== 'super_admin') {
      return { ok: false, status: 403, error: '仅系统超级管理员可删除回复' };
    }
    const cleanId = String(replyId ?? '').trim();
    if (!cleanId) {
      return { ok: false, status: 400, error: '无效的回复编号' };
    }
    for (const comment of this.db.comments) {
      const idx = comment.replies.findIndex((r) => r.id === cleanId);
      if (idx >= 0) {
        comment.replies.splice(idx, 1);
        this.saveToDisk();
        return { ok: true, deletedReplyId: cleanId };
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
      benchLimit?: number;
      scheduledAt?: string;
    },
  ): { ok: true; room: MatchRoom } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    if (creator.hiddenFromRoster) {
      return { ok: false, error: '请使用球手账号参与约球' };
    }
    const cfg = ROOM_MODE_CONFIGS[input.mode];
    if (!cfg) {
      return { ok: false, error: '不支持的比赛模式' };
    }

    const cleanTitle = (input.title ?? '').trim() || `${creator.nickname}的${cfg.label}房间`;
    if (cleanTitle.length > 28) {
      return { ok: false, error: '房间名称不能超过 28 字' };
    }
    const cleanCourt = (input.courtNote ?? '').trim().slice(0, 32) || '园区篮球场';
    const allowedBench = [0, 2, 4, 6];
    const requestedBench = cfg.allowBench
      ? allowedBench.includes(Number(input.benchLimit))
        ? Number(input.benchLimit)
        : 4
      : 0;

    let scheduledIso = getDefaultRoomScheduledAt().toISOString();
    if (input.scheduledAt && input.scheduledAt.trim()) {
      const parsedMs = Date.parse(input.scheduledAt);
      if (!Number.isFinite(parsedMs)) {
        return { ok: false, error: '开打时间格式无效' };
      }
      if (parsedMs < Date.now() - 90 * 60_000) {
        return { ok: false, error: '开打时间不能早于当前太多，请重新选择' };
      }
      if (parsedMs > Date.now() + 7 * 24 * 60 * 60_000) {
        return { ok: false, error: '最多仅支持预约未来 7 天内的约球房间' };
      }
      scheduledIso = new Date(parsedMs).toISOString();
    }

    const slots = createEmptyRoomSlots(input.mode);
    const nowIso = new Date().toISOString();
    slots.redTeam[0] = {
      userId: creator.id,
      nickname: creator.nickname,
      jerseyNumber: creator.jerseyNumber,
      avatarBg: creator.avatarBg,
      joinedAt: nowIso,
    };

    const initialStatus: RoomStatus =
      Date.parse(scheduledIso) <= Date.now() ? 'playing' : 'recruiting';

    const room: MatchRoom = {
      id: `room_${crypto.randomUUID().slice(0, 8)}`,
      title: cleanTitle,
      courtNote: cleanCourt,
      courtType: slots.courtType,
      mode: input.mode,
      teamSize: slots.teamSize,
      benchLimit: requestedBench,
      status: initialStatus,
      creatorId: creator.id,
      creatorNickname: creator.nickname,
      redTeam: slots.redTeam,
      blueTeam: slots.blueTeam,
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
  ): { ok: true; room: MatchRoom } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    if (user.hiddenFromRoster) {
      return { ok: false, error: '请使用球手账号参与约球' };
    }
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散' };
    }
    if (isRoomStarted(this.db.rooms[idx])) {
      return { ok: false, error: '房间已开打，暂不支持加入或换位' };
    }
    if (!['red', 'blue', 'bench'].includes(team)) {
      return { ok: false, error: '无效的报名位置' };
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
      return result;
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
    | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散' };
    }
    if (isRoomStarted(this.db.rooms[idx])) {
      return { ok: false, error: '房间已开打，暂不支持退出，如需取消请联系房主或管理员删除' };
    }

    const result = leaveRoomWithHostTransfer(this.db.rooms[idx], user.id);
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
    const cleanTargetId = targetUserId.trim();
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散', status: 404 };
    }
    const room = this.db.rooms[idx];
    if (!canManageRoom(actor, room)) {
      return { ok: false, error: '仅房主或管理员可移出房间成员', status: 403 };
    }
    if (isRoomStarted(room)) {
      return {
        ok: false,
        error: '房间已开打，暂不支持移出成员，如需取消请联系房主或管理员删除',
        status: 400,
      };
    }
    if (!cleanTargetId || cleanTargetId === actor.id) {
      return { ok: false, error: '不能移出自己，请使用退出房间', status: 400 };
    }
    if (getMemberRoomTeam(room, cleanTargetId) === null) {
      return { ok: false, error: '该球手不在当前房间中', status: 400 };
    }

    const targetSlot =
      room.redTeam.find((s) => s?.userId === cleanTargetId) ??
      room.blueTeam.find((s) => s?.userId === cleanTargetId) ??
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

  public updateRoom(
    user: PublicPlayer,
    roomId: string,
    input: {
      title?: string;
      courtNote?: string;
      scheduledAt?: string;
      mode?: RoomMode;
      benchLimit?: number;
    },
  ): { ok: true; room: MatchRoom } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const roomIdx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (roomIdx === -1) {
      return { ok: false, error: '房间不存在或已解散' };
    }
    const room = this.db.rooms[roomIdx];
    if (!canManageRoom(user, room)) {
      return { ok: false, error: '仅房主或管理员可编辑房间信息' };
    }
    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，不可再修改房间信息' };
    }

    let nextTitle = room.title;
    if (input.title !== undefined) {
      const cleanTitle = input.title.trim();
      if (cleanTitle.length < 1 || cleanTitle.length > 28) {
        return { ok: false, error: '房间标题需为 1-28 字' };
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
        return { ok: false, error: '开打时间格式无效' };
      }
      if (parsedMs < Date.now() - 90 * 60_000) {
        return { ok: false, error: '开打时间不能早于当前太多，请重新选择' };
      }
      if (parsedMs > Date.now() + 7 * 24 * 60 * 60_000) {
        return { ok: false, error: '最多仅支持预约未来 7 天内的约球房间' };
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
    });
    if (!modeResult.ok) {
      return modeResult;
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
    this.saveToDisk();
    return { ok: true, room: updatedRoom };
  }

  public updateRoomStatus(
    user: PublicPlayer,
    roomId: string,
    status: RoomStatus,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const room = this.db.rooms.find((r) => r.id === roomId);
    if (!room) {
      return { ok: false, error: '房间不存在' };
    }
    if (!canManageRoom(user, room)) {
      return { ok: false, error: '仅房主或管理员可切换房间状态' };
    }
    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，状态已锁定' };
    }
    if (status !== 'playing') {
      return { ok: false, error: '仅支持将未开打房间切换为开打中' };
    }
    room.status = 'playing';
    room.startedAt = new Date().toISOString();
    room.invites = [];
    this.saveToDisk();
    return { ok: true, room };
  }

  public deleteRoom(
    user: PublicPlayer,
    roomId: string,
  ): { ok: true } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在' };
    }
    if (!canManageRoom(user, this.db.rooms[idx])) {
      return { ok: false, error: '仅房主或管理员可删除房间' };
    }
    this.db.rooms.splice(idx, 1);
    this.saveToDisk();
    return { ok: true };
  }

  public inviteToRoom(
    inviter: PublicPlayer,
    roomId: string,
    targetPlayerId: string,
    team: RoomTeamSlot,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散' };
    }
    if (isRoomStarted(this.db.rooms[idx])) {
      return { ok: false, error: '房间已开打，暂不支持发送邀请' };
    }
    if (!['red', 'blue', 'bench'].includes(team)) {
      return { ok: false, error: '无效的目标队伍' };
    }

    const targetUser = this.db.users.find((u) => u.id === targetPlayerId);
    if (!targetUser || targetUser.hiddenFromRoster) {
      return { ok: false, error: '目标球手不存在' };
    }

    const nowIso = new Date().toISOString();

    const invite: RoomInviteRecord = {
      id: `inv_${crypto.randomUUID().slice(0, 10)}`,
      inviterId: inviter.id,
      inviterNickname: inviter.nickname,
      inviteeId: targetUser.id,
      inviteeNickname: targetUser.nickname,
      inviteeJerseyNumber: targetUser.jerseyNumber,
      targetTeam: team,
      createdAt: nowIso,
    };

    const result = addRoomInvite(this.db.rooms[idx], invite);
    if (!result.ok) {
      return result;
    }

    this.db.rooms[idx] = result.room;
    this.saveToDisk();
    return { ok: true, room: result.room };
  }

  public respondToRoomInvite(
    user: PublicPlayer,
    roomId: string,
    inviteId: string,
    action: 'accept' | 'decline',
  ): { ok: true; room: MatchRoom } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散' };
    }

    const room = this.db.rooms[idx];
    const invite = (room.invites ?? []).find((inv) => inv.id === inviteId);
    if (!invite) {
      return { ok: false, error: '邀请已失效或被撤回' };
    }
    if (invite.inviteeId !== user.id) {
      return { ok: false, error: '只能回应发给自己的邀请' };
    }

    if (action === 'decline') {
      this.db.rooms[idx] = removeRoomInvite(room, inviteId);
      this.saveToDisk();
      return { ok: true, room: this.db.rooms[idx] };
    }

    if (isRoomStarted(room)) {
      return { ok: false, error: '房间已开打，暂不支持接受邀请' };
    }

    if (user.hiddenFromRoster) {
      return { ok: false, error: '请使用球手账号参与约球' };
    }

    const accepted = acceptRoomInvite(room, inviteId, {
      userId: user.id,
      nickname: user.nickname,
      jerseyNumber: user.jerseyNumber,
      avatarBg: user.avatarBg,
      joinedAt: new Date().toISOString(),
    });
    if (!accepted.ok) {
      return accepted;
    }

    this.db.rooms[idx] = accepted.room;
    this.saveToDisk();
    return { ok: true, room: accepted.room };
  }

  public cancelRoomInvite(
    user: PublicPlayer,
    roomId: string,
    inviteId: string,
  ): { ok: true; room: MatchRoom } | { ok: false; error: string } {
    this.ensureDailyFreshness();
    const idx = this.db.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) {
      return { ok: false, error: '房间不存在或已解散' };
    }

    const room = this.db.rooms[idx];
    const invite = (room.invites ?? []).find((inv) => inv.id === inviteId);
    if (!invite) {
      return { ok: false, error: '邀请不存在或已处理' };
    }
    if (
      invite.inviterId !== user.id &&
      !canManageRoom(user, room) &&
      invite.inviteeId !== user.id
    ) {
      return { ok: false, error: '无权撤回该邀请' };
    }

    this.db.rooms[idx] = removeRoomInvite(room, inviteId);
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
      for (const slot of room.redTeam) {
        if (slot) participants.add(slot.userId);
      }
      for (const slot of room.blueTeam) {
        if (slot) participants.add(slot.userId);
      }
      for (const sub of room.bench) {
        participants.add(sub.userId);
      }
      for (const uid of participants) {
        joinedRoomsMap.set(uid, (joinedRoomsMap.get(uid) ?? 0) + 1);
      }
    }

    const roleOrder: Record<UserRole, number> = {
      super_admin: 0,
      admin: 1,
      player: 2,
    };

    const users: AdminUserAccount[] = this.db.users
      .map((u) => {
        const pub = toPublicPlayer(u);
        const role: UserRole = pub.role ?? 'player';
        return {
          ...pub,
          role,
          hiddenFromRoster: Boolean(u.hiddenFromRoster),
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
      const inRed = room.redTeam.some((s) => s?.userId === targetUserId);
      const inBlue = room.blueTeam.some((s) => s?.userId === targetUserId);
      const inBench = room.bench.some((b) => b.userId === targetUserId);
      const isHost = room.creatorId === targetUserId;
      if (inRed || inBlue || inBench || isHost) {
        const roleLabel = inRed
          ? '红队'
          : inBlue
            ? '蓝队'
            : inBench
              ? '替补席'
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
      return { ok: false, status: 404, error: '球员不存在' };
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
        if (targetPlayer?.hiddenFromRoster) continue;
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
      if (pagePlayer?.hiddenFromRoster) continue;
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
      const inRed = room.redTeam.some((s) => s?.userId === targetUserId);
      const inBlue = room.blueTeam.some((s) => s?.userId === targetUserId);
      const inBench = room.bench.some((b) => b.userId === targetUserId);
      const isHost = room.creatorId === targetUserId;
      if (inRed || inBlue || inBench || isHost) {
        const roleLabel = inRed
          ? '红队'
          : inBlue
            ? '蓝队'
            : inBench
              ? '替补席'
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
      role?: UserRole;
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
    if (requestedRole !== 'player' && requestedRole !== 'admin') {
      return { ok: false, status: 400, error: '无效的账号角色' };
    }
    if (requestedRole === 'admin' && actor.role !== 'super_admin') {
      return { ok: false, status: 403, error: '仅系统超级管理员可创建管理员账号' };
    }

    const check = validateAdminCreateUserInput(input, this.db.users);
    if (!check.valid) {
      return { ok: false, status: 400, error: check.error ?? '账号信息有误' };
    }

    const cleanNickname = input.nickname.trim().replace(/\s+/g, ' ');
    const cleanAccount = normalizeAccount(input.account);
    const { salt, hash } = hashPassword(input.password);
    const rosterCount = this.db.users.filter((u) => !u.hiddenFromRoster).length;
    const jerseyNumber =
      input.jerseyNumber !== undefined && input.jerseyNumber.trim() !== ''
        ? formatJerseyNumber(input.jerseyNumber)
        : formatJerseyNumber((rosterCount + 1) % 100);
    const avatarBg =
      input.avatarBg && input.avatarBg.trim() !== ''
        ? normalizeAvatarBg(input.avatarBg)
        : undefined;

    const newUser: StoredUser = {
      id: `player_${crypto.randomUUID().slice(0, 8)}`,
      account: cleanAccount,
      nickname: cleanNickname,
      jerseyNumber,
      avatarBg,
      role: requestedRole,
      hiddenFromRoster: false,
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
      role?: UserRole;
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
      if (input.role !== 'admin' && input.role !== 'player') {
        return { ok: false, status: 400, error: '仅支持授予或撤销球手管理员身份' };
      }
    }

    // Atomic validation before mutating any field
    const check = validateProfileUpdateInput(input, this.db.users, target.id);
    if (!check.valid) {
      return { ok: false, status: 400, error: check.error ?? '资料格式有误' };
    }

    if (input.nickname !== undefined) {
      target.nickname = input.nickname.trim().replace(/\s+/g, ' ');
    }
    if (input.account !== undefined) {
      target.account = normalizeAccount(input.account);
    }
    if (input.jerseyNumber !== undefined) {
      target.jerseyNumber = formatJerseyNumber(input.jerseyNumber);
    }
    if (input.avatarBg !== undefined) {
      target.avatarBg = input.avatarBg.trim() === '' ? undefined : normalizeAvatarBg(input.avatarBg);
    }
    if (changingRole && (input.role === 'admin' || input.role === 'player')) {
      target.role = input.role;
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

    // 1. Clean room invites & remove user from all match rooms with host transfer / dissolve
    const nextRooms: MatchRoom[] = [];
    for (const room of this.db.rooms) {
      const cleanedInvites = (room.invites ?? []).filter(
        (inv) => inv.inviterId !== target.id && inv.inviteeId !== target.id,
      );
      const roomWithCleanInvites: MatchRoom = {
        ...room,
        invites: cleanedInvites,
      };

      const isInRoom =
        roomWithCleanInvites.creatorId === target.id ||
        roomWithCleanInvites.redTeam.some((s) => s?.userId === target.id) ||
        roomWithCleanInvites.blueTeam.some((s) => s?.userId === target.id) ||
        roomWithCleanInvites.bench.some((b) => b.userId === target.id);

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

    // 1b. Anonymize deleted user inside historical archived rooms without deleting match history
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
        bench: room.bench.map((sub) =>
          sub.userId === target.id
            ? { ...sub, userId: 'deleted', nickname: DELETED_PLAYER_DISPLAY_NAME }
            : sub,
        ),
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

    // 4. Remove user & presence (all old session tokens immediately fail getUserByToken)
    this.db.users.splice(targetIdx, 1);
    this.onlinePresence.delete(`user:${target.id}`);

    this.saveToDisk();
    return {
      ok: true,
      deletedUserId: target.id,
      deletedNickname: target.nickname,
    };
  }
}

export const store = new ParkHupuStore();
