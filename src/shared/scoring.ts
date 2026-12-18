import type {
  BootstrapResponse,
  CommentRecord,
  DiningCostMode,
  LeaderboardSort,
  MatchRoom,
  PlayerRatingRecord,
  PlayerSummary,
  PublicPlayer,
  RoomCourtType,
  RoomDisplayState,
  RoomInviteRecord,
  RoomMode,
  RoomSlotMember,
  RoomStarterTeamSlot,
  RoomTeamSlot,
  StarBreakdown,
  UserRole,
} from './types';

export const ANONYMOUS_DISPLAY_NAME = '匿名球友';
export const DELETED_PLAYER_DISPLAY_NAME = '已注销球手';
export const DEFAULT_INITIAL_PASSWORD = '123456';
export const MIN_RANKED_RATINGS = 3;

export function isRosterUser(
  u: { role?: UserRole; hiddenFromRoster?: boolean } | null | undefined,
): boolean {
  return Boolean(u && !u.hiddenFromRoster && u.role !== 'spectator');
}

export interface AvatarBgOption {
  hex: string;
  label: string;
}

export const AVATAR_BG_PALETTE: AvatarBgOption[] = [
  { hex: '#1D2432', label: '深夜藏青' },
  { hex: '#C60100', label: '虎扑红' },
  { hex: '#8B1A1A', label: '公牛暗红' },
  { hex: '#1E3A5F', label: '快船深蓝' },
  { hex: '#2C3E2D', label: '凯尔特绿' },
  { hex: '#4A2545', label: '湖人暗紫' },
  { hex: '#7C3A14', label: '尼克斯橙' },
  { hex: '#1F4E5F', label: '雷霆海青' },
  { hex: '#332E2B', label: '黑曼巴炭' },
  { hex: '#0F766E', label: '翡翠青' },
  { hex: '#B45309', label: '总决赛金' },
  { hex: '#312E81', label: '皇家靛蓝' },
];

export function isValidAvatarBg(color: string): boolean {
  return AVATAR_BG_PALETTE.some((c) => c.hex.toUpperCase() === color.trim().toUpperCase());
}

export function normalizeAvatarBg(color?: string): string | undefined {
  if (!color) return undefined;
  const upper = color.trim().toUpperCase();
  const match = AVATAR_BG_PALETTE.find((c) => c.hex.toUpperCase() === upper);
  return match?.hex;
}

export interface SpectatorAvatarPresetOption {
  id: SpectatorAvatarPresetId;
  label: string;
}

export type SpectatorAvatarPresetId =
  | 'melon'
  | 'popcorn'
  | 'camera'
  | 'whistle'
  | 'megaphone'
  | 'ticket'
  | 'clipboard'
  | 'sunglasses'
  | 'drink';

export const SPECTATOR_AVATAR_PRESETS: SpectatorAvatarPresetOption[] = [
  { id: 'melon', label: '吃瓜群众' },
  { id: 'popcorn', label: '爆米花' },
  { id: 'camera', label: '场边摄影' },
  { id: 'whistle', label: '裁判哨子' },
  { id: 'megaphone', label: '应援喇叭' },
  { id: 'ticket', label: 'VIP球票' },
  { id: 'clipboard', label: '战术板' },
  { id: 'sunglasses', label: '酷炫墨镜' },
  { id: 'drink', label: '场边冰饮' },
];

export type CustomAvatarPresetId =
  | 'crow_plane'
  | 'black_mamba'
  | 'three_splash'
  | 'slam_dunk'
  | 'hupu_flame'
  | 'street_shiba'
  | 'night_night'
  | 'gone_fishing'
  | 'brick_smith'
  | 'taco_king'
  | 'alien_block'
  | 'ice_veins'
  | 'goose_egg'
  | 'carry_team'
  | 'buzzer_beater'
  | 'joker_horse';

export interface CustomAvatarPresetOption {
  id: CustomAvatarPresetId;
  label: string;
  subtitle: string;
}

export const CUSTOM_AVATAR_PRESETS: CustomAvatarPresetOption[] = [
  { id: 'crow_plane', label: '乌鸦坐飞机', subtitle: '经典名场面' },
  { id: 'black_mamba', label: '黑曼巴魂', subtitle: '紫金球场传奇' },
  { id: 'three_splash', label: '三分水花', subtitle: '空心火焰射手' },
  { id: 'slam_dunk', label: '灌篮燃魂', subtitle: '红发十号热血' },
  { id: 'hupu_flame', label: '虎扑圣火', subtitle: '红黑王者徽章' },
  { id: 'street_shiba', label: '野球柴神', subtitle: '街球潮酷汪' },
  { id: 'night_night', label: '晚安安', subtitle: '绝杀晚安名场面' },
  { id: 'gone_fishing', label: '回家钓鱼', subtitle: '季后赛放假神梗' },
  { id: 'brick_smith', label: '打铁匠', subtitle: '寒冰铁匠锻造局' },
  { id: 'taco_king', label: '皇冠Taco', subtitle: '霸王步星期二梗' },
  { id: 'alien_block', label: '外星盖帽', subtitle: '遮天蔽日外星人' },
  { id: 'ice_veins', label: '血脉冰封', subtitle: '大心脏冷血绝杀' },
  { id: 'goose_egg', label: '零分战神', subtitle: '呼吸权警告名场面' },
  { id: 'carry_team', label: '一神带四坑', subtitle: '孤胆扛队负重前行' },
  { id: 'buzzer_beater', label: '0.1秒绝杀', subtitle: '压哨红灯穿心球' },
  { id: 'joker_horse', label: '下班骑马', subtitle: 'MVP打卡赛马梗' },
];

export type AnyAvatarPresetId = SpectatorAvatarPresetId | CustomAvatarPresetId;

export function isValidCustomAvatarPreset(preset: string): boolean {
  const lower = preset.trim().toLowerCase();
  return CUSTOM_AVATAR_PRESETS.some((p) => p.id === lower);
}

export function normalizeCustomAvatarPreset(preset?: string): CustomAvatarPresetId | undefined {
  if (!preset) return undefined;
  const lower = preset.trim().toLowerCase();
  const match = CUSTOM_AVATAR_PRESETS.find((p) => p.id === lower);
  return match?.id;
}

export function isValidSpectatorAvatarPreset(preset: string): boolean {
  const lower = preset.trim().toLowerCase();
  return SPECTATOR_AVATAR_PRESETS.some((p) => p.id === lower);
}

export function normalizeSpectatorAvatarPreset(preset?: string): SpectatorAvatarPresetId | undefined {
  if (!preset) return undefined;
  const lower = preset.trim().toLowerCase();
  const match = SPECTATOR_AVATAR_PRESETS.find((p) => p.id === lower);
  return match?.id;
}

export function isValidAnyAvatarPreset(preset: string): boolean {
  return isValidSpectatorAvatarPreset(preset) || isValidCustomAvatarPreset(preset);
}

export function normalizeAnyAvatarPreset(preset?: string): AnyAvatarPresetId | undefined {
  return normalizeCustomAvatarPreset(preset) ?? normalizeSpectatorAvatarPreset(preset);
}

export function getDefaultSpectatorAvatarPreset(seed: string): SpectatorAvatarPresetId {
  const cleanSeed = seed.trim() || 'spectator';
  let hash = 0;
  for (let i = 0; i < cleanSeed.length; i++) {
    hash = (hash * 31 + cleanSeed.charCodeAt(i)) >>> 0;
  }
  return SPECTATOR_AVATAR_PRESETS[hash % SPECTATOR_AVATAR_PRESETS.length].id;
}

export function pickRandomSpectatorAvatarPreset(): SpectatorAvatarPresetId {
  const idx = Math.floor(Math.random() * SPECTATOR_AVATAR_PRESETS.length);
  return SPECTATOR_AVATAR_PRESETS[idx]?.id ?? 'melon';
}

export function validateProfileUpdateInput(
  input: {
    nickname?: string;
    account?: string;
    password?: string;
    jerseyNumber?: string;
    avatarBg?: string;
    avatarPreset?: string;
  },
  existingUsers: (Pick<PublicPlayer, 'id' | 'account'> & { nickname?: string })[],
  currentUserId: string,
): { valid: boolean; error?: string } {
  if (input.nickname !== undefined) {
    const cleanNick = input.nickname.trim().replace(/\s+/g, ' ');
    if (cleanNick.length < 1 || cleanNick.length > 16) {
      return { valid: false, error: '昵称需为 1-16 个字符' };
    }
    const normalizedNick = normalizeNickname(cleanNick);
    if (
      existingUsers.some(
        (u) =>
          u.id !== currentUserId &&
          typeof u.nickname === 'string' &&
          normalizeNickname(u.nickname) === normalizedNick,
      )
    ) {
      return { valid: false, error: '该昵称已被其他用户占用，请换一个昵称' };
    }
  }

  if (input.account !== undefined) {
    const cleanAccount = input.account.trim();
    if (!/^[A-Za-z0-9_]{2,20}$/.test(cleanAccount)) {
      return { valid: false, error: '账号需为 2-20 位字母、数字或下划线（如 YY18）' };
    }
    const normalizedAcc = normalizeAccount(cleanAccount);
    if (
      existingUsers.some(
        (u) => u.id !== currentUserId && normalizeAccount(u.account) === normalizedAcc,
      )
    ) {
      return { valid: false, error: '该账号已被其他用户占用，请更换账号' };
    }
  }

  if (input.password !== undefined && input.password.length > 0) {
    if (input.password.length < 4 || input.password.length > 32) {
      return { valid: false, error: '新密码长度需为 4-32 位' };
    }
  }

  if (input.jerseyNumber !== undefined) {
    const cleanNum = input.jerseyNumber.trim();
    if (!/^\d{1,2}$/.test(cleanNum)) {
      return { valid: false, error: '球衣号码需为 0-99 的 1-2 位数字' };
    }
  }

  if (input.avatarBg !== undefined && input.avatarBg.trim() !== '') {
    if (!isValidAvatarBg(input.avatarBg)) {
      return { valid: false, error: '请选择有效的头像背景色' };
    }
  }

  if (input.avatarPreset !== undefined && input.avatarPreset.trim() !== '') {
    if (!isValidAnyAvatarPreset(input.avatarPreset)) {
      return { valid: false, error: '请选择有效的头像样式' };
    }
  }

  return { valid: true };
}

export function formatJerseyNumber(raw: string | number): string {
  const trimmed = String(raw ?? '').trim();
  if (trimmed === '--') return '--';
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '00';
  const two = digits.slice(0, 2);
  return two.length === 1 ? `0${two}` : two;
}

export interface DefaultPlayerSeed {
  nickname: string;
  account: string;
  jerseyNumber: string;
}

export const DEFAULT_PLAYER_SEEDS: DefaultPlayerSeed[] = [
  { nickname: '假多夫', account: 'YY01', jerseyNumber: '07' },
  { nickname: '强哥', account: 'YY02', jerseyNumber: '91' },
  { nickname: 'pg one', account: 'YY03', jerseyNumber: '06' },
  { nickname: '刀郎', account: 'YY04', jerseyNumber: '30' },
  { nickname: '王总', account: 'YY05', jerseyNumber: '01' },
  { nickname: '秋天', account: 'YY06', jerseyNumber: '35' },
  { nickname: '篮球之神', account: 'YY07', jerseyNumber: '08' },
  { nickname: '科比', account: 'YY08', jerseyNumber: '09' },
  { nickname: 'YDB', account: 'YY09', jerseyNumber: '00' },
  { nickname: '科冉', account: 'YY10', jerseyNumber: '02' },
  { nickname: '小杰喵', account: 'YY11', jerseyNumber: '15' },
  { nickname: '启龙', account: 'YY12', jerseyNumber: '77' },
  { nickname: '小规不叫', account: 'YY13', jerseyNumber: '23' },
  { nickname: '蜘蛛侠', account: 'YY14', jerseyNumber: '45' },
  { nickname: '老詹', account: 'YY15', jerseyNumber: '11' },
  { nickname: '樊振东', account: 'YY16', jerseyNumber: '10' },
  { nickname: '篮板王', account: 'YY17', jerseyNumber: '13' },
  { nickname: '法拉利', account: 'YY18', jerseyNumber: '24' },
];

export interface RoomModeConfig {
  mode: RoomMode;
  courtType: RoomCourtType;
  label: string;
  shortLabel: string;
  teamSize: number;
  allowBench: boolean;
  allowMultiTeam: boolean;
}

export const ROOM_MODE_CONFIGS: Record<RoomMode, RoomModeConfig> = {
  half_2v2: {
    mode: 'half_2v2',
    courtType: 'half',
    label: '半场 2v2',
    shortLabel: '2v2',
    teamSize: 2,
    allowBench: false,
    allowMultiTeam: false,
  },
  half_3v3: {
    mode: 'half_3v3',
    courtType: 'half',
    label: '半场 3v3',
    shortLabel: '3v3',
    teamSize: 3,
    allowBench: false,
    allowMultiTeam: true,
  },
  half_4v4: {
    mode: 'half_4v4',
    courtType: 'half',
    label: '半场 4v4',
    shortLabel: '4v4',
    teamSize: 4,
    allowBench: false,
    allowMultiTeam: true,
  },
  full_5v5: {
    mode: 'full_5v5',
    courtType: 'full',
    label: '全场 5v5',
    shortLabel: '5v5',
    teamSize: 5,
    allowBench: true,
    allowMultiTeam: false,
  },
  dining: {
    mode: 'dining',
    courtType: 'dining',
    label: '约饭局',
    shortLabel: '约饭',
    teamSize: 0,
    allowBench: false,
    allowMultiTeam: false,
  },
};

export const ROOM_MODES: RoomMode[] = ['half_2v2', 'half_3v3', 'half_4v4', 'full_5v5'];
export const ROOM_TEAM_COUNT_MIN = 2;
export const ROOM_TEAM_COUNT_MAX = 6;
export const ROOM_TEAM_COUNT_DEFAULT = 2;
export const ROOM_TEAM_COUNT_OPTIONS = [2, 3, 4, 5, 6] as const;
export const ROOM_STARTER_TEAM_SLOTS: readonly RoomStarterTeamSlot[] = [
  'red',
  'blue',
  'team_3',
  'team_4',
  'team_5',
  'team_6',
];

