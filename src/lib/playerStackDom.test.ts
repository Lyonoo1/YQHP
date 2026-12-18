import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyFallbackParallax,
  bindTopStackScroller,
  clearFallbackElementStyles,
  getScrollerMaxLeft,
  SCROLL_SETTLE_DEBOUNCE_MS,
  STACK_MAX_SCRIM_OPACITY,
  STACK_PARALLAX_RATIO,
  type FallbackParallaxTargets,
} from './playerStackDom';

type Listener = (event: unknown) => void;

class MockElement {
  style: Record<string, string> = {};
  scrollWidth = 786;
  clientWidth = 393;
  scrollLeft = 393;
  recordedOptions: Array<{ type: string; options?: AddEventListenerOptions | boolean }> = [];
  private listeners = new Map<string, Set<Listener>>();

  constructor(width = 393, scrollLeft = width) {
    this.clientWidth = width;
    this.scrollWidth = width * 2;
    this.scrollLeft = scrollLeft;
  }

  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      width: this.clientWidth,
      height: 852,
      right: this.clientWidth,
      bottom: 852,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    };
  }

  addEventListener(type: string, fn: Listener, options?: AddEventListenerOptions | boolean) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
    this.recordedOptions.push({ type, options });
  }

  removeEventListener(type: string, fn: Listener) {
    this.listeners.get(type)?.delete(fn);
  }

  dispatch(type: string, event: unknown = {}) {
    for (const fn of Array.from(this.listeners.get(type) ?? [])) {
      fn(event);
    }
  }
}

function createScrollerHarness(options?: {
  width?: number;
  initialScrollLeft?: number;
  supportsScrollEnd?: boolean;
  isLastFrame?: boolean;
  isEntering?: boolean;
  requireFreshInteraction?: boolean;
  isProgrammaticPop?: boolean;
  useFallbackParallax?: boolean;
}) {
  const width = options?.width ?? 393;
  const scroller = new MockElement(width, options?.initialScrollLeft ?? width);
  const underEl = new MockElement(width, width);
  const underScrim = new MockElement(width, 0);
  const rootScrim = new MockElement(width, 0);
  const homeHeader = new MockElement(width, 0);
  const homeShell = new MockElement(width, 0);

  let isLastFrame = options?.isLastFrame ?? true;
  let isEntering = options?.isEntering ?? false;
  let isProgrammaticPop = options?.isProgrammaticPop ?? false;

  const rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
  let nextRafId = 1;
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let nextTimerId = 1;

  const prevWindow = globalThis.window;

  const mockWindow: Record<string, unknown> = {
    innerWidth: width,
    requestAnimationFrame(cb: FrameRequestCallback) {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    },
    cancelAnimationFrame(id: number) {
      const idx = rafQueue.findIndex((item) => item.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    },
    setTimeout(fn: () => void, ms = 0) {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
  };
  if (options?.supportsScrollEnd ?? true) {
    mockWindow.onscrollend = null;
  }

  Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true });

  let reachOpenCalls = 0;
  let dismissStartCalls = 0;
  let dismissCancelCalls = 0;
  let commitPopCalls = 0;

  const getFallbackTargets = (): FallbackParallaxTargets =>
    isLastFrame
      ? {
          underEl: null,
          underScrim: null,
          rootScrim: rootScrim as unknown as HTMLElement,
          homeEls: [homeHeader as unknown as HTMLElement, homeShell as unknown as HTMLElement],
        }
      : {
          underEl: underEl as unknown as HTMLElement,
          underScrim: underScrim as unknown as HTMLElement,
          rootScrim: rootScrim as unknown as HTMLElement,
          homeEls: [],
        };

  const cleanup = bindTopStackScroller({
    scroller: scroller as unknown as HTMLElement,
    getMaxLeft: () => getScrollerMaxLeft(scroller as unknown as HTMLElement, null),
    isLastFrame: () => isLastFrame,
    isEntering: () => isEntering,
    requireFreshInteraction: options?.requireFreshInteraction ?? false,
    markUserInteracted: () => {
      isEntering = false;
    },
    isProgrammaticPop: () => isProgrammaticPop,
    useFallbackParallax: options?.useFallbackParallax ?? false,
    getFallbackTargets,
    onReachOpen: () => {
      reachOpenCalls += 1;
      isEntering = false;
    },
    onDismissStart: () => {
      dismissStartCalls += 1;
    },
    onDismissCancel: () => {
      dismissCancelCalls += 1;
    },
    onCommitPop: () => {
      commitPopCalls += 1;
    },
  });

  const flushRaf = () => {
    while (rafQueue.length > 0) {
      const next = rafQueue.shift()!;
      next.cb(performance.now());
    }
  };

  const flushTimers = () => {
    for (const [id, entry] of Array.from(timers.entries())) {
      timers.delete(id);
      entry.fn();
    }
  };

  const teardown = () => {
    cleanup();
    timers.clear();
    Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true });
  };

  return {
    scroller,
    underEl,
    underScrim,
    rootScrim,
    homeHeader,
    homeShell,
    timers,
    flushRaf,
    flushTimers,
    setEntering: (v: boolean) => {
      isEntering = v;
    },
    setProgrammaticPop: (v: boolean) => {
      isProgrammaticPop = v;
    },
    setLastFrame: (v: boolean) => {
      isLastFrame = v;
    },
    stats: () => ({
      reachOpenCalls,
      dismissStartCalls,
      dismissCancelCalls,
      commitPopCalls,
    }),
    teardown,
  };
}

