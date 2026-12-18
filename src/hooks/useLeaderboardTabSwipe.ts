import { startTransition, useEffect, useLayoutEffect, useRef } from 'react';
import {
  applyFallbackLeaderboardHeaderSync,
  clearFallbackLeaderboardHeaderSync,
  computeTabProgressFromScrollLeft,
  getLeaderboardTabIndex,
  LEADERBOARD_SWIPE_TABS,
  resolveRevealNeighborTab,
  resolveTabIndexFromScrollLeft,
} from '../lib/leaderboardTabSwipe';
import {
  prefersReducedMotion,
  SCROLL_SETTLE_DEBOUNCE_MS,
  SCROLLEND_SAFETY_DEBOUNCE_MS,
  supportsScrollDrivenStack,
} from '../lib/playerStackDom';
import type { LeaderboardTabKey } from '../shared/types';

interface UseLeaderboardTabSwipeOptions {
  scrollerRef: React.RefObject<HTMLElement | null>;
  indicatorRef?: React.RefObject<HTMLSpanElement | null>;
  activeTab: LeaderboardTabKey;
  onSwitchTab?: (nextTab: LeaderboardTabKey) => void;
  /** 手指开始向某方向水平拖动时提前激活相邻 Tab，保证滑出即见真实页面 */
  onRevealTab?: (tab: LeaderboardTabKey) => void;
  disabled?: boolean;
}

function triggerLightHaptic(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(8);
    }
  } catch {
    // Ignore unsupported vibration API
  }
}

function getPageWidth(scroller: HTMLElement | null): number {
  const w = scroller?.clientWidth;
  if (w && w > 0) return w;
  return typeof window !== 'undefined' ? Math.min(window.innerWidth, 480) : 390;
}

/**
 * 原生横向 scroll-snap 驱动的热度榜三页水平分页 Hook：
 * - 完全交由 WebKit 原生横向滚动 120Hz 跟手（零 JS touchmove 拦截、零 Math.round 抖动）；
 * - 支持 CSS scroll-timeline 时由 `--lb-pager` 直接驱动顶部白色胶囊与文字红白渐变；
 * - 不支持时走 passive scroll + rAF 小数同步降级；
 * - 点击顶部 Tab 统一走 `scrollTo({ behavior: 'smooth' })`。
 */
