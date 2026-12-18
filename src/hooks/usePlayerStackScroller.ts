import { startTransition, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import {
  applyFallbackParallax,
  bindTopStackScroller,
  clearFallbackElementStyles,
  getScrollerMaxLeft,
  getStackViewportWidth,
  hasHigherDialogAboveEl,
  POP_CLOSE_THRESHOLD_PX,
  prefersReducedMotion,
  supportsScrollDrivenStack,
  type FallbackParallaxTargets,
} from '../lib/playerStackDom';
import { isWithinNativeStackPopCooldown, markNativeStackPop } from '../lib/useOverlayBackGuard';

const PROGRAMMATIC_POP_SAFETY_MS = 650;

export interface UsePlayerStackScrollerOptions {
  frameKeys: ReadonlyArray<string>;
  stackRootRef: React.RefObject<HTMLDivElement | null>;
  viewportRef: React.RefObject<HTMLDivElement | null>;
  rootScrimRef: React.RefObject<HTMLDivElement | null>;
  homeParallaxRefs?: ReadonlyArray<React.RefObject<HTMLElement | null>>;
  enableHomeParallax?: boolean;
  onDismissStart?: () => void;
  onDismissCancel?: () => void;
  onPop: () => void;
}

export function usePlayerStackScroller({
  frameKeys,
  stackRootRef,
  viewportRef,
  rootScrimRef,
  homeParallaxRefs,
  enableHomeParallax = false,
  onDismissStart,
  onDismissCancel,
  onPop,
}: UsePlayerStackScrollerOptions) {
  const scrollerMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const frameScrimMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const enteredKeysRef = useRef<Set<string>>(new Set());

  const frameKeysRef = useRef(frameKeys);
  frameKeysRef.current = frameKeys;
  const onPopRef = useRef(onPop);
  onPopRef.current = onPop;
  const onDismissStartRef = useRef(onDismissStart);
  onDismissStartRef.current = onDismissStart;
  const onDismissCancelRef = useRef(onDismissCancel);
  onDismissCancelRef.current = onDismissCancel;
  const enableHomeParallaxRef = useRef(enableHomeParallax);
  enableHomeParallaxRef.current = enableHomeParallax;
  const homeParallaxRefsRef = useRef(homeParallaxRefs);
  homeParallaxRefsRef.current = homeParallaxRefs;

  const useCssScrollTimelineRef = useRef<boolean | null>(null);
  if (useCssScrollTimelineRef.current === null) {
    useCssScrollTimelineRef.current = supportsScrollDrivenStack();
  }

  const enteringKeyRef = useRef<string | null>(null);
  const enterRafRef = useRef<number | null>(null);
  const programmaticPopKeyRef = useRef<string | null>(null);
  const poppedKeyRef = useRef<string | null>(null);
  const popSafetyTimerRef = useRef<number | null>(null);

  const getActiveHomeEls = useCallback((): HTMLElement[] => {
    if (
      !enableHomeParallaxRef.current ||
      (typeof window !== 'undefined' && window.innerWidth > 500)
    ) {
      return [];
    }
    const els: HTMLElement[] = [];
    for (const ref of homeParallaxRefsRef.current ?? []) {
      if (ref.current) els.push(ref.current);
    }
    return els;
  }, []);

  const getFallbackTargets = useCallback((): FallbackParallaxTargets => {
    const keys = frameKeysRef.current;
    const underKey = keys.length >= 2 ? keys[keys.length - 2] : null;
    return {
      underEl: underKey ? scrollerMapRef.current.get(underKey) ?? null : null,
      underScrim: underKey ? frameScrimMapRef.current.get(underKey) ?? null : null,
      rootScrim: rootScrimRef.current,
      homeEls: underKey ? [] : getActiveHomeEls(),
    };
  }, [getActiveHomeEls, rootScrimRef]);

  const clearHomeEffects = useCallback(() => {
    for (const ref of homeParallaxRefsRef.current ?? []) {
      const el = ref.current;
      if (!el) continue;
      el.classList.remove('stack-home-parallax');
      el.style.transform = '';
    }
  }, []);

  const cancelEnterRaf = useCallback(() => {
    if (enterRafRef.current !== null) {
      window.cancelAnimationFrame(enterRafRef.current);
      enterRafRef.current = null;
    }
  }, []);

  const clearPopSafetyTimer = useCallback(() => {
    if (popSafetyTimerRef.current !== null) {
      window.clearTimeout(popSafetyTimerRef.current);
      popSafetyTimerRef.current = null;
    }
  }, []);

  const commitPop = useCallback(
    (key: string) => {
      if (poppedKeyRef.current === key) return;
      const keys = frameKeysRef.current;
      if (keys.length === 0 || keys[keys.length - 1] !== key) return;

      poppedKeyRef.current = key;
      programmaticPopKeyRef.current = null;
      if (enteringKeyRef.current === key) enteringKeyRef.current = null;
      clearPopSafetyTimer();
      cancelEnterRaf();
      markNativeStackPop();

      if (keys.length === 1) {
        onDismissStartRef.current?.();
      }
      startTransition(() => {
        onPopRef.current();
      });
    },
    [cancelEnterRaf, clearPopSafetyTimer],
  );

  const hasHigherDialogAbove = useCallback(
    () => hasHigherDialogAboveEl(stackRootRef.current),
    [stackRootRef],
  );

  const canBackGuardClose = useCallback(() => {
    if (isWithinNativeStackPopCooldown()) return false;
    const keys = frameKeysRef.current;
    const topKey = keys[keys.length - 1] ?? null;
    if (!topKey) return false;
    if (programmaticPopKeyRef.current === topKey || poppedKeyRef.current === topKey) return false;
    return !hasHigherDialogAbove();
  }, [hasHigherDialogAbove]);

  const triggerPop = useCallback(() => {
    const keys = frameKeysRef.current;
    if (keys.length === 0) return;
    const topKey = keys[keys.length - 1];
    if (programmaticPopKeyRef.current === topKey || poppedKeyRef.current === topKey) return;

    cancelEnterRaf();
    if (enteringKeyRef.current === topKey) enteringKeyRef.current = null;

    if (keys.length === 1) {
      onDismissStartRef.current?.();
    }

    const scroller = scrollerMapRef.current.get(topKey) ?? null;
    if (prefersReducedMotion() || !scroller || scroller.scrollLeft <= POP_CLOSE_THRESHOLD_PX) {
      if (scroller) scroller.scrollLeft = 0;
      commitPop(topKey);
      return;
    }

    programmaticPopKeyRef.current = topKey;
    scroller.scrollTo({ left: 0, behavior: 'smooth' });

    clearPopSafetyTimer();
    popSafetyTimerRef.current = window.setTimeout(() => {
      popSafetyTimerRef.current = null;
      if (programmaticPopKeyRef.current !== topKey) return;
      if (scroller.isConnected) scroller.scrollLeft = 0;
      commitPop(topKey);
    }, PROGRAMMATIC_POP_SAFETY_MS);
  }, [cancelEnterRaf, clearPopSafetyTimer, commitPop]);

  // 管理 html[data-player-stack="open"] 与首页 .stack-home-parallax 类名
  useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    const isOpen = frameKeys.length > 0;
    if (isOpen) {
      document.documentElement.setAttribute('data-player-stack', 'open');
    } else {
      document.documentElement.removeAttribute('data-player-stack');
      enteredKeysRef.current.clear();
      enteringKeyRef.current = null;
      programmaticPopKeyRef.current = null;
      poppedKeyRef.current = null;
      clearHomeEffects();
      return;
    }

    const shouldHomeParallax =
      frameKeys.length === 1 &&
      enableHomeParallax &&
      (typeof window === 'undefined' || window.innerWidth <= 500);

    for (const ref of homeParallaxRefsRef.current ?? []) {
      const el = ref.current;
      if (!el) continue;
      if (shouldHomeParallax) {
        el.classList.add('stack-home-parallax');
      } else {
        el.classList.remove('stack-home-parallax');
        el.style.transform = '';
      }
    }
  }, [frameKeys.length, enableHomeParallax, clearHomeEffects]);

  // 卸载清理
  useEffect(() => {
    return () => {
      cancelEnterRaf();
      clearPopSafetyTimer();
      clearHomeEffects();
      if (typeof document !== 'undefined') {
        document.documentElement.removeAttribute('data-player-stack');
      }
    };
  }, [cancelEnterRaf, clearHomeEffects, clearPopSafetyTimer]);

  // 帧栈变化：新帧进场 / 旧帧回顶清理 / 降级态同步
  const signature = frameKeys.join('|');
  useLayoutEffect(() => {
    const keys = frameKeysRef.current;
    if (keys.length === 0) return;

    const topKey = keys[keys.length - 1];
    const underKey = keys.length >= 2 ? keys[keys.length - 2] : null;
    const topScroller = scrollerMapRef.current.get(topKey) ?? null;
    if (!topScroller) return;

    // 清理已退栈帧记录
    const liveSet = new Set(keys);
    for (const k of Array.from(enteredKeysRef.current)) {
      if (!liveSet.has(k)) enteredKeysRef.current.delete(k);
    }
    if (poppedKeyRef.current && !liveSet.has(poppedKeyRef.current)) {
      poppedKeyRef.current = null;
    }
    if (programmaticPopKeyRef.current && !liveSet.has(programmaticPopKeyRef.current)) {
      programmaticPopKeyRef.current = null;
      clearPopSafetyTimer();
    }

    // 清理非 under 帧上可能残留的 JS 降级样式，保证 top 帧自身无 transform，暗幕归零
    const cleanEls: Array<HTMLElement | null | undefined> = [];
    const cleanScrims: Array<HTMLElement | null | undefined> = [];
    for (const k of keys) {
      if (k !== underKey) {
        cleanEls.push(scrollerMapRef.current.get(k));
        cleanScrims.push(frameScrimMapRef.current.get(k));
      }
    }
    if (underKey && rootScrimRef.current) {
      rootScrimRef.current.style.opacity = '';
    }
    clearFallbackElementStyles(cleanEls, cleanScrims);

    // 底层帧保持停在 W
    if (underKey) {
      const underScroller = scrollerMapRef.current.get(underKey);
      if (underScroller) {
        const underMax = getScrollerMaxLeft(underScroller, viewportRef.current);
        if (Math.abs(underScroller.scrollLeft - underMax) > 1) {
          underScroller.scrollLeft = underMax;
        }
      }
    }

    const useFallback = !useCssScrollTimelineRef.current;
    const maxLeft = getScrollerMaxLeft(topScroller, viewportRef.current);

    // 若 topKey 已进场过（从更深帧返回回来），直接稳定停在 W
    if (enteredKeysRef.current.has(topKey)) {
      if (Math.abs(topScroller.scrollLeft - maxLeft) > 1) {
        topScroller.scrollLeft = maxLeft;
      }
      if (useFallback) {
        applyFallbackParallax(getFallbackTargets(), maxLeft, maxLeft);
      }
      return;
    }

    // 首次挂载的新 top 帧：先落到 0（透明 spacer，不闪），下一帧平滑滑到 W
    cancelEnterRaf();
    enteredKeysRef.current.add(topKey);
    topScroller.scrollLeft = 0;
    // 强制读取 scrollWidth 确保首次布局就绪，scrollTo(W) 拿到精确可滚范围
    void topScroller.scrollWidth;

    if (prefersReducedMotion()) {
      enteringKeyRef.current = null;
      topScroller.scrollLeft = maxLeft;
      if (useFallback) {
        applyFallbackParallax(getFallbackTargets(), maxLeft, maxLeft);
      }
      return;
    }

    enteringKeyRef.current = topKey;
    if (useFallback) {
      applyFallbackParallax(getFallbackTargets(), 0, maxLeft);
    }

    enterRafRef.current = window.requestAnimationFrame(() => {
      enterRafRef.current = null;
      if (!topScroller.isConnected || enteringKeyRef.current !== topKey) return;
      const targetLeft = getScrollerMaxLeft(topScroller, viewportRef.current);
      topScroller.scrollTo({ left: targetLeft, behavior: 'smooth' });
    });
  }, [signature, cancelEnterRaf, clearPopSafetyTimer, getFallbackTargets, rootScrimRef, viewportRef]);

  // 绑定当前 top scroller 的滚动结算与降级视差监听
  const topKey = frameKeys.length > 0 ? frameKeys[frameKeys.length - 1] : null;
  useEffect(() => {
    if (!topKey) return;
    const scroller = scrollerMapRef.current.get(topKey);
    if (!scroller) return;

    return bindTopStackScroller({
      scroller,
      getMaxLeft: () => getScrollerMaxLeft(scroller, viewportRef.current),
      isLastFrame: () => frameKeysRef.current.length === 1,
      isEntering: () => enteringKeyRef.current === topKey,
      requireFreshInteraction: true,
      markUserInteracted: () => {
        if (enteringKeyRef.current === topKey) {
          enteringKeyRef.current = null;
          cancelEnterRaf();
        }
      },
      isProgrammaticPop: () => programmaticPopKeyRef.current === topKey,
      useFallbackParallax: !useCssScrollTimelineRef.current,
      getFallbackTargets,
      onReachOpen: () => {
        if (enteringKeyRef.current === topKey) {
          enteringKeyRef.current = null;
        }
      },
      onDismissStart: () => {
        onDismissStartRef.current?.();
      },
      onDismissCancel: () => {
        onDismissCancelRef.current?.();
      },
      onCommitPop: () => {
        commitPop(topKey);
      },
    });
  }, [topKey, cancelEnterRaf, commitPop, getFallbackTargets, viewportRef]);

  // ESC 键触发程序化返回
  useEffect(() => {
    if (frameKeys.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!canBackGuardClose()) return;
      e.preventDefault();
      triggerPop();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [frameKeys.length, canBackGuardClose, triggerPop]);

  // ResizeObserver：视口宽度变化时，同步对齐各帧 scroller.scrollLeft = W
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || frameKeys.length === 0 || typeof ResizeObserver === 'undefined') return;

    let lastWidth = getStackViewportWidth(viewport);
    const ro = new ResizeObserver(() => {
      const nextWidth = getStackViewportWidth(viewport);
      if (Math.abs(nextWidth - lastWidth) <= 0.5) return;
      lastWidth = nextWidth;

      const keys = frameKeysRef.current;
      for (const k of keys) {
        if (k === enteringKeyRef.current || k === programmaticPopKeyRef.current) continue;
        const scroller = scrollerMapRef.current.get(k);
        if (!scroller) continue;
        const maxLeft = getScrollerMaxLeft(scroller, viewport);
        scroller.scrollLeft = maxLeft;
      }

      if (!useCssScrollTimelineRef.current && keys.length > 0) {
        const curTop = scrollerMapRef.current.get(keys[keys.length - 1]);
        if (curTop) {
          const maxLeft = getScrollerMaxLeft(curTop, viewport);
          applyFallbackParallax(getFallbackTargets(), curTop.scrollLeft, maxLeft);
        }
      }
    });
    ro.observe(viewport);
    return () => ro.disconnect();
  }, [frameKeys.length, getFallbackTargets, viewportRef]);

  const registerScrollerEl = useCallback((key: string, el: HTMLDivElement | null) => {
    if (el) {
      scrollerMapRef.current.set(key, el);
    } else {
      scrollerMapRef.current.delete(key);
    }
  }, []);

  const registerFrameScrimEl = useCallback((key: string, el: HTMLDivElement | null) => {
    if (el) frameScrimMapRef.current.set(key, el);
    else frameScrimMapRef.current.delete(key);
  }, []);

  return {
    triggerPop,
    canBackGuardClose,
    registerScrollerEl,
    registerFrameScrimEl,
  };
}
