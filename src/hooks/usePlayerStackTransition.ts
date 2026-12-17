import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  applyStackProgressLayers,
  bindPlayerStackTouchGesture,
  getStackViewportWidth,
  hasHigherDialogAboveEl,
  IOS_PUSH_MS,
  prefersReducedMotion,
  settleStackStaticLayers,
  type StackLayerRegistry,
  type SwipeSessionState,
} from '../lib/playerStackDom';
import { IOS_STACK_EASE_CSS } from '../lib/playerStackSwipe';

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
  const isPushingRef = useRef(false);
  const popTimerRef = useRef<number | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const pushRaf1Ref = useRef<number | null>(null);
  const pushRaf2Ref = useRef<number | null>(null);
  const pushSettleTimerRef = useRef<number | null>(null);
  const swipeSessionRef = useRef<SwipeSessionState | null>(null);

  const getLayerRegistry = useCallback((): StackLayerRegistry => {
    const homeEls: HTMLElement[] = [];
    if (
      enableHomeParallaxRef.current &&
      (typeof window === 'undefined' || window.innerWidth <= 500)
    ) {
      for (const ref of homeParallaxRefsRef.current ?? []) {
        if (ref.current) homeEls.push(ref.current);
      }
    }
    return {
      frameEls: frameElMapRef.current,
      frameScrims: frameScrimMapRef.current,
      rootScrim: rootScrimRef.current,
      homeEls,
    };
  }, [rootScrimRef]);

  const clearHomeTransform = useCallback(() => {
    for (const ref of homeParallaxRefsRef.current ?? []) {
      const el = ref.current;
      if (!el) continue;
      el.style.transition = '';
      el.style.transform = '';
      el.style.willChange = '';
    }
  }, []);

  const cancelSnapTimer = useCallback(() => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
  }, []);

  const cancelInFlightTimers = useCallback((includePop = false) => {
    if (pushRaf1Ref.current !== null) {
      window.cancelAnimationFrame(pushRaf1Ref.current);
      pushRaf1Ref.current = null;
    }
    if (pushRaf2Ref.current !== null) {
      window.cancelAnimationFrame(pushRaf2Ref.current);
      pushRaf2Ref.current = null;
    }
    if (pushSettleTimerRef.current !== null) {
      window.clearTimeout(pushSettleTimerRef.current);
      pushSettleTimerRef.current = null;
    }
    isPushingRef.current = false;
    cancelSnapTimer();
    if (includePop && popTimerRef.current !== null) {
      window.clearTimeout(popTimerRef.current);
      popTimerRef.current = null;
      animatingPopRef.current = false;
    }
  }, [cancelSnapTimer]);

  const settleStaticLayers = useCallback(
    (topKey: string, underKey: string | null) => {
      settleStackStaticLayers(
        getLayerRegistry(),
        topKey,
        underKey,
        getStackViewportWidth(viewportRef.current),
      );
    },
    [getLayerRegistry, viewportRef],
  );

  const applyProgressState = useCallback(
    (
      topKey: string,
      underKey: string | null,
      width: number,
      progress: number,
      durMs: number,
      activeWillChange = true,
      easing = IOS_STACK_EASE_CSS,
    ) => {
      applyStackProgressLayers(
        getLayerRegistry(),
        topKey,
        underKey,
        width,
        progress,
        durMs,
        activeWillChange,
        easing,
      );
    },
    [getLayerRegistry],
  );

  const hasHigherDialogAbove = useCallback(
    () => hasHigherDialogAboveEl(stackRootRef.current),
    [stackRootRef],
  );

  useLayoutEffect(() => {
    if (frameKeys.length === 0) {
      enteredKeysRef.current.clear();
      isPushingRef.current = false;
      clearHomeTransform();
    }
  }, [frameKeys.length, clearHomeTransform]);

  useEffect(() => {
    return () => {
      cancelInFlightTimers(true);
      clearHomeTransform();
    };
  }, [cancelInFlightTimers, clearHomeTransform]);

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
      return;
    }

    cancelInFlightTimers(false);
    enteredKeysRef.current.add(topKey);
    const width = getStackViewportWidth(viewportRef.current);
    if (prefersReducedMotion()) {
      applyProgressState(topKey, underKey, width, 0, 0, false);
      settleStaticLayers(topKey, underKey);
      return;
    }

    isPushingRef.current = true;
    applyProgressState(topKey, underKey, width, 1, 0, true);
    setTransitioningKeys((prev) => new Set(prev).add(topKey));

    pushRaf1Ref.current = window.requestAnimationFrame(() => {
      pushRaf1Ref.current = null;
      pushRaf2Ref.current = window.requestAnimationFrame(() => {
        pushRaf2Ref.current = null;
        applyProgressState(topKey, underKey, width, 0, IOS_PUSH_MS, true);
        pushSettleTimerRef.current = window.setTimeout(() => {
          pushSettleTimerRef.current = null;
          isPushingRef.current = false;
          if (!swipeSessionRef.current && !animatingPopRef.current) {
            settleStaticLayers(topKey, underKey);
          }
          setTransitioningKeys((prev) => {
            if (!prev.has(topKey)) return prev;
            const next = new Set(prev);
            next.delete(topKey);
            return next;
          });
        }, IOS_PUSH_MS + 24);
      });
    });
  }, [signature, applyProgressState, cancelInFlightTimers, settleStaticLayers, viewportRef]);

  const triggerAnimatedPop = useCallback(
    (startProgress = 0, customDurationMs?: number, customEasing?: string) => {
      if (animatingPopRef.current) return;
      const keys = frameKeysRef.current;
      if (keys.length === 0) return;

      cancelInFlightTimers(false);
      const isLastFrame = keys.length === 1;
      if (isLastFrame) onDismissStartRef.current?.();

      if (prefersReducedMotion()) {
        onPopRef.current();
        return;
      }

      const topKey = keys[keys.length - 1];
      const underKey = keys.length >= 2 ? keys[keys.length - 2] : null;
      const width = getStackViewportWidth(viewportRef.current);
      const durMs =
        customDurationMs ??
        Math.round(Math.max(115, Math.min(255, 115 + (1 - startProgress) * 140)));
      const easing = customEasing ?? IOS_STACK_EASE_CSS;

      animatingPopRef.current = true;
      applyProgressState(topKey, underKey, width, 1, durMs, true, easing);

      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current);
      popTimerRef.current = window.setTimeout(() => {
        popTimerRef.current = null;
        animatingPopRef.current = false;
        setTransitioningKeys((prev) => {
          if (!prev.has(topKey)) return prev;
          const next = new Set(prev);
          next.delete(topKey);
          return next;
        });
        startTransition(() => {
          onPopRef.current();
        });
      }, durMs + 14);
    },
    [applyProgressState, cancelInFlightTimers, viewportRef],
  );

  const canBackGuardClose = useCallback(
    () => !animatingPopRef.current && !hasHigherDialogAbove(),
    [hasHigherDialogAbove],
  );

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || frameKeys.length === 0) return;
    return bindPlayerStackTouchGesture({
      viewport,
      getFrameKeys: () => frameKeysRef.current,
      getLayers: getLayerRegistry,
      isAnimatingPop: () => animatingPopRef.current,
      isPushing: () => isPushingRef.current,
      isSnappingBack: () => snapTimerRef.current !== null,
      hasHigherDialog: hasHigherDialogAbove,
      swipeSessionRef,
      snapTimerRef,
      cancelSnapTimer,
      settleStaticLayers,
      applyProgressState,
      triggerAnimatedPop,
    });
  }, [
    frameKeys.length,
    viewportRef,
    applyProgressState,
    cancelSnapTimer,
    getLayerRegistry,
    hasHigherDialogAbove,
    settleStaticLayers,
    triggerAnimatedPop,
  ]);

  const registerFrameEl = useCallback(
    (key: string, el: HTMLDivElement | null) => {
      if (el) {
        const isFirstAttach = !frameElMapRef.current.has(key);
        frameElMapRef.current.set(key, el);
        if (isFirstAttach && !enteredKeysRef.current.has(key)) {
          el.style.transform = `translate3d(${getStackViewportWidth(viewportRef.current)}px, 0, 0)`;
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
