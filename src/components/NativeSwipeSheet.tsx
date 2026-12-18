import React, { startTransition, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  applyFallbackParallax,
  bindTopStackScroller,
  getScrollerMaxLeft,
  getStackViewportWidth,
  hasHigherDialogAboveEl,
  POP_CLOSE_THRESHOLD_PX,
  prefersReducedMotion,
  supportsScrollDrivenStack,
  type FallbackParallaxTargets,
} from '../lib/playerStackDom';
import {
  isWithinNativeStackPopCooldown,
  markNativeStackPop,
  useOverlayBackGuard,
} from '../lib/useOverlayBackGuard';

const PROGRAMMATIC_CLOSE_SAFETY_MS = 650;

interface NativeSwipeSheetProps {
  open: boolean;
  zIndexClass: string;
  ariaLabel: string;
  dataTestId?: string;
  pageBgClass?: string;
  pageBorderClass?: string;
  onClose: () => void;
  onTouchStart?: React.TouchEventHandler<HTMLDivElement>;
  onTouchEnd?: React.TouchEventHandler<HTMLDivElement>;
  onWheel?: React.WheelEventHandler<HTMLDivElement>;
  children: (ctx: { triggerClose: () => void }) => React.ReactNode;
  portals?: React.ReactNode;
}

/**
 * 通用单层原生横向 scroll-snap 进退场浮层（用于集锦图文贴、视频贴等全屏详情页）：
 * - 120Hz 原生横向跟手滑动返回 + 底层首页 -26% 视差与暗幕；
 * - 左上角返回 / ESC / 浏览器返回统一平滑滑出后关闭，并带高层 dialog 守卫与防双弹冷却锁；
 * - 若其上再压入 PlayerDetailStack（如点 `@球友`），本页自动响应 `--stack-top` 视差联动。
 */
