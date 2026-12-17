import { useEffect, useLayoutEffect, useRef } from 'react';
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

const IOS_PAGER_TRANSITION = 'transform 300ms cubic-bezier(0.32, 0.72, 0, 1)';

interface UseLeaderboardTabSwipeOptions {
  viewportRef: React.RefObject<HTMLElement | null>;
  trackRef: React.RefObject<HTMLElement | null>;
  indicatorRef?: React.RefObject<HTMLElement | null>;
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

  // Respect nested horizontally scrollable containers (e.g., carousels, horizontal strips)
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
 * 苹果原生 TabView(.page) 水平分页手势引擎：
 * - 全程通过 rAF 直接写 GPU `transform` 到分页轨道与顶部白色胶囊（拖动期间零 React 重渲染）；
 * - 支持 1:1 跟手滑出相邻页、边界橡皮筋阻尼、90ms 瞬时离手速度轻拂判定与点击顶部 Tab 平滑过渡。
 */
export function useLeaderboardTabSwipe({
  viewportRef,
  trackRef,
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

  const isDraggingRef = useRef(false);
  const initializedRef = useRef(false);

  // Sync track & header indicator whenever activeTab changes (click or programmatic switch)
  useLayoutEffect(() => {
    const track = trackRef.current;
    const idx = getLeaderboardTabIndex(activeTab);
    const shouldAnimate = initializedRef.current && !prefersReducedMotion();
    initializedRef.current = true;

    if (track && !isDraggingRef.current) {
      track.style.transition = shouldAnimate ? IOS_PAGER_TRANSITION : 'none';
      track.style.transform = `translate3d(${-idx * 100}%, 0, 0)`;
    }
    const ind = indicatorRef?.current;
    if (ind && !isDraggingRef.current) {
      ind.style.transition = shouldAnimate ? IOS_PAGER_TRANSITION : 'none';
      ind.style.transform = `translate3d(${idx * 100}%, 0, 0)`;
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
    let lastOffset = 0;
    let startTime = 0;
    let viewportWidth = 390;
    let samples: SwipeTouchSample[] = [];
    let rafId = 0;
    let revealedDirection: 'prev' | 'next' | null = null;

    const applyVisualTransform = (
      baseIndex: number,
      offsetPx: number,
      animate: boolean,
    ) => {
      const track = trackRef.current;
      const transition = animate && !prefersReducedMotion() ? IOS_PAGER_TRANSITION : 'none';
      if (track) {
        track.style.transition = transition;
        track.style.transform =
          offsetPx === 0
            ? `translate3d(${-baseIndex * 100}%, 0, 0)`
            : `translate3d(calc(${-baseIndex * 100}% + ${offsetPx}px), 0, 0)`;
      }
      const ind = indicatorRef?.current;
      if (ind) {
        const progress = computeTabIndicatorProgress(baseIndex, offsetPx, viewportWidth);
        ind.style.transition = transition;
        ind.style.transform = `translate3d(${progress * 100}%, 0, 0)`;
      }
    };

    const cancelPendingRaf = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const abortGesture = () => {
      cancelPendingRaf();
      const wasDragging = isDraggingRef.current;
      tracking = false;
      axis = null;
      lastDx = 0;
      lastOffset = 0;
      samples = [];
      revealedDirection = null;
      isDraggingRef.current = false;
      if (wasDragging) {
        applyVisualTransform(getLeaderboardTabIndex(activeTabRef.current), 0, true);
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

      cancelPendingRaf();
      tracking = true;
      axis = null;
      startX = touch.clientX;
      startY = touch.clientY;
      lastDx = 0;
      lastOffset = 0;
      startTime = performance.now();
      viewportWidth = viewport.getBoundingClientRect().width || window.innerWidth || 390;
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
        const prevTab = getAdjacentLeaderboardTab(cur, 'prev');
        const nextTab = getAdjacentLeaderboardTab(cur, 'next');

        // 拖动方向一旦明确，立刻预挂载相邻页，确保滑出即见内容
        const dir: 'prev' | 'next' | null = dx > 0 ? 'prev' : dx < 0 ? 'next' : null;
        if (dir && dir !== revealedDirection) {
          revealedDirection = dir;
          const revealTarget = dir === 'prev' ? prevTab : nextTab;
          if (revealTarget) {
            onRevealTabRef.current?.(revealTarget);
          }
        }

        lastOffset = computeSwipeDragOffset(dx, prevTab !== null, nextTab !== null, viewportWidth);
        if (!rafId) {
          rafId = window.requestAnimationFrame(() => {
            rafId = 0;
            if (!isDraggingRef.current) return;
            applyVisualTransform(getLeaderboardTabIndex(activeTabRef.current), lastOffset, false);
          });
        }
      }
    };

    const finishGesture = (cancelled: boolean) => {
      if (!tracking) return;
      cancelPendingRaf();
      const wasHorizontal = axis === 'horizontal';
      const dx = lastDx;
      const durationMs = Math.max(1, performance.now() - startTime);
      const velocityX = computeSwipeReleaseVelocity(samples);

      tracking = false;
      axis = null;
      lastDx = 0;
      lastOffset = 0;
      samples = [];
      revealedDirection = null;
      isDraggingRef.current = false;

      if (!wasHorizontal) return;

      const curTab = activeTabRef.current;
      const curIndex = getLeaderboardTabIndex(curTab);

      if (cancelled || disabledRef.current) {
        applyVisualTransform(curIndex, 0, true);
        return;
      }

      const targetTab = resolveSwipeTargetTab(curTab, dx, durationMs, {
        viewportWidth,
        velocityX,
      });

      if (!targetTab) {
        applyVisualTransform(curIndex, 0, true);
        return;
      }

      triggerLightHaptic();
      const targetIndex = getLeaderboardTabIndex(targetTab);
      applyVisualTransform(targetIndex, 0, true);
      onSwitchTabRef.current?.(targetTab);
    };

    const onTouchEnd = () => finishGesture(false);
    const onTouchCancel = () => finishGesture(true);

    viewport.addEventListener('touchstart', onTouchStart, { passive: true });
    viewport.addEventListener('touchmove', onTouchMove, { passive: false });
    viewport.addEventListener('touchend', onTouchEnd, { passive: true });
    viewport.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      cancelPendingRaf();
      viewport.removeEventListener('touchstart', onTouchStart);
      viewport.removeEventListener('touchmove', onTouchMove);
      viewport.removeEventListener('touchend', onTouchEnd);
      viewport.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [viewportRef, trackRef, indicatorRef]);
}