export function useLeaderboardTabSwipe({
  scrollerRef,
  indicatorRef,
  activeTab,
  onSwitchTab,
  onRevealTab,
  disabled = false,
}: UseLeaderboardTabSwipeOptions): void {
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const onSwitchTabRef = useRef(onSwitchTab);
  onSwitchTabRef.current = onSwitchTab;
  const onRevealTabRef = useRef(onRevealTab);
  onRevealTabRef.current = onRevealTab;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const useCssTimelineRef = useRef<boolean | null>(null);
  if (useCssTimelineRef.current === null) {
    useCssTimelineRef.current = supportsScrollDrivenStack();
  }

  const initializedRef = useRef(false);
  const isTouchingRef = useRef(false);
  const programmaticTargetIdxRef = useRef<number | null>(null);

  // 管理 html[data-lb-pager="open"] 作用域标记
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-lb-pager', 'open');
    const indicatorEl = indicatorRef?.current ?? null;
    return () => {
      document.documentElement.removeAttribute('data-lb-pager');
      clearFallbackLeaderboardHeaderSync(indicatorEl);
    };
  }, [indicatorRef]);

  // 初始挂载同步对齐到当前 Tab；后续点击切换时用原生 smooth 滚动
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const targetIdx = getLeaderboardTabIndex(activeTab);
    const width = getPageWidth(scroller);
    const targetLeft = targetIdx * width;
    const useFallback = !useCssTimelineRef.current;

    if (!initializedRef.current) {
      initializedRef.current = true;
      scroller.scrollLeft = targetLeft;
      if (useFallback) {
        applyFallbackLeaderboardHeaderSync(indicatorRef?.current ?? null, targetIdx);
      }
      return;
    }

    if (isTouchingRef.current) return;
    if (Math.abs(scroller.scrollLeft - targetLeft) <= 2) {
      programmaticTargetIdxRef.current = null;
      return;
    }

    if (prefersReducedMotion()) {
      programmaticTargetIdxRef.current = null;
      scroller.scrollLeft = targetLeft;
      if (useFallback) {
        applyFallbackLeaderboardHeaderSync(indicatorRef?.current ?? null, targetIdx);
      }
      return;
    }

    programmaticTargetIdxRef.current = targetIdx;
    scroller.scrollTo({ left: targetLeft, behavior: 'smooth' });
  }, [activeTab, scrollerRef, indicatorRef]);

  // Passive scroll / scrollend 监听：预激活相邻页 + 落定同步 Tab + 降级胶囊同步
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const useFallback = !useCssTimelineRef.current;
    const supportsScrollEnd = typeof window !== 'undefined' && 'onscrollend' in window;
    const debounceMs = supportsScrollEnd ? SCROLLEND_SAFETY_DEBOUNCE_MS : SCROLL_SETTLE_DEBOUNCE_MS;

    let settleTimer: number | null = null;
    let fallbackRaf: number | null = null;

    const clearSettleTimer = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
    };

    const scheduleFallbackHeader = () => {
      if (!useFallback || fallbackRaf !== null) return;
      fallbackRaf = window.requestAnimationFrame(() => {
        fallbackRaf = null;
        const progress = computeTabProgressFromScrollLeft(
          scroller.scrollLeft,
          getPageWidth(scroller),
        );
        applyFallbackLeaderboardHeaderSync(indicatorRef?.current ?? null, progress);
      });
    };

    const evaluateSettle = () => {
      clearSettleTimer();
      if (isTouchingRef.current || disabledRef.current) return;

      const width = getPageWidth(scroller);
      const settledIdx = resolveTabIndexFromScrollLeft(scroller.scrollLeft, width);

      // 点击顶部 Tab 的平滑滚动完成时清除目标锁，不再覆盖目标态
      if (programmaticTargetIdxRef.current !== null) {
        if (settledIdx === programmaticTargetIdxRef.current) {
          programmaticTargetIdxRef.current = null;
        }
        return;
      }

      const nextTab = LEADERBOARD_SWIPE_TABS[settledIdx];
      if (nextTab && nextTab !== activeTabRef.current) {
        activeTabRef.current = nextTab;
        triggerLightHaptic();
        startTransition(() => {
          onSwitchTabRef.current?.(nextTab);
        });
      }
    };

    const scheduleSettle = () => {
      clearSettleTimer();
      settleTimer = window.setTimeout(evaluateSettle, debounceMs);
    };

    const onTouchStart = () => {
      isTouchingRef.current = true;
      programmaticTargetIdxRef.current = null;
      clearSettleTimer();
    };

    const onTouchEndOrCancel = (e: TouchEvent) => {
      if (e.touches && e.touches.length > 0) return;
      isTouchingRef.current = false;
      scheduleSettle();
    };

    const onScroll = () => {
      const width = getPageWidth(scroller);
      const neighbor = resolveRevealNeighborTab(activeTabRef.current, scroller.scrollLeft, width);
      if (neighbor) {
        onRevealTabRef.current?.(neighbor);
      }

      if (useFallback) {
        scheduleFallbackHeader();
      }

      if (programmaticTargetIdxRef.current !== null) {
        const targetLeft = programmaticTargetIdxRef.current * width;
        if (Math.abs(scroller.scrollLeft - targetLeft) <= 2) {
          programmaticTargetIdxRef.current = null;
        }
      }

      if (!isTouchingRef.current) {
        scheduleSettle();
      }
    };

    const onScrollEnd = () => {
      evaluateSettle();
    };

    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchend', onTouchEndOrCancel, { passive: true });
    scroller.addEventListener('touchcancel', onTouchEndOrCancel, { passive: true });
    scroller.addEventListener('scroll', onScroll, { passive: true });
    if (supportsScrollEnd) {
      scroller.addEventListener('scrollend', onScrollEnd, { passive: true });
    }

    return () => {
      clearSettleTimer();
      if (fallbackRaf !== null) {
        window.cancelAnimationFrame(fallbackRaf);
        fallbackRaf = null;
      }
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchend', onTouchEndOrCancel);
      scroller.removeEventListener('touchcancel', onTouchEndOrCancel);
      scroller.removeEventListener('scroll', onScroll);
      if (supportsScrollEnd) {
        scroller.removeEventListener('scrollend', onScrollEnd);
      }
    };
  }, [scrollerRef, indicatorRef]);

  // 视口尺寸变化时同步复位 scrollLeft 到当前页
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof ResizeObserver === 'undefined') return;
    let lastWidth = getPageWidth(scroller);
    const ro = new ResizeObserver(() => {
      const nextWidth = getPageWidth(scroller);
      if (Math.abs(nextWidth - lastWidth) <= 0.5) return;
      lastWidth = nextWidth;
      if (isTouchingRef.current) return;
      const idx = getLeaderboardTabIndex(activeTabRef.current);
      scroller.scrollLeft = idx * nextWidth;
      if (!useCssTimelineRef.current) {
        applyFallbackLeaderboardHeaderSync(indicatorRef?.current ?? null, idx);
      }
    });
    ro.observe(scroller);
    return () => ro.disconnect();
  }, [scrollerRef, indicatorRef]);
}