export const NativeSwipeSheet: React.FC<NativeSwipeSheetProps> = ({
  open,
  zIndexClass,
  ariaLabel,
  dataTestId,
  pageBgClass = 'bg-white',
  pageBorderClass = 'border-l border-black/[0.045]',
  onClose,
  onTouchStart,
  onTouchEnd,
  onWheel,
  children,
  portals,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const useCssTimelineRef = useRef<boolean | null>(null);
  if (useCssTimelineRef.current === null) {
    useCssTimelineRef.current = supportsScrollDrivenStack();
  }

  const enteringRef = useRef(false);
  const programmaticCloseRef = useRef(false);
  const closedRef = useRef(false);
  const enterRafRef = useRef<number | null>(null);
  const safetyTimerRef = useRef<number | null>(null);

  const cancelEnterRaf = useCallback(() => {
    if (enterRafRef.current !== null) {
      window.cancelAnimationFrame(enterRafRef.current);
      enterRafRef.current = null;
    }
  }, []);

  const clearSafetyTimer = useCallback(() => {
    if (safetyTimerRef.current !== null) {
      window.clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
  }, []);

  const getHomeParallaxEls = useCallback((): HTMLElement[] => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return [];
    if (window.innerWidth > 500) return [];
    if (document.documentElement.getAttribute('data-player-stack') === 'open') return [];
    return Array.from(document.querySelectorAll<HTMLElement>('[data-home-parallax="true"]'));
  }, []);

  const clearFallbackHome = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.documentElement.getAttribute('data-player-stack') === 'open') return;
    for (const el of document.querySelectorAll<HTMLElement>('[data-home-parallax="true"]')) {
      el.style.transform = '';
    }
  }, []);

  const getFallbackTargets = useCallback(
    (): FallbackParallaxTargets => ({
      underEl: null,
      underScrim: null,
      rootScrim: scrimRef.current,
      homeEls: getHomeParallaxEls(),
    }),
    [getHomeParallaxEls],
  );

  const commitClose = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    enteringRef.current = false;
    programmaticCloseRef.current = false;
    cancelEnterRaf();
    clearSafetyTimer();
    clearFallbackHome();
    markNativeStackPop();
    startTransition(() => {
      onCloseRef.current();
    });
  }, [cancelEnterRaf, clearFallbackHome, clearSafetyTimer]);

  const canClose = useCallback(() => {
    if (closedRef.current || programmaticCloseRef.current) return false;
    if (isWithinNativeStackPopCooldown()) return false;
    return !hasHigherDialogAboveEl(rootRef.current);
  }, []);

  const triggerClose = useCallback(() => {
    if (closedRef.current || programmaticCloseRef.current) return;
    cancelEnterRaf();
    enteringRef.current = false;

    const scroller = scrollerRef.current;
    if (prefersReducedMotion() || !scroller || scroller.scrollLeft <= POP_CLOSE_THRESHOLD_PX) {
      if (scroller) scroller.scrollLeft = 0;
      commitClose();
      return;
    }

    programmaticCloseRef.current = true;
    scroller.scrollTo({ left: 0, behavior: 'smooth' });
    clearSafetyTimer();
    safetyTimerRef.current = window.setTimeout(() => {
      safetyTimerRef.current = null;
      if (!programmaticCloseRef.current || closedRef.current) return;
      if (scroller.isConnected) scroller.scrollLeft = 0;
      commitClose();
    }, PROGRAMMATIC_CLOSE_SAFETY_MS);
  }, [cancelEnterRaf, clearSafetyTimer, commitClose]);

  useOverlayBackGuard(open, triggerClose, canClose);

  // 打开进场 + html[data-swipe-sheet="open"] 生命周期
  useLayoutEffect(() => {
    if (!open) return;
    closedRef.current = false;
    programmaticCloseRef.current = false;

    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-swipe-sheet', 'open');
    }

    const scroller = scrollerRef.current;
    if (!scroller) return;

    scroller.scrollLeft = 0;
    void scroller.scrollWidth;
    const maxLeft = getScrollerMaxLeft(scroller, viewportRef.current);
    const useFallback = !useCssTimelineRef.current;

    if (prefersReducedMotion()) {
      enteringRef.current = false;
      scroller.scrollLeft = maxLeft;
      if (useFallback) applyFallbackParallax(getFallbackTargets(), maxLeft, maxLeft);
    } else {
      enteringRef.current = true;
      if (useFallback) applyFallbackParallax(getFallbackTargets(), 0, maxLeft);
      cancelEnterRaf();
      enterRafRef.current = window.requestAnimationFrame(() => {
        enterRafRef.current = null;
        if (!scroller.isConnected || !enteringRef.current) return;
        const target = getScrollerMaxLeft(scroller, viewportRef.current);
        scroller.scrollTo({ left: target, behavior: 'smooth' });
      });
    }

    return () => {
      cancelEnterRaf();
      clearSafetyTimer();
      clearFallbackHome();
      if (typeof document !== 'undefined') {
        document.documentElement.removeAttribute('data-swipe-sheet');
      }
    };
  }, [open, cancelEnterRaf, clearFallbackHome, clearSafetyTimer, getFallbackTargets]);

  // 绑定原生横向 scroller 被动事件
  useEffect(() => {
    if (!open) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;

    return bindTopStackScroller({
      scroller,
      getMaxLeft: () => getScrollerMaxLeft(scroller, viewportRef.current),
      isLastFrame: () => true,
      isEntering: () => enteringRef.current,
      requireFreshInteraction: false,
      markUserInteracted: () => {
        if (enteringRef.current) {
          enteringRef.current = false;
          cancelEnterRaf();
        }
      },
      isProgrammaticPop: () => programmaticCloseRef.current,
      useFallbackParallax: !useCssTimelineRef.current,
      getFallbackTargets,
      onReachOpen: () => {
        enteringRef.current = false;
      },
      onDismissStart: () => {},
      onDismissCancel: () => {},
      onCommitPop: commitClose,
    });
  }, [open, cancelEnterRaf, commitClose, getFallbackTargets]);

  // ESC 键关闭
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !canClose()) return;
      e.preventDefault();
      triggerClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, canClose, triggerClose]);

  // 视口宽度变化同步复位 scrollLeft
  useEffect(() => {
    if (!open || typeof ResizeObserver === 'undefined') return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    let lastWidth = getStackViewportWidth(viewport);
    const ro = new ResizeObserver(() => {
      const nextWidth = getStackViewportWidth(viewport);
      if (Math.abs(nextWidth - lastWidth) <= 0.5) return;
      lastWidth = nextWidth;
      const scroller = scrollerRef.current;
      if (!scroller || enteringRef.current || programmaticCloseRef.current) return;
      const maxLeft = getScrollerMaxLeft(scroller, viewport);
      scroller.scrollLeft = maxLeft;
      if (!useCssTimelineRef.current) {
        applyFallbackParallax(getFallbackTargets(), maxLeft, maxLeft);
      }
    });
    ro.observe(viewport);
    return () => ro.disconnect();
  }, [open, getFallbackTargets]);

  if (!open) return null;

  const node = (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      data-testid={dataTestId}
      data-native-stack-scroll="true"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onWheel={onWheel}
      className={`fixed inset-0 ${zIndexClass} flex justify-center overscroll-none`}
    >
      <div
        ref={scrimRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-black opacity-0 sheet-under-scrim"
      />

      <div ref={viewportRef} className="relative w-full max-w-[480px] h-full overflow-hidden">
        <div
          ref={scrollerRef}
          data-top="true"
          className="stack-scroller sheet-scroller swipe-sheet-under-target absolute inset-0"
        >
          {/* 透明占位：scrollLeft=0 时露出集锦列表 */}
          <div aria-hidden="true" className="w-full h-full pointer-events-none" />

          {/* 页面本体：scrollLeft=W 时铺满 */}
          <div
            style={{ contain: 'layout style' }}
            className={`relative w-full h-full ${pageBgClass} ${pageBorderClass} flex flex-col`}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 -left-6 w-6 bg-gradient-to-l from-black/[0.085] via-black/[0.025] to-transparent"
            />
            {children({ triggerClose })}
          </div>
        </div>
      </div>

      {portals}
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(node, document.body);
  }
  return node;
};
