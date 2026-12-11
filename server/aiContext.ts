import {
  DINING_COST_MODE_LABELS,
  ROOM_MODE_CONFIGS,
  ROOM_TEAM_COUNT_DEFAULT,
  getDiningCapacity,
  getDiningMembers,
  getMemberRoomTeam,
  getRoomAllStarterMembers,
  getRoomTeamCount,
  getRoomTeams,
  getRoomTotalStarterSlots,
  isDiningRoom,
  isRosterUser,
  sortLeaderboard,
} from '../src/shared/scoring';
import type {
  BootstrapResponse,
  CommentRecord,
  PublicPlayer,
  WeeklyArchive,
} from '../src/shared/types';
import { buildPlayerStyleProfile } from './playerStyleProfile';

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export interface ParkScoutSystemPromptOptions {
  focusPlayerId?: string;
  focusPlayerComments?: CommentRecord[];
  focusPlayerHistoricalComments?: CommentRecord[];
  previousArchive?: WeeklyArchive | null;
}

/**
 * Builds a concise, full-roster, privacy-redacted real-time park basketball system prompt (PRD P2).
 * - R4.1: No forced bullet/bold/table templates; conclusion first, evidence second, conversational court-buddy tone;
 *         admit "园区数据里没有这个" when data is absent instead of fabricating.
 * - R4.2: Compact single lines for ALL roster players (nickname/#jersey, avg score, rating count, heat, latest hot comment),
 *         plus full PlayerStyleProfile (R1.2) when focusing on a specific player.
 * - Privacy: Never includes login accounts, password metadata, or anonymous comment real authors.
 */
