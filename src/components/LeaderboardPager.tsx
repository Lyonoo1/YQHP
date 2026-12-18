import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLeaderboardTabSwipe } from '../hooks/useLeaderboardTabSwipe';
import type { LeaderboardTabKey } from '../shared/types';

interface LeaderboardPagerProps {
  activeTab: LeaderboardTabKey;
  onSwitchTab?: (nextTab: LeaderboardTabKey) => void;
  indicatorRef?: React.RefObject<HTMLSpanElement | null>;
  disabled?: boolean;
  /** 重复点击顶部当前已选中 Tab 时递增，触发当前槽位平滑滚回顶部 */
  reselectScrollSeq?: number;
  /** 将集锦槽位独立滚动容器 ref 暴露给 HighlightsView（用于水滴下拉刷新） */
  highlightsScrollRef: React.RefObject<HTMLDivElement | null>;
  renderHeatPane: () => React.ReactNode;
  renderHighlightsPane: () => React.ReactNode;
  renderVotePane: () => React.ReactNode;
}

/**
 * 原生横向 scroll-snap 驱动的三页水平分页容器（热度榜 / 集锦锐评 / 周票选）：
 * - 三页由 WebKit 原生横向滚动 120Hz 跟手驱动，每次滑动严格翻一页且首尾无橡皮筋；
 * - 顶部白色胶囊与文字红白渐变通过 CSS scroll-timeline（不支持时 passive rAF 降级）同步；
 * - 每个子 Tab 拥有独立满屏垂直滚动槽，自动保留各自滚动位置。
 */
export const LeaderboardPager: React.FC<LeaderboardPagerProps> = ({
  activeTab,
  onSwitchTab,
  indicatorRef,
  disabled = false,
  reselectScrollSeq = 0,
  highlightsScrollRef,
  renderHeatPane,
  renderHighlightsPane,
  renderVotePane,
}) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const heatScrollRef = useRef<HTMLDivElement | null>(null);
  const voteScrollRef = useRef<HTMLDivElement | null>(null);

  const [mountedTabs, setMountedTabs] = useState<Record<LeaderboardTabKey, boolean>>(() => ({
    heat: activeTab === 'heat',
    highlights: activeTab === 'highlights',
    vote: activeTab === 'vote',
  }));

  useEffect(() => {
    setMountedTabs((prev) => (prev[activeTab] ? prev : { ...prev, [activeTab]: true }));
  }, [activeTab]);

  // 进入热度榜后短暂空闲时静默预挂载集锦槽位，手指左滑即 1:1 露出现成页面、零骨架屏闪烁
  useEffect(() => {
    if (mountedTabs.highlights) return;
    const timer = window.setTimeout(() => {
      setMountedTabs((prev) => (prev.highlights ? prev : { ...prev, highlights: true }));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [mountedTabs.highlights]);

  const handleRevealTab = useCallback((tab: LeaderboardTabKey) => {
    setMountedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
  }, []);

  useLeaderboardTabSwipe({
    scrollerRef,
    indicatorRef,
    activeTab,
    onSwitchTab,
    onRevealTab: handleRevealTab,
    disabled,
  });

  // 重复点击当前顶部 Tab 时平滑滚回该槽位顶部
  const lastReselectSeqRef = useRef(reselectScrollSeq);
  useEffect(() => {
    if (reselectScrollSeq === lastReselectSeqRef.current) return;
    lastReselectSeqRef.current = reselectScrollSeq;
    const scroller =
      activeTab === 'heat'
        ? heatScrollRef.current
        : activeTab === 'highlights'
          ? highlightsScrollRef.current
          : voteScrollRef.current;
    scroller?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [reselectScrollSeq, activeTab, highlightsScrollRef]);

  return (
    <div
      ref={scrollerRef}
      data-testid="leaderboard-swipe-container"
      data-disabled={disabled ? 'true' : undefined}
      className="lb-pager-scroller relative flex-1 w-full h-full min-h-0"
    >
      {/* 槽位 0：热度榜 / 高分榜 */}
      <div
        ref={heatScrollRef}
        aria-hidden={activeTab !== 'heat'}
        style={{ contain: 'layout style' }}
        className="w-full h-full shrink-0 overflow-y-auto app-scroll overscroll-y-contain stack-detail-scroll flex flex-col"
      >
        <div className="flex-1 min-h-0">{mountedTabs.heat ? renderHeatPane() : null}</div>
      </div>

      {/* 槽位 1：集锦锐评（满屏独立滚槽，无数据时底部大面积空白同样可滑） */}
      <div
        ref={highlightsScrollRef}
        aria-hidden={activeTab !== 'highlights'}
        style={{ contain: 'layout style' }}
        className="w-full h-full shrink-0 overflow-y-auto app-scroll overscroll-y-none stack-detail-scroll flex flex-col bg-[#F5F5F7]"
      >
        <div className="flex-1 flex flex-col min-h-0">
          {mountedTabs.highlights ? renderHighlightsPane() : null}
        </div>
      </div>

      {/* 槽位 2：周票选 */}
      <div
        ref={voteScrollRef}
        aria-hidden={activeTab !== 'vote'}
        style={{ contain: 'layout style' }}
        className="w-full h-full shrink-0 overflow-y-auto app-scroll overscroll-y-contain stack-detail-scroll flex flex-col"
      >
        <div className="flex-1 min-h-0">{mountedTabs.vote ? renderVotePane() : null}</div>
      </div>
    </div>
  );
};
