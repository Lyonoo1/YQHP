import type { LeaderboardSort } from '../shared/types';

const SHANGHAI_WEEKDAY_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai',
  weekday: 'short',
});

const WEEKLY_VOTE_DEFAULT_WEEKDAYS = new Set(['Thu', 'Fri', 'Sat', 'Sun']);

/**
 * 按北京时间（Asia/Shanghai）返回「热度榜」入口的默认子 Tab：
 * - 周四、周五、周六、周日：默认选中「周票选」(vote)
 * - 周一、周二、周三：默认选中「热度榜」(heat)
 */
export function getDefaultLeaderboardSort(now: Date = new Date()): LeaderboardSort {
  const weekday = SHANGHAI_WEEKDAY_FORMATTER.format(now);
  return WEEKLY_VOTE_DEFAULT_WEEKDAYS.has(weekday) ? 'vote' : 'heat';
}
