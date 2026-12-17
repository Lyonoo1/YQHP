import { startTransition, useEffect, useLayoutEffect, useRef } from 'react';
import {
  computeSwipeDragOffset,
  computeSwipeReleaseVelocity,
  computeTabIndicatorProgress,
  getAdjacentLeaderboardTab,
  getLeaderboardTabIndex,
  isEdgeGuardTouch,
  resolveSwipeAxis,
  resolveSwipeTargetTab,
  TAB_SWIPE_VELOCITY_WINDOW_MS,
  type SwipeAxis,
  type SwipeTouchSample,
} from '../lib/leaderboardTabSwipe';
import type { LeaderboardTabKey } from '../shared/types';

const IOS_EASE_CSS = 'cubic-bezier(0.32, 0.72, 0, 1)';
const CLICK_TRANSITION_MS = 280;

interface UseLeaderboardTabSwipeOptions {
  viewportRef: React.RefObject<HTMLElement | null>;
  trackRef: React.RefObject<HTMLElement | null>;
  indicatorRef?: React.RefObject<HTMLElement | null>;
  /** 三个槽位 DOM（用于滑动期隐藏无关第三槽，大幅降低 GPU 合成面积） */
  paneRefs?: ReadonlyArray<React.RefObject<HTMLElement | null>>;
  activeTab: LeaderboardTabKey;
  onSwitchTab?: (nextTab: LeaderboardTabKey) => void;
  /** 手指开始向某方向水平拖动时提前激活相邻 Tab，保证滑出即见真实页面 */
  onRevealTab?: (tab: LeaderboardTabKey) => void;
  disabled?: boolean;
}

