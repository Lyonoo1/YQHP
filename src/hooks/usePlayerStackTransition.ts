import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const IOS_PUSH_MS = 320;
const IOS_POP_MS = 260;
const IOS_EASE_CSS = 'cubic-bezier(0.32, 0.72, 0, 1)';
const HOME_PARALLAX_PCT = -22;
const UNDER_FRAME_PARALLAX_PCT = -26;
const MAX_SCRIM_OPACITY = 0.14;
const EDGE_SWIPE_ZONE_PX = 32;
const BACK_SWIPE_POP_RATIO = 0.28;
const BACK_SWIPE_POP_VELOCITY = 0.45; // px/ms

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export interface UsePlayerStackTransitionOptions {
  frameKeys: ReadonlyArray<string>;
  stackRootRef: React.RefObject<HTMLDivElement | null>;
  viewportRef: React.RefObject<HTMLDivElement | null>;
  rootScrimRef: React.RefObject<HTMLDivElement | null>;
  homeParallaxRefs?: ReadonlyArray<React.RefObject<HTMLElement | null>>;
  enableHomeParallax?: boolean;
  onDismissStart?: () => void;
  onPop: () => void;
}

/**
 * 满帧真·iOS UINavigationController 双层 Push / Pop / 边缘右滑物理引擎：
 * - 双帧 rAF 预合成后启动纯 GPU CSS transform 推入，消除首帧吞帧跳闪；
 * - 底层主页（移动端）与次顶帧同步视差左移，边缘右滑时 1:1 零重渲染跟手回位。
 */
