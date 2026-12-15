import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachWeChatKeyboardScrollReset,
  isEditableActiveElement,
  isEditableElement,
} from './useWeChatKeyboardScrollReset';

class MockTextArea {}
class MockSelect {}
class MockInput {
  type: string;
  constructor(type: string) {
    this.type = type;
  }
}

interface MockTimerEntry {
  id: number;
  fn: () => void;
  delay: number;
}

function createMockBrowserHarness(userAgent: string) {
  const winListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const vvListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  let nextTimerId = 1;
  const timers = new Map<number, MockTimerEntry>();
  const scrollCalls: Array<[number, number]> = [];
  const visualViewport = {
    height: 852,
    offsetTop: 0,
    addEventListener(type: string, fn: (...args: unknown[]) => void) {
      if (!vvListeners.has(type)) vvListeners.set(type, new Set());
      vvListeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (...args: unknown[]) => void) {
      vvListeners.get(type)?.delete(fn);
    },
    dispatch(type: string) {
      for (const fn of [...(vvListeners.get(type) ?? [])]) fn();
    },
  };

  const mockWindow = {
    innerWidth: 393,
    innerHeight: 852,
    visualViewport,
    scrollTo(x: number, y: number) {
      scrollCalls.push([x, y]);
    },
    setTimeout(fn: () => void, delay: number) {
      const id = nextTimerId++;
      timers.set(id, { id, fn, delay });
      return id;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
    addEventListener(type: string, fn: (...args: unknown[]) => void) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (...args: unknown[]) => void) {
      winListeners.get(type)?.delete(fn);
    },
    dispatch(type: string, event: unknown = {}) {
      for (const fn of [...(winListeners.get(type) ?? [])]) fn(event);
    },
  };

  const body = {};
  const docEl = {};
  const mockDocument = {
    body,
    documentElement: docEl,
    activeElement: body as unknown,
  };

  const flushTimers = () => {
    const entries = [...timers.values()].sort((a, b) => a.delay - b.delay);
    timers.clear();
    for (const entry of entries) {
      entry.fn();
    }
  };

  return {
    mockWindow,
    mockDocument,
    visualViewport,
    scrollCalls,
    timers,
    winListeners,
    vvListeners,
    flushTimers,
    userAgent,
  };
}

function withMockBrowser<T>(
  harness: ReturnType<typeof createMockBrowserHarness>,
  fn: () => T,
): T {
  const g = globalThis as Record<string, unknown>;
  const origWin = g.window;
  const origDoc = g.document;
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origTextarea = g.HTMLTextAreaElement;
  const origSelect = g.HTMLSelectElement;
  const origInput = g.HTMLInputElement;

  try {
    g.window = harness.mockWindow;
    g.document = harness.mockDocument;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: harness.userAgent, maxTouchPoints: 5 },
    });
    g.HTMLTextAreaElement = MockTextArea;
    g.HTMLSelectElement = MockSelect;
    g.HTMLInputElement = MockInput;
    return fn();
  } finally {
    if (origWin === undefined) delete g.window;
    else g.window = origWin;
    if (origDoc === undefined) delete g.document;
    else g.document = origDoc;
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    if (origTextarea === undefined) delete g.HTMLTextAreaElement;
    else g.HTMLTextAreaElement = origTextarea;
    if (origSelect === undefined) delete g.HTMLSelectElement;
    else g.HTMLSelectElement = origSelect;
    if (origInput === undefined) delete g.HTMLInputElement;
    else g.HTMLInputElement = origInput;
  }
}

test('isEditableActiveElement distinguishes keyboard-summoning controls from non-editable elements', () => {
  const g = globalThis as Record<string, unknown>;
  const origDoc = g.document;
  const origTextarea = g.HTMLTextAreaElement;
  const origSelect = g.HTMLSelectElement;
  const origInput = g.HTMLInputElement;

  try {
    // SSR / no document
    delete g.document;
    assert.equal(isEditableActiveElement(), false);

    g.HTMLTextAreaElement = MockTextArea;
    g.HTMLSelectElement = MockSelect;
    g.HTMLInputElement = MockInput;

    const body = {};
    const docEl = {};

    g.document = { body, documentElement: docEl, activeElement: null };
    assert.equal(isEditableActiveElement(), false);

    g.document = { body, documentElement: docEl, activeElement: body };
    assert.equal(isEditableActiveElement(), false);

    g.document = { body, documentElement: docEl, activeElement: docEl };
    assert.equal(isEditableActiveElement(), false);

    g.document = { body, documentElement: docEl, activeElement: new MockTextArea() };
    assert.equal(isEditableActiveElement(), true);

    g.document = { body, documentElement: docEl, activeElement: new MockSelect() };
    assert.equal(isEditableActiveElement(), true);

    for (const editableType of ['text', 'TEXT', 'search', 'password', 'email', 'number', 'tel', 'url']) {
      g.document = { body, documentElement: docEl, activeElement: new MockInput(editableType) };
      assert.equal(isEditableActiveElement(), true, `input type=${editableType} should be editable`);
    }

    for (const nonKeyboardType of ['button', 'SUBMIT', 'checkbox', 'file', 'hidden', 'radio', 'range', 'submit']) {
      g.document = { body, documentElement: docEl, activeElement: new MockInput(nonKeyboardType) };
      assert.equal(
        isEditableActiveElement(),
        false,
        `input type=${nonKeyboardType} should not be treated as keyboard editable`,
      );
    }

    g.document = { body, documentElement: docEl, activeElement: { isContentEditable: true } };
    assert.equal(isEditableActiveElement(), true);

    g.document = { body, documentElement: docEl, activeElement: { isContentEditable: false } };
    assert.equal(isEditableActiveElement(), false);
    assert.equal(isEditableElement(null), false);
  } finally {
    if (origDoc === undefined) delete g.document;
    else g.document = origDoc;
    if (origTextarea === undefined) delete g.HTMLTextAreaElement;
    else g.HTMLTextAreaElement = origTextarea;
    if (origSelect === undefined) delete g.HTMLSelectElement;
    else g.HTMLSelectElement = origSelect;
    if (origInput === undefined) delete g.HTMLInputElement;
    else g.HTMLInputElement = origInput;
  }
});

