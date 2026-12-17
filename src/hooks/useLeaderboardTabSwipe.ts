import { useEffect, useRef, useState } from 'react';
import {
  computeSwipeDragOffset,
  getAdjacentLeaderboardTab,
  isEdgeGuardTouch,
  resolveSwipeAxis,
  resolveSwipeTargetTab,
  type SwipeAxis,
} from '../lib/leaderboardTabSwipe';
import type { LeaderboardTabKey } from '../shared/types';

interface UseLeaderboardTabSwipeOptions {
  containerRef: React.RefObject<HTMLElement | null>;
  activeTab: LeaderboardTabKey;
  onSwitchTab?: (nextTab: LeaderboardTabKey) => void;
  disabled?: boolean;
}

export interface LeaderboardTabSwipeState {
  dragOffsetX: number;
  isDragging: boolean;
  /** 刚刚完成滑动切入的方向，用于轻快入场过渡 */
  enterFrom: 'left' | 'right' | null;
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

export function useLeaderboardTabSwipe({
  containerRef,
  activeTab,
  onSwitchTab,
  disabled = false,
}: UseLeaderboardTabSwipeOptions): LeaderboardTabSwipeState {
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [enterFrom, setEnterFrom] = useState<'left' | 'right' | null>(null);

  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const onSwitchTabRef = useRef(onSwitchTab);
  onSwitchTabRef.current = onSwitchTab;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const enterTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (enterTimerRef.current !== null) {
        window.clearTimeout(enterTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (disabled) {
      setIsDragging(false);
      setDragOffsetX(0);
    }
  }, [disabled]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let tracking = false;
    let axis: SwipeAxis = null;
    let startX = 0;
    let startY = 0;
    let lastDx = 0;
    let startTime = 0;

    const resetGesture = () => {
      tracking = false;
      axis = null;
      lastDx = 0;
      setIsDragging(false);
      setDragOffsetX(0);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (disabledRef.current || !onSwitchTabRef.current) return;
      if (e.touches.length !== 1) {
        resetGesture();
        return;
      }
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) {
        return;
      }
      const touch = e.touches[0];
      if (isEdgeGuardTouch(touch.clientX, window.innerWidth)) {
        return;
      }
      if (isIgnoredSwipeTarget(e.target, el)) {
        return;
      }
      tracking = true;
      axis = null;
      startX = touch.clientX;
      startY = touch.clientY;
      lastDx = 0;
      startTime = Date.now();
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking) return;
      if (disabledRef.current || e.touches.length !== 1) {
        resetGesture();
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
          setIsDragging(true);
        } else {
          return;
        }
      }

      if (axis === 'horizontal') {
        lastDx = dx;
        if (e.cancelable) {
          e.preventDefault();
        }
        const cur = activeTabRef.current;
        const canPrev = getAdjacentLeaderboardTab(cur, 'prev') !== null;
        const canNext = getAdjacentLeaderboardTab(cur, 'next') !== null;
        setDragOffsetX(computeSwipeDragOffset(dx, canPrev, canNext));
      }
    };

    const finishGesture = (cancelled: boolean) => {
      if (!tracking) return;
      const wasHorizontal = axis === 'horizontal';
      const dx = lastDx;
      const durationMs = Date.now() - startTime;
      resetGesture();

      if (cancelled || !wasHorizontal || disabledRef.current) return;
      const targetTab = resolveSwipeTargetTab(activeTabRef.current, dx, durationMs);
      if (!targetTab) return;

      triggerLightHaptic();
      const direction = dx < 0 ? 'right' : 'left';
      setEnterFrom(direction);
      if (enterTimerRef.current !== null) {
        window.clearTimeout(enterTimerRef.current);
      }
      enterTimerRef.current = window.setTimeout(() => {
        setEnterFrom(null);
      }, 240);

      onSwitchTabRef.current?.(targetTab);
    };

    const onTouchEnd = () => finishGesture(false);
    const onTouchCancel = () => finishGesture(true);

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [containerRef]);

  return {
    dragOffsetX,
    isDragging,
    enterFrom,
  };
}