export interface RoomTeamTheme {
  text: string;
  badge: string;
  meBorder: string;
  hoverRing: string;
  histHoverBorder: string;
  emptySlot: string;
}

export const ROOM_TEAM_THEMES: Record<RoomStarterTeamSlot, RoomTeamTheme> = {
  red: {
    text: 'text-[#B91C1C]',
    badge: 'text-[#C60100] bg-[#FEF2F2]',
    meBorder: 'border-[#C60100]',
    hoverRing: 'hover:ring-[#C60100]/35',
    histHoverBorder: 'hover:border-[#C60100]/45',
    emptySlot: 'border-[#FCA5A5] bg-[#FEF2F2]/40 hover:bg-[#FEF2F2] text-[#B91C1C]',
  },
  blue: {
    text: 'text-[#1D4ED8]',
    badge: 'text-[#1D4ED8] bg-[#EFF6FF]',
    meBorder: 'border-[#1D4ED8]',
    hoverRing: 'hover:ring-[#1D4ED8]/35',
    histHoverBorder: 'hover:border-[#1D4ED8]/45',
    emptySlot: 'border-[#93C5FD] bg-[#EFF6FF]/45 hover:bg-[#EFF6FF] text-[#1D4ED8]',
  },
  team_3: {
    text: 'text-[#047857]',
    badge: 'text-[#047857] bg-[#ECFDF5]',
    meBorder: 'border-[#059669]',
    hoverRing: 'hover:ring-[#059669]/35',
    histHoverBorder: 'hover:border-[#059669]/45',
    emptySlot: 'border-[#6EE7B7] bg-[#ECFDF5]/50 hover:bg-[#ECFDF5] text-[#047857]',
  },
  team_4: {
    text: 'text-[#B45309]',
    badge: 'text-[#B45309] bg-[#FFFBEB]',
    meBorder: 'border-[#D97706]',
    hoverRing: 'hover:ring-[#D97706]/35',
    histHoverBorder: 'hover:border-[#D97706]/45',
    emptySlot: 'border-[#FCD34D] bg-[#FFFBEB]/55 hover:bg-[#FFFBEB] text-[#B45309]',
  },
  team_5: {
    text: 'text-[#6D28D9]',
    badge: 'text-[#6D28D9] bg-[#F5F3FF]',
    meBorder: 'border-[#7C3AED]',
    hoverRing: 'hover:ring-[#7C3AED]/35',
    histHoverBorder: 'hover:border-[#7C3AED]/45',
    emptySlot: 'border-[#C4B5FD] bg-[#F5F3FF]/55 hover:bg-[#F5F3FF] text-[#6D28D9]',
  },
  team_6: {
    text: 'text-[#0E7490]',
    badge: 'text-[#0E7490] bg-[#ECFEFF]',
    meBorder: 'border-[#0891B2]',
    hoverRing: 'hover:ring-[#0891B2]/35',
    histHoverBorder: 'hover:border-[#0891B2]/45',
    emptySlot: 'border-[#67E8F9] bg-[#ECFEFF]/55 hover:bg-[#ECFEFF] text-[#0E7490]',
  },
};

export function isMultiTeamMode(mode: RoomMode): boolean {
  return Boolean(ROOM_MODE_CONFIGS[mode]?.allowMultiTeam);
}

export function isValidTeamCount(value: number, mode?: RoomMode): boolean {
  if (!Number.isInteger(value) || value < ROOM_TEAM_COUNT_MIN || value > ROOM_TEAM_COUNT_MAX) {
    return false;
  }
  if (mode !== undefined && !isMultiTeamMode(mode)) {
    return value === ROOM_TEAM_COUNT_DEFAULT;
  }
  return true;
}

export function isStarterTeamSlot(team: RoomTeamSlot): team is RoomStarterTeamSlot {
  return (ROOM_STARTER_TEAM_SLOTS as readonly string[]).includes(team);
}

export function getTeamSlotIndex(team: RoomStarterTeamSlot): number {
  return ROOM_STARTER_TEAM_SLOTS.indexOf(team);
}

export function getRoomTeamCount(
  room: Partial<Pick<MatchRoom, 'roomKind' | 'mode' | 'teamCount' | 'extraTeams'>>,
): number {
  if (isDiningRoom(room)) return 0;
  if (room.mode && !isMultiTeamMode(room.mode)) {
    return ROOM_TEAM_COUNT_DEFAULT;
  }
  if (
    typeof room.teamCount === 'number' &&
    Number.isInteger(room.teamCount) &&
    room.teamCount >= ROOM_TEAM_COUNT_MIN &&
    room.teamCount <= ROOM_TEAM_COUNT_MAX
  ) {
    return room.teamCount;
  }
  if (Array.isArray(room.extraTeams) && room.extraTeams.length > 0) {
    return Math.min(ROOM_TEAM_COUNT_MAX, ROOM_TEAM_COUNT_DEFAULT + room.extraTeams.length);
  }
  return ROOM_TEAM_COUNT_DEFAULT;
}

export function getRoomTeamLabel(team: RoomTeamSlot, teamCount: number = ROOM_TEAM_COUNT_DEFAULT): string {
  if (team === 'dining') return '约饭席位';
  if (team === 'bench') return '轮换席';
  if (team === 'bench_red') return '红队轮换';
  if (team === 'bench_blue') return '蓝队轮换';
  const idx = getTeamSlotIndex(team);
  if (idx === -1) return '轮换席';
  if (teamCount > ROOM_TEAM_COUNT_DEFAULT || idx >= ROOM_TEAM_COUNT_DEFAULT) {
    return `${idx + 1}队`;
  }
  return idx === 0 ? '红队' : '蓝队';
}

export function getRoomTeamTextColor(team: RoomTeamSlot): string {
  if (isStarterTeamSlot(team)) {
    return ROOM_TEAM_THEMES[team].text;
  }
  if (team === 'bench_red') return 'text-[#B91C1C]';
  if (team === 'bench_blue') return 'text-[#1D4ED8]';
  return 'text-[#374151]';
}

export interface RoomTeamView {
  slot: RoomStarterTeamSlot;
  index: number;
  label: string;
  theme: RoomTeamTheme;
  members: (RoomSlotMember | null)[];
}

export function getRoomStarterTeamSlots(
  room: Partial<Pick<MatchRoom, 'roomKind' | 'mode' | 'teamCount' | 'extraTeams'>>,
): RoomStarterTeamSlot[] {
  const count = getRoomTeamCount(room);
  return ROOM_STARTER_TEAM_SLOTS.slice(0, count);
}

export function getRoomTeams(
  room: Pick<MatchRoom, 'mode' | 'teamSize' | 'redTeam' | 'blueTeam'> &
    Partial<Pick<MatchRoom, 'roomKind' | 'teamCount' | 'extraTeams'>>,
): RoomTeamView[] {
  if (isDiningRoom(room)) return [];
  const teamCount = getRoomTeamCount(room);
  const result: RoomTeamView[] = [];
  for (let idx = 0; idx < teamCount; idx += 1) {
    const slot = ROOM_STARTER_TEAM_SLOTS[idx];
    let members: (RoomSlotMember | null)[];
    if (idx === 0) {
      members = room.redTeam;
    } else if (idx === 1) {
      members = room.blueTeam;
    } else {
      const existing = room.extraTeams?.[idx - 2];
      members = Array.isArray(existing)
        ? existing
        : Array.from({ length: room.teamSize }, () => null);
    }
    result.push({
      slot,
      index: idx,
      label: getRoomTeamLabel(slot, teamCount),
      theme: ROOM_TEAM_THEMES[slot],
      members,
    });
  }
  return result;
}

export function getRoomAllStarterMembers(
  room: Pick<MatchRoom, 'mode' | 'teamSize' | 'redTeam' | 'blueTeam'> &
    Partial<Pick<MatchRoom, 'roomKind' | 'teamCount' | 'extraTeams'>>,
): RoomSlotMember[] {
  const members: RoomSlotMember[] = [];
  for (const team of getRoomTeams(room)) {
    for (const slot of team.members) {
      if (slot) members.push(slot);
    }
  }
  return members;
}

export function getRoomTotalStarterSlots(
  room: Pick<MatchRoom, 'mode' | 'teamSize'> &
    Partial<Pick<MatchRoom, 'roomKind' | 'teamCount' | 'extraTeams'>>,
): number {
  return room.teamSize * getRoomTeamCount(room);
}

export const BENCH_MIN_PER_TEAM = 0;
export const BENCH_MAX_PER_TEAM = 10;
export const BENCH_DEFAULT_PER_TEAM = 5;
export const BENCH_PER_TEAM_PRESETS = [0, 3, 5, 7] as const;
export const ALLOWED_BENCH_LIMITS = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20] as const;

export function isValidBenchLimit(value: number): boolean {
  return (
    Number.isInteger(value) &&
    value >= BENCH_MIN_PER_TEAM * 2 &&
    value <= BENCH_MAX_PER_TEAM * 2 &&
    value % 2 === 0
  );
}

export function getPerTeamBenchLimit(room: Pick<MatchRoom, 'benchLimit'>): number {
  return Math.floor(Math.max(0, room.benchLimit) / 2);
}

export function isBenchTeamSlot(team: RoomTeamSlot): boolean {
  return team === 'bench' || team === 'bench_red' || team === 'bench_blue';
}

export function getBenchMembersBySide(room: Pick<MatchRoom, 'bench'>): {
  red: RoomSlotMember[];
  blue: RoomSlotMember[];
  unassigned: RoomSlotMember[];
} {
  const red: RoomSlotMember[] = [];
  const blue: RoomSlotMember[] = [];
  const unassigned: RoomSlotMember[] = [];
  for (const member of room.bench) {
    if (member.benchTeam === 'red') {
      red.push(member);
    } else if (member.benchTeam === 'blue') {
      blue.push(member);
    } else {
      unassigned.push(member);
    }
  }
  return { red, blue, unassigned };
}

export const DINING_MIN_CAPACITY = 2;
export const DINING_MAX_CAPACITY = 16;
export const DINING_DEFAULT_CAPACITY = 6;
export const DINING_CAPACITY_PRESETS = [4, 6, 8, 10, 12] as const;
export const DINING_COST_MODE_LABELS: Record<DiningCostMode, string> = {
  aa: 'AA 制',
  host_treat: '房主请客',
  tbd: '费用待定',
};

export function isDiningRoom(
  room: Partial<Pick<MatchRoom, 'roomKind' | 'mode'>> | null | undefined,
): boolean {
  if (!room) return false;
  return room.roomKind === 'dining' || room.mode === 'dining';
}

export function canCreateDiningRoom(
  actor: Pick<PublicPlayer, 'role' | 'canCreateDining' | 'hiddenFromRoster'> | null | undefined,
): boolean {
  if (!actor) return false;
  if (actor.role === 'super_admin') return true;
  if (actor.role === 'spectator') return false;
  return Boolean(!actor.hiddenFromRoster && actor.canCreateDining);
}

export function isDiningHost(
  actor: Pick<PublicPlayer, 'id'> | null | undefined,
  room: Pick<MatchRoom, 'creatorId'> | null | undefined,
): boolean {
  return Boolean(actor && room && actor.id === room.creatorId);
}

export function getDiningMembers(room: Pick<MatchRoom, 'diningMembers'>): RoomSlotMember[] {
  return Array.isArray(room.diningMembers) ? room.diningMembers : [];
}

export function getDiningCapacity(room: Pick<MatchRoom, 'diningCapacity'>): number {
  const cap = Number(room.diningCapacity ?? DINING_DEFAULT_CAPACITY);
  if (!Number.isFinite(cap)) return DINING_DEFAULT_CAPACITY;
  return Math.max(DINING_MIN_CAPACITY, Math.min(DINING_MAX_CAPACITY, Math.floor(cap)));
}

export function normalizeAccount(account: string): string {
  return account.trim().toUpperCase();
}