export function usePlayerStackTransition({
  frameKeys,
  stackRootRef,
  viewportRef,
  rootScrimRef,
  homeParallaxRefs,
  enableHomeParallax = false,
  onDismissStart,
  onPop,
}: UsePlayerStackTransitionOptions) {
  const [transitioningKeys, setTransitioningKeys] = useState<Set<string>>(() => new Set());

  const frameElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const frameScrimMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const enteredKeysRef = useRef<Set<string>>(new Set());

  const frameKeysRef = useRef(frameKeys);
  frameKeysRef.current = frameKeys;
  const onPopRef = useRef(onPop);
  onPopRef.current = onPop;
  const onDismissStartRef = useRef(onDismissStart);
  onDismissStartRef.current = onDismissStart;
  const enableHomeParallaxRef = useRef(enableHomeParallax);
  enableHomeParallaxRef.current = enableHomeParallax;
  const homeParallaxRefsRef = useRef(homeParallaxRefs);
  homeParallaxRefsRef.current = homeParallaxRefs;

  const animatingPopRef = useRef(false);
  const popTimerRef = useRef<number | null>(null);
  const edgeDragRef = useRef<{
    active: boolean;
    engaged: boolean;
    touchId: number;
    startX: number;
    startY: number;
    width: number;
    lastDx: number;
    rafId: number;
    samples: Array<{ x: number; t: number }>;
  } | null>(null);

  const getActiveHomeEls = useCallback((): HTMLElement[] => {
    if (!enableHomeParallaxRef.current) return [];
    if (typeof window !== 'undefined' && window.innerWidth > 500) return [];
    const list = homeParallaxRefsRef.current ?? [];
    const els: HTMLElement[] = [];
    for (const ref of list) {
      if (ref.current) els.push(ref.current);
    }
    return els;
  }, []);

  const applyHomeTransform = useCallback(
    (pct: number, transitionCss: string) => {
      for (const el of getActiveHomeEls()) {
        el.style.willChange = 'transform';
        el.style.transition = transitionCss;
        el.style.transform = `translate3d(${pct}%, 0, 0)`;
      }
    },
    [getActiveHomeEls],
  );

  const clearHomeTransform = useCallback(() => {
    for (const ref of homeParallaxRefsRef.current ?? []) {
      const el = ref.current;
      if (!el) continue;
      el.style.transition = '';
      el.style.transform = '';
      el.style.willChange = '';
    }
  }, []);

  const applyLayerState = useCallback(
    (
      topKey: string,
      underKey: string | null,
      opts: {
        topTransform: string;
        underPct: number;
        homePct: number;
        scrimOpacity: number;
        transformTransition: string;
        opacityTransition: string;
      },
    ) => {
      const topEl = frameElMapRef.current.get(topKey);
      if (topEl) {
        topEl.style.transition = opts.transformTransition;
        topEl.style.transform = opts.topTransform;
      }
      if (underKey) {
        const underEl = frameElMapRef.current.get(underKey);
        const underScrim = frameScrimMapRef.current.get(underKey);
        if (underEl) {
          underEl.style.transition = opts.transformTransition;
          underEl.style.transform = `translate3d(${opts.underPct}%, 0, 0)`;
        }
        if (underScrim) {
          underScrim.style.transition = opts.opacityTransition;
          underScrim.style.opacity = String(opts.scrimOpacity);
        }
      } else {
        if (rootScrimRef.current) {
          rootScrimRef.current.style.transition = opts.opacityTransition;
          rootScrimRef.current.style.opacity = String(opts.scrimOpacity);
        }
        applyHomeTransform(opts.homePct, opts.transformTransition);
      }
    },
    [applyHomeTransform, rootScrimRef],
  );

  const hasHigherDialogAbove = useCallback((): boolean => {
    const selfEl = stackRootRef.current;
    if (!selfEl || typeof document === 'undefined') return false;
    const selfZ = Number.parseInt(window.getComputedStyle(selfEl).zIndex, 10) || 0;
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
    const selfIdx = dialogs.indexOf(selfEl);
    return dialogs.some((el, idx) => {
      if (el === selfEl) return false;
      const z = Number.parseInt(window.getComputedStyle(el).zIndex, 10) || 0;
      return z > selfZ || (z === selfZ && idx > selfIdx);
    });
  }, [stackRootRef]);

  useEffect(() => {
    if (frameKeys.length === 0) {
      enteredKeysRef.current.clear();
      clearHomeTransform();
    }
  }, [frameKeys.length, clearHomeTransform]);

  useEffect(() => {
    return () => {
      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
      clearHomeTransform();
    };
  }, [clearHomeTransform]);

  // 双帧预合成纯 GPU Push 进场
  const signature = frameKeys.join('|');
  useLayoutEffect(() => {
    const keys = frameKeysRef.current;
    if (keys.length === 0) return;
    const topKey = keys[keys.length - 1];
    const underKey = keys.length >= 2 ? keys[keys.length - 2] : null;
    const topEl = frameElMapRef.current.get(topKey);
    if (!topEl) return;

    const liveSet = new Set(keys);
    for (const k of Array.from(enteredKeysRef.current)) {
      if (!liveSet.has(k)) enteredKeysRef.current.delete(k);
    }

    if (enteredKeysRef.current.has(topKey)) {
      topEl.style.transition = 'none';
      topEl.style.transform = 'translate3d(0, 0, 0)';
      const topScrim = frameScrimMapRef.current.get(topKey);
      if (topScrim) {
        topScrim.style.transition = 'none';
        topScrim.style.opacity = '0';
      }
      return;
    }

    enteredKeysRef.current.add(topKey);
    if (prefersReducedMotion()) {
      applyLayerState(topKey, underKey, {
        topTransform: 'translate3d(0, 0, 0)',
        underPct: UNDER_FRAME_PARALLAX_PCT,
        homePct: HOME_PARALLAX_PCT,
        scrimOpacity: MAX_SCRIM_OPACITY,
        transformTransition: 'none',
        opacityTransition: 'none',
      });
      return;
    }

    topEl.style.transition = 'none';
    topEl.style.transform = 'translate3d(100%, 0, 0)';
    if (!underKey) {
      if (rootScrimRef.current) {
        rootScrimRef.current.style.transition = 'none';
        rootScrimRef.current.style.opacity = '0';
      }
      applyHomeTransform(0, 'none');
    }

    setTransitioningKeys((prev) => new Set(prev).add(topKey));

    let raf2 = 0;
    let settleTimer: number | null = null;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        applyLayerState(topKey, underKey, {
          topTransform: 'translate3d(0, 0, 0)',
          underPct: UNDER_FRAME_PARALLAX_PCT,
          homePct: HOME_PARALLAX_PCT,
          scrimOpacity: MAX_SCRIM_OPACITY,
          transformTransition: `transform ${IOS_PUSH_MS}ms ${IOS_EASE_CSS}`,
          opacityTransition: `opacity ${IOS_PUSH_MS}ms ${IOS_EASE_CSS}`,
        });
        settleTimer = window.setTimeout(() => {
          setTransitioningKeys((prev) => {
            if (!prev.has(topKey)) return prev;
            const next = new Set(prev);
            next.delete(topKey);
            return next;
          });
        }, IOS_PUSH_MS + 24);
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
    };
  }, [signature, applyHomeTransform, applyLayerState, rootScrimRef]);

  const triggerAnimatedPop = useCallback(
    (startProgress = 0) => {
      if (animatingPopRef.current) return;
      const keys = frameKeysRef.current;
      if (keys.length === 0) return;

      const isLastFrame = keys.length === 1;
      if (isLastFrame) onDismissStartRef.current?.();

      if (prefersReducedMotion()) {
        if (isLastFrame) clearHomeTransform();
        onPopRef.current();
        return;
      }

      const topKey = keys[keys.length - 1];
      const underKey = keys.length >= 2 ? keys[keys.length - 2] : null;
      const durMs = Math.round(Math.max(115, Math.min(IOS_POP_MS, (1 - startProgress) * IOS_POP_MS)));

      animatingPopRef.current = true;
      applyLayerState(topKey, underKey, {
        topTransform: 'translate3d(100%, 0, 0)',
        underPct: 0,
        homePct: 0,
        scrimOpacity: 0,
        transformTransition: `transform ${durMs}ms ${IOS_EASE_CSS}`,
        opacityTransition: `opacity ${durMs}ms ${IOS_EASE_CSS}`,
      });

      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
      popTimerRef.current = window.setTimeout(() => {
        popTimerRef.current = null;
        animatingPopRef.current = false;
        if (isLastFrame) clearHomeTransform();
        onPopRef.current();
      }, durMs + 16);
    },
    [applyLayerState, clearHomeTransform],
  );

  const canBackGuardClose = useCallback(
    () => !animatingPopRef.current && !hasHigherDialogAbove(),
    [hasHigherDialogAbove],
  );

  // 左侧边缘 1:1 跟手右滑返回
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || frameKeys.length === 0) return;

    const onTouchStart = (e: TouchEvent) => {
      if (animatingPopRef.current || e.touches.length !== 1 || hasHigherDialogAbove()) return;
      const t = e.touches[0];
      const rect = viewport.getBoundingClientRect();
      const relX = t.clientX - rect.left;
      if (relX < 0 || relX > EDGE_SWIPE_ZONE_PX) return;

      e.stopPropagation();
      const target = e.target as HTMLElement | null;
      if (
        t.clientX <= 24 &&
        !target?.closest('button, a, input, select, textarea, [role="button"]') &&
        e.cancelable
      ) {
        e.preventDefault();
      }

      edgeDragRef.current = {
        active: true,
        engaged: false,
        touchId: t.identifier,
        startX: t.clientX,
        startY: t.clientY,
        width: rect.width || Math.min(window.innerWidth, 480),
        lastDx: 0,
        rafId: 0,
        samples: [{ x: t.clientX, t: performance.now() }],
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const s = edgeDragRef.current;
      if (!s || !s.active) return;
      const t = Array.from(e.touches).find((item) => item.identifier === s.touchId);
      if (!t) return;

      const dx = t.clientX - s.startX;
      const dy = t.clientY - s.startY;
      if (!s.engaged) {
        if (dx < -4 || (Math.abs(dy) > 12 && Math.abs(dy) > Math.max(0, dx))) {
          edgeDragRef.current = null;
          return;
        }
        if (dx > 7 && dx > Math.abs(dy) * 1.15) s.engaged = true;
        else return;
      }

      if (e.cancelable) e.preventDefault();
      s.lastDx = Math.max(0, Math.min(dx, s.width));

      const now = performance.now();
      s.samples.push({ x: t.clientX, t: now });
      while (s.samples.length > 2 && now - s.samples[0].t > 90) s.samples.shift();

      if (!s.rafId) {
        s.rafId = window.requestAnimationFrame(() => {
          s.rafId = 0;
          if (edgeDragRef.current !== s || !s.engaged) return;
          const keys = frameKeysRef.current;
          if (keys.length === 0) return;
          const p = s.width > 0 ? Math.min(1, Math.max(0, s.lastDx / s.width)) : 0;
          applyLayerState(keys[keys.length - 1], keys.length >= 2 ? keys[keys.length - 2] : null, {
            topTransform: `translate3d(${s.lastDx}px, 0, 0)`,
            underPct: UNDER_FRAME_PARALLAX_PCT * (1 - p),
            homePct: HOME_PARALLAX_PCT * (1 - p),
            scrimOpacity: Number((MAX_SCRIM_OPACITY * (1 - p)).toFixed(3)),
            transformTransition: 'none',
            opacityTransition: 'none',
          });
        });
      }
    };

    const finishDrag = (e: TouchEvent) => {
      const s = edgeDragRef.current;
      if (!s) return;
      const ended = Array.from(e.changedTouches).find((item) => item.identifier === s.touchId);
      if (!ended && e.type !== 'touchcancel') return;
      if (s.rafId) window.cancelAnimationFrame(s.rafId);
      edgeDragRef.current = null;
      if (!s.engaged) return;

      const suppressClick = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      window.addEventListener('click', suppressClick, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', suppressClick, { capture: true }), 60);

      let velocityX = 0;
      if (s.samples.length >= 2) {
        const dt = s.samples[s.samples.length - 1].t - s.samples[0].t;
        if (dt > 0) velocityX = (s.samples[s.samples.length - 1].x - s.samples[0].x) / dt;
      }

      const shouldPop =
        e.type !== 'touchcancel' &&
        (s.lastDx >= s.width * BACK_SWIPE_POP_RATIO || velocityX >= BACK_SWIPE_POP_VELOCITY);

      if (shouldPop) {
        triggerAnimatedPop(s.width > 0 ? s.lastDx / s.width : 0);
      } else {
        const keys = frameKeysRef.current;
        if (keys.length > 0) {
          applyLayerState(keys[keys.length - 1], keys.length >= 2 ? keys[keys.length - 2] : null, {
            topTransform: 'translate3d(0, 0, 0)',
            underPct: UNDER_FRAME_PARALLAX_PCT,
            homePct: HOME_PARALLAX_PCT,
            scrimOpacity: MAX_SCRIM_OPACITY,
            transformTransition: `transform ${IOS_POP_MS}ms ${IOS_EASE_CSS}`,
            opacityTransition: `opacity ${IOS_POP_MS}ms ${IOS_EASE_CSS}`,
          });
        }
      }
    };

    viewport.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', finishDrag);
    window.addEventListener('touchcancel', finishDrag);
    return () => {
      viewport.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', finishDrag);
      window.removeEventListener('touchcancel', finishDrag);
    };
  }, [frameKeys.length, viewportRef, applyLayerState, hasHigherDialogAbove, triggerAnimatedPop]);

  const registerFrameEl = useCallback((key: string, el: HTMLDivElement | null) => {
    if (el) {
      const isFirstAttach = !frameElMapRef.current.has(key);
      frameElMapRef.current.set(key, el);
      if (isFirstAttach && !enteredKeysRef.current.has(key)) {
        el.style.transform = 'translate3d(100%, 0, 0)';
      }
    } else {
      frameElMapRef.current.delete(key);
    }
  }, []);

  const registerFrameScrimEl = useCallback((key: string, el: HTMLDivElement | null) => {
    if (el) frameScrimMapRef.current.set(key, el);
    else frameScrimMapRef.current.delete(key);
  }, []);

  return {
    transitioningKeys,
    triggerAnimatedPop,
    canBackGuardClose,
    registerFrameEl,
    registerFrameScrimEl,
  };
}
