import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLeaderboardTabSwipe } from '../hooks/useLeaderboardTabSwipe';
import type { LeaderboardTabKey } from '../shared/types';
import { BeianFooter } from './BeianFooter';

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
 * 苹果原生 TabView(.page) 三页水平分页容器（热度榜 / 集锦锐评 / 周票选）：
 * - 三页横向并排 1:1 跟手滑动，顶部白色胶囊实时跟随进度；
 * - 每个子 Tab 拥有独立满屏垂直滚动槽，自动保留各自滚动位置；
 * - 无数据时底部空白区 100% 覆盖在手势容器内，整屏任意位置皆可流畅左右滑动；
 * - 首屏懒激活 + 手指拖动瞬间预挂载相邻页，兼顾冷启动速度与滑出即见内容。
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
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const heatScrollRef = useRef<HTMLDivElement | null>(null);
  const voteScrollRef = useRef<HTMLDivElement | null>(null);
  const paneRefs = useRef<ReadonlyArray<React.RefObject<HTMLDivElement | null>>>([
    heatScrollRef,
    highlightsScrollRef,
    voteScrollRef,
  ]);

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
    viewportRef,
    trackRef,
    indicatorRef,
    paneRefs: paneRefs.current,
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
      ref={viewportRef}
      data-testid="leaderboard-swipe-container"
      className="relative flex-1 w-full h-full min-h-0 overflow-hidden touch-pan-y"
    >
      <div
        ref={trackRef}
        data-testid="leaderboard-pager-track"
        className="flex w-full h-full"
      >
        {/* 槽位 0：热度榜 / 高分榜 */}
        <div
          ref={heatScrollRef}
          aria-hidden={activeTab !== 'heat'}
          style={{ contain: 'layout paint style' }}
          className="w-full h-full shrink-0 overflow-y-auto app-scroll overscroll-y-contain flex flex-col"
        >
          <div className="flex-1 min-h-0">
            {mountedTabs.heat ? renderHeatPane() : null}
          </div>
          <BeianFooter className="shrink-0 -mt-3.5 pb-2" />
        </div>

        {/* 槽位 1：集锦锐评（满屏独立滚槽，无数据时底部大面积空白同样可滑） */}
        <div
          ref={highlightsScrollRef}
          aria-hidden={activeTab !== 'highlights'}
          style={{ contain: 'layout paint style' }}
          className="w-full h-full shrink-0 overflow-y-auto app-scroll overscroll-y-none flex flex-col bg-[#F5F5F7]"
        >
          <div className="flex-1 flex flex-col min-h-0">
            {mountedTabs.highlights ? renderHighlightsPane() : null}
          </div>
          <BeianFooter className="shrink-0 pb-2 bg-[#F5F5F7]" />
        </div>

        {/* 槽位 2：周票选 */}
        <div
          ref={voteScrollRef}
          aria-hidden={activeTab !== 'vote'}
          style={{ contain: 'layout paint style' }}
          className="w-full h-full shrink-0 overflow-y-auto app-scroll overscroll-y-contain flex flex-col"
        >
          <div className="flex-1 min-h-0">
            {mountedTabs.vote ? renderVotePane() : null}
          </div>
          <BeianFooter className="shrink-0 -mt-3.5 pb-2" />
        </div>
      </div>
    </div>
  );
};