export function normalizeNickname(nickname: string): string {
  return nickname.trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface RegistrationValidationResult {
  valid: boolean;
  error?: string;
}

export function validateRegistrationInput(
  input: { nickname: string; account: string; password: string },
  existingUsers: Pick<PublicPlayer, 'account' | 'nickname'>[],
): RegistrationValidationResult {
  const cleanNickname = input.nickname.trim();
  const cleanAccount = input.account.trim();
  const cleanPassword = input.password;

  if (cleanNickname.length < 1 || cleanNickname.length > 16) {
    return { valid: false, error: '昵称需为 1-16 个字符' };
  }
  if (!/^[A-Za-z0-9_]{2,20}$/.test(cleanAccount)) {
    return { valid: false, error: '账号需为 2-20 位字母、数字或下划线（如 YY18）' };
  }
  if (cleanPassword.length < 4 || cleanPassword.length > 32) {
    return { valid: false, error: '密码长度需为 4-32 位' };
  }

  const normalizedNick = normalizeNickname(cleanNickname);
  const normalizedAcc = normalizeAccount(cleanAccount);

  if (existingUsers.some((u) => normalizeNickname(u.nickname) === normalizedNick)) {
    return { valid: false, error: '该昵称已被占用，请换一个球场外号' };
  }
  if (existingUsers.some((u) => normalizeAccount(u.account) === normalizedAcc)) {
    return { valid: false, error: '该账号已被注册，请更换账号' };
  }

  return { valid: true };
}

export function isAdminRole(role?: UserRole): boolean {
  return role === 'super_admin' || role === 'admin';
}

export function isSuperAdminRole(role?: UserRole): boolean {
  return role === 'super_admin';
}

export function canDeleteComment(
  actor: Pick<PublicPlayer, 'role'> | null | undefined,
): boolean {
  return Boolean(actor && isSuperAdminRole(actor.role));
}

export type AdminAccountAction = 'edit' | 'delete' | 'change_role';

export function canManageTargetAccount(
  actor: Pick<PublicPlayer, 'id' | 'role'>,
  target: Pick<PublicPlayer, 'id' | 'role' | 'hiddenFromRoster'>,
  action: AdminAccountAction,
): { allowed: boolean; reason?: string } {
  const actorRole: UserRole = actor.role ?? 'player';
  const targetRole: UserRole = target.role ?? 'player';

  if (!isAdminRole(actorRole)) {
    return { allowed: false, reason: '仅管理员可执行该操作' };
  }

  if (action === 'delete') {
    if (target.id === actor.id) {
      return { allowed: false, reason: '不能删除当前登录的账号' };
    }
    if (targetRole === 'super_admin' || target.hiddenFromRoster) {
      return { allowed: false, reason: '系统超级管理员账号受保护，不可删除' };
    }
    if (actorRole === 'admin' && targetRole !== 'player' && targetRole !== 'spectator') {
      return { allowed: false, reason: '仅系统超级管理员可删除其他管理员账号' };
    }
    return { allowed: true };
  }

  if (action === 'change_role') {
    if (actorRole !== 'super_admin') {
      return { allowed: false, reason: '仅系统超级管理员可授予或撤销管理员身份' };
    }
    if (target.id === actor.id || targetRole === 'super_admin' || target.hiddenFromRoster) {
      return { allowed: false, reason: '系统超级管理员身份受保护，不可降权或变更' };
    }
    return { allowed: true };
  }

  // action === 'edit'
  if (targetRole === 'super_admin' || target.hiddenFromRoster) {
    if (actorRole === 'super_admin' && target.id === actor.id) {
      return { allowed: true };
    }
    return { allowed: false, reason: '系统超级管理员账号受保护，不可由他人修改' };
  }

  if (actorRole === 'admin') {
    if (targetRole !== 'player' && targetRole !== 'spectator' && target.id !== actor.id) {
      return { allowed: false, reason: '仅系统超级管理员可修改或重置其他管理员账号' };
    }
    return { allowed: true };
  }

  return { allowed: true };
}

export function validateAdminCreateUserInput(
  input: {
    nickname: string;
    account: string;
    password: string;
    jerseyNumber?: string;
    avatarBg?: string;
    avatarPreset?: string;
  },
  existingUsers: Pick<PublicPlayer, 'account' | 'nickname'>[],
): RegistrationValidationResult {
  const baseCheck = validateRegistrationInput(
    {
      nickname: input.nickname,
      account: input.account,
      password: input.password,
    },
    existingUsers,
  );
  if (!baseCheck.valid) {
    return baseCheck;
  }

  if (input.jerseyNumber !== undefined && input.jerseyNumber.trim() !== '') {
    const cleanNum = input.jerseyNumber.trim();
    if (!/^\d{1,2}$/.test(cleanNum)) {
      return { valid: false, error: '球衣号码需为 0-99 的 1-2 位数字' };
    }
  }

  if (input.avatarBg !== undefined && input.avatarBg.trim() !== '') {
    if (!isValidAvatarBg(input.avatarBg)) {
      return { valid: false, error: '请选择有效的头像背景色' };
    }
  }

  if (input.avatarPreset !== undefined && input.avatarPreset.trim() !== '') {
    if (!isValidAnyAvatarPreset(input.avatarPreset)) {
      return { valid: false, error: '请选择有效的头像样式' };
    }
  }

  return { valid: true };
}

export function getShanghaiDateKey(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

export function getShanghaiWeekKey(date: Date = new Date()): string {
  const shanghaiOffsetMs = 8 * 60 * 60 * 1000;
  const shifted = new Date(date.getTime() + shanghaiOffsetMs);
  const daysSinceMonday = (shifted.getUTCDay() + 6) % 7;
  const mondayStartUtcMs =
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate() - daysSinceMonday,
    ) - shanghaiOffsetMs;
  return getShanghaiDateKey(new Date(mondayStartUtcMs));
}

export function getShanghaiWeekKeyFromDateKey(dateKey: string): string {
  const parsedMs = Date.parse(`${dateKey.trim()}T12:00:00+08:00`);
  if (!Number.isFinite(parsedMs)) return '';
  return getShanghaiWeekKey(new Date(parsedMs));
}

export function getShanghaiNextMondayMidnight(date: Date = new Date()): Date {
  const shanghaiOffsetMs = 8 * 60 * 60 * 1000;
  const shifted = new Date(date.getTime() + shanghaiOffsetMs);
  const daysSinceMonday = (shifted.getUTCDay() + 6) % 7;
  const mondayStartUtcMs =
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate() - daysSinceMonday,
    ) - shanghaiOffsetMs;
  return new Date(mondayStartUtcMs + 7 * 24 * 60 * 60 * 1000);
}

export function getShanghaiWeekRange(weekKey: string): { start: string; end: string } {
  const startMs = Date.parse(`${weekKey.trim()}T12:00:00+08:00`);
  if (!Number.isFinite(startMs)) {
    return { start: weekKey, end: weekKey };
  }
  const endDate = new Date(startMs + 6 * 24 * 60 * 60 * 1000);
  return {
    start: weekKey.trim(),
    end: getShanghaiDateKey(endDate),
  };
}

export function getMsUntilShanghaiMondayMidnight(date: Date = new Date()): number {
  return getShanghaiNextMondayMidnight(date).getTime() - date.getTime();
}

export function shouldResetWeeklyData(storedDateKey: string, now: Date = new Date()): boolean {
  return getShanghaiWeekKeyFromDateKey(storedDateKey) !== getShanghaiWeekKey(now);
}

export function getMsUntilShanghaiMidnight(date: Date = new Date()): number {
  const shanghaiOffsetMs = 8 * 60 * 60 * 1000;
  const shiftedMs = date.getTime() + shanghaiOffsetMs;
  const msInDay = 24 * 60 * 60 * 1000;
  const elapsedToday = ((shiftedMs % msInDay) + msInDay) % msInDay;
  return msInDay - elapsedToday;
}

export function shouldResetDailyData(storedDateKey: string, now: Date = new Date()): boolean {
  return storedDateKey !== getShanghaiDateKey(now);
}

export interface ShanghaiClockParts {
  dateKey: string;
  weekKey: string;
  year: number;
  month: number;
  day: number;
  /** 0 = Sunday, 1 = Monday ... 6 = Saturday */
  weekday: number;
  hour: number;
  minute: number;
}

export function getShanghaiClockParts(date: Date = new Date()): ShanghaiClockParts {
  const shanghaiOffsetMs = 8 * 60 * 60 * 1000;
  const shifted = new Date(date.getTime() + shanghaiOffsetMs);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const weekday = shifted.getUTCDay();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateKey = `${year}-${pad(month)}-${pad(day)}`;
  return {
    dateKey,
    weekKey: getShanghaiWeekKey(date),
    year,
    month,
    day,
    weekday,
    hour,
    minute,
  };
}

export function getPreviousShanghaiDateKey(dateKey: string): string {
  const parsedMs = Date.parse(`${dateKey.trim()}T12:00:00+08:00`);
  if (!Number.isFinite(parsedMs)) return '';
  return getShanghaiDateKey(new Date(parsedMs - 24 * 60 * 60 * 1000));
}

export function isWeeklyVoteWindowOpen(
  weekendOnly: boolean,
  now: Date = new Date(),
): { isOpen: boolean; opensAt?: string } {
  if (!weekendOnly) {
    return { isOpen: true };
  }
  const clock = getShanghaiClockParts(now);
  // Weekend in Asia/Shanghai: Saturday (6) or Sunday (0)
  if (clock.weekday === 6 || clock.weekday === 0) {
    return { isOpen: true };
  }
  const daysUntilSaturday = 6 - clock.weekday;
  const shanghaiOffsetMs = 8 * 60 * 60 * 1000;
  const shifted = new Date(now.getTime() + shanghaiOffsetMs);
  const saturdayMidnightUtcMs =
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate() + daysUntilSaturday,
      0,
      0,
      0,
    ) - shanghaiOffsetMs;
  return {
    isOpen: false,
    opensAt: new Date(saturdayMidnightUtcMs).toISOString(),
  };
}

export function isHalfCourtBallSpinEligible(
  room: Partial<Pick<MatchRoom, 'roomKind' | 'courtType' | 'mode'>>,
): boolean {
  if (isDiningRoom(room)) return false;
  if (room.courtType === 'half') return true;
  return room.mode === 'half_2v2' || room.mode === 'half_3v3' || room.mode === 'half_4v4';
}

export function isRoomInBallSpinCollectingOrSelf(
  room: Partial<Pick<MatchRoom, 'ballSpin' | 'courtType' | 'mode' | 'roomKind'>>,
): boolean {
  if (!isHalfCourtBallSpinEligible(room)) return false;
  const phase = room.ballSpin?.phase;
  return phase === 'collecting' || phase === 'spinning_self';
}

export function isUserInBallSpinPool(
  room: Partial<Pick<MatchRoom, 'ballSpin'>>,
  userId?: string | null,
): boolean {
  if (!userId) return false;
  return (room.ballSpin?.pool ?? []).some((m) => m.userId === userId);
}

export function getBallSpinPoolRemainingSlots(
  room: Pick<MatchRoom, 'mode' | 'teamSize' | 'redTeam' | 'blueTeam'> &
    Partial<Pick<MatchRoom, 'roomKind' | 'teamCount' | 'extraTeams' | 'ballSpin'>>,
): number {
  return Math.max(
    0,
    getRoomTotalStarterSlots(room) -
      getRoomAllStarterMembers(room).length -
      (room.ballSpin?.pool?.length ?? 0),
  );
}

export function normalizeStars(stars: number): number {
  if (!Number.isFinite(stars)) return 0;
  return Math.max(0, Math.min(5, Math.round(stars * 2) / 2));
}

export function starsToHupuScore(stars: number): number {
  return Math.round(normalizeStars(stars) * 2);
}

function getStarDistributionBucket(stars: number): number {
  if (stars >= 4.5) return 5; // 9-10 分
  if (stars >= 3.5) return 4; // 7-8 分
  if (stars >= 2.5) return 3; // 5-6 分
  if (stars >= 1.5) return 2; // 3-4 分
  return 1; // 0-2 分
}

const SHANGHAI_DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function getRatingDateKey(
  rating: Pick<PlayerRatingRecord, 'ratingDate' | 'updatedAt'>,
): string {
  if (typeof rating.ratingDate === 'string' && SHANGHAI_DATE_KEY_RE.test(rating.ratingDate.trim())) {
    return rating.ratingDate.trim();
  }
  const parsed = new Date(rating.updatedAt);
  if (Number.isFinite(parsed.getTime())) {
    return getShanghaiDateKey(parsed);
  }
  return getShanghaiDateKey(new Date());
}

export function computePlayerSummary(
  player: PublicPlayer,
  ratings: PlayerRatingRecord[],
  comments: CommentRecord[],
  currentUserId: string | null,
  todayDateKey: string = getShanghaiDateKey(new Date()),
): PlayerSummary {
  const ratingCount = ratings.length;
  let averageScore: number | null = null;

  const countsByStar: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let totalScoreSum = 0;
  let todayRatingCount = 0;
  let myStars: number | null = null;
  let myWeeklyRatingCount = 0;

  for (const r of ratings) {
    const s = normalizeStars(r.stars);
    countsByStar[getStarDistributionBucket(s)] += 1;
    totalScoreSum += starsToHupuScore(s);
    const isTodayRating = getRatingDateKey(r) === todayDateKey;
    if (isTodayRating) {
      todayRatingCount += 1;
    }
    if (currentUserId && r.authorId === currentUserId) {
      myWeeklyRatingCount += 1;
      if (isTodayRating) {
        myStars = s;
      }
    }
  }

  if (ratingCount > 0) {
    averageScore = Math.round((totalScoreSum / ratingCount) * 10) / 10;
  }

  const starDistribution: StarBreakdown[] = [5, 4, 3, 2, 1].map((stars) => ({
    stars,
    count: countsByStar[stars],
    percent: ratingCount > 0 ? Math.round((countsByStar[stars] / ratingCount) * 1000) / 10 : 0,
  }));

  let totalLikes = 0;
  let replyCount = 0;
  let bestComment: CommentRecord | null = null;

  for (const c of comments) {
    totalLikes += c.likedBy.length;
    replyCount += c.replies.length;
    for (const rep of c.replies) {
      totalLikes += rep.likedBy.length;
    }
    if (
      !bestComment ||
      c.likedBy.length > bestComment.likedBy.length ||
      (c.likedBy.length === bestComment.likedBy.length && c.createdAt > bestComment.createdAt)
    ) {
      bestComment = c;
    }
  }

  const commentCount = comments.length + replyCount;
  const baseScoreHeat = averageScore !== null ? averageScore * 12 : 0;
  const engagementHeat = ratingCount * 15 + commentCount * 8 + totalLikes * 4;
  const heatScore = Math.round(baseScoreHeat + engagementHeat);

  return {
    ...player,
    averageScore,
    ratingCount,
    todayRatingCount,
    commentCount,
    totalLikes,
    heatScore,
    myStars,
    myWeeklyRatingCount,
    starDistribution,
    topComment: bestComment
      ? {
          id: bestComment.id,
          authorNickname: bestComment.anonymous
            ? ANONYMOUS_DISPLAY_NAME
            : bestComment.authorNickname,
          anonymous: Boolean(bestComment.anonymous),
          content: bestComment.content,
          imageCount: bestComment.images?.length ?? 0,
          images: bestComment.images && bestComment.images.length > 0 ? bestComment.images : undefined,
          likeCount: bestComment.likedBy.length,
        }
      : null,
  };
}