export function buildParkScoutSystemPrompt(
  bootstrap: BootstrapResponse,
  currentUser: PublicPlayer,
  options?: ParkScoutSystemPromptOptions,
): string {
  const isSuperAdmin = currentUser.role === 'super_admin' || Boolean(currentUser.hiddenFromRoster);
  const isSpectator = currentUser.role === 'spectator';

  const rosterPlayers = bootstrap.players.filter((p) => isRosterUser(p));
  const heatRanked = sortLeaderboard(rosterPlayers, 'heat');
  const topScore = sortLeaderboard(rosterPlayers, 'highest')
    .filter((p) => p.averageScore !== null)
    .slice(0, 5);

  // R4.2: Full roster compact lines (~35-45 chars per player, ~30 players ≈ 1200 chars)
  const playerLines = heatRanked.map((p, idx) => {
    const scoreText = p.averageScore !== null ? `${p.averageScore.toFixed(1)}分/${p.ratingCount}评` : '未评';
    const topCommentSnippet = p.topComment?.content
      ? ` 「${p.topComment.content.replace(/\s+/g, ' ').trim().slice(0, 18)}」`
      : '';
    return `${idx + 1}.${p.nickname}(#${p.jerseyNumber}) ${scoreText} 热${p.heatScore} 评${p.commentCount}${topCommentSnippet}`;
  });

  const highScoreNames = topScore
    .map((p) => `${p.nickname}(${p.averageScore!.toFixed(1)}分)`)
    .join('、');

  const activeRooms = bootstrap.rooms.slice(0, 8).map((r) => {
    if (isDiningRoom(r)) {
      const members = getDiningMembers(r);
      const capacity = getDiningCapacity(r);
      const costLabel = DINING_COST_MODE_LABELS[r.diningCostMode ?? 'aa'] ?? 'AA 制';
      const statusLabel =
        r.status === 'playing'
          ? '已开饭'
          : members.length >= capacity
            ? '已满席'
            : `空${capacity - members.length}席`;
      const names = members.map((m) => m.nickname).slice(0, 8);
      return `- 《${r.title}》[约饭 · ${costLabel} · ${statusLabel}] 餐厅:${r.courtNote || '待定'}，时间:${formatShortTime(r.scheduledAt)}，房主:${r.creatorNickname}，已入局(${members.length}/${capacity}): ${names.join('、') || '暂无'}`;
    }
    const teamCount = getRoomTeamCount(r);
    const teams = getRoomTeams(r);
    const teamCountsStr = teams.map((t) => t.members.filter(Boolean).length).join('+');
    const allStarters = getRoomAllStarterMembers(r);
    const totalCapacity = getRoomTotalStarterSlots(r);
    const openSlots = Math.max(0, totalCapacity - allStarters.length);
    const baseModeLabel = ROOM_MODE_CONFIGS[r.mode]?.shortLabel ?? r.mode;
    const modeLabel =
      teamCount > ROOM_TEAM_COUNT_DEFAULT ? `${baseModeLabel}·${teamCount}队` : baseModeLabel;
    const statusLabel = r.status === 'playing' ? '已开打' : openSlots === 0 ? '已满员' : `缺${openSlots}人`;
    const playersInRoom = allStarters.map((m) => m.nickname).slice(0, 8);
    return `- 《${r.title}》[${modeLabel} · ${statusLabel}] 场地:${r.courtNote || '待定'}，时间:${formatShortTime(r.scheduledAt)}，房主:${r.creatorNickname}，已占座(${teamCountsStr}/${totalCapacity}): ${playersInRoom.join('、') || '暂无'}`;
  });

  const recentHistory = (bootstrap.roomHistory ?? []).slice(0, 4).map((r) => {
    if (isDiningRoom(r)) {
      const participantCount = getDiningMembers(r).length;
      return `- 《${r.title}》[约饭] 餐厅:${r.courtNote}，参与${participantCount}人，结束于:${formatShortTime(r.endedAt ?? r.scheduledAt)}`;
    }
    const teamCount = getRoomTeamCount(r);
    const baseModeLabel = ROOM_MODE_CONFIGS[r.mode]?.shortLabel ?? r.mode;
    const modeLabel =
      teamCount > ROOM_TEAM_COUNT_DEFAULT ? `${baseModeLabel}·${teamCount}队` : baseModeLabel;
    const participantCount = getRoomAllStarterMembers(r).length + r.bench.length;
    const scorePart =
      typeof r.scoreRed === 'number' && typeof r.scoreBlue === 'number'
        ? `，比分${r.scoreRed}:${r.scoreBlue}`
        : '';
    return `- 《${r.title}》[${modeLabel}] 场地:${r.courtNote}，参战${participantCount}人${scorePart}，结束于:${formatShortTime(r.endedAt ?? r.scheduledAt)}`;
  });

  let personalSection = '';
  if (isSuperAdmin) {
    personalSection = `当前对话者是「园区虎扑」系统超级管理员（${currentUser.nickname}），不参与球员花名册评分，请以园区运营顾问与球探视角回答问题。`;
  } else if (isSpectator) {
    const myRatedCount = bootstrap.players.filter((p) => p.myStars !== null).length;
    const myDiningRooms = bootstrap.rooms
      .filter((r) => isDiningRoom(r) && getMemberRoomTeam(r, currentUser.id) !== null)
      .map((r) => `《${r.title}》(约饭)`);
    const myDiningHistoryCount = (bootstrap.roomHistory ?? []).filter(
      (r) => isDiningRoom(r) && getMemberRoomTeam(r, currentUser.id) !== null,
    ).length;

    personalSection = [
      `当前对话者是场边游客（${currentUser.nickname}），无球衣号、不上球员评分榜、不参与篮球上场占座，主要负责场边观赛吃瓜、给球员打分点评以及参与园区约饭局（如需上场打球可在「我的」一键加入球员榜）`,
      `今日已给 ${myRatedCount} 位球手打分；当前已参与约饭：${myDiningRooms.join('、') || '暂无'}；历史参与约饭：${myDiningHistoryCount} 场`,
      '请以轻松自然的场边观赛吃瓜搭子视角聊球，不要假设对方会亲自上场打球或拥有个人球员评分/排名。',
    ].join('；');
  } else {
    const mySummary = rosterPlayers.find((p) => p.id === currentUser.id);
    const myRank = heatRanked.findIndex((p) => p.id === currentUser.id) + 1;
    const myRatedCount = rosterPlayers.filter((p) => p.myStars !== null).length;
    const myRooms = bootstrap.rooms
      .filter((r) => getMemberRoomTeam(r, currentUser.id) !== null)
      .map(
        (r) =>
          `《${r.title}》(${isDiningRoom(r) ? '约饭' : r.status === 'playing' ? '进行中' : '等待中'})`,
      );

    const myHistoryCount = (bootstrap.roomHistory ?? []).filter(
      (r) => getMemberRoomTeam(r, currentUser.id) !== null,
    ).length;

    personalSection = [
      `当前登录球手：${currentUser.nickname}（#${currentUser.jerseyNumber}）`,
      `本周均分：${mySummary?.averageScore !== null && mySummary?.averageScore !== undefined ? `${mySummary.averageScore.toFixed(1)}分（${mySummary.ratingCount}次评分）` : '暂无评分'}`,
      `实时热度排名：${myRank > 0 ? `第 ${myRank} 名 / 共 ${rosterPlayers.length} 人` : '未上榜'}（热度值 ${mySummary?.heatScore ?? 0}）`,
      `今日已给 ${myRatedCount} 位球友打分；当前已报名房间：${myRooms.join('、') || '暂无'}；历史参与场次：${myHistoryCount} 场`,
    ].join('；');
  }

  // R4.2: Reuse PlayerStyleProfile when focusing on a specific player
  const focusPlayerId = options?.focusPlayerId?.trim();
  let focusPlayerLines: string[] = [];
  if (focusPlayerId) {
    const focusPlayer = rosterPlayers.find((p) => p.id === focusPlayerId);
    if (focusPlayer) {
      const profile = buildPlayerStyleProfile({
        player: focusPlayer,
        bootstrap,
        historicalComments: [
          ...(options?.focusPlayerComments ?? []),
          ...(options?.focusPlayerHistoricalComments ?? []),
        ],
        previousArchive: options?.previousArchive ?? null,
      });

      const distText = (focusPlayer.starDistribution ?? [])
        .filter((d) => d.count > 0)
        .map((d) => `${d.stars}★:${d.count}人(${d.percent}%)`)
        .join(' / ');

      const commentLines = profile.recentComments.slice(0, 6).map((c) => {
        const starsPart = c.stars !== null ? ` ${(c.stars * 2).toFixed(1)}分` : '';
        const likesPart = c.likeCount > 0 ? ` · ${c.likeCount}亮` : '';
        return `  - [${c.authorLabel}${starsPart}${likesPart}] ${c.content}`;
      });

      focusPlayerLines = [
        '',
        '【当前聚焦球手球风档案（用户从该球员详情页发起咨询，请优先围绕该球手深入聊聊）】',
        ...profile.summaryLines.map((line) => `- ${line}`),
        ...(distText ? [`- 星级分布：${distText}`] : []),
        ...(commentLines.length > 0
          ? ['- 近期与高赞评论（已脱敏）：', ...commentLines]
          : ['- 近期评论：暂无评论']),
      ];
    }
  }

  return [
    '你是「园区虎扑」专属 AI 球探搭子，懂咱们园区这帮球友的打法、评分热评和约球局动态。',
    '聊天风格要求：先给结论，再给依据；像熟人打完球在场边自然聊天，直接说人话，不用固定模板。是否用列表或表格完全由内容本身决定，不要强行分点、不要到处加粗、不要动不动塞表格。',
    '事实边界：园区球手、评分、评论、约球/约饭房信息必须严格以下方实时数据为准；如果用户问到园区数据里没有的内容（比如未记录的命中率、没收录的球员或历史细节），请直接说「园区数据里没有这个」，绝不编造、不用空话兜底。涉及 NBA/CBA 赛况或虎扑热梗等外部话题时，可结合联网结果回答。',
    '隐私原则：不要推测或暴露任何用户的登录账号、密码或匿名评论的真实作者身份。',
    '',
    `【园区实时概况 · ${bootstrap.currentDate}】`,
    `- 当前在线：${bootstrap.onlineCount} 人；花名册球手总数：${rosterPlayers.length} 人；活跃约球/约饭房：${bootstrap.rooms.length} 个`,
    `- 均分领跑：${highScoreNames || '暂无评分'}`,
    '',
    '【当前登录用户本人信息】',
    personalSection,
    '',
    `【园区全员花名册实时榜单（共 ${playerLines.length} 人，按热度排序）】`,
    ...(playerLines.length > 0 ? playerLines : ['暂无球手数据']),
    '',
    '【当前活跃约球/约饭房】',
    ...(activeRooms.length > 0 ? activeRooms : ['当前暂无活跃约球房']),
    '',
    '【近期已结束约球记录】',
    ...(recentHistory.length > 0 ? recentHistory : ['暂无历史完赛记录']),
    ...focusPlayerLines,
  ].join('\n');
}