test('bindTopStackScroller registers all listeners as passive so native scrolling is never blocked', () => {
  const h = createScrollerHarness({ supportsScrollEnd: true });
  try {
    assert.ok(h.scroller.recordedOptions.length >= 6);
    for (const rec of h.scroller.recordedOptions) {
      assert.equal(
        typeof rec.options === 'object' && rec.options?.passive,
        true,
        `listener ${rec.type} must be passive:true`,
      );
    }
  } finally {
    h.teardown();
  }
});

test('re-exposed under frame with requireFreshInteraction ignores stale scrollend until a fresh touch or programmatic pop', () => {
  const h = createScrollerHarness({
    supportsScrollEnd: true,
    initialScrollLeft: 0,
    requireFreshInteraction: true,
  });
  try {
    // Stale scroll/scrollend right after upper frame pops must NOT cascade-pop the underlying frame
    h.scroller.dispatch('scroll');
    h.scroller.dispatch('scrollend');
    assert.equal(h.stats().commitPopCalls, 0);

    // A fresh user touch swipe to 0 DOES commit pop
    h.scroller.scrollLeft = 393;
    h.scroller.dispatch('touchstart', { touches: [{}] });
    h.scroller.scrollLeft = 0;
    h.scroller.dispatch('touchend', { touches: [] });
    assert.equal(h.stats().commitPopCalls, 1);
  } finally {
    h.teardown();
  }
});

test('scrollend commits pop only when finger is lifted and scrollLeft <= 1', () => {
  const h = createScrollerHarness({ supportsScrollEnd: true, initialScrollLeft: 393 });
  try {
    h.scroller.dispatch('touchstart', { touches: [{}] });
    h.scroller.scrollLeft = 0;
    h.scroller.dispatch('scroll');
    h.scroller.dispatch('scrollend');
    assert.equal(h.stats().commitPopCalls, 0, 'must not pop while finger is still touching');

    // Release finger while resting at 0 (no further scrollend emitted)
    h.scroller.dispatch('touchend', { touches: [] });
    assert.equal(h.stats().commitPopCalls, 1, 'releasing at scrollLeft <= 1 immediately commits pop');
  } finally {
    h.teardown();
  }
});

test('fallback debounce (90ms) commits pop when scrollend is unsupported', () => {
  const h = createScrollerHarness({ supportsScrollEnd: false, initialScrollLeft: 393 });
  try {
    h.scroller.dispatch('touchstart', { touches: [{}] });
    h.scroller.scrollLeft = 180;
    h.scroller.dispatch('scroll');
    h.scroller.dispatch('touchend', { touches: [] });

    h.scroller.scrollLeft = 0.5;
    h.scroller.dispatch('scroll');
    assert.equal(h.stats().commitPopCalls, 0);
    const pending = Array.from(h.timers.values());
    assert.equal(pending.length, 1);
    assert.equal(pending[0].ms, SCROLL_SETTLE_DEBOUNCE_MS);

    h.flushTimers();
    assert.equal(h.stats().commitPopCalls, 1);
  } finally {
    h.teardown();
  }
});