function isIgnoredSwipeTarget(target: EventTarget | null, boundaryEl: HTMLElement | null): boolean {
  if (!(target instanceof Element)) return false;
  if (
    target.closest(
      '[role="dialog"], [aria-modal="true"], [data-no-tab-swipe="true"], input, textarea, select, [contenteditable="true"]',
    )
  ) {
    return true;
  }

  let node: Element | null = target;
  while (node && node !== boundaryEl) {
    if (node instanceof HTMLElement && node.scrollWidth > node.clientWidth + 4) {
      const style = window.getComputedStyle(node);
      const overflowX = style.overflowX;
      if (overflowX === 'auto' || overflowX === 'scroll') {
        return true;
      }
    }
    node = node.parentElement;
  }
  return false;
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

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * 苹果原生 TabView(.page) 120Hz 满帧水平分页手势引擎：
 * - touchmove 同步直写纯整数 px transform（零多余 rAF、零 calc(% + px)、零 React 重渲染）；
 * - 松手先完整跑完纯 GPU 滑行过渡，落定后再通过 startTransition 提交 React Tab 状态（滑行期 0 阻塞）；
 * - 动态按需启用 will-change 并隐藏不参与本次切换的第三槽，静止后彻底释放避免 WebKit 文字降采样发虚。
 */
export function useLeaderboardTabSwipe({
  viewportRef,
  trackRef,
  indicatorRef,
  paneRefs,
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
  const paneRefsRef = useRef(paneRefs);
  paneRefsRef.current = paneRefs;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const isDraggingRef = useRef(false);
  const initializedRef = useRef(false);
  const skipNextSyncAnimRef = useRef(false);
  const settleTimerRef = useRef<number | null>(null);
  const pendingCommitTabRef = useRef<LeaderboardTabKey | null>(null);

  const restoreAllPanesVisible = () => {
    for (const ref of paneRefsRef.current ?? []) {
      if (ref.current) ref.current.style.visibility = '';
    }
  };

  const isolatePairPanes = (indexA: number, indexB: number) => {
    const list = paneRefsRef.current ?? [];
    for (let i = 0; i < list.length; i += 1) {
      const el = list[i]?.current;
      if (!el) continue;
      el.style.visibility = i === indexA || i === indexB ? 'visible' : 'hidden';
    }
  };

  const releaseStaticWillChange = () => {
    if (trackRef.current) trackRef.current.style.willChange = 'auto';
    if (indicatorRef?.current) indicatorRef.current.style.willChange = 'auto';
  };

  const clearHeaderTabInlineStyles = () => {
    const parent = indicatorRef?.current?.parentElement;
    if (!parent) return;
    const tabs = parent.querySelectorAll<HTMLElement>('[role="tab"]');
    tabs.forEach((btn) => {
      btn.style.transition = '';
      btn.style.color = '';
      btn.style.fontWeight = '';
      const badge = btn.querySelector<HTMLElement>('[data-testid="leaderboard-highlights-unread-badge"]');
      if (badge) {
        badge.style.backgroundColor = '';
        badge.style.color = '';
        badge.style.boxShadow = '';
      }
    });
  };

  const syncHeaderTabLabels = (
    tabs: ReadonlyArray<HTMLElement>,
    progress: number,
    animate: boolean,
  ) => {
    for (let i = 0; i < tabs.length; i += 1) {
      const btn = tabs[i];
      const t = 1 - Math.min(1, Math.abs(progress - i));
      const r = Math.round(255 + (198 - 255) * t);
      const g = Math.round(255 + (1 - 255) * t);
      const b = Math.round(255 + (0 - 255) * t);
      const a = Number((0.9 + 0.1 * t).toFixed(2));
      btn.style.transition = animate ? `color 200ms ${IOS_EASE_CSS}` : 'none';
      btn.style.color = `rgba(${r}, ${g}, ${b}, ${a})`;
      btn.style.fontWeight = t >= 0.5 ? '600' : '500';
      const badge = btn.querySelector<HTMLElement>('[data-testid="leaderboard-highlights-unread-badge"]');
      if (badge) {
        const isActive = t >= 0.5;
        badge.style.backgroundColor = isActive ? '#C60100' : '#FFFFFF';
        badge.style.color = isActive ? '#FFFFFF' : '#C60100';
      }
    }
  };

  // Sync track & header indicator whenever activeTab changes via click or programmatic switch
  useLayoutEffect(() => {
    const track = trackRef.current;
    const ind = indicatorRef?.current;
    const idx = getLeaderboardTabIndex(activeTab);
    const shouldAnimate =
      initializedRef.current && !skipNextSyncAnimRef.current && !prefersReducedMotion();
    initializedRef.current = true;
    skipNextSyncAnimRef.current = false;

    if (isDraggingRef.current) return;
    // React 已提交最新 activeTab 的 className，无缝交还文字颜色控制权
    clearHeaderTabInlineStyles();

    const transition = shouldAnimate ? `transform ${CLICK_TRANSITION_MS}ms ${IOS_EASE_CSS}` : 'none';
    if (track) {
      track.style.willChange = shouldAnimate ? 'transform' : 'auto';
      track.style.transition = transition;
      track.style.transform = `translate3d(${-idx * 100}%, 0, 0)`;
    }
    if (ind) {
      ind.style.willChange = shouldAnimate ? 'transform' : 'auto';
      ind.style.transition = transition;
      ind.style.transform = `translate3d(${idx * 100}%, 0, 0)`;
    }

    if (shouldAnimate) {
      const t = window.setTimeout(() => {
        if (!isDraggingRef.current) {
          releaseStaticWillChange();
        }
      }, CLICK_TRANSITION_MS + 24);
      return () => window.clearTimeout(t);
    }
  }, [activeTab, trackRef, indicatorRef]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    let tracking = false;
    let axis: SwipeAxis = null;
    let startX = 0;
    let startY = 0;
    let lastDx = 0;
    let startTime = 0;
    let viewportWidth = 390;
    let indicatorWidth = 0;
    let headerTabs: HTMLElement[] = [];
    let samples: SwipeTouchSample[] = [];
    let revealedDirection: 'prev' | 'next' | null = null;

    const clearSettleTimer = () => {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
    };

    const flushPendingTabCommit = () => {
      clearSettleTimer();
      const pending = pendingCommitTabRef.current;
      if (pending) {
        pendingCommitTabRef.current = null;
        activeTabRef.current = pending;
        skipNextSyncAnimRef.current = true;
        startTransition(() => {
          onSwitchTabRef.current?.(pending);
        });
      }
    };

    const applyDragPx = (baseIndex: number, offsetPx: number) => {
      const track = trackRef.current;
      const trackPx = Math.round(-baseIndex * viewportWidth + offsetPx);
      if (track) {
        track.style.willChange = 'transform';
        track.style.transition = 'none';
        track.style.transform = `translate3d(${trackPx}px, 0, 0)`;
      }
      const ind = indicatorRef?.current;
      if (ind) {
        const progress = computeTabIndicatorProgress(baseIndex, offsetPx, viewportWidth);
        ind.style.willChange = 'transform';
        ind.style.transition = 'none';
        ind.style.transform =
          indicatorWidth > 0
            ? `translate3d(${Math.round(progress * indicatorWidth)}px, 0, 0)`
            : `translate3d(${progress * 100}%, 0, 0)`;
        if (headerTabs.length > 0) {
          syncHeaderTabLabels(headerTabs, progress, false);
        }
      }
    };

    const animateToIndex = (targetIndex: number, durMs: number, commitTab: LeaderboardTabKey | null) => {
      const track = trackRef.current;
      const ind = indicatorRef?.current;
      const reduced = prefersReducedMotion();
      const transition = reduced ? 'none' : `transform ${durMs}ms ${IOS_EASE_CSS}`;
      const targetTrackPx = Math.round(-targetIndex * viewportWidth);

      if (track) {
        track.style.willChange = reduced ? 'auto' : 'transform';
        track.style.transition = transition;
        track.style.transform = `translate3d(${targetTrackPx}px, 0, 0)`;
      }
      if (ind) {
        ind.style.willChange = reduced ? 'auto' : 'transform';
        ind.style.transition = transition;
        ind.style.transform =
          indicatorWidth > 0
            ? `translate3d(${Math.round(targetIndex * indicatorWidth)}px, 0, 0)`
            : `translate3d(${targetIndex * 100}%, 0, 0)`;
      }
      if (headerTabs.length > 0) {
        syncHeaderTabLabels(headerTabs, targetIndex, !reduced);
      }

      clearSettleTimer();
      pendingCommitTabRef.current = commitTab;

      const finalize = () => {
        settleTimerRef.current = null;
        restoreAllPanesVisible();
        // 落定后切回标准 % 定位并释放 will-change，响应式窗口缩放准确且文字零模糊
        if (trackRef.current) {
          trackRef.current.style.transition = 'none';
          trackRef.current.style.transform = `translate3d(${-targetIndex * 100}%, 0, 0)`;
          trackRef.current.style.willChange = 'auto';
        }
        if (indicatorRef?.current) {
          indicatorRef.current.style.transition = 'none';
          indicatorRef.current.style.transform = `translate3d(${targetIndex * 100}%, 0, 0)`;
          indicatorRef.current.style.willChange = 'auto';
        }
        if (pendingCommitTabRef.current) {
          flushPendingTabCommit();
        } else {
          // 未切页（弹回原位）：立即清除行内样式交还 React className
          clearHeaderTabInlineStyles();
        }
      };

      if (reduced) {
        finalize();
      } else {
        settleTimerRef.current = window.setTimeout(finalize, durMs + 16);
      }
    };

    const abortGesture = () => {
      const wasDragging = isDraggingRef.current;
      tracking = false;
      axis = null;
      lastDx = 0;
      samples = [];
      revealedDirection = null;
      isDraggingRef.current = false;
      if (wasDragging) {
        animateToIndex(getLeaderboardTabIndex(activeTabRef.current), 220, null);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (disabledRef.current || !onSwitchTabRef.current) return;
      if (e.touches.length !== 1) {
        abortGesture();
        return;
      }
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) {
        return;
      }
      const touch = e.touches[0];
      if (isEdgeGuardTouch(touch.clientX, window.innerWidth)) {
        return;
      }
      if (isIgnoredSwipeTarget(e.target, viewport)) {
        return;
      }

      // 若上一轮滑行尚未提交，立即无缝结算后再开始新一轮拖动
      flushPendingTabCommit();
      restoreAllPanesVisible();

      tracking = true;
      axis = null;
      startX = touch.clientX;
      startY = touch.clientY;
      lastDx = 0;
      startTime = performance.now();
      viewportWidth = Math.round(viewport.getBoundingClientRect().width) || window.innerWidth || 390;
      indicatorWidth = indicatorRef?.current?.getBoundingClientRect().width ?? 0;
      headerTabs = indicatorRef?.current?.parentElement
        ? Array.from(indicatorRef.current.parentElement.querySelectorAll<HTMLElement>('[role="tab"]'))
        : [];
      samples = [{ x: touch.clientX, t: startTime }];
      revealedDirection = null;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking) return;
      if (disabledRef.current || e.touches.length !== 1) {
        abortGesture();
        return;
      }
      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (axis === null) {
        axis = resolveSwipeAxis(dx, dy);
        if (axis === 'vertical') {
          tracking = false;
          return;
        }
        if (axis === 'horizontal') {
          isDraggingRef.current = true;
        } else {
          return;
        }
      }

      if (axis === 'horizontal') {
        lastDx = dx;
        if (e.cancelable) {
          e.preventDefault();
        }
        const now = performance.now();
        samples.push({ x: touch.clientX, t: now });
        while (samples.length > 2 && now - samples[0].t > TAB_SWIPE_VELOCITY_WINDOW_MS + 30) {
          samples.shift();
        }

        const cur = activeTabRef.current;
        const curIdx = getLeaderboardTabIndex(cur);
        const prevTab = getAdjacentLeaderboardTab(cur, 'prev');
        const nextTab = getAdjacentLeaderboardTab(cur, 'next');

        const dir: 'prev' | 'next' | null = dx > 0 ? 'prev' : dx < 0 ? 'next' : null;
        if (dir && dir !== revealedDirection) {
          revealedDirection = dir;
          const neighbor = dir === 'prev' ? prevTab : nextTab;
          if (neighbor) {
            onRevealTabRef.current?.(neighbor);
            isolatePairPanes(curIdx, getLeaderboardTabIndex(neighbor));
          } else {
            isolatePairPanes(curIdx, curIdx);
          }
        }

        const offset = computeSwipeDragOffset(dx, prevTab !== null, nextTab !== null, viewportWidth);
        applyDragPx(curIdx, offset);
      }
    };

    const finishGesture = (cancelled: boolean) => {
      if (!tracking) return;
      const wasHorizontal = axis === 'horizontal';
      const dx = lastDx;
      const durationMs = Math.max(1, performance.now() - startTime);
      const velocityX = computeSwipeReleaseVelocity(samples);

      tracking = false;
      axis = null;
      lastDx = 0;
      samples = [];
      revealedDirection = null;
      isDraggingRef.current = false;

      if (!wasHorizontal) return;

      const curTab = activeTabRef.current;
      const curIndex = getLeaderboardTabIndex(curTab);

      if (cancelled || disabledRef.current) {
        animateToIndex(curIndex, 220, null);
        return;
      }

      const targetTab = resolveSwipeTargetTab(curTab, dx, durationMs, {
        viewportWidth,
        velocityX,
      });

      if (!targetTab) {
        animateToIndex(curIndex, 230, null);
        return;
      }

      triggerLightHaptic();
      const targetIndex = getLeaderboardTabIndex(targetTab);
      const progress = Math.min(1, Math.abs(dx) / Math.max(1, viewportWidth));
      const durMs = Math.round(Math.max(120, Math.min(280, (1 - progress) * 280)));
      // 先完成纯 GPU 滑行（0 React 重渲染撞车），落定后静默 startTransition 提交新 Tab
      animateToIndex(targetIndex, durMs, targetTab);
    };

    const onTouchEnd = () => finishGesture(false);
    const onTouchCancel = () => finishGesture(true);

    viewport.addEventListener('touchstart', onTouchStart, { passive: true });
    viewport.addEventListener('touchmove', onTouchMove, { passive: false });
    viewport.addEventListener('touchend', onTouchEnd, { passive: true });
    viewport.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      clearSettleTimer();
      restoreAllPanesVisible();
      releaseStaticWillChange();
      clearHeaderTabInlineStyles();
      viewport.removeEventListener('touchstart', onTouchStart);
      viewport.removeEventListener('touchmove', onTouchMove);
      viewport.removeEventListener('touchend', onTouchEnd);
      viewport.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [viewportRef, trackRef, indicatorRef]);
}
