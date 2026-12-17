import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const IOS_PUSH_MS = 300;
const IOS_POP_MS = 250;
const IOS_EASE_CSS = 'cubic-bezier(0.32, 0.72, 0, 1)';
const HOME_PARALLAX_RATIO = -0.22;
const UNDER_FRAME_PARALLAX_RATIO = -0.26;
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

function getViewportWidth(viewport: HTMLElement | null): number {
  const w = viewport?.getBoundingClientRect().width;
  if (w && w > 0) return Math.round(w);
  return typeof window !== 'undefined' ? Math.min(Math.round(window.innerWidth), 480) : 390;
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
 * 满帧零模糊 iOS UINavigationController 双层 Push / Pop / 边缘右滑物理引擎：
 * - 双帧 rAF 预合成后启动纯 GPU transform 推入，消除首帧吞帧跳闪；
 * - touchmove 同步直写整数 px（去掉多余 rAF 延迟与亚像素），杜绝反复拖动文字发虚与残影；
 * - 动态按需启用 will-change，静止落定后恢复 `transform: none` 与 `will-change: auto` 避免 WebKit 大纹理降采样。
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
  const snapTimerRef = useRef<number | null>(null);
  const edgeDragRef = useRef<{
    active: boolean;
    engaged: boolean;
    touchId: number;
    startX: number;
    startY: number;
    width: number;
    lastDx: number;
    samples: Array<{ x: number; t: number }>;
  } | null>(null);

  const getActiveHomeEls = useCallback((): HTMLElement[] => {
    if (!enableHomeParallaxRef.current) return [];
    if (typeof window !== 'undefined' && window.innerWidth > 500) return [];
    const els: HTMLElement[] = [];
    for (const ref of homeParallaxRefsRef.current ?? []) {
      if (ref.current) els.push(ref.current);
    }
    return els;
  }, []);

  const clearHomeTransform = useCallback(() => {
    for (const ref of homeParallaxRefsRef.current ?? []) {
      const el = ref.current;
      if (!el) continue;
      el.style.transition = '';
      el.style.transform = '';
      el.style.willChange = '';
    }
  }, []);

  const settleStaticLayers = useCallback(
    (topKey: string, underKey: string | null) => {
      const topEl = frameElMapRef.current.get(topKey);
      if (topEl) {
        topEl.style.transition = 'none';
        topEl.style.transform = 'none';
        topEl.style.willChange = 'auto';
      }
      if (underKey) {
        const underEl = frameElMapRef.current.get(underKey);
        const underScrim = frameScrimMapRef.current.get(underKey);
        if (underEl) underEl.style.willChange = 'auto';
        if (underScrim) underScrim.style.willChange = 'auto';
      } else {
        if (rootScrimRef.current) rootScrimRef.current.style.willChange = 'auto';
        for (const el of getActiveHomeEls()) el.style.willChange = '';
      }
    },
    [getActiveHomeEls, rootScrimRef],
  );

  /**
   * 统一按进度 `progress`（0 = 顶页完全覆盖在屏内，1 = 顶页完全滑出到屏右）同步全部合成层整数像素位姿。
   */
  const applyProgressState = useCallback(
    (
      topKey: string,
      underKey: string | null,
      width: number,
      progress: number,
      durMs: number,
      activeWillChange = true,
    ) => {
      const p = Math.min(1, Math.max(0, progress));
      const topPx = Math.round(width * p);
      const underPx = Math.round(width * UNDER_FRAME_PARALLAX_RATIO * (1 - p));
      const homePx = Math.round(width * HOME_PARALLAX_RATIO * (1 - p));
      const scrimOpacity = String(Number((MAX_SCRIM_OPACITY * (1 - p)).toFixed(3)));
      const transformTransition = durMs > 0 ? `transform ${durMs}ms ${IOS_EASE_CSS}` : 'none';
      const opacityTransition = durMs > 0 ? `opacity ${durMs}ms ${IOS_EASE_CSS}` : 'none';

      const topEl = frameElMapRef.current.get(topKey);
      if (topEl) {
        topEl.style.willChange = activeWillChange ? 'transform' : 'auto';
        topEl.style.transition = transformTransition;
        topEl.style.transform = `translate3d(${topPx}px, 0, 0)`;
      }
      if (underKey) {
        const underEl = frameElMapRef.current.get(underKey);
        const underScrim = frameScrimMapRef.current.get(underKey);
        if (underEl) {
          underEl.style.willChange = activeWillChange ? 'transform' : 'auto';
          underEl.style.transition = transformTransition;
          underEl.style.transform = `translate3d(${underPx}px, 0, 0)`;
        }
        if (underScrim) {
          underScrim.style.willChange = activeWillChange ? 'opacity' : 'auto';
          underScrim.style.transition = opacityTransition;
          underScrim.style.opacity = scrimOpacity;
        }
      } else {
        if (rootScrimRef.current) {
          rootScrimRef.current.style.willChange = activeWillChange ? 'opacity' : 'auto';
          rootScrimRef.current.style.transition = opacityTransition;
          rootScrimRef.current.style.opacity = scrimOpacity;
        }
        for (const el of getActiveHomeEls()) {
          el.style.willChange = activeWillChange ? 'transform' : '';
          el.style.transition = transformTransition;
          el.style.transform = `translate3d(${homePx}px, 0, 0)`;
        }
      }
    },
    [getActiveHomeEls, rootScrimRef],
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
      if (snapTimerRef.current !== null) window.clearTimeout(snapTimerRef.current);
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
    if (!frameElMapRef.current.get(topKey)) return;

    const liveSet = new Set(keys);
    for (const k of Array.from(enteredKeysRef.current)) {
      if (!liveSet.has(k)) enteredKeysRef.current.delete(k);
    }

    if (enteredKeysRef.current.has(topKey)) {
      settleStaticLayers(topKey, underKey);
      const topScrim = frameScrimMapRef.current.get(topKey);
      if (topScrim) {
        topScrim.style.transition = 'none';
        topScrim.style.opacity = '0';
        topScrim.style.willChange = 'auto';
      }
      return;
    }

    enteredKeysRef.current.add(topKey);
    const width = getViewportWidth(viewportRef.current);
    if (prefersReducedMotion()) {
      applyProgressState(topKey, underKey, width, 0, 0, false);
      settleStaticLayers(topKey, underKey);
      return;
    }

    // 第 0 阶段：把新帧停在屏幕右侧（progress=1），等待双帧首绘完成后起飞
    applyProgressState(topKey, underKey, width, 1, 0, true);
    setTransitioningKeys((prev) => new Set(prev).add(topKey));

    let raf2 = 0;
    let settleTimer: number | null = null;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        applyProgressState(topKey, underKey, width, 0, IOS_PUSH_MS, true);
        settleTimer = window.setTimeout(() => {
          settleStaticLayers(topKey, underKey);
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
  }, [signature, applyProgressState, settleStaticLayers, viewportRef]);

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
      const width = getViewportWidth(viewportRef.current);
      const durMs = Math.round(Math.max(115, Math.min(IOS_POP_MS, (1 - startProgress) * IOS_POP_MS)));

      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }

      animatingPopRef.current = true;
      applyProgressState(topKey, underKey, width, 1, durMs, true);

      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
      popTimerRef.current = window.setTimeout(() => {
        popTimerRef.current = null;
        animatingPopRef.current = false;
        if (isLastFrame) clearHomeTransform();
        else if (underKey) settleStaticLayers(underKey, null);
        onPopRef.current();
      }, durMs + 16);
    },
    [applyProgressState, clearHomeTransform, settleStaticLayers, viewportRef],
  );

  const canBackGuardClose = useCallback(
    () => !animatingPopRef.current && !hasHigherDialogAbove(),
    [hasHigherDialogAbove],
  );

  // 左侧边缘 1:1 同步直写整数像素（零 rAF 滞后、零模糊残影）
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

      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }

      edgeDragRef.current = {
        active: true,
        engaged: false,
        touchId: t.identifier,
        startX: t.clientX,
        startY: t.clientY,
        width: Math.round(rect.width) || Math.min(Math.round(window.innerWidth), 480),
        lastDx: 0,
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
      const clampedDx = Math.round(Math.max(0, Math.min(dx, s.width)));
      s.lastDx = clampedDx;

      const now = performance.now();
      s.samples.push({ x: t.clientX, t: now });
      while (s.samples.length > 2 && now - s.samples[0].t > 90) s.samples.shift();

      const keys = frameKeysRef.current;
      if (keys.length === 0) return;
      const p = s.width > 0 ? clampedDx / s.width : 0;
      applyProgressState(keys[keys.length - 1], keys.length >= 2 ? keys[keys.length - 2] : null, s.width, p, 0, true);
    };

    const finishDrag = (e: TouchEvent) => {
      const s = edgeDragRef.current;
      if (!s) return;
      const ended = Array.from(e.changedTouches).find((item) => item.identifier === s.touchId);
      if (!ended && e.type !== 'touchcancel') return;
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
          const topKey = keys[keys.length - 1];
          const underKey = keys.length >= 2 ? keys[keys.length - 2] : null;
          applyProgressState(topKey, underKey, s.width, 0, IOS_POP_MS, true);
          snapTimerRef.current = window.setTimeout(() => {
            snapTimerRef.current = null;
            settleStaticLayers(topKey, underKey);
          }, IOS_POP_MS + 20);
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
  }, [frameKeys.length, viewportRef, applyProgressState, hasHigherDialogAbove, settleStaticLayers, triggerAnimatedPop]);

  const registerFrameEl = useCallback(
    (key: string, el: HTMLDivElement | null) => {
      if (el) {
        const isFirstAttach = !frameElMapRef.current.has(key);
        frameElMapRef.current.set(key, el);
        if (isFirstAttach && !enteredKeysRef.current.has(key)) {
          el.style.transform = `translate3d(${getViewportWidth(viewportRef.current)}px, 0, 0)`;
        }
      } else {
        frameElMapRef.current.delete(key);
      }
    },
    [viewportRef],
  );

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