test('attachWeChatKeyboardScrollReset is a strict no-op outside iOS WeChat / WeCom', () => {
  const nonIOSWeChatUAs = [
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36 MicroMessenger/8.0.50',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Version/26.1 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/128.0 Safari/537.36',
  ];
  for (const ua of nonIOSWeChatUAs) {
    const h = createMockBrowserHarness(ua);
    withMockBrowser(h, () => {
      const cleanup = attachWeChatKeyboardScrollReset();
      assert.equal(h.winListeners.size, 0, `expected zero window listeners for ${ua}`);
      assert.equal(h.vvListeners.size, 0, `expected zero visualViewport listeners for ${ua}`);
      cleanup();
    });
  }
});

test('attachWeChatKeyboardScrollReset resets scroll on editable blur, skips focus switches, and catches modal unmount without focusout', () => {
  const iosWeChatUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.56';
  const h = createMockBrowserHarness(iosWeChatUA);

  withMockBrowser(h, () => {
    const cleanup = attachWeChatKeyboardScrollReset();
    const inputA = new MockInput('text');
    const inputB = new MockInput('text');
    const button = new MockInput('button');

    // 1. Blurring a non-editable button when keyboard was never open does not schedule timers
    h.mockDocument.activeElement = h.mockDocument.body;
    h.mockWindow.dispatch('focusout', { target: button });
    assert.equal(h.timers.size, 0);
    assert.equal(h.scrollCalls.length, 0);

    // 2. Switching focus from inputA -> inputB cancels reset timers and never calls scrollTo
    h.mockDocument.activeElement = inputB;
    h.mockWindow.dispatch('focusout', { target: inputA });
    assert.equal(h.timers.size, 2);
    h.mockWindow.dispatch('focusin', { target: inputB });
    assert.equal(h.timers.size, 0);
    h.flushTimers();
    assert.equal(h.scrollCalls.length, 0);

    // 3. Blurring editable inputB to body triggers 120ms & 320ms window.scrollTo(0, 0)
    h.mockDocument.activeElement = h.mockDocument.body;
    h.mockWindow.dispatch('focusout', { target: inputB });
    assert.equal(h.timers.size, 2);
    h.flushTimers();
    assert.deepEqual(h.scrollCalls, [
      [0, 0],
      [0, 0],
    ]);

    // 4. Modal closes/unmounts while input was focused (no focusout fired!):
    // visualViewport shrinks (keyboard open) then restores (keyboard closed) -> resets immediately + follow-ups
    h.scrollCalls.length = 0;
    h.mockDocument.activeElement = inputA;
    h.visualViewport.height = 482;
    h.visualViewport.dispatch('resize');
    assert.equal(h.scrollCalls.length, 0);

    // Unmount destroys focused node (activeElement falls back to body) without firing focusout
    h.mockDocument.activeElement = h.mockDocument.body;
    h.visualViewport.height = 852;
    h.visualViewport.dispatch('resize');
    assert.deepEqual(h.scrollCalls, [[0, 0]]);
    assert.equal(h.timers.size, 2);
    h.flushTimers();
    assert.deepEqual(h.scrollCalls, [
      [0, 0],
      [0, 0],
      [0, 0],
    ]);

    // 5. Cleanup cancels pending timers and detaches all listeners
    h.scrollCalls.length = 0;
    h.mockWindow.dispatch('focusout', { target: inputA });
    assert.equal(h.timers.size, 2);
    cleanup();
    assert.equal(h.timers.size, 0);
    assert.equal(h.winListeners.get('focusin')?.size ?? 0, 0);
    assert.equal(h.winListeners.get('focusout')?.size ?? 0, 0);
    assert.equal(h.vvListeners.get('resize')?.size ?? 0, 0);
  });
});