export function sortLeaderboard(
  players: PlayerSummary[] | null | undefined,
  sortMode: LeaderboardSort,
): PlayerSummary[] {
  const list = Array.isArray(players) ? [...players] : [];
  if (sortMode === 'heat') {
    return list
      .map((p) => ({ ...p, belowThreshold: false }))
      .sort((a, b) => {
        if (b.heatScore !== a.heatScore) return b.heatScore - a.heatScore;
        const scoreA = a.averageScore ?? -1;
        const scoreB = b.averageScore ?? -1;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return a.account.localeCompare(b.account);
      });
  }

  const compareHighest = (a: PlayerSummary, b: PlayerSummary): number => {
    const scoreA = a.averageScore ?? -1;
    const scoreB = b.averageScore ?? -1;
    if (scoreB !== scoreA) return scoreB - scoreA;
    if (b.ratingCount !== a.ratingCount) return b.ratingCount - a.ratingCount;
    return b.heatScore - a.heatScore;
  };

  const compareLowest = (a: PlayerSummary, b: PlayerSummary): number => {
    if (a.averageScore === null && b.averageScore === null) {
      return a.account.localeCompare(b.account);
    }
    if (a.averageScore === null) return 1;
    if (b.averageScore === null) return -1;
    if (a.averageScore !== b.averageScore) return a.averageScore - b.averageScore;
    return b.ratingCount - a.ratingCount;
  };

  const comparator = sortMode === 'highest' ? compareHighest : compareLowest;
  const qualified: PlayerSummary[] = [];
  const unqualified: PlayerSummary[] = [];

  for (const p of list) {
    if (p.ratingCount >= MIN_RANKED_RATINGS) {
      qualified.push({ ...p, belowThreshold: false });
    } else {
      unqualified.push({ ...p, belowThreshold: true });
    }
  }

  qualified.sort(comparator);
  unqualified.sort(comparator);
  return [...qualified, ...unqualified];
}

export type CommentSortMode = 'bright' | 'latest' | 'earliest';

