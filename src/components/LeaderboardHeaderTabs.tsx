import React from 'react';
import { formatHighlightsBadgeCount } from '../lib/highlightsUnread';
import { LEADERBOARD_SWIPE_TABS } from '../lib/leaderboardTabSwipe';
import type { LeaderboardTabKey } from '../shared/types';

const TAB_LABELS: Record<LeaderboardTabKey, string> = {
  heat: '热度榜',
  highlights: '集锦锐评',
  vote: '周票选',
};

interface LeaderboardHeaderTabsProps {
  activeTab: LeaderboardTabKey;
  unreadHighlightsCount: number;
  indicatorRef?: React.RefObject<HTMLSpanElement | null>;
  onSelectTab: (tab: LeaderboardTabKey) => void;
  onReselectHighlights?: () => void;
  onReselectTab?: (tab: LeaderboardTabKey) => void;
}

export const LeaderboardHeaderTabs: React.FC<LeaderboardHeaderTabsProps> = ({
  activeTab,
  unreadHighlightsCount,
  indicatorRef,
  onSelectTab,
  onReselectHighlights,
  onReselectTab,
}) => {
  const activeIndex = Math.max(0, LEADERBOARD_SWIPE_TABS.indexOf(activeTab));
  const badgeText = formatHighlightsBadgeCount(unreadHighlightsCount);

  return (
    <div
      role="tablist"
      aria-label="排行榜排序方式"
      className="relative flex-1 min-w-0 h-8 p-[2.5px] rounded-full bg-white/[0.16] ring-1 ring-inset ring-white/[0.14] grid grid-cols-3 items-center"
    >
      <span
        ref={indicatorRef}
        aria-hidden="true"
        style={{ transform: `translate3d(${activeIndex * 100}%, 0, 0)` }}
        className="lb-tab-indicator pointer-events-none absolute inset-y-[2.5px] left-[2.5px] w-[calc((100%-5px)/3)] rounded-full bg-white shadow-[0_1px_3px_rgba(120,0,0,0.18),0_0.5px_1px_rgba(0,0,0,0.08)] transition-transform duration-[280ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
      />
      {LEADERBOARD_SWIPE_TABS.map((tabKey, idx) => {
        const active = activeTab === tabKey;
        const showBadge = tabKey === 'highlights' && unreadHighlightsCount > 0;
        const label = TAB_LABELS[tabKey];
        return (
          <button
            key={tabKey}
            type="button"
            role="tab"
            data-testid={`leaderboard-tab-${tabKey}`}
            data-tab-index={idx}
            aria-selected={active}
            aria-label={showBadge ? `${label}，${unreadHighlightsCount}条新集锦` : label}
            onClick={() => {
              if (active) {
                onReselectTab?.(tabKey);
                if (tabKey === 'highlights') {
                  onReselectHighlights?.();
                }
                return;
              }
              onSelectTab(tabKey);
            }}
            className={`lb-tab-btn relative z-10 h-full rounded-full text-[11.5px] sm:text-[12px] leading-none transition-colors duration-200 whitespace-nowrap px-1 flex items-center justify-center ${
              active
                ? 'text-[#C60100] font-semibold'
                : 'text-white/90 hover:text-white font-medium'
            }`}
          >
            <span>{label}</span>
            {showBadge && (
              <span
                data-testid="leaderboard-highlights-unread-badge"
                aria-hidden="true"
                className={`lb-tab-badge pointer-events-none absolute -top-1.5 right-0 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold leading-4 text-center tabular-nums shadow-[0_1px_3px_rgba(0,0,0,0.2)] transition-colors ${
                  active
                    ? 'bg-[#C60100] text-white ring-[1.5px] ring-white'
                    : 'bg-white text-[#C60100] ring-[1.5px] ring-[#C60100]'
                }`}
              >
                {badgeText}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
