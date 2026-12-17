import {
  BACK_SWIPE_NATIVE_GUARD_PX,
  computeBackSwipeDragPx,
  computeBackSwipeReleaseVelocity,
  IOS_STACK_EASE_CSS,
  resolveBackSwipeAxis,
  resolveBackSwipeRelease,
  type BackSwipeSample,
} from './playerStackSwipe';

export const IOS_PUSH_MS = 290;
export const HOME_PARALLAX_RATIO = -0.24;
export const UNDER_FRAME_PARALLAX_RATIO = -0.26;
export const MAX_SCRIM_OPACITY = 0.13;

export interface StackLayerRegistry {
  frameEls: Map<string, HTMLDivElement>;
  frameScrims: Map<string, HTMLDivElement>;
  rootScrim: HTMLDivElement | null;
  homeEls: HTMLElement[];
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function getStackViewportWidth(viewport: HTMLElement | null): number {
  const w = viewport?.getBoundingClientRect().width;
  if (w && w > 0) return Math.round(w);
  return typeof window !== 'undefined' ? Math.min(Math.round(window.innerWidth), 480) : 390;
}

export function shouldIgnoreSwipeStartTarget(
  target: EventTarget | null,
  boundaryEl: HTMLElement | null,
  relStartX: number,
): boolean {
  if (relStartX <= 24) return false;
  if (!(target instanceof Element)) return false;
  if (
    target.closest(
      '[data-rating-hotspot="true"], [data-no-back-swipe="true"], input, textarea, select, [contenteditable="true"]',
    )
  ) {
    return true;
  }

  let node: Element | null = target;
  while (node && node !== boundaryEl) {
    if (node instanceof HTMLElement && node.scrollWidth > node.clientWidth + 4) {
      const overflowX = window.getComputedStyle(node).overflowX;
      if ((overflowX === 'auto' || overflowX === 'scroll') && node.scrollLeft > 1) {
        return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}

export function hasHigherDialogAboveEl(selfEl: HTMLElement | null): boolean {
  if (!selfEl || typeof document === 'undefined') return false;
  const selfZ = Number.parseInt(window.getComputedStyle(selfEl).zIndex, 10) || 0;
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
  const selfIdx = dialogs.indexOf(selfEl);
  return dialogs.some((el, idx) => {
    if (el === selfEl) return false;
    const z = Number.parseInt(window.getComputedStyle(el).zIndex, 10) || 0;
    return z > selfZ || (z === selfZ && idx > selfIdx);
  });
}

export function settleStackStaticLayers(
  layers: StackLayerRegistry,
  topKey: string,
  underKey: string | null,
  width: number,
): void {
  const topEl = layers.frameEls.get(topKey);
  if (topEl) {
    topEl.style.transition = 'none';
    topEl.style.transform = 'none';
    topEl.style.willChange = 'auto';
  }
  const topScrim = layers.frameScrims.get(topKey);
  if (topScrim) {
    topScrim.style.transition = 'none';
    topScrim.style.opacity = '0';
    topScrim.style.willChange = 'auto';
  }
  if (underKey) {
    const underEl = layers.frameEls.get(underKey);
    const underScrim = layers.frameScrims.get(underKey);
    if (underEl) {
      underEl.style.transition = 'none';
      underEl.style.transform = `translate3d(${Math.round(width * UNDER_FRAME_PARALLAX_RATIO)}px, 0, 0)`;
      underEl.style.willChange = 'auto';
    }
    if (underScrim) {
      underScrim.style.transition = 'none';
      underScrim.style.opacity = String(MAX_SCRIM_OPACITY);
      underScrim.style.willChange = 'auto';
    }
  } else {
    if (layers.rootScrim) layers.rootScrim.style.willChange = 'auto';
    for (const el of layers.homeEls) el.style.willChange = '';
  }
}

export function applyStackProgressLayers(
  layers: StackLayerRegistry,
  topKey: string,
  underKey: string | null,
  width: number,
  progress: number,
  durMs: number,
  activeWillChange = true,
  easing = IOS_STACK_EASE_CSS,
): void {
  const p = Math.min(1, Math.max(0, progress));
  const topPx = Math.round(width * p);
  const underPx = Math.round(width * UNDER_FRAME_PARALLAX_RATIO * (1 - p));
  const homePx = Math.round(width * HOME_PARALLAX_RATIO * (1 - p));
  const scrimOpacity = String(Number((MAX_SCRIM_OPACITY * (1 - p)).toFixed(3)));
  const transformTransition = durMs > 0 ? `transform ${durMs}ms ${easing}` : 'none';
  const opacityTransition = durMs > 0 ? `opacity ${durMs}ms ${easing}` : 'none';

  const topEl = layers.frameEls.get(topKey);
  if (topEl) {
    topEl.style.willChange = activeWillChange ? 'transform' : 'auto';
    topEl.style.transition = transformTransition;
    topEl.style.transform = `translate3d(${topPx}px, 0, 0)`;
  }
  if (underKey) {
    const underEl = layers.frameEls.get(underKey);
    const underScrim = layers.frameScrims.get(underKey);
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
    if (layers.rootScrim) {
      layers.rootScrim.style.willChange = activeWillChange ? 'opacity' : 'auto';
      layers.rootScrim.style.transition = opacityTransition;
      layers.rootScrim.style.opacity = scrimOpacity;
    }
    for (const el of layers.homeEls) {
      el.style.willChange = activeWillChange ? 'transform' : '';
      el.style.transition = transformTransition;
      el.style.transform = `translate3d(${homePx}px, 0, 0)`;
    }
  }
}

export interface SwipeSessionState {
  touchId: number;
  startX: number;
  startY: number;
  relStartX: number;
  width: number;
  startOffsetPx: number;
  engageDx: number;
  engaged: boolean;
  lastOffsetPx: number;
  samples: BackSwipeSample[];
}

export interface BindPlayerStackTouchOptions {
  viewport: HTMLElement;
  getFrameKeys: () => ReadonlyArray<string>;
  getLayers: () => StackLayerRegistry;
  isAnimatingPop: () => boolean;
  isPushing: () => boolean;
  isSnappingBack: () => boolean;
  hasHigherDialog: () => boolean;
  swipeSessionRef: { current: SwipeSessionState | null };
  snapTimerRef: { current: number | null };
  cancelSnapTimer: () => void;
  settleStaticLayers: (topKey: string, underKey: string | null) => void;
  applyProgressState: (
    topKey: string,
    underKey: string | null,
    width: number,
    progress: number,
    durMs: number,
    activeWillChange?: boolean,
    easing?: string,
  ) => void;
  triggerAnimatedPop: (startProgress: number, durMs?: number, easing?: string) => void;
}

export function bindPlayerStackTouchGesture(opts: BindPlayerStackTouchOptions): () => void {
  const {
    viewport,
    getFrameKeys,
    getLayers,
    isAnimatingPop,
    isPushing,
    isSnappingBack,
    hasHigherDialog,
    swipeSessionRef,
    snapTimerRef,
    cancelSnapTimer,
    settleStaticLayers,
    applyProgressState,
    triggerAnimatedPop,
  } = opts;

  const onTouchStart = (e: TouchEvent) => {
    if (isAnimatingPop() || isPushing() || e.touches.length !== 1 || hasHigherDialog()) return;
    const keys = getFrameKeys();
    if (keys.length === 0) return;

    const t = e.touches[0];
    const rect = viewport.getBoundingClientRect();
    const relX = t.clientX - rect.left;
    const width = Math.round(rect.width) || Math.min(Math.round(window.innerWidth), 480);
    if (relX < 0 || relX > width || shouldIgnoreSwipeStartTarget(e.target, viewport, relX)) return;

    if (t.clientX <= BACK_SWIPE_NATIVE_GUARD_PX) {
      e.stopPropagation();
      const target = e.target as HTMLElement | null;
      if (
        !target?.closest('button, a, input, select, textarea, [role="button"]') &&
        e.cancelable
      ) {
        e.preventDefault();
      }
    }

    // 仅在“上一轮侧滑取消回弹途中”半路接住页面，绝不误把进场动画或静止态锁成横向拖拽；
    // 静止态零 DOM/transform/will-change 写入，彻底避免 iOS WebKit 重建 ScrollingTree 导致评论区滚不动。
    let caughtMidFlight = false;
    let liveOffsetPx = 0;
    if (isSnappingBack()) {
      const topKey = keys[keys.length - 1];
      const underKey = keys.length >= 2 ? keys[keys.length - 2] : null;
      const topEl = getLayers().frameEls.get(topKey);
      liveOffsetPx = topEl
        ? Math.round(Math.max(0, Math.min(width, topEl.getBoundingClientRect().left - rect.left)))
        : 0;
      if (liveOffsetPx > 2) {
        caughtMidFlight = true;
        cancelSnapTimer();
        applyProgressState(topKey, underKey, width, liveOffsetPx / width, 0, true);
      }
    }

    swipeSessionRef.current = {
      touchId: t.identifier,
      startX: t.clientX,
      startY: t.clientY,
      relStartX: relX,
      width,
      startOffsetPx: caughtMidFlight ? liveOffsetPx : 0,
      engageDx: 0,
      engaged: caughtMidFlight,
      lastOffsetPx: caughtMidFlight ? liveOffsetPx : 0,
      samples: [{ x: t.clientX, t: performance.now() }],
    };
  };

  const onTouchMove = (e: TouchEvent) => {
    const s = swipeSessionRef.current;
    if (!s) return;
    if (e.touches.length !== 1) {
      if (!s.engaged) swipeSessionRef.current = null;
      return;
    }
    const t = Array.from(e.touches).find((item) => item.identifier === s.touchId);
    if (!t) return;

    const dx = t.clientX - s.startX;
    const dy = t.clientY - s.startY;

    if (!s.engaged) {
      const axis = resolveBackSwipeAxis(dx, dy, s.relStartX);
      if (axis === 'cancel') {
        swipeSessionRef.current = null;
        return;
      }
      if (axis === null) {
        // 锁轴前绝不提前调用 e.preventDefault()，避免首帧轻微横移永久取消浏览器原生垂直滚动
        return;
      }
      if (!e.cancelable) {
        // 浏览器已接管原生垂直滚动，立即放弃侧滑会话，绝不强行抢夺
        swipeSessionRef.current = null;
        return;
      }
      s.engaged = true;
      s.engageDx = dx;
    }

    if (e.cancelable) e.preventDefault();

    const offsetPx = computeBackSwipeDragPx(dx, s.engageDx, s.startOffsetPx, s.width);
    s.lastOffsetPx = offsetPx;

    const now = performance.now();
    s.samples.push({ x: t.clientX, t: now });
    while (s.samples.length > 2 && now - s.samples[0].t > 100) s.samples.shift();

    const keys = getFrameKeys();
    if (keys.length === 0) return;
    applyProgressState(
      keys[keys.length - 1],
      keys.length >= 2 ? keys[keys.length - 2] : null,
      s.width,
      s.width > 0 ? offsetPx / s.width : 0,
      0,
      true,
    );
  };

  const finishDrag = (e: TouchEvent) => {
    const s = swipeSessionRef.current;
    if (!s) return;
    const ended = Array.from(e.changedTouches).find((item) => item.identifier === s.touchId);
    if (!ended && e.type !== 'touchcancel') return;
    swipeSessionRef.current = null;

    if (!s.engaged) {
      return;
    }

    const suppressClick = (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    window.addEventListener('click', suppressClick, { capture: true, once: true });
    window.setTimeout(
      () => window.removeEventListener('click', suppressClick, { capture: true }),
      64,
    );

    const velocityX = computeBackSwipeReleaseVelocity(s.samples, ended?.clientX, performance.now());
    const plan = resolveBackSwipeRelease({
      offsetPx: s.lastOffsetPx,
      width: s.width,
      velocityPxPerMs: velocityX,
      cancelled: e.type === 'touchcancel',
    });

    if (plan.shouldPop) {
      triggerAnimatedPop(s.width > 0 ? s.lastOffsetPx / s.width : 0, plan.durationMs, plan.easing);
    } else {
      const keys = getFrameKeys();
      if (keys.length > 0) {
        const topKey = keys[keys.length - 1];
        const underKey = keys.length >= 2 ? keys[keys.length - 2] : null;
        applyProgressState(topKey, underKey, s.width, 0, plan.durationMs, true, plan.easing);
        snapTimerRef.current = window.setTimeout(() => {
          snapTimerRef.current = null;
          if (!swipeSessionRef.current && !isAnimatingPop()) {
            settleStaticLayers(topKey, underKey);
          }
        }, plan.durationMs + 18);
      }
    }
  };

  viewport.addEventListener('touchstart', onTouchStart, { passive: false });
  viewport.addEventListener('touchmove', onTouchMove, { passive: false });
  window.addEventListener('touchend', finishDrag, { passive: true });
  window.addEventListener('touchcancel', finishDrag, { passive: true });
  return () => {
    swipeSessionRef.current = null;
    viewport.removeEventListener('touchstart', onTouchStart);
    viewport.removeEventListener('touchmove', onTouchMove);
    window.removeEventListener('touchend', finishDrag);
    window.removeEventListener('touchcancel', finishDrag);
  };
}