export function sortPlayerComments(
  comments: CommentRecord[] | null | undefined,
  sortBy: CommentSortMode,
): CommentRecord[] {
  const list = Array.isArray(comments) ? [...comments] : [];
  if (sortBy === 'bright') {
    return list.sort((a, b) => {
      if (b.likedBy.length !== a.likedBy.length) {
        return b.likedBy.length - a.likedBy.length;
      }
      return b.createdAt.localeCompare(a.createdAt);
    });
  }
  if (sortBy === 'latest') {
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * 亮回复筛选规则：
 * - 若有评论获得点亮（likes > 0），取点亮数最高的最多 maxLikedCount 条（默认 3 条），同赞按时间最新优先；
 * - 若所有评论均无人点赞，则默认取最新的最多 defaultUnlikedCount 条（默认 2 条）作为亮回复。
 */
export function selectBrightComments(
  comments: CommentRecord[] | null | undefined,
  maxLikedCount = 3,
  defaultUnlikedCount = 2,
): CommentRecord[] {
  const list = Array.isArray(comments) ? [...comments] : [];
  if (list.length === 0) return [];
  const liked = list.filter((c) => c.likedBy.length > 0);
  if (liked.length > 0) {
    return sortPlayerComments(liked, 'bright').slice(0, Math.max(1, maxLikedCount));
  }
  return sortPlayerComments(list, 'latest').slice(0, Math.max(1, defaultUnlikedCount));
}

/**
 * 计算折叠状态下剩余未展示的嵌套回复条数（例如总计 2 条、已展示 1 条，返回 1）。
 */
export function getRemainingReplyCount(totalReplies: number, visibleCount = 1): number {
  return Math.max(0, totalReplies - Math.max(0, visibleCount));
}

export function createEmptyRoomSlots(
  mode: RoomMode,
  teamCount?: number,
): {
  teamSize: number;
  teamCount: number;
  courtType: RoomCourtType;
  redTeam: (RoomSlotMember | null)[];
  blueTeam: (RoomSlotMember | null)[];
  extraTeams?: (RoomSlotMember | null)[][];
} {
  const cfg = ROOM_MODE_CONFIGS[mode];
  const effectiveTeamCount =
    cfg.allowMultiTeam &&
    typeof teamCount === 'number' &&
    isValidTeamCount(teamCount, mode)
      ? teamCount
      : ROOM_TEAM_COUNT_DEFAULT;
  const extraCount = Math.max(0, effectiveTeamCount - ROOM_TEAM_COUNT_DEFAULT);
  return {
    teamSize: cfg.teamSize,
    teamCount: effectiveTeamCount,
    courtType: cfg.courtType,
    redTeam: Array.from({ length: cfg.teamSize }, () => null),
    blueTeam: Array.from({ length: cfg.teamSize }, () => null),
    ...(extraCount > 0
      ? {
          extraTeams: Array.from({ length: extraCount }, () =>
            Array.from({ length: cfg.teamSize }, () => null),
          ),
        }
      : {}),
  };
}

export function getRoomTeamCountChangeBlockReason(
  room: Pick<
    MatchRoom,
    'mode' | 'status' | 'scheduledAt' | 'createdAt' | 'redTeam' | 'blueTeam'
  > &
    Partial<Pick<MatchRoom, 'teamSize' | 'teamCount' | 'extraTeams' | 'roomKind' | 'ballSpin' | 'courtType'>>,
  targetTeamCount: number,
  targetMode: RoomMode = room.mode,
  now: Date = new Date(),
): string | null {
  const targetCfg = ROOM_MODE_CONFIGS[targetMode];
  if (!targetCfg) {
    return '无效的比赛赛制';
  }
  if (!isValidTeamCount(targetTeamCount, targetMode)) {
    return targetCfg.allowMultiTeam
      ? `队伍数量需为 ${ROOM_TEAM_COUNT_MIN}-${ROOM_TEAM_COUNT_MAX} 队`
      : `${targetCfg.label}仅支持 2 队对局`;
  }
  const currentTeamCount = getRoomTeamCount(room);
  if (targetTeamCount === currentTeamCount) return null;
  if (isRoomStarted(room, now)) {
    return '房间已开打，队伍数量不可更改';
  }
  if (room.ballSpin?.phase === 'spinning_self') {
    return '正在进行全员自抽转球，请先完成或取消自抽后再调整队伍数';
  }
  if (room.ballSpin?.phase === 'collecting') {
    const poolCount = room.ballSpin.pool?.length ?? 0;
    const starterCount = getRoomAllStarterMembers({
      ...room,
      teamSize: room.teamSize ?? ROOM_MODE_CONFIGS[room.mode]?.teamSize ?? room.redTeam.length,
    }).length;
    const nextCapacity = targetTeamCount * targetCfg.teamSize;
    if (starterCount + poolCount > nextCapacity) {
      return `待分组大池已有 ${starterCount + poolCount} 人，无法缩减为 ${targetTeamCount} 队（上限 ${nextCapacity} 人）`;
    }
  }
  if (targetTeamCount < currentTeamCount) {
    const teams = getRoomTeams({
      ...room,
      teamSize: room.teamSize ?? ROOM_MODE_CONFIGS[room.mode]?.teamSize ?? room.redTeam.length,
    });
    const occupiedDropped = teams
      .slice(targetTeamCount)
      .map((team) => ({
        label: team.label,
        count: team.members.filter(Boolean).length,
      }))
      .filter((item) => item.count > 0);
    if (occupiedDropped.length === 1) {
      return `${occupiedDropped[0].label}已有 ${occupiedDropped[0].count} 人，无法缩减为 ${targetTeamCount} 队`;
    }
    if (occupiedDropped.length > 1) {
      const names = occupiedDropped.map((item) => `${item.label}(${item.count}人)`).join('、');
      return `${names}已有球友，无法缩减为 ${targetTeamCount} 队`;
    }
  }
  return null;
}

export function getRoomModeChangeBlockReason(
  room: Pick<
    MatchRoom,
    'mode' | 'status' | 'scheduledAt' | 'createdAt' | 'redTeam' | 'blueTeam' | 'bench'
  > &
    Partial<Pick<MatchRoom, 'teamSize' | 'teamCount' | 'extraTeams' | 'roomKind' | 'ballSpin' | 'courtType'>>,
  targetMode: RoomMode,
  now: Date = new Date(),
): string | null {
  if (targetMode === room.mode) return null;
  const targetCfg = ROOM_MODE_CONFIGS[targetMode];
  if (!targetCfg) {
    return '无效的比赛赛制';
  }
  if (isRoomStarted(room, now)) {
    return '房间已开打，赛制不可更改';
  }
  if (room.ballSpin?.phase === 'spinning_self') {
    return '正在进行全员自抽转球，请先完成或取消自抽后再切换赛制';
  }
  if (room.ballSpin?.phase === 'collecting') {
    const poolCount = room.ballSpin.pool?.length ?? 0;
    if (targetCfg.courtType !== 'half' && poolCount > 0) {
      return `待分组大池中还有 ${poolCount} 人，请先完成转球分队后再切换至全场模式`;
    }
    const starterCount = getRoomAllStarterMembers({
      ...room,
      teamSize: room.teamSize ?? ROOM_MODE_CONFIGS[room.mode]?.teamSize ?? room.redTeam.length,
    }).length;
    const effectiveTeams = targetCfg.allowMultiTeam ? getRoomTeamCount(room) : ROOM_TEAM_COUNT_DEFAULT;
    const nextCapacity = effectiveTeams * targetCfg.teamSize;
    if (starterCount + poolCount > nextCapacity) {
      return `待分组大池已有 ${starterCount + poolCount} 人，无法切换为${targetCfg.label}（上限 ${nextCapacity} 人）`;
    }
  }
  if (!targetCfg.allowBench && room.bench.length > 0) {
    return `当前轮换席已有 ${room.bench.length} 人，无法切换为${targetCfg.label}`;
  }
  const currentTeamCount = getRoomTeamCount(room);
  const teams = getRoomTeams({
    ...room,
    teamSize: room.teamSize ?? ROOM_MODE_CONFIGS[room.mode]?.teamSize ?? room.redTeam.length,
  });

  if (!targetCfg.allowMultiTeam && currentTeamCount > ROOM_TEAM_COUNT_DEFAULT) {
    const occupiedExtra = teams
      .slice(ROOM_TEAM_COUNT_DEFAULT)
      .map((team) => ({
        label: team.label,
        count: team.members.filter(Boolean).length,
      }))
      .filter((item) => item.count > 0);
    if (occupiedExtra.length === 1) {
      return `${occupiedExtra[0].label}已有 ${occupiedExtra[0].count} 人，无法切换为${targetCfg.label}`;
    }
    if (occupiedExtra.length > 1) {
      const names = occupiedExtra.map((item) => `${item.label}(${item.count}人)`).join('、');
      return `${names}已有球友，无法切换为${targetCfg.label}`;
    }
  }

  if (currentTeamCount <= ROOM_TEAM_COUNT_DEFAULT) {
    const redCount = room.redTeam.filter(Boolean).length;
    const blueCount = room.blueTeam.filter(Boolean).length;
    if (redCount > targetCfg.teamSize && blueCount > targetCfg.teamSize) {
      return `红队已有 ${redCount} 人、蓝队已有 ${blueCount} 人，无法切换为${targetCfg.label}`;
    }
    if (redCount > targetCfg.teamSize) {
      return `红队已有 ${redCount} 人，无法切换为${targetCfg.label}`;
    }
    if (blueCount > targetCfg.teamSize) {
      return `蓝队已有 ${blueCount} 人，无法切换为${targetCfg.label}`;
    }
    return null;
  }

  const overcrowded = teams
    .map((team) => ({
      label: team.label,
      count: team.members.filter(Boolean).length,
    }))
    .filter((item) => item.count > targetCfg.teamSize);
  if (overcrowded.length === 1) {
    return `${overcrowded[0].label}已有 ${overcrowded[0].count} 人，无法切换为${targetCfg.label}`;
  }
  if (overcrowded.length > 1) {
    const detail = overcrowded.map((item) => `${item.label}已有 ${item.count} 人`).join('、');
    return `${detail}，无法切换为${targetCfg.label}`;
  }
  return null;
}

export function resizeTeamSlots(
  slots: (RoomSlotMember | null)[],
  nextSize: number,
): (RoomSlotMember | null)[] {
  if (nextSize >= slots.length) {
    return [...slots, ...Array.from({ length: nextSize - slots.length }, () => null)];
  }
  const nextSlots: (RoomSlotMember | null)[] = slots.slice(0, nextSize);
  const overflow = slots.slice(nextSize).filter((s): s is RoomSlotMember => s !== null);
  let emptyIdx = 0;
  for (const member of overflow) {
    while (emptyIdx < nextSlots.length && nextSlots[emptyIdx] !== null) {
      emptyIdx += 1;
    }
    if (emptyIdx < nextSlots.length) {
      nextSlots[emptyIdx] = member;
      emptyIdx += 1;
    }
  }
  return nextSlots;
}

export function updateRoomModeAndBench(
  room: MatchRoom,
  options: { mode?: RoomMode; benchLimit?: number; teamCount?: number },
  now: Date = new Date(),
): { ok: true; room: MatchRoom } | { ok: false; error: string } {
  const nextMode = options.mode ?? room.mode;
  const nextCfg = ROOM_MODE_CONFIGS[nextMode];
  if (!nextCfg) {
    return { ok: false, error: '无效的比赛赛制' };
  }

  if (nextMode !== room.mode) {
    const blockReason = getRoomModeChangeBlockReason(room, nextMode, now);
    if (blockReason) {
      return { ok: false, error: blockReason };
    }
  }

  const currentTeamCount = getRoomTeamCount(room);
  let nextTeamCount: number;
  if (nextCfg.allowMultiTeam) {
    if (options.teamCount !== undefined) {
      const parsedTeamCount = Number(options.teamCount);
      const teamCountBlock = getRoomTeamCountChangeBlockReason(
        room,
        parsedTeamCount,
        nextMode,
        now,
      );
      if (teamCountBlock) {
        return { ok: false, error: teamCountBlock };
      }
      nextTeamCount = parsedTeamCount;
    } else {
      nextTeamCount = currentTeamCount;
    }
  } else {
    if (
      options.teamCount !== undefined &&
      Number(options.teamCount) !== ROOM_TEAM_COUNT_DEFAULT
    ) {
      return { ok: false, error: `${nextCfg.label}仅支持 2 队对局` };
    }
    nextTeamCount = ROOM_TEAM_COUNT_DEFAULT;
  }

  let nextBenchLimit: number;
  if (nextCfg.allowBench) {
    if (options.benchLimit !== undefined) {
      const parsedBench = Number(options.benchLimit);
      if (!isValidBenchLimit(parsedBench)) {
        return { ok: false, error: '轮换席人数上限无效' };
      }
      if (parsedBench < room.bench.length) {
        return {
          ok: false,
          error: `当前已有 ${room.bench.length} 名轮换，上限不能低于当前人数`,
        };
      }
      const nextPerTeam = Math.floor(parsedBench / 2);
      const { red: redBench, blue: blueBench } = getBenchMembersBySide(room);
      if (nextPerTeam < redBench.length) {
        return {
          ok: false,
          error: `红队轮换已有 ${redBench.length} 人，每队轮换上限不能低于当前人数`,
        };
      }
      if (nextPerTeam < blueBench.length) {
        return {
          ok: false,
          error: `蓝队轮换已有 ${blueBench.length} 人，每队轮换上限不能低于当前人数`,
        };
      }
      nextBenchLimit = parsedBench;
    } else {
      nextBenchLimit = ROOM_MODE_CONFIGS[room.mode]?.allowBench
        ? room.benchLimit
        : BENCH_DEFAULT_PER_TEAM * 2;
    }
  } else {
    nextBenchLimit = 0;
  }

  const nextRedTeam =
    nextMode !== room.mode ? resizeTeamSlots(room.redTeam, nextCfg.teamSize) : [...room.redTeam];
  const nextBlueTeam =
    nextMode !== room.mode ? resizeTeamSlots(room.blueTeam, nextCfg.teamSize) : [...room.blueTeam];

  const existingExtraTeams = Array.isArray(room.extraTeams) ? room.extraTeams : [];
  const nextExtraCount = Math.max(0, nextTeamCount - ROOM_TEAM_COUNT_DEFAULT);
  const nextExtraTeams: (RoomSlotMember | null)[][] | undefined =
    nextExtraCount > 0
      ? Array.from({ length: nextExtraCount }, (_, idx) => {
          const existing = existingExtraTeams[idx];
          if (Array.isArray(existing)) {
            return nextMode !== room.mode
              ? resizeTeamSlots(existing, nextCfg.teamSize)
              : [...existing];
          }
          return Array.from({ length: nextCfg.teamSize }, () => null);
        })
      : undefined;

  const nextInvites = (room.invites ?? []).filter((inv) => {
    if (nextBenchLimit <= 0 && isBenchTeamSlot(inv.targetTeam)) {
      return false;
    }
    if (isStarterTeamSlot(inv.targetTeam) && getTeamSlotIndex(inv.targetTeam) >= nextTeamCount) {
      return false;
    }
    return true;
  });

  const nextRoom: MatchRoom = {
    ...room,
    mode: nextMode,
    courtType: nextCfg.courtType,
    teamSize: nextCfg.teamSize,
    teamCount: nextTeamCount,
    benchLimit: nextBenchLimit,
    redTeam: nextRedTeam,
    blueTeam: nextBlueTeam,
    invites: nextInvites,
  };
  if (nextExtraTeams) {
    nextRoom.extraTeams = nextExtraTeams;
  } else {
    delete nextRoom.extraTeams;
  }
  if (nextCfg.courtType !== 'half') {
    delete nextRoom.ballSpin;
  }

  return {
    ok: true,
    room: sanitizeRoomCaptains(nextRoom),
  };
}

export type RoomCaptainSide = 'red' | 'blue';

export function getRoomCaptainId(
  room: Pick<MatchRoom, 'mode' | 'redCaptainId' | 'blueCaptainId' | 'roomKind'>,
  side: RoomCaptainSide,
): string | null {
  if (isDiningRoom(room) || room.mode !== 'full_5v5') return null;
  const raw = side === 'red' ? room.redCaptainId : room.blueCaptainId;
  return typeof raw === 'string' && raw.trim() ? raw : null;
}

export function isMemberOnRoomSide(
  room: MatchRoom,
  side: RoomCaptainSide,
  userId: string,
): boolean {
  if (!userId || isDiningRoom(room)) return false;
  const starters = side === 'red' ? room.redTeam : room.blueTeam;
  if (starters.some((slot) => slot?.userId === userId)) {
    return true;
  }
  return room.bench.some((member) => member.userId === userId && member.benchTeam === side);
}

export function sanitizeRoomCaptains(room: MatchRoom): MatchRoom {
  const is5v5 = !isDiningRoom(room) && room.mode === 'full_5v5';
  const nextRed =
    is5v5 && typeof room.redCaptainId === 'string' && isMemberOnRoomSide(room, 'red', room.redCaptainId)
      ? room.redCaptainId
      : undefined;
  const nextBlue =
    is5v5 && typeof room.blueCaptainId === 'string' && isMemberOnRoomSide(room, 'blue', room.blueCaptainId)
      ? room.blueCaptainId
      : undefined;

  if (room.redCaptainId === nextRed && room.blueCaptainId === nextBlue) {
    return room;
  }

  const nextRoom: MatchRoom = { ...room };
  if (nextRed) {
    nextRoom.redCaptainId = nextRed;
  } else {
    delete nextRoom.redCaptainId;
  }
  if (nextBlue) {
    nextRoom.blueCaptainId = nextBlue;
  } else {
    delete nextRoom.blueCaptainId;
  }
  return nextRoom;
}

export function setRoomCaptainInRoom(
  room: MatchRoom,
  side: RoomCaptainSide,
  targetUserId: string | null,
): { ok: true; room: MatchRoom; assignedUserId: string | null } | { ok: false; error: string } {
  if (isDiningRoom(room) || room.mode !== 'full_5v5') {
    return { ok: false, error: '仅 5v5 全场球局支持设置队长' };
  }
  if (room.status === 'ended') {
    return { ok: false, error: '已结束的球局无法修改队长' };
  }

  const cleanUserId = typeof targetUserId === 'string' ? targetUserId.trim() : '';
  const nextRoom: MatchRoom = { ...room };

  if (!cleanUserId) {
    if (side === 'red') {
      delete nextRoom.redCaptainId;
    } else {
      delete nextRoom.blueCaptainId;
    }
    return { ok: true, room: sanitizeRoomCaptains(nextRoom), assignedUserId: null };
  }

  if (!isMemberOnRoomSide(room, side, cleanUserId)) {
    const sideLabel = side === 'red' ? '红队' : '蓝队';
    return { ok: false, error: `只能将当前在${sideLabel}的球手设为${sideLabel}队长` };
  }

  if (side === 'red') {
    nextRoom.redCaptainId = cleanUserId;
  } else {
    nextRoom.blueCaptainId = cleanUserId;
  }
  return { ok: true, room: sanitizeRoomCaptains(nextRoom), assignedUserId: cleanUserId };
}

export function canManageRoomCaptain(
  actor: Pick<PublicPlayer, 'id' | 'role'> | null | undefined,
  room: Pick<MatchRoom, 'creatorId' | 'status' | 'mode' | 'roomKind'>,
): boolean {
  if (!actor || isDiningRoom(room)) return false;
  if (room.mode !== 'full_5v5' || room.status === 'ended') return false;
  return canManageRoom(actor, room);
}

export function removeMemberFromRoom(room: MatchRoom, userId: string): MatchRoom {
  if (isDiningRoom(room)) {
    return {
      ...room,
      diningMembers: getDiningMembers(room).filter((m) => m.userId !== userId),
      joinRequests: (room.joinRequests ?? []).filter((req) => req.userId !== userId),
    };
  }
  const nextExtraTeams = Array.isArray(room.extraTeams)
    ? room.extraTeams.map((team) => team.map((slot) => (slot?.userId === userId ? null : slot)))
    : undefined;
  return sanitizeRoomCaptains({
    ...room,
    redTeam: room.redTeam.map((slot) => (slot?.userId === userId ? null : slot)),
    blueTeam: room.blueTeam.map((slot) => (slot?.userId === userId ? null : slot)),
    ...(nextExtraTeams ? { extraTeams: nextExtraTeams } : {}),
    bench: room.bench.filter((m) => m.userId !== userId),
  });
}

export interface LeaveRoomTransferResult {
  room: MatchRoom | null;
  dissolved: boolean;
  newCreator?: { userId: string; nickname: string };
}

export function leaveRoomWithHostTransfer(
  room: MatchRoom,
  userId: string,
): LeaveRoomTransferResult {
  if (isDiningRoom(room)) {
    // Dining rooms are strictly host-centralized: if the host is removed (e.g. account deleted), dissolve the dining room
    if (room.creatorId === userId) {
      return { room: null, dissolved: true };
    }
    const nextRoom = removeMemberFromRoom(room, userId);
    return { room: nextRoom, dissolved: false };
  }

  const nextRoom = removeMemberFromRoom(room, userId);
  const remaining: RoomSlotMember[] = [
    ...getRoomAllStarterMembers(nextRoom),
    ...nextRoom.bench,
    ...(nextRoom.ballSpin?.pool ?? []),
  ];

  if (remaining.length === 0) {
    return { room: null, dissolved: true };
  }

  if (nextRoom.creatorId === userId) {
    const ordered = [...remaining].sort((a, b) => {
      const ta = Date.parse(a.joinedAt);
      const tb = Date.parse(b.joinedAt);
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
        return ta - tb;
      }
      return 0;
    });
    const nextHost = ordered[0];
    const updated: MatchRoom = {
      ...nextRoom,
      creatorId: nextHost.userId,
      creatorNickname: nextHost.nickname,
    };
    return {
      room: updated,
      dissolved: false,
      newCreator: { userId: nextHost.userId, nickname: nextHost.nickname },
    };
  }

  return { room: nextRoom, dissolved: false };
}

export function getMemberRoomTeam(room: MatchRoom, userId: string): RoomTeamSlot | null {
  if (isDiningRoom(room)) {
    return getDiningMembers(room).some((m) => m.userId === userId) ? 'dining' : null;
  }
  for (const team of getRoomTeams(room)) {
    if (team.members.some((s) => s?.userId === userId)) {
      return team.slot;
    }
  }
  const benchMember = room.bench.find((b) => b.userId === userId);
  if (benchMember) {
    if (benchMember.benchTeam === 'red') return 'bench_red';
    if (benchMember.benchTeam === 'blue') return 'bench_blue';
    return 'bench';
  }
  return null;
}

export function getAvailableSlotsForTeam(room: MatchRoom, targetTeam: RoomTeamSlot): number {
  if (isDiningRoom(room) || targetTeam === 'dining') {
    return Math.max(0, getDiningCapacity(room) - getDiningMembers(room).length);
  }
  if (isStarterTeamSlot(targetTeam)) {
    const teamIdx = getTeamSlotIndex(targetTeam);
    const teams = getRoomTeams(room);
    if (teamIdx < 0 || teamIdx >= teams.length) return 0;
    return teams[teamIdx].members.filter((s) => s === null).length;
  }
  const totalRemaining = Math.max(0, room.benchLimit - room.bench.length);
  if (totalRemaining <= 0) return 0;
  const perTeamLimit = getPerTeamBenchLimit(room);
  const { red: redBench, blue: blueBench } = getBenchMembersBySide(room);
  if (targetTeam === 'bench_red') {
    return Math.min(totalRemaining, Math.max(0, perTeamLimit - redBench.length));
  }
  if (targetTeam === 'bench_blue') {
    return Math.min(totalRemaining, Math.max(0, perTeamLimit - blueBench.length));
  }
  return totalRemaining;
}

export function joinRoomSlot(
  room: MatchRoom,
  member: RoomSlotMember,
  targetTeam: RoomTeamSlot,
  slotIndex?: number,
): { ok: true; room: MatchRoom } | { ok: false; error: string } {
  if (room.status === 'playing' || room.status === 'ended') {
    return { ok: false, error: '房间已开打，暂不支持加入或换位' };
  }
  const prevRedCaptainId = room.redCaptainId;
  const prevBlueCaptainId = room.blueCaptainId;
  const cleaned = removeMemberFromRoom(room, member.userId);
  const nextInvites = (cleaned.invites ?? []).filter((inv) => inv.inviteeId !== member.userId);
  const withPreservedCaptains = (candidate: MatchRoom): MatchRoom =>
    sanitizeRoomCaptains({
      ...candidate,
      ...(prevRedCaptainId ? { redCaptainId: prevRedCaptainId } : {}),
      ...(prevBlueCaptainId ? { blueCaptainId: prevBlueCaptainId } : {}),
    });

  if (isBenchTeamSlot(targetTeam)) {
    if (cleaned.benchLimit <= 0) {
      return { ok: false, error: '当前房间未开启轮换席' };
    }
    if (cleaned.bench.length >= cleaned.benchLimit) {
      return { ok: false, error: '轮换席已满' };
    }
    const perTeamLimit = getPerTeamBenchLimit(cleaned);
    const { red: redBench, blue: blueBench } = getBenchMembersBySide(cleaned);
    let chosenSide: 'red' | 'blue' | null = null;

    if (targetTeam === 'bench_red') {
      if (redBench.length >= perTeamLimit) {
        return { ok: false, error: '红队轮换席已满' };
      }
      chosenSide = 'red';
    } else if (targetTeam === 'bench_blue') {
      if (blueBench.length >= perTeamLimit) {
        return { ok: false, error: '蓝队轮换席已满' };
      }
      chosenSide = 'blue';
    } else {
      // Legacy 'bench' slot: auto-assign to side with fewer bench members that still has capacity
      if (redBench.length <= blueBench.length && redBench.length < perTeamLimit) {
        chosenSide = 'red';
      } else if (blueBench.length < perTeamLimit) {
        chosenSide = 'blue';
      } else if (redBench.length < perTeamLimit) {
        chosenSide = 'red';
      }
    }

    if (!chosenSide) {
      return { ok: false, error: '轮换席已满' };
    }

    const benchMember: RoomSlotMember = {
      ...member,
      benchTeam: chosenSide,
    };

    return {
      ok: true,
      room: withPreservedCaptains({
        ...cleaned,
        bench: [...cleaned.bench, benchMember],
        invites: nextInvites,
      }),
    };
  }

  if (!isStarterTeamSlot(targetTeam)) {
    return { ok: false, error: '无效的报名位置' };
  }

  const teamCount = getRoomTeamCount(cleaned);
  const teamIdx = getTeamSlotIndex(targetTeam);
  if (teamIdx < 0 || teamIdx >= teamCount) {
    return { ok: false, error: '该房间未开启该队伍' };
  }

  const teams = getRoomTeams(cleaned);
  const teamSlots = [...teams[teamIdx].members];
  let chosenIndex = -1;

  if (typeof slotIndex === 'number' && slotIndex >= 0 && slotIndex < teamSlots.length) {
    if (teamSlots[slotIndex] !== null) {
      return { ok: false, error: '该位置已被其他球手占座' };
    }
    chosenIndex = slotIndex;
  } else {
    chosenIndex = teamSlots.findIndex((s) => s === null);
    if (chosenIndex === -1) {
      return { ok: false, error: `${getRoomTeamLabel(targetTeam, teamCount)}已满员` };
    }
  }

  const starterMember: RoomSlotMember = { ...member };
  delete starterMember.benchTeam;
  teamSlots[chosenIndex] = starterMember;

  if (teamIdx === 0) {
    return {
      ok: true,
      room: withPreservedCaptains({ ...cleaned, redTeam: teamSlots, invites: nextInvites }),
    };
  }
  if (teamIdx === 1) {
    return {
      ok: true,
      room: withPreservedCaptains({ ...cleaned, blueTeam: teamSlots, invites: nextInvites }),
    };
  }
  const extraCount = Math.max(0, teamCount - ROOM_TEAM_COUNT_DEFAULT);
  const nextExtraTeams = Array.from({ length: extraCount }, (_, idx) => {
    if (idx === teamIdx - ROOM_TEAM_COUNT_DEFAULT) {
      return teamSlots;
    }
    const existing = cleaned.extraTeams?.[idx];
    return Array.isArray(existing)
      ? [...existing]
      : Array.from({ length: cleaned.teamSize }, () => null);
  });
  return {
    ok: true,
    room: withPreservedCaptains({ ...cleaned, extraTeams: nextExtraTeams, invites: nextInvites }),
  };
}

export type RoomRepositionTarget =
  | { kind: 'starter'; team: RoomStarterTeamSlot; slotIndex: number }
  | { kind: 'bench_member'; targetUserId: string }
  | { kind: 'bench_zone'; side: 'red' | 'blue' };

export function canRepositionRoomMembers(
  actor: Pick<PublicPlayer, 'id' | 'role'> | null | undefined,
  room: Pick<
    MatchRoom,
    | 'creatorId'
    | 'status'
    | 'scheduledAt'
    | 'createdAt'
    | 'redTeam'
    | 'blueTeam'
    | 'bench'
    | 'roomKind'
    | 'mode'
  > &
    Partial<Pick<MatchRoom, 'teamSize' | 'teamCount' | 'extraTeams' | 'ballSpin'>>,
  now: Date = new Date(),
): boolean {
  if (!actor || isDiningRoom(room)) return false;
  if (!canManageRoom(actor, room)) return false;
  if (isRoomStarted(room, now) || room.status === 'ended') return false;
  if (isRoomInBallSpinCollectingOrSelf(room)) return false;
  return true;
}

export function repositionRoomMember(
  room: MatchRoom,
  sourceUserId: string,
  target: RoomRepositionTarget,
  now: Date = new Date(),
):
  | {
      ok: true;
      room: MatchRoom;
      action: 'moved' | 'swapped' | 'noop';
      sourceMember: RoomSlotMember;
      swappedMember?: RoomSlotMember;
    }
  | { ok: false; error: string } {
  if (isDiningRoom(room)) {
    return { ok: false, error: '约饭局不支持调整球场位置' };
  }
  if (isRoomStarted(room, now) || room.status === 'ended') {
    return { ok: false, error: '房间已开打，无法调整人员位置' };
  }
  if (isRoomInBallSpinCollectingOrSelf(room)) {
    return { ok: false, error: '转球分队进行中，暂不支持手动调整位置' };
  }

  const cleanSourceId = sourceUserId.trim();
  if (!cleanSourceId) {
    return { ok: false, error: '请选择要调整位置的球手' };
  }

  const teamCount = getRoomTeamCount(room);
  const teams = getRoomTeams(room);
  const nextTeams: (RoomSlotMember | null)[][] = teams.map((t) => [...t.members]);
  const nextBench: RoomSlotMember[] = [...room.bench];

  let srcTeamIdx = -1;
  let srcSlotIdx = -1;
  let srcBenchIdx = -1;
  let sourceMember: RoomSlotMember | null = null;

  for (let t = 0; t < nextTeams.length; t += 1) {
    const idx = nextTeams[t].findIndex((slot) => slot?.userId === cleanSourceId);
    if (idx !== -1) {
      srcTeamIdx = t;
      srcSlotIdx = idx;
      sourceMember = nextTeams[t][idx];
      break;
    }
  }
  if (!sourceMember) {
    srcBenchIdx = nextBench.findIndex((m) => m.userId === cleanSourceId);
    if (srcBenchIdx !== -1) {
      sourceMember = nextBench[srcBenchIdx];
    }
  }
  if (!sourceMember) {
    return { ok: false, error: '该球手不在当前房间中' };
  }

  const prevRedCaptainId = room.redCaptainId;
  const prevBlueCaptainId = room.blueCaptainId;
  const buildNextRoom = (): MatchRoom => {
    const extraCount = Math.max(0, teamCount - ROOM_TEAM_COUNT_DEFAULT);
    const nextRoom: MatchRoom = {
      ...room,
      redTeam: nextTeams[0] ?? [...room.redTeam],
      blueTeam: nextTeams[1] ?? [...room.blueTeam],
      bench: nextBench,
      ...(extraCount > 0
        ? { extraTeams: nextTeams.slice(ROOM_TEAM_COUNT_DEFAULT) }
        : {}),
      ...(prevRedCaptainId ? { redCaptainId: prevRedCaptainId } : {}),
      ...(prevBlueCaptainId ? { blueCaptainId: prevBlueCaptainId } : {}),
    };
    return sanitizeRoomCaptains(nextRoom);
  };

  if (target.kind === 'starter') {
    if (!isStarterTeamSlot(target.team)) {
      return { ok: false, error: '无效的目标队伍' };
    }
    const targetTeamIdx = getTeamSlotIndex(target.team);
    if (targetTeamIdx < 0 || targetTeamIdx >= teamCount) {
      return { ok: false, error: '该房间未开启该队伍' };
    }
    if (
      !Number.isInteger(target.slotIndex) ||
      target.slotIndex < 0 ||
      target.slotIndex >= nextTeams[targetTeamIdx].length
    ) {
      return { ok: false, error: '无效的目标位置' };
    }

    const occupant = nextTeams[targetTeamIdx][target.slotIndex];
    if (occupant?.userId === cleanSourceId) {
      return { ok: true, room, action: 'noop', sourceMember };
    }

    const sourceAsStarter: RoomSlotMember = { ...sourceMember };
    delete sourceAsStarter.benchTeam;
    nextTeams[targetTeamIdx][target.slotIndex] = sourceAsStarter;

    if (srcTeamIdx !== -1) {
      if (occupant) {
        const occupantAsStarter: RoomSlotMember = { ...occupant };
        delete occupantAsStarter.benchTeam;
        nextTeams[srcTeamIdx][srcSlotIdx] = occupantAsStarter;
      } else {
        nextTeams[srcTeamIdx][srcSlotIdx] = null;
      }
    } else if (srcBenchIdx !== -1) {
      if (occupant) {
        const occupantAsBench: RoomSlotMember = {
          ...occupant,
          ...(sourceMember.benchTeam ? { benchTeam: sourceMember.benchTeam } : {}),
        };
        nextBench[srcBenchIdx] = occupantAsBench;
      } else {
        nextBench.splice(srcBenchIdx, 1);
      }
    }

    return {
      ok: true,
      room: buildNextRoom(),
      action: occupant ? 'swapped' : 'moved',
      sourceMember,
      ...(occupant ? { swappedMember: occupant } : {}),
    };
  }

  if (target.kind === 'bench_member') {
    if (room.benchLimit <= 0) {
      return { ok: false, error: '当前房间未开启轮换席' };
    }
    const cleanTargetId = target.targetUserId.trim();
    if (cleanTargetId === cleanSourceId) {
      return { ok: true, room, action: 'noop', sourceMember };
    }
    const targetBenchIdx = nextBench.findIndex((m) => m.userId === cleanTargetId);
    if (targetBenchIdx === -1) {
      return { ok: false, error: '目标球手不在轮换席中' };
    }
    const targetMember = nextBench[targetBenchIdx];

    if (srcBenchIdx !== -1) {
      const targetForSrc: RoomSlotMember = {
        ...targetMember,
        ...(sourceMember.benchTeam ? { benchTeam: sourceMember.benchTeam } : {}),
      };
      if (!sourceMember.benchTeam) delete targetForSrc.benchTeam;
      const srcForTarget: RoomSlotMember = {
        ...sourceMember,
        ...(targetMember.benchTeam ? { benchTeam: targetMember.benchTeam } : {}),
      };
      if (!targetMember.benchTeam) delete srcForTarget.benchTeam;
      nextBench[srcBenchIdx] = targetForSrc;
      nextBench[targetBenchIdx] = srcForTarget;
    } else if (srcTeamIdx !== -1) {
      const targetAsStarter: RoomSlotMember = { ...targetMember };
      delete targetAsStarter.benchTeam;
      const srcAsBench: RoomSlotMember = {
        ...sourceMember,
        ...(targetMember.benchTeam ? { benchTeam: targetMember.benchTeam } : {}),
      };
      if (!targetMember.benchTeam) delete srcAsBench.benchTeam;
      nextTeams[srcTeamIdx][srcSlotIdx] = targetAsStarter;
      nextBench[targetBenchIdx] = srcAsBench;
    }

    return {
      ok: true,
      room: buildNextRoom(),
      action: 'swapped',
      sourceMember,
      swappedMember: targetMember,
    };
  }

  // target.kind === 'bench_zone'
  if (room.benchLimit <= 0) {
    return { ok: false, error: '当前房间未开启轮换席' };
  }
  if (target.side !== 'red' && target.side !== 'blue') {
    return { ok: false, error: '无效的轮换席目标' };
  }
  const perTeamLimit = getPerTeamBenchLimit(room);
  const sideLabel = target.side === 'red' ? '红队轮换席' : '蓝队轮换席';
  const sideCount = nextBench.filter((m) => m.benchTeam === target.side).length;

  if (srcBenchIdx !== -1) {
    if (sourceMember.benchTeam === target.side) {
      return { ok: true, room, action: 'noop', sourceMember };
    }
    if (sideCount >= perTeamLimit) {
      return { ok: false, error: `${sideLabel}已满` };
    }
    nextBench[srcBenchIdx] = { ...sourceMember, benchTeam: target.side };
    return {
      ok: true,
      room: buildNextRoom(),
      action: 'moved',
      sourceMember,
    };
  }

  if (nextBench.length >= room.benchLimit || sideCount >= perTeamLimit) {
    return { ok: false, error: `${sideLabel}已满` };
  }
  nextTeams[srcTeamIdx][srcSlotIdx] = null;
  nextBench.push({ ...sourceMember, benchTeam: target.side });
  return {
    ok: true,
    room: buildNextRoom(),
    action: 'moved',
    sourceMember,
  };
}

export function addRoomInvite(
  room: MatchRoom,
  invite: RoomInviteRecord,
): { ok: true; room: MatchRoom } | { ok: false; error: string } {
  if (room.status === 'playing' || room.status === 'ended') {
    return { ok: false, error: '房间已开打，暂不支持发送邀请' };
  }
  if (invite.inviterId === invite.inviteeId) {
    return { ok: false, error: '不能邀请自己，直接点击空位即可入座' };
  }
  const teamCount = getRoomTeamCount(room);
  if (isStarterTeamSlot(invite.targetTeam) && getTeamSlotIndex(invite.targetTeam) >= teamCount) {
    return { ok: false, error: '该房间未开启该队伍' };
  }
  const currentTeam = getMemberRoomTeam(room, invite.inviteeId);
  const label = getRoomTeamLabel(invite.targetTeam, teamCount);
  if (
    currentTeam === invite.targetTeam ||
    (invite.targetTeam === 'bench' && currentTeam !== null && isBenchTeamSlot(currentTeam))
  ) {
    return { ok: false, error: `${invite.inviteeNickname} 已经在${label}中` };
  }
  if (isBenchTeamSlot(invite.targetTeam) && room.benchLimit <= 0) {
    return { ok: false, error: '当前房间未开启轮换席' };
  }
  if (getAvailableSlotsForTeam(room, invite.targetTeam) <= 0) {
    return { ok: false, error: `${label}已满员，无法发送邀请` };
  }

  const remaining = (room.invites ?? []).filter((inv) => inv.inviteeId !== invite.inviteeId);
  return {
    ok: true,
    room: {
      ...room,
      invites: [invite, ...remaining],
    },
  };
}

export function removeRoomInvite(room: MatchRoom, inviteId: string): MatchRoom {
  return {
    ...room,
    invites: (room.invites ?? []).filter((inv) => inv.id !== inviteId),
  };
}

export function acceptRoomInvite(
  room: MatchRoom,
  inviteId: string,
  member: RoomSlotMember,
): { ok: true; room: MatchRoom; targetTeam: RoomTeamSlot } | { ok: false; error: string } {
  if (room.status === 'playing' || room.status === 'ended') {
    return { ok: false, error: '房间已开打，暂不支持接受邀请' };
  }
  const invite = (room.invites ?? []).find((inv) => inv.id === inviteId);
  if (!invite) {
    return { ok: false, error: '邀请已失效或被撤回' };
  }
  if (invite.inviteeId !== member.userId) {
    return { ok: false, error: '只能回应发给自己的邀请' };
  }

  const joined = joinRoomSlot(room, member, invite.targetTeam);
  if (!joined.ok) {
    return joined;
  }

  return {
    ok: true,
    room: removeRoomInvite(joined.room, inviteId),
    targetTeam: invite.targetTeam,
  };
}

export const ROOM_EXPIRE_AFTER_MS = 2 * 60 * 60 * 1000;
export const ROOM_EXPIRY_WARNING_WINDOW_MS = 30 * 60 * 1000;
export const UPCOMING_MATCH_WINDOW_MS = 2 * 60 * 60 * 1000;
export const UPCOMING_IMMINENT_WINDOW_MS = 60 * 60 * 1000;

export type UpcomingUrgencyLevel = 'imminent' | 'soon';

export function getUpcomingMatchUrgency(msUntilStart: number): UpcomingUrgencyLevel {
  return msUntilStart <= UPCOMING_IMMINENT_WINDOW_MS ? 'imminent' : 'soon';
}

export function canManageRoom(
  actor: Pick<PublicPlayer, 'id' | 'role'> | null | undefined,
  room: Pick<MatchRoom, 'creatorId'> & Partial<Pick<MatchRoom, 'roomKind' | 'mode'>>,
): boolean {
  if (!actor) return false;
  if (isDiningRoom(room)) {
    return room.creatorId === actor.id || isSuperAdminRole(actor.role);
  }
  return room.creatorId === actor.id || isAdminRole(actor.role);
}

export function canDeleteRoomHistory(
  actor: Pick<PublicPlayer, 'role'> | null | undefined,
): boolean {
  return Boolean(actor && isSuperAdminRole(actor.role));
}

export function canKickRoomMember(
  actor: Pick<PublicPlayer, 'id' | 'role'> | null | undefined,
  room: Pick<
    MatchRoom,
    | 'creatorId'
    | 'status'
    | 'scheduledAt'
    | 'createdAt'
    | 'redTeam'
    | 'blueTeam'
    | 'bench'
    | 'roomKind'
    | 'mode'
    | 'diningMembers'
  > &
    Partial<Pick<MatchRoom, 'teamSize' | 'teamCount' | 'extraTeams' | 'ballSpin'>>,
  targetUserId: string,
  now: Date = new Date(),
): boolean {
  if (!actor || !targetUserId) return false;
  if (!canManageRoom(actor, room)) return false;
  if (actor.id === targetUserId) return false;
  if (isRoomStarted(room, now)) return false;
  if (isDiningRoom(room)) {
    if (targetUserId === room.creatorId) return false;
    return getDiningMembers(room).some((m) => m.userId === targetUserId);
  }
  return (
    getMemberRoomTeam(room as MatchRoom, targetUserId) !== null ||
    isUserInBallSpinPool(room, targetUserId)
  );
}

export function isValidBootstrapResponse(value: unknown): value is BootstrapResponse {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  const hasValidResetAt =
    typeof candidate.resetAt === 'string' && Number.isFinite(Date.parse(candidate.resetAt));
  const hasValidMsUntilReset =
    typeof candidate.msUntilReset === 'number' && Number.isFinite(candidate.msUntilReset);
  return (
    Array.isArray(candidate.players) &&
    Array.isArray(candidate.rooms) &&
    typeof candidate.commentsByPlayer === 'object' &&
    candidate.commentsByPlayer !== null &&
    typeof candidate.currentDate === 'string' &&
    (hasValidResetAt || hasValidMsUntilReset)
  );
}

export function getMsUntilResetFromBootstrap(
  bootstrap: Pick<BootstrapResponse, 'resetAt' | 'msUntilReset'>,
  nowMs: number = Date.now(),
): number {
  if (typeof bootstrap.resetAt === 'string') {
    const parsed = Date.parse(bootstrap.resetAt);
    if (Number.isFinite(parsed)) {
      return Math.max(0, parsed - nowMs);
    }
  }
  if (typeof bootstrap.msUntilReset === 'number' && Number.isFinite(bootstrap.msUntilReset)) {
    return Math.max(0, bootstrap.msUntilReset);
  }
  return 0;
}

export function getRoomStartTimestampMs(room: Pick<MatchRoom, 'scheduledAt' | 'createdAt'>): number {
  const scheduled = room.scheduledAt ? Date.parse(room.scheduledAt) : Number.NaN;
  if (Number.isFinite(scheduled)) {
    return scheduled;
  }
  const created = Date.parse(room.createdAt);
  return Number.isFinite(created) ? created : Date.now();
}

export function sortActiveRoomsBySchedule<
  T extends Pick<MatchRoom, 'id' | 'status' | 'scheduledAt' | 'createdAt'>,
>(rooms: T[] | null | undefined): T[] {
  const list = Array.isArray(rooms) ? [...rooms] : [];
  return list.sort((a, b) => {
    const aStarted = a.status === 'playing' || a.status === 'ended' ? 1 : 0;
    const bStarted = b.status === 'playing' || b.status === 'ended' ? 1 : 0;
    if (aStarted !== bStarted) return aStarted - bStarted;
    const startDiff =
      aStarted === 0
        ? getRoomStartTimestampMs(a) - getRoomStartTimestampMs(b)
        : getRoomStartTimestampMs(b) - getRoomStartTimestampMs(a);
    if (startDiff !== 0) return startDiff;
    const createdDiff = a.createdAt.localeCompare(b.createdAt);
    if (createdDiff !== 0) return createdDiff;
    return a.id.localeCompare(b.id);
  });
}

export function getRoomEffectiveStartTimestampMs(
  room: Pick<MatchRoom, 'startedAt' | 'scheduledAt' | 'createdAt'>,
): number {
  const started = room.startedAt ? Date.parse(room.startedAt) : Number.NaN;
  if (Number.isFinite(started)) {
    return started;
  }
  return getRoomStartTimestampMs(room);
}

export function shouldAutoStartRoom(
  room: Pick<MatchRoom, 'status' | 'scheduledAt' | 'createdAt'>,
  now: Date = new Date(),
): boolean {
  if (room.status === 'playing' || room.status === 'ended') return false;
  return now.getTime() >= getRoomStartTimestampMs(room);
}

export function isRoomStarted(
  room: Pick<MatchRoom, 'status' | 'scheduledAt' | 'createdAt'>,
  now: Date = new Date(),
): boolean {
  return (
    room.status === 'playing' ||
    room.status === 'ended' ||
    now.getTime() >= getRoomStartTimestampMs(room)
  );
}

export function getRoomDisplayState(
  room: Pick<
    MatchRoom,
    | 'status'
    | 'scheduledAt'
    | 'createdAt'
    | 'redTeam'
    | 'blueTeam'
    | 'teamSize'
    | 'roomKind'
    | 'mode'
    | 'diningCapacity'
    | 'diningMembers'
  > &
    Partial<Pick<MatchRoom, 'teamCount' | 'extraTeams' | 'ballSpin' | 'courtType'>>,
  now: Date = new Date(),
): RoomDisplayState {
  if (room.status === 'ended') {
    return 'ended';
  }
  if (room.status === 'playing' || now.getTime() >= getRoomStartTimestampMs(room)) {
    return 'playing';
  }
  if (isDiningRoom(room)) {
    if (getDiningMembers(room).length >= getDiningCapacity(room)) {
      return 'full';
    }
    return 'waiting';
  }
  const totalSlots = getRoomTotalStarterSlots(room);
  const assignedCount = getRoomAllStarterMembers(room).length;
  const poolCount = isRoomInBallSpinCollectingOrSelf(room) ? (room.ballSpin?.pool?.length ?? 0) : 0;
  if (totalSlots > 0 && assignedCount + poolCount >= totalSlots) {
    return 'full';
  }
  const teams = getRoomTeams(room);
  if (
    teams.length > 0 &&
    teams.every((team) => team.members.filter(Boolean).length >= room.teamSize)
  ) {
    return 'full';
  }
  return 'waiting';
}

export interface UpcomingRoomItem {
  room: MatchRoom;
  msUntilStart: number;
  startTimestampMs: number;
  displayState: RoomDisplayState;
  urgency: UpcomingUrgencyLevel;
}

export function getUpcomingSoonRooms(
  rooms: MatchRoom[],
  now: Date = new Date(),
  windowMs: number = UPCOMING_MATCH_WINDOW_MS,
): UpcomingRoomItem[] {
  const nowMs = now.getTime();
  const list: UpcomingRoomItem[] = [];

  for (const room of rooms) {
    if (room.status === 'playing' || room.status === 'ended') continue;
    const startTimestampMs = getRoomStartTimestampMs(room);
    const msUntilStart = startTimestampMs - nowMs;
    if (msUntilStart > 0 && msUntilStart <= windowMs) {
      list.push({
        room,
        msUntilStart,
        startTimestampMs,
        displayState: getRoomDisplayState(room, now),
        urgency: getUpcomingMatchUrgency(msUntilStart),
      });
    }
  }

  return list.sort((a, b) => a.startTimestampMs - b.startTimestampMs);
}

export function formatUpcomingCountdown(msUntilStart: number, verb: string = '开打'): string {
  if (!Number.isFinite(msUntilStart) || msUntilStart <= 0) {
    return `即将${verb}`;
  }
  const totalMins = Math.ceil(msUntilStart / 60_000);
  if (totalMins <= 1) {
    return `1分钟内${verb}`;
  }
  if (totalMins < 60) {
    return `${totalMins}分钟后${verb}`;
  }
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (mins === 0) {
    return `${hours}小时后${verb}`;
  }
  return `${hours}小时${mins}分后${verb}`;
}

export const DINING_EXPIRE_AFTER_MS = 60 * 60 * 1000;

export function getRoomExpireAfterMs(
  room: Partial<Pick<MatchRoom, 'roomKind' | 'mode'>>,
): number {
  return isDiningRoom(room) ? DINING_EXPIRE_AFTER_MS : ROOM_EXPIRE_AFTER_MS;
}

export function getRoomMinutesUntilExpiry(
  room: Pick<MatchRoom, 'startedAt' | 'scheduledAt' | 'createdAt'> &
    Partial<Pick<MatchRoom, 'roomKind' | 'mode'>>,
  now: Date = new Date(),
): number | null {
  const startMs = getRoomEffectiveStartTimestampMs(room);
  const expireAtMs = startMs + getRoomExpireAfterMs(room);
  const remainingMs = expireAtMs - now.getTime();
  if (remainingMs <= 0 || remainingMs > ROOM_EXPIRY_WARNING_WINDOW_MS) {
    return null;
  }
  return Math.max(1, Math.ceil(remainingMs / 60_000));
}

export function isRoomExpired(
  room: Pick<MatchRoom, 'status' | 'startedAt' | 'scheduledAt' | 'createdAt'> &
    Partial<Pick<MatchRoom, 'roomKind' | 'mode'>>,
  now: Date = new Date(),
): boolean {
  if (room.status === 'ended') return true;
  const startMs = getRoomEffectiveStartTimestampMs(room);
  return now.getTime() >= startMs + getRoomExpireAfterMs(room);
}

export function archiveExpiredRooms(
  rooms: MatchRoom[],
  now: Date = new Date(),
): { activeRooms: MatchRoom[]; archivedRooms: MatchRoom[] } {
  const activeRooms: MatchRoom[] = [];
  const archivedRooms: MatchRoom[] = [];
  for (const room of rooms) {
    if (isRoomExpired(room, now)) {
      const startMs = getRoomEffectiveStartTimestampMs(room);
      const expireAfterMs = getRoomExpireAfterMs(room);
      const endedAt =
        room.endedAt ?? new Date(Math.min(now.getTime(), startMs + expireAfterMs)).toISOString();
      const { diningOpenInviteToken: _strippedOpenToken, ...cleanRoom } = room;
      archivedRooms.push({
        ...cleanRoom,
        status: 'ended',
        startedAt: room.startedAt ?? new Date(startMs).toISOString(),
        endedAt,
        invites: [],
        joinRequests: [],
      });
    } else {
      activeRooms.push(room);
    }
  }
  return { activeRooms, archivedRooms };
}

export function pruneExpiredRooms(
  rooms: MatchRoom[],
  now: Date = new Date(),
): { activeRooms: MatchRoom[]; removedCount: number } {
  const { activeRooms, archivedRooms } = archiveExpiredRooms(rooms, now);
  return {
    activeRooms,
    removedCount: archivedRooms.length,
  };
}

export type RecentEndedMatchLabel = '刚结束' | '昨晚结束';

export type RecentEndedMatchBannerState =
  | { visible: true; label: RecentEndedMatchLabel; expiresAtMs: number }
  | { visible: false };

/**
 * 判断已结束球局是否应展示在主列表顶部的快捷打分条中：
 * - 按上海时区（Asia/Shanghai）计算，有效期持续到「结束日期的次日中午 12:00」；
 * - 当天结束显示「刚结束」，跨天后至次日 12:00 前显示「昨晚结束」，次日 12:00 起自动隐藏。
 */
export function getRecentEndedMatchBannerState(
  endedAtIso: string | undefined,
  now: Date = new Date(),
): RecentEndedMatchBannerState {
  if (!endedAtIso) return { visible: false };
  const endedMs = Date.parse(endedAtIso);
  if (!Number.isFinite(endedMs)) return { visible: false };

  const endedDate = new Date(endedMs);
  const endedDateKey = getShanghaiDateKey(endedDate);
  const nextDayNoonMs = Date.parse(`${endedDateKey}T12:00:00+08:00`) + 24 * 60 * 60 * 1000;
  if (!Number.isFinite(nextDayNoonMs)) return { visible: false };

  if (now.getTime() >= nextDayNoonMs) {
    return { visible: false };
  }

  const todayDateKey = getShanghaiDateKey(now);
  const label: RecentEndedMatchLabel = endedDateKey < todayDateKey ? '昨晚结束' : '刚结束';
  return {
    visible: true,
    label,
    expiresAtMs: nextDayNoonMs,
  };
}

export type RoomInviteLinkTeam = RoomTeamSlot | 'pool';

export interface ParsedRoomInviteLink {
  roomId: string;
  team: RoomInviteLinkTeam;
  inviteId?: string;
  inviteeAccount?: string;
}

export function buildRoomInviteLink(
  baseUrl: string,
  params: {
    roomId: string;
    team: RoomInviteLinkTeam;
    inviteId?: string;
    inviteeAccount?: string;
  },
): string {
  const cleanBase = baseUrl.split('?')[0].split('#')[0];
  const search = new URLSearchParams();
  search.set('inviteRoom', params.roomId);
  search.set('team', params.team);
  if (params.inviteId) {
    search.set('inviteId', params.inviteId);
  }
  if (params.inviteeAccount) {
    search.set('invitee', params.inviteeAccount);
  }
  return `${cleanBase}?${search.toString()}`;
}

export function parseRoomInviteSearch(search: string): ParsedRoomInviteLink | null {
  const query = new URLSearchParams(search);
  const roomId = (query.get('inviteRoom') ?? '').trim();
  const teamRaw = (query.get('team') ?? '').trim();
  if (
    !roomId ||
    (teamRaw !== 'red' &&
      teamRaw !== 'blue' &&
      teamRaw !== 'team_3' &&
      teamRaw !== 'team_4' &&
      teamRaw !== 'team_5' &&
      teamRaw !== 'team_6' &&
      teamRaw !== 'bench' &&
      teamRaw !== 'bench_red' &&
      teamRaw !== 'bench_blue' &&
      teamRaw !== 'pool')
  ) {
    return null;
  }
  const inviteId = (query.get('inviteId') ?? '').trim() || undefined;
  const inviteeAccount = (query.get('invitee') ?? '').trim() || undefined;
  return {
    roomId,
    team: teamRaw,
    inviteId,
    inviteeAccount,
  };
}

export const ONLINE_PRESENCE_TTL_MS = 25_000;

export function pruneAndCountOnlinePresence(
  activeEntries: Map<string, number>,
  nowMs: number = Date.now(),
  ttlMs: number = ONLINE_PRESENCE_TTL_MS,
): number {
  for (const [key, lastSeenMs] of activeEntries.entries()) {
    if (nowMs - lastSeenMs > ttlMs) {
      activeEntries.delete(key);
    }
  }
  return activeEntries.size;
}

export function getDefaultRoomScheduledAt(now: Date = new Date()): Date {
  const todayKey = getShanghaiDateKey(now);
  const today1730Ms = Date.parse(`${todayKey}T17:30:00+08:00`);
  if (now.getTime() >= today1730Ms) {
    return new Date(today1730Ms + 24 * 60 * 60 * 1000);
  }
  return new Date(today1730Ms);
}

export function formatRoomScheduleLabel(iso?: string, now: Date = new Date()): string {
  if (!iso) return '即将开打';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '即将开打';
  const target = new Date(ts);
  const todayKey = getShanghaiDateKey(now);
  const tomorrowKey = getShanghaiDateKey(new Date(now.getTime() + 24 * 60 * 60 * 1000));
  const targetKey = getShanghaiDateKey(target);

  const timeStr = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(target);

  if (targetKey === todayKey) return `今天 ${timeStr}`;
  if (targetKey === tomorrowKey) return `明天 ${timeStr}`;

  const mdStr = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: 'numeric',
    day: 'numeric',
  }).format(target);
  return `${mdStr} ${timeStr}`;
}

