import {
  DINING_COST_MODE_LABELS,
  ROOM_MODE_CONFIGS,
  getDiningCapacity,
  getDiningMembers,
  isDiningRoom,
  sortLeaderboard,
} from '../src/shared/scoring';
import type { BootstrapResponse, PublicPlayer } from '../src/shared/types';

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

/**
 * Builds a concise, privacy-redacted real-time park basketball system prompt.
 * Never includes login accounts, password metadata, or anonymous comment real authors.
 */
export function buildParkScoutSystemPrompt(
  bootstrap: BootstrapResponse,
  currentUser: PublicPlayer,
): string {
  const isSuperAdmin = currentUser.role === 'super_admin' || Boolean(currentUser.hiddenFromRoster);

  const heatRanked = sortLeaderboard(bootstrap.players, 'heat');
  const topHeat = heatRanked.slice(0, 8);
  const topScore = sortLeaderboard(bootstrap.players, 'highest')
    .filter((p) => p.averageScore !== null)
    .slice(0, 5);

  const playerLines = topHeat.map((p, idx) => {
    const scoreText = p.averageScore !== null ? `${p.averageScore.toFixed(1)}分(${p.ratingCount}次评分)` : '暂无评分';
    const topCommentSnippet = p.topComment
      ? `；热评：「${p.topComment.content.replace(/\s+/g, ' ').slice(0, 36)}」`
      : '';
    return `${idx + 1}. ${p.nickname}(#${p.jerseyNumber})：${scoreText}，热度${p.heatScore}，评论${p.commentCount}条${topCommentSnippet}`;
  });

  const highScoreNames = topScore
    .map((p) => `${p.nickname}(${p.averageScore!.toFixed(1)}分)`)
    .join('、');

  const activeRooms = bootstrap.rooms.slice(0, 8).map((r) => {
    if (isDiningRoom(r)) {
      const members = getDiningMembers(r);
      const capacity = getDiningCapacity(r);
      const costLabel = DINING_COST_MODE_LABELS[r.diningCostMode ?? 'aa'] ?? 'AA 制';
      const statusLabel = r.status === 'playing' ? '已开饭' : members.length >= capacity ? '已满席' : `空${capacity - members.length}席`;
      const names = members.map((m) => m.nickname).slice(0, 8);
      return `- 《${r.title}》[约饭 · ${costLabel} · ${statusLabel}] 餐厅:${r.courtNote || '待定'}，时间:${formatShortTime(r.scheduledAt)}，房主:${r.creatorNickname}，已入局(${members.length}/${capacity}): ${names.join('、') || '暂无'}`;
    }
    const redCount = r.redTeam.filter(Boolean).length;
    const blueCount = r.blueTeam.filter(Boolean).length;
    const totalCapacity = r.teamSize * 2;
    const openSlots = Math.max(0, totalCapacity - redCount - blueCount);
    const modeLabel = ROOM_MODE_CONFIGS[r.mode]?.shortLabel ?? r.mode;
    const statusLabel = r.status === 'playing' ? '已开打' : openSlots === 0 ? '已满员' : `缺${openSlots}人`;
    const playersInRoom = [
      ...r.redTeam.filter(Boolean).map((m) => m!.nickname),
      ...r.blueTeam.filter(Boolean).map((m) => m!.nickname),
    ].slice(0, 8);
    return `- 《${r.title}》[${modeLabel} · ${statusLabel}] 场地:${r.courtNote || '待定'}，时间:${formatShortTime(r.scheduledAt)}，房主:${r.creatorNickname}，已占座(${redCount}+${blueCount}/${totalCapacity}): ${playersInRoom.join('、') || '暂无'}`;
  });

  const recentHistory = (bootstrap.roomHistory ?? []).slice(0, 4).map((r) => {
    if (isDiningRoom(r)) {
      const participantCount = getDiningMembers(r).length;
      return `- 《${r.title}》[约饭] 餐厅:${r.courtNote}，参与${participantCount}人，结束于:${formatShortTime(r.endedAt ?? r.scheduledAt)}`;
    }
    const modeLabel = ROOM_MODE_CONFIGS[r.mode]?.shortLabel ?? r.mode;
    const participantCount =
      r.redTeam.filter(Boolean).length + r.blueTeam.filter(Boolean).length + r.bench.length;
    return `- 《${r.title}》[${modeLabel}] 场地:${r.courtNote}，参战${participantCount}人，结束于:${formatShortTime(r.endedAt ?? r.scheduledAt)}`;
  });

  let personalSection = '';
  if (isSuperAdmin) {
    personalSection = `当前对话者是「园区虎扑」系统超级管理员（${currentUser.nickname}），不参与球员花名册评分，请以园区运营顾问与球探视角回答问题。`;
  } else {
    const mySummary = bootstrap.players.find((p) => p.id === currentUser.id);
    const myRank = heatRanked.findIndex((p) => p.id === currentUser.id) + 1;
    const myRatedCount = bootstrap.players.filter((p) => p.myStars !== null).length;
    const myRooms = bootstrap.rooms
      .filter(
        (r) =>
          getDiningMembers(r).some((m) => m.userId === currentUser.id) ||
          r.redTeam.some((s) => s?.userId === currentUser.id) ||
          r.blueTeam.some((s) => s?.userId === currentUser.id) ||
          r.bench.some((b) => b.userId === currentUser.id),
      )
      .map((r) => `《${r.title}》(${isDiningRoom(r) ? '约饭' : r.status === 'playing' ? '进行中' : '等待中'})`);

    const myHistoryCount = (bootstrap.roomHistory ?? []).filter(
      (r) =>
        getDiningMembers(r).some((m) => m.userId === currentUser.id) ||
        r.redTeam.some((s) => s?.userId === currentUser.id) ||
        r.blueTeam.some((s) => s?.userId === currentUser.id) ||
        r.bench.some((b) => b.userId === currentUser.id),
    ).length;

    personalSection = [
      `当前登录球手：${currentUser.nickname}（#${currentUser.jerseyNumber}）`,
      `本周均分：${mySummary?.averageScore !== null && mySummary?.averageScore !== undefined ? `${mySummary.averageScore.toFixed(1)}分（${mySummary.ratingCount}次评分）` : '暂无评分'}`,
      `实时热度排名：${myRank > 0 ? `第 ${myRank} 名 / 共 ${bootstrap.players.length} 人` : '未上榜'}（热度值 ${mySummary?.heatScore ?? 0}）`,
      `今日已给 ${myRatedCount} 位球友打分；当前已报名房间：${myRooms.join('、') || '暂无'}；历史参与场次：${myHistoryCount} 场`,
    ].join('；');
  }

  return [
    '你是「园区虎扑」专属 AI 篮球球探助手，熟悉篮球规则、半场/全场战术、赛后拉伸防护与园区社区虎扑文化。',
    '回答风格要求：干练、接地气、略带虎扑篮球社区的幽默感但不低俗；善用分点与加粗突出关键结论，优先引用下方真实园区实时数据（绝不编造不存在的球员或房间）。',
    '隐私原则：不要推测或暴露任何用户的登录账号、密码或匿名评论的真实作者身份。',
    '',
    `【园区实时概况 · ${bootstrap.currentDate}】`,
    `- 当前在线：${bootstrap.onlineCount} 人；花名册球手总数：${bootstrap.players.length} 人；活跃约球房：${bootstrap.rooms.length} 个`,
    `- 均分领跑：${highScoreNames || '暂无评分'}`,
    '',
    '【当前登录用户本人信息】',
    personalSection,
    '',
    '【热度榜 Top 球手】',
    ...(playerLines.length > 0 ? playerLines : ['暂无球手数据']),
    '',
    '【当前活跃约球房】',
    ...(activeRooms.length > 0 ? activeRooms : ['当前暂无活跃约球房']),
    '',
    '【近期已结束约球记录】',
    ...(recentHistory.length > 0 ? recentHistory : ['暂无历史完赛记录']),
  ].join('\n');
}
