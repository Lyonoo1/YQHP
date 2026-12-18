export const STACK_PARALLAX_RATIO = -0.26;
export const STACK_MAX_SCRIM_OPACITY = 0.13;
export const SCROLL_SETTLE_DEBOUNCE_MS = 90;
export const SCROLLEND_SAFETY_DEBOUNCE_MS = 220;
export const POP_CLOSE_THRESHOLD_PX = 1;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function supportsScrollDrivenStack(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('animation-timeline: scroll()') &&
    CSS.supports('timeline-scope: --stack-top')
  );
}

export function getStackViewportWidth(viewport: HTMLElement | null): number {
  const w = viewport?.getBoundingClientRect().width;
  if (w && w > 0) return w;
  return typeof window !== 'undefined' ? Math.min(window.innerWidth, 480) : 390;
}

export function getScrollerMaxLeft(
  scroller: HTMLElement | null,
  viewport: HTMLElement | null,
): number {
  if (scroller) {
    const scrollable = scroller.scrollWidth - scroller.clientWidth;
    if (scrollable > 0) return scrollable;
    if (scroller.clientWidth > 0) return scroller.clientWidth;
  }
  return getStackViewportWidth(viewport);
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

export interface FallbackParallaxTargets {
  underEl: HTMLElement | null;
  underScrim: HTMLElement | null;
  rootScrim: HTMLElement | null;
  homeEls: ReadonlyArray<HTMLElement>;
}

/**
 * 降级路径（不支持 scroll-driven animation 时）：
 * 直接写入小数 px（不取整），避免高刷屏/3x 屏下每帧量化跳动。
 */
export function applyFallbackParallax(
  targets: FallbackParallaxTargets,
  scrollLeft: number,
  width: number,
): void {
  const safeWidth = width > 0 ? width : 1;
  const openRatio = Math.min(1, Math.max(0, scrollLeft / safeWidth));
  const parallaxPx = safeWidth * STACK_PARALLAX_RATIO * openRatio;
  const scrimOpacity = String(STACK_MAX_SCRIM_OPACITY * openRatio);

  if (targets.underEl) {
    targets.underEl.style.transform = `translate3d(${parallaxPx}px, 0, 0)`;
    if (targets.underScrim) {
      targets.underScrim.style.opacity = scrimOpacity;
    }
  } else {
    if (targets.rootScrim) {
      targets.rootScrim.style.opacity = scrimOpacity;
    }
    for (const el of targets.homeEls) {
      el.style.transform = `translate3d(${parallaxPx}px, 0, 0)`;
    }
  }
}

export function clearFallbackElementStyles(
  els: ReadonlyArray<HTMLElement | null | undefined>,
  scrims: ReadonlyArray<HTMLElement | null | undefined>,
): void {
  for (const el of els) {
    if (el) el.style.transform = '';
  }
  for (const scrim of scrims) {
    if (scrim) scrim.style.opacity = '';
  }
}

export interface TopStackScrollerBindingOptions {
  scroller: HTMLElement;
  getMaxLeft: () => number;
  isLastFrame: () => boolean;
  isEntering: () => boolean;
  /** 刚从更深栈帧退回成为 top 时为 true：要求新一轮用户触摸或显式程序化返回后才允许 pop，防残留事件连弹 */
  requireFreshInteraction?: boolean;
  markUserInteracted: () => void;
  isProgrammaticPop: () => boolean;
  useFallbackParallax: boolean;
  getFallbackTargets: () => FallbackParallaxTargets;
  onReachOpen: () => void;
  onDismissStart: () => void;
  onDismissCancel: () => void;
  onCommitPop: () => void;
}

/**
 * 绑定当前栈顶原生 scroller 的被动事件：
 * - passive touchstart/touchend/touchcancel 追踪手指是否在屏；
 * - scrollend（不支持时 90ms 防抖兜底）判定落点并在 scrollLeft <= 1 时触发 onCommitPop；
 * - 栈深为 1 时，松手后滑过中线向 0 滚动提前触发 onDismissStart，回弹到 W 时触发 onDismissCancel；
 * - 降级环境下通过 passive scroll + rAF 同步底层视差与暗幕。
 */
export function bindTopStackScroller(opts: TopStackScrollerBindingOptions): () => void {
  const {
    scroller,
    getMaxLeft,
    isLastFrame,
    isEntering,
    requireFreshInteraction = false,
    markUserInteracted,
    isProgrammaticPop,
    useFallbackParallax,
    getFallbackTargets,
    onReachOpen,
    onDismissStart,
    onDismissCancel,
    onCommitPop,
  } = opts;

  let isTouching = false;
  let hasFreshTouch = !requireFreshInteraction;
  let dismissNotified = false;
  let lastScrollLeft = scroller.scrollLeft;
  let settleTimer: number | null = null;
  let parallaxRaf: number | null = null;

  const supportsScrollEnd = typeof window !== 'undefined' && 'onscrollend' in window;
  const debounceMs = supportsScrollEnd ? SCROLLEND_SAFETY_DEBOUNCE_MS : SCROLL_SETTLE_DEBOUNCE_MS;

  const clearSettleTimer = () => {
    if (settleTimer !== null) {
      window.clearTimeout(settleTimer);
      settleTimer = null;
    }
  };

  const scheduleFallbackSync = () => {
    if (!useFallbackParallax || parallaxRaf !== null) return;
    parallaxRaf = window.requestAnimationFrame(() => {
      parallaxRaf = null;
      applyFallbackParallax(getFallbackTargets(), scroller.scrollLeft, getMaxLeft());
    });
  };

  const evaluateSettle = () => {
    clearSettleTimer();
    if (isTouching) return;

    const curr = scroller.scrollLeft;
    const maxLeft = getMaxLeft();

    if (curr <= POP_CLOSE_THRESHOLD_PX) {
      // 刚挂载进场尚未起跑、或刚从更深帧切回 top 且未经新触摸交互且非程序化返回时，禁止误判为已返回
      if ((isEntering() || !hasFreshTouch) && !isProgrammaticPop()) {
        return;
      }
      onCommitPop();
      return;
    }

    if (curr >= maxLeft - 2) {
      onReachOpen();
      if (dismissNotified) {
        dismissNotified = false;
        onDismissCancel();
      }
      return;
    }

    // 停在中间（极端情况）若曾提前切状态栏，待回弹后再确认
    if (dismissNotified && curr >= maxLeft / 2) {
      dismissNotified = false;
      onDismissCancel();
    }
  };

  const scheduleSettle = () => {
    clearSettleTimer();
    settleTimer = window.setTimeout(evaluateSettle, debounceMs);
  };

  const onTouchStart = () => {
    isTouching = true;
    hasFreshTouch = true;
    if (scroller.scrollLeft > POP_CLOSE_THRESHOLD_PX) {
      markUserInteracted();
    }
    clearSettleTimer();
  };

  const onTouchEndOrCancel = (e: TouchEvent) => {
    if (e.touches && e.touches.length > 0) return;
    isTouching = false;
    const curr = scroller.scrollLeft;
    if (curr <= POP_CLOSE_THRESHOLD_PX) {
      // 用户慢拖至 0 停住再松手时浏览器可能不再派发 scroll/scrollend，立即结算
      evaluateSettle();
      return;
    }
    scheduleSettle();
  };

  const onScroll = () => {
    const curr = scroller.scrollLeft;
    const delta = curr - lastScrollLeft;
    lastScrollLeft = curr;

    if (isTouching && curr > POP_CLOSE_THRESHOLD_PX) {
      markUserInteracted();
    }

    const maxLeft = getMaxLeft();
    if (curr >= maxLeft - 2) {
      onReachOpen();
    }

    if (useFallbackParallax) {
      scheduleFallbackSync();
    }

    // 栈深为 1 时：手指已离开，滑过中线且继续朝 0 滚动，提前恢复红色状态栏
    if (
      isLastFrame() &&
      !isTouching &&
      !dismissNotified &&
      !isEntering() &&
      curr < maxLeft / 2 &&
      delta < 0
    ) {
      dismissNotified = true;
      onDismissStart();
    }

    if (!isTouching) {
      scheduleSettle();
    }
  };

  const onWheel = (e: WheelEvent) => {
    if (Math.abs(e.deltaX) > 2) {
      hasFreshTouch = true;
    }
  };

  const onScrollEnd = () => {
    evaluateSettle();
  };

  scroller.addEventListener('touchstart', onTouchStart, { passive: true });
  scroller.addEventListener('touchend', onTouchEndOrCancel, { passive: true });
  scroller.addEventListener('touchcancel', onTouchEndOrCancel, { passive: true });
  scroller.addEventListener('wheel', onWheel, { passive: true });
  scroller.addEventListener('scroll', onScroll, { passive: true });
  if (supportsScrollEnd) {
    scroller.addEventListener('scrollend', onScrollEnd, { passive: true });
  }

  return () => {
    clearSettleTimer();
    if (parallaxRaf !== null) {
      window.cancelAnimationFrame(parallaxRaf);
      parallaxRaf = null;
    }
    scroller.removeEventListener('touchstart', onTouchStart);
    scroller.removeEventListener('touchend', onTouchEndOrCancel);
    scroller.removeEventListener('touchcancel', onTouchEndOrCancel);
    scroller.removeEventListener('wheel', onWheel);
    scroller.removeEventListener('scroll', onScroll);
    if (supportsScrollEnd) {
      scroller.removeEventListener('scrollend', onScrollEnd);
    }
  };
}