export interface RecentEndedRoomMeta {
  badgeLabel: string;
  endedTimeLabel: string;
  isFresh: boolean;
  isSameShanghaiDay: boolean;
}

export function formatRecentEndedRoomMeta(
  iso?: string,
  now: Date = new Date(),
  isMostRecent = true,
): RecentEndedRoomMeta {
  if (!iso) {
    return {
      badgeLabel: isMostRecent ? '最近一场' : '近期完赛',
      endedTimeLabel: '近期完赛',
      isFresh: false,
      isSameShanghaiDay: false,
    };
  }
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) {
    return {
      badgeLabel: isMostRecent ? '最近一场' : '近期完赛',
      endedTimeLabel: '近期完赛',
      isFresh: false,
      isSameShanghaiDay: false,
    };
  }

  const target = new Date(ts);
  const todayKey = getShanghaiDateKey(now);
  const yesterdayKey = getShanghaiDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  const targetKey = getShanghaiDateKey(target);

  const diffMs = Math.max(0, now.getTime() - ts);
  const diffMins = Math.floor(diffMs / 60_000);
  const diffHours = Math.floor(diffMs / 3_600_000);

  const timeParts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(target);
  const rawHourNum = Number(timeParts.find((p) => p.type === 'hour')?.value ?? '0');
  const hourNum = rawHourNum === 24 ? 0 : rawHourNum;
  const minuteStr = timeParts.find((p) => p.type === 'minute')?.value ?? '00';
  const hourStr = String(hourNum).padStart(2, '0');
  const hhmm = `${hourStr}:${minuteStr}`;

  const isSameShanghaiDay = targetKey === todayKey;
  const isYesterday = targetKey === yesterdayKey;
  const isYesterdayEvening = isYesterday && hourNum >= 18;
  const isFresh = diffMs < 3 * 60 * 60 * 1000;

  let badgeLabel: string;
  if (isSameShanghaiDay) {
    badgeLabel = isMostRecent ? '最近一场' : '今日完赛';
  } else if (isYesterdayEvening) {
    badgeLabel = '昨晚那场';
  } else if (isYesterday) {
    badgeLabel = '昨日那场';
  } else {
    badgeLabel = isMostRecent ? '最近一场' : '近期完赛';
  }

  let endedTimeLabel: string;
  if (diffMins < 5) {
    endedTimeLabel = '刚刚完赛';
  } else if (diffMins < 60) {
    endedTimeLabel = `${diffMins}分钟前完赛`;
  } else if (isSameShanghaiDay && diffHours < 4) {
    endedTimeLabel = `${diffHours}小时前完赛`;
  } else if (isSameShanghaiDay) {
    endedTimeLabel = `今天 ${hhmm} 完赛`;
  } else if (isYesterdayEvening) {
    endedTimeLabel = `昨晚 ${hhmm} 完赛`;
  } else if (isYesterday) {
    endedTimeLabel = `昨天 ${hhmm} 完赛`;
  } else {
    const mdStr = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      month: 'numeric',
      day: 'numeric',
    }).format(target);
    endedTimeLabel = `${mdStr} ${hhmm} 完赛`;
  }

  return {
    badgeLabel,
    endedTimeLabel,
    isFresh,
    isSameShanghaiDay,
  };
}