test('initial mount at scrollLeft=0 during enter animation must NOT prematurely pop', () => {
  const h = createScrollerHarness({
    supportsScrollEnd: true,
    initialScrollLeft: 0,
    isEntering: true,
  });
  try {
    // Double-tap landing before scrollTo starts must not cancel entering protection
    h.scroller.dispatch('touchstart', { touches: [{}] });
    h.scroller.dispatch('touchend', { touches: [] });
    h.scroller.dispatch('scrollend');
    assert.equal(h.stats().commitPopCalls, 0);

    // Programmatic pop during enter DOES commit
    h.setProgrammaticPop(true);
    h.scroller.dispatch('scrollend');
    assert.equal(h.stats().commitPopCalls, 1);
  } finally {
    h.teardown();
  }
});

test('single-frame swipe fires onDismissStart past midpoint toward 0 and onDismissCancel on snap back to W', () => {
  const h = createScrollerHarness({
    width: 390,
    initialScrollLeft: 390,
    supportsScrollEnd: true,
    isLastFrame: true,
  });
  try {
    h.scroller.dispatch('touchstart', { touches: [{}] });
    h.scroller.scrollLeft = 180;
    h.scroller.dispatch('scroll');
    assert.equal(h.stats().dismissStartCalls, 0, 'do not restore red bar while finger still down');

    h.scroller.dispatch('touchend', { touches: [] });
    // Inertial scroll continues toward 0 past midpoint
    h.scroller.scrollLeft = 150;
    h.scroller.dispatch('scroll');
    assert.equal(h.stats().dismissStartCalls, 1);

    // Further frames toward 0 must not duplicate onDismissStart
    h.scroller.scrollLeft = 120;
    h.scroller.dispatch('scroll');
    assert.equal(h.stats().dismissStartCalls, 1);

    // User catches and snaps back to open (W)
    h.scroller.scrollLeft = 390;
    h.scroller.dispatch('scroll');
    h.scroller.dispatch('scrollend');
    assert.equal(h.stats().dismissCancelCalls, 1);
    assert.equal(h.stats().commitPopCalls, 0);
  } finally {
    h.teardown();
  }
});

test('fallback parallax writes unrounded fractional px in rAF and clears cleanly', () => {
  const h = createScrollerHarness({
    width: 393,
    initialScrollLeft: 393,
    useFallbackParallax: true,
    isLastFrame: true,
  });
  try {
    h.scroller.scrollLeft = 196.5;
    h.scroller.dispatch('scroll');
    h.flushRaf();

    const expectedPx = 393 * STACK_PARALLAX_RATIO * 0.5;
    assert.equal(h.homeHeader.style.transform, `translate3d(${expectedPx}px, 0, 0)`);
    assert.equal(h.homeShell.style.transform, `translate3d(${expectedPx}px, 0, 0)`);
    assert.equal(h.rootScrim.style.opacity, String(STACK_MAX_SCRIM_OPACITY * 0.5));

    // Also test stacked under-frame mode directly
    applyFallbackParallax(
      {
        underEl: h.underEl as unknown as HTMLElement,
        underScrim: h.underScrim as unknown as HTMLElement,
        rootScrim: h.rootScrim as unknown as HTMLElement,
        homeEls: [h.homeHeader as unknown as HTMLElement],
      },
      393,
      393,
    );
    assert.equal(
      h.underEl.style.transform,
      `translate3d(${393 * STACK_PARALLAX_RATIO}px, 0, 0)`,
    );
    assert.equal(h.underScrim.style.opacity, String(STACK_MAX_SCRIM_OPACITY));

    clearFallbackElementStyles(
      [h.underEl as unknown as HTMLElement],
      [h.underScrim as unknown as HTMLElement],
    );
    assert.equal(h.underEl.style.transform, '');
    assert.equal(h.underScrim.style.opacity, '');
  } finally {
    h.teardown();
  }
});
