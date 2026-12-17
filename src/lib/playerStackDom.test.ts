import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bindPlayerStackTouchGesture,
  type StackLayerRegistry,
  type SwipeSessionState,
} from './playerStackDom';

type Listener = (event: unknown) => void;

class MockElement {
  style: Record<string, string> = {};
  parentElement: MockElement | null = null;
  scrollWidth = 390;
  clientWidth = 390;
  scrollLeft = 0;
  private listeners = new Map<string, Set<Listener>>();
  private leftPx = 0;
  private widthPx = 390;

  constructor(leftPx = 0, widthPx = 390) {
    this.leftPx = leftPx;
    this.widthPx = widthPx;
  }

  setLeft(leftPx: number) {
    this.leftPx = leftPx;
  }

  getBoundingClientRect() {
    return {
      left: this.leftPx,
      width: this.widthPx,
      top: 0,
      height: 844,
      right: this.leftPx + this.widthPx,
      bottom: 844,
      x: this.leftPx,
      y: 0,
      toJSON: () => ({}),
    };
  }

  closest() {
    return null;
  }

  addEventListener(type: string, fn: Listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }

  removeEventListener(type: string, fn: Listener) {
    this.listeners.get(type)?.delete(fn);
  }

  dispatch(type: string, event: unknown) {
    for (const fn of Array.from(this.listeners.get(type) ?? [])) {
      fn(event);
    }
  }
}

function makeTouchEvent(
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  x: number,
  y: number,
  target: unknown,
  cancelable = true,
) {
  let prevented = false;
  let stopped = false;
  const touch = { identifier: 1, clientX: x, clientY: y };
  return {
    type,
    target,
    cancelable,
    touches: type === 'touchend' || type === 'touchcancel' ? [] : [touch],
    changedTouches: [touch],
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {
      stopped = true;
    },
    get defaultPrevented() {
      return prevented;
    },
    get propagationStopped() {
      return stopped;
    },
  };
}

function createHarness(options?: {
  topLeftPx?: number;
  isPushing?: boolean;
  isSnappingBack?: boolean;
}) {
  const viewport = new MockElement(0, 390);
  const topEl = new MockElement(options?.topLeftPx ?? 0, 390);
  topEl.style.transform = 'none';
  topEl.style.willChange = 'auto';
  const commentNode = new MockElement(0, 390);
  commentNode.parentElement = topEl;

  const transformWrites: string[] = [];
  const willChangeWrites: string[] = [];
  const rawStyle = topEl.style;
  topEl.style = new Proxy(rawStyle, {
    set(target, prop, value) {
      if (prop === 'transform') transformWrites.push(String(value));
      if (prop === 'willChange') willChangeWrites.push(String(value));
      target[String(prop)] = String(value);
      return true;
    },
  });

  const rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
  let nextRafId = 1;
  const windowListeners = new Map<string, Set<Listener>>();

  const activeTimers = new Set<ReturnType<typeof setTimeout>>();

  const prevWindow = globalThis.window;
  const prevElement = globalThis.Element;
  const prevHTMLElement = globalThis.HTMLElement;

  const mockWindow = {
    innerWidth: 390,
    requestAnimationFrame(cb: FrameRequestCallback) {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    },
    cancelAnimationFrame(id: number) {
      const idx = rafQueue.findIndex((item) => item.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    },
    setTimeout(fn: () => void, ms?: number) {
      const id = globalThis.setTimeout(() => {
        activeTimers.delete(id);
        fn();
      }, ms);
      activeTimers.add(id);
      return id;
    },
    clearTimeout(id: ReturnType<typeof setTimeout>) {
      activeTimers.delete(id);
      globalThis.clearTimeout(id);
    },
    getComputedStyle: () => ({ overflowX: 'visible' }),
    addEventListener(type: string, fn: Listener) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: Listener) {
      windowListeners.get(type)?.delete(fn);
    },
  };

  Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true });
  Object.defineProperty(globalThis, 'Element', { value: MockElement, configurable: true });
  Object.defineProperty(globalThis, 'HTMLElement', { value: MockElement, configurable: true });

  const layers: StackLayerRegistry = {
    frameEls: new Map([['p1', topEl as unknown as HTMLDivElement]]),
    frameScrims: new Map(),
    rootScrim: null,
    homeEls: [],
  };

  const swipeSessionRef: { current: SwipeSessionState | null } = { current: null };
  const snapTimerRef: { current: number | null } = {
    current: options?.isSnappingBack ? 99 : null,
  };
  let progressCalls = 0;
  let popCalls = 0;
  let settleCalls = 0;
  let cancelTimersCalls = 0;
  let cancelSnapCalls = 0;
  const progressOffsets: number[] = [];

  const cleanup = bindPlayerStackTouchGesture({
    viewport: viewport as unknown as HTMLElement,
    getFrameKeys: () => ['p1'],
    getLayers: () => layers,
    isAnimatingPop: () => false,
    isPushing: () => Boolean(options?.isPushing),
    isSnappingBack: () => Boolean(options?.isSnappingBack),
    hasHigherDialog: () => false,
    swipeSessionRef,
    snapTimerRef,
    cancelSnapTimer: () => {
      cancelSnapCalls += 1;
      snapTimerRef.current = null;
    },
    settleStaticLayers: () => {
      settleCalls += 1;
      topEl.style.transform = 'none';
      topEl.style.willChange = 'auto';
    },
    applyProgressState: (_top, _under, width, progress) => {
      progressCalls += 1;
      progressOffsets.push(Math.round(width * progress));
      topEl.style.willChange = 'transform';
      topEl.style.transform = `translate3d(${Math.round(width * progress)}px, 0, 0)`;
    },
    triggerAnimatedPop: () => {
      popCalls += 1;
    },
  } as Parameters<typeof bindPlayerStackTouchGesture>[0]);

  const flushRaf = () => {
    while (rafQueue.length > 0) {
      const next = rafQueue.shift()!;
      next.cb(performance.now());
    }
  };

  const dispatchWindow = (type: string, event: unknown) => {
    for (const fn of Array.from(windowListeners.get(type) ?? [])) {
      fn(event);
    }
  };

  const teardown = () => {
    cleanup();
    for (const id of activeTimers) globalThis.clearTimeout(id);
    activeTimers.clear();
    Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true });
    Object.defineProperty(globalThis, 'Element', { value: prevElement, configurable: true });
    Object.defineProperty(globalThis, 'HTMLElement', { value: prevHTMLElement, configurable: true });
  };

  return {
    viewport,
    commentNode,
    topEl,
    transformWrites,
    willChangeWrites,
    flushRaf,
    dispatchWindow,
    teardown,
    stats: () => ({
      progressCalls,
      popCalls,
      settleCalls,
      cancelTimersCalls,
      cancelSnapCalls,
      progressOffsets,
    }),
  };
}