export function buildDiningInviteLink(baseUrl: string, token: string): string {
  const cleanBase = baseUrl.split('?')[0].split('#')[0];
  const search = new URLSearchParams();
  search.set('diningInvite', token.trim());
  return `${cleanBase}?${search.toString()}`;
}

export function parseDiningInviteSearch(search: string): string | null {
  const query = new URLSearchParams(search);
  const token = (query.get('diningInvite') ?? '').trim();
  if (!token || !/^[A-Za-z0-9_-]{16,96}$/.test(token)) {
    return null;
  }
  return token;
}

export const INVITE_TEAM_LABEL: Record<RoomTeamSlot, string> = {
  red: '红队',
  blue: '蓝队',
  team_3: '3队',
  team_4: '4队',
  team_5: '5队',
  team_6: '6队',
  bench: '轮换席',
  bench_red: '红队轮换',
  bench_blue: '蓝队轮换',
  dining: '约饭席位',
};

export function formatDiningInviteShareText(
  room: MatchRoom,
  url: string,
  options: {
    inviteeNickname: string;
    inviterNickname?: string;
    now?: Date;
  },
): string {
  const scheduleText = formatRoomScheduleLabel(room.scheduledAt, options.now);
  const costLabel = DINING_COST_MODE_LABELS[room.diningCostMode ?? 'aa'];
  const joinedCount = getDiningMembers(room).length;
  const capacity = getDiningCapacity(room);

  return [
    '🍽️【园区虎扑约饭专属邀请】',
    `饭局：${room.title}`,
    `时间：${scheduleText} 开饭`,
    `餐厅：${room.courtNote || '待定餐厅'}`,
    `方式：${costLabel} · 已入席 ${joinedCount}/${capacity} 人（房主：${room.creatorNickname}）`,
    `专属受邀：@${options.inviteeNickname}`,
    `👉 点击专属链接直接入局：`,
    url,
  ].join('\n');
}

