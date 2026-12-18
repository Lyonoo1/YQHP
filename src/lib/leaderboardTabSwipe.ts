import type { LeaderboardTabKey } from '../shared/types';

export const LEADERBOARD_SWIPE_TABS: readonly LeaderboardTabKey[] = ['heat', 'highlights', 'vote'];

export function getLeaderboardTabIndex(tab: LeaderboardTabKey): number {
  const idx = LEADERBOARD_SWIPE_TABS.indexOf(tab);
  return idx >= 0 ? idx : 0;
}

export function getAdjacentLeaderboardTab(
  current: LeaderboardTabKey,
  direction: 'prev' | 'next',
): LeaderboardTabKey | null {
  const idx = getLeaderboardTabIndex(current);
  const nextIdx = direction === 'next' ? idx + 1 : idx - 1;
  if (nextIdx < 0 || nextIdx >= LEADERBOARD_SWIPE_TABS.length) return null;
  return LEADERBOARD_SWIPE_TABS[nextIdx];
}

export function resolveTabIndexFromScrollLeft(scrollLeft: number, pageWidth: number): number {
  if (pageWidth <= 0) return 0;
  const maxIdx = LEADERBOARD_SWIPE_TABS.length - 1;
  return Math.max(0, Math.min(maxIdx, Math.round(scrollLeft / pageWidth)));
}

export function computeTabProgressFromScrollLeft(scrollLeft: number, pageWidth: number): number {
  if (pageWidth <= 0) return 0;
  const maxIdx = LEADERBOARD_SWIPE_TABS.length - 1;
  return Math.max(0, Math.min(maxIdx, scrollLeft / pageWidth));
}

export function resolveRevealNeighborTab(
  current: LeaderboardTabKey,
  scrollLeft: number,
  pageWidth: number,
  thresholdPx = 4,
): LeaderboardTabKey | null {
  if (pageWidth <= 0) return null;
  const baseLeft = getLeaderboardTabIndex(current) * pageWidth;
  const delta = scrollLeft - baseLeft;
  if (delta > thresholdPx) return getAdjacentLeaderboardTab(current, 'next');
  if (delta < -thresholdPx) return getAdjacentLeaderboardTab(current, 'prev');
  return null;
}

/**
 * 降级路径（不支持 CSS scroll-timeline 时）：
 * 用小数百分比同步顶部白色胶囊与三个 Tab 文字的红白渐变（不取整，无抖动）。
 */
export function applyFallbackLeaderboardHeaderSync(
  indicatorEl: HTMLElement | null,
  progress: number,
): void {
  if (!indicatorEl) return;
  const clamped = Math.max(0, Math.min(LEADERBOARD_SWIPE_TABS.length - 1, progress));
  indicatorEl.style.transition = 'none';
  indicatorEl.style.transform = `translate3d(${clamped * 100}%, 0, 0)`;

  const parent = indicatorEl.parentElement;
  if (!parent) return;
  const tabs = parent.querySelectorAll<HTMLElement>('[role="tab"]');
  tabs.forEach((btn, i) => {
    const t = 1 - Math.min(1, Math.abs(clamped - i));
    const r = Math.round(255 + (198 - 255) * t);
    const g = Math.round(255 + (1 - 255) * t);
    const b = Math.round(255 + (0 - 255) * t);
    const a = Number((0.9 + 0.1 * t).toFixed(2));
    btn.style.transition = 'none';
    btn.style.color = `rgba(${r}, ${g}, ${b}, ${a})`;
    btn.style.fontWeight = t >= 0.5 ? '600' : '500';
    const badge = btn.querySelector<HTMLElement>(
      '[data-testid="leaderboard-highlights-unread-badge"]',
    );
    if (badge) {
      const isActive = t >= 0.5;
      badge.style.backgroundColor = isActive ? '#C60100' : '#FFFFFF';
      badge.style.color = isActive ? '#FFFFFF' : '#C60100';
    }
  });
}

export function clearFallbackLeaderboardHeaderSync(indicatorEl: HTMLElement | null): void {
  if (!indicatorEl) return;
  indicatorEl.style.transition = '';
  const parent = indicatorEl.parentElement;
  if (!parent) return;
  const tabs = parent.querySelectorAll<HTMLElement>('[role="tab"]');
  tabs.forEach((btn) => {
    btn.style.transition = '';
    btn.style.color = '';
    btn.style.fontWeight = '';
    const badge = btn.querySelector<HTMLElement>(
      '[data-testid="leaderboard-highlights-unread-badge"]',
    );
    if (badge) {
      badge.style.backgroundColor = '';
      badge.style.color = '';
    }
  });
}