test('vertical comment scroll must never call preventDefault or mutate topEl transform/willChange', () => {
  const h = createHarness();
  try {
    const start = makeTouchEvent('touchstart', 180, 500, h.commentNode, true);
    h.viewport.dispatch('touchstart', start);
    assert.equal(start.defaultPrevented, false);

    // Next animation frame fires while finger has just landed / barely moved
    h.flushRaf();

    // Natural one-handed thumb start often drifts +3px right before accelerating vertically
    const move1 = makeTouchEvent('touchmove', 184, 499, h.commentNode, true);
    h.viewport.dispatch('touchmove', move1);
    assert.equal(
      move1.defaultPrevented,
      false,
      'early jitter touchmove must NOT call preventDefault (would permanently kill native vertical scroll)',
    );

    const move2 = makeTouchEvent('touchmove', 185, 486, h.commentNode, true);
    h.viewport.dispatch('touchmove', move2);
    assert.equal(move2.defaultPrevented, false);

    const end = makeTouchEvent('touchend', 185, 420, h.commentNode, true);
    h.dispatchWindow('touchend', end);

    assert.deepEqual(
      h.transformWrites,
      [],
      'vertical scrolling must NOT promote/demote topEl transform mid-touch',
    );
    assert.deepEqual(
      h.willChangeWrites,
      [],
      'vertical scrolling must NOT toggle topEl willChange mid-touch',
    );
    assert.equal(h.stats().progressCalls, 0);
  } finally {
    h.teardown();
  }
});

test('touching comments while push-in animation is finishing must NOT lock horizontal drag', () => {
  const h = createHarness({ topLeftPx: 28, isPushing: true });
  try {
    const start = makeTouchEvent('touchstart', 190, 520, h.commentNode, true);
    h.viewport.dispatch('touchstart', start);
    assert.equal(start.defaultPrevented, false);

    const move = makeTouchEvent('touchmove', 190, 480, h.commentNode, true);
    h.viewport.dispatch('touchmove', move);
    assert.equal(
      move.defaultPrevented,
      false,
      'touching during push-in must NOT engage caughtMidFlight and block vertical scroll',
    );
    assert.equal(h.stats().progressCalls, 0);
  } finally {
    h.teardown();
  }
});

test('once browser has committed to native scroll (cancelable=false), swipe must NOT hijack gesture', () => {
  const h = createHarness();
  try {
    h.viewport.dispatch('touchstart', makeTouchEvent('touchstart', 180, 500, h.commentNode, true));
    const move = makeTouchEvent('touchmove', 200, 498, h.commentNode, false);
    h.viewport.dispatch('touchmove', move);
    assert.equal(h.stats().progressCalls, 0);
    assert.deepEqual(h.transformWrites, []);
  } finally {
    h.teardown();
  }
});

test('explicit mid-screen horizontal swipe-back still engages smoothly from 0px and triggers pop', () => {
  const h = createHarness();
  try {
    h.viewport.dispatch('touchstart', makeTouchEvent('touchstart', 120, 420, h.commentNode, true));
    const lockMove = makeTouchEvent('touchmove', 132, 422, h.commentNode, true);
    h.viewport.dispatch('touchmove', lockMove);
    assert.equal(lockMove.defaultPrevented, true);

    const dragMove = makeTouchEvent('touchmove', 280, 424, h.commentNode, true);
    h.viewport.dispatch('touchmove', dragMove);
    assert.equal(dragMove.defaultPrevented, true);

    h.dispatchWindow('touchend', makeTouchEvent('touchend', 280, 424, h.commentNode, true));

    assert.equal(h.stats().progressOffsets[0], 0, 'first engaged frame starts cleanly at 0px');
    assert.ok(h.stats().progressOffsets[1] >= 140);
    assert.equal(h.stats().popCalls, 1);
  } finally {
    h.teardown();
  }
});