export function formatDiningOpenInviteShareText(
  room: MatchRoom,
  url: string,
  options?: {
    now?: Date;
  },
): string {
  const scheduleText = formatRoomScheduleLabel(room.scheduledAt, options?.now);
  const costLabel = DINING_COST_MODE_LABELS[room.diningCostMode ?? 'aa'];
  const joinedCount = getDiningMembers(room).length;
  const capacity = getDiningCapacity(room);

  return [
    '🍽️【园区虎扑约饭邀请】',
    `饭局：${room.title}`,
    `时间：${scheduleText} 开饭`,
    `餐厅：${room.courtNote || '待定餐厅'}`,
    `方式：${costLabel} · 已入席 ${joinedCount}/${capacity} 人（房主：${room.creatorNickname}）`,
    `👉 点击链接直接入局（所有人均可加入，满席即止）：`,
    url,
  ].join('\n');
}

export function formatRoomInviteShareText(
  room: MatchRoom,
  url: string,
  options: {
    team: RoomInviteLinkTeam;
    inviteeNickname?: string;
    inviterNickname?: string;
    now?: Date;
  },
): string {
  const cfg = ROOM_MODE_CONFIGS[room.mode];
  const teamCount = getRoomTeamCount(room);
  const isBallSpinPoolInvite =
    options.team === 'pool' ||
    (isHalfCourtBallSpinEligible(room) && room.ballSpin?.phase === 'collecting');
  const teamLabel = isBallSpinPoolInvite
    ? '待分组大池'
    : getRoomTeamLabel(options.team as RoomTeamSlot, teamCount);
  const scheduleText = formatRoomScheduleLabel(room.scheduledAt, options.now);
  const filledStarters = getRoomAllStarterMembers(room).length;
  const poolCount = isRoomInBallSpinCollectingOrSelf(room) ? (room.ballSpin?.pool?.length ?? 0) : 0;
  const totalStarters = getRoomTotalStarterSlots(room);
  const benchText =
    !isBallSpinPoolInvite && room.benchLimit > 0
      ? ` · 轮换 ${room.bench.length}/${room.benchLimit}`
      : '';
  const modeSummary =
    teamCount > ROOM_TEAM_COUNT_DEFAULT ? `${cfg.label} · ${teamCount}队接波` : cfg.label;

  const inviteLine = options.inviteeNickname
    ? `${options.inviterNickname ? `${options.inviterNickname} ` : ''}邀你（@${options.inviteeNickname}）加入【${teamLabel}】`
    : `${options.inviterNickname ? `${options.inviterNickname} ` : ''}邀你加入【${teamLabel}】`;

  const headcountLine = isBallSpinPoolInvite
    ? `人数：已报名 ${filledStarters + poolCount}/${totalStarters}（待转球分组 · 房主：${room.creatorNickname}）`
    : `人数：主力 ${filledStarters}/${totalStarters}${benchText}（房主：${room.creatorNickname}）`;

  return [
    '🏀【园区虎扑约球邀请】',
    `球局：${room.title}（${modeSummary}）`,
    `时间：${scheduleText} 开打`,
    `场地：${room.courtNote || '园区篮球场'}`,
    headcountLine,
    `位置：${inviteLine}`,
    isBallSpinPoolInvite ? '👉 点击链接进入待分组大池：' : '👉 点击链接一键占座：',
    url,
  ].join('\n');
}

export function getRoomMatchDateKey(
  room: Pick<MatchRoom, 'endedAt' | 'startedAt' | 'scheduledAt' | 'createdAt'>,
  fallbackDateKey?: string,
): string {
  const candidates = [room.endedAt, room.startedAt, room.scheduledAt, room.createdAt];
  for (const iso of candidates) {
    if (!iso) continue;
    const parsed = new Date(iso);
    if (Number.isFinite(parsed.getTime())) {
      return getShanghaiDateKey(parsed);
    }
  }
  return fallbackDateKey ?? getShanghaiDateKey(new Date());
}

export interface RoomPostMatchRatingProgress {
  total: number;
  rated: number;
  completed: boolean;
}

export function getRoomPostMatchRatingProgress(
  room: MatchRoom | null | undefined,
  rosterPlayers: ReadonlyArray<Pick<PublicPlayer, 'id' | 'role' | 'hiddenFromRoster'>>,
  currentUserId: string | null | undefined,
): RoomPostMatchRatingProgress {
  if (!room || isDiningRoom(room)) {
    return { total: 0, rated: 0, completed: false };
  }
  const rosterIds = new Set(rosterPlayers.filter(isRosterUser).map((p) => p.id));
  const seen = new Set<string>();
  const myMatchRatings = room.myMatchRatings ?? {};
  let total = 0;
  let rated = 0;

  const inspectUser = (userId: string | undefined) => {
    if (!userId || seen.has(userId)) return;
    if (currentUserId && userId === currentUserId) return;
    if (!rosterIds.has(userId)) return;
    seen.add(userId);
    total += 1;
    const stars = myMatchRatings[userId];
    if (typeof stars === 'number' && Number.isFinite(stars)) {
      rated += 1;
    }
  };

  for (const team of getRoomTeams(room)) {
    for (const slot of team.members) {
      if (slot) inspectUser(slot.userId);
    }
  }
  for (const slot of room.bench) {
    inspectUser(slot.userId);
  }

  return {
    total,
    rated,
    completed: total > 0 && rated >= total,
  };
}

