export const SUMMARY_DIGEST_BANNER_CUTOFF_HOUR = 14;

const SHANGHAI_CLOCK_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai',
  hour12: false,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export interface ShanghaiTimeOfDay {
  hour: number;
  minute: number;
  second: number;
}

export function getShanghaiTimeOfDay(now: Date = new Date()): ShanghaiTimeOfDay {
  const parts = SHANGHAI_CLOCK_FORMATTER.formatToParts(now);
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of parts) {
    if (part.type === 'hour') {
      const parsed = Number.parseInt(part.value, 10);
      hour = Number.isFinite(parsed) ? parsed % 24 : 0;
    } else if (part.type === 'minute') {
      const parsed = Number.parseInt(part.value, 10);
      minute = Number.isFinite(parsed) ? parsed : 0;
    } else if (part.type === 'second') {
      const parsed = Number.parseInt(part.value, 10);
      second = Number.isFinite(parsed) ? parsed : 0;
    }
  }
  return { hour, minute, second };
}

/**
 * 评分页周报/日报引导条仅在北京时间 14:00 前展示；14:00 起自动收起，仅在消息提醒中查看。
 */
export function isSummaryDigestBannerVisibleNow(now: Date = new Date()): boolean {
  const { hour } = getShanghaiTimeOfDay(now);
  return hour < SUMMARY_DIGEST_BANNER_CUTOFF_HOUR;
}

/**
 * 返回距离当日北京时间 14:00:00 的剩余毫秒数；若已到达或超过 14:00 则返回 null。
 */
export function getMsUntilSummaryDigestBannerCutoff(now: Date = new Date()): number | null {
  const { hour, minute, second } = getShanghaiTimeOfDay(now);
  if (hour >= SUMMARY_DIGEST_BANNER_CUTOFF_HOUR) {
    return null;
  }
  const elapsedMs = ((hour * 60 + minute) * 60 + second) * 1000 + now.getMilliseconds();
  const cutoffMs = SUMMARY_DIGEST_BANNER_CUTOFF_HOUR * 3600 * 1000;
  return Math.max(0, cutoffMs - elapsedMs);
}
