import { useEffect } from 'react';
import { isIOSDevice, isWeChatBrowser } from '../lib/viewportEnv';
import { computeModalViewportLayout } from '../lib/visualViewport';

const NON_KEYBOARD_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/**
 * Returns whether the given DOM node can summon a software keyboard.
 */
export function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  if (typeof document !== 'undefined' && (target === document.body || target === document.documentElement)) {
    return false;
  }
  if (
    (typeof HTMLTextAreaElement !== 'undefined' && target instanceof HTMLTextAreaElement) ||
    (typeof HTMLSelectElement !== 'undefined' && target instanceof HTMLSelectElement)
  ) {
    return true;
  }
  if (typeof HTMLInputElement !== 'undefined' && target instanceof HTMLInputElement) {
    return !NON_KEYBOARD_INPUT_TYPES.has((target.type || '').toLowerCase());
  }
  return (target as HTMLElement).isContentEditable === true;
}

/**
 * Returns whether the currently focused element can summon a software keyboard.
 */
export function isEditableActiveElement(): boolean {
  if (typeof document === 'undefined') return false;
  return isEditableElement(document.activeElement);
}

/**
 * Attaches the global iOS WeChat / WeCom WKWebView keyboard-dismiss scroll reset listeners.
 * Returns a cleanup callback. Completely no-op outside iOS WeChat / WeCom.
 *
 * Handles both:
 * 1. `focusout` from editable controls (e.g. main-page search bar, dining note, detail composer).
 * 2. `visualViewport.resize` keyboard open -> closed transitions, covering modals that unmount
 *    while focused (e.g. RateCommentSheet / AuthModal submitting via Enter) where WebKit may not
 *    fire `focusout` before destroying the input node.
 */
export function attachWeChatKeyboardScrollReset(): () => void {
  if (typeof window === 'undefined') return () => {};
  if (!isIOSDevice() || !isWeChatBrowser()) return () => {};

  const timers = new Set<number>();
  let baselineWidth = window.innerWidth;
  let baselineHeight = window.innerHeight;
  let wasKeyboardOpen = false;

  const clearTimers = () => {
    for (const id of timers) {
      window.clearTimeout(id);
    }
    timers.clear();
  };

  const resetIfIdle = () => {
    if (!isEditableActiveElement()) {
      window.scrollTo(0, 0);
    }
  };

  const scheduleReset = (delayMs: number) => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      resetIfIdle();
    }, delayMs);
    timers.add(id);
  };

  const triggerResetSequence = (immediate: boolean) => {
    clearTimers();
    if (immediate) {
      resetIfIdle();
    }
    scheduleReset(120);
    scheduleReset(320);
  };

  const handleFocusIn = () => {
    clearTimers();
  };

  const handleFocusOut = (event: FocusEvent) => {
    if (!isEditableElement(event.target) && !wasKeyboardOpen) return;
    triggerResetSequence(false);
  };

  const handleViewportResize = () => {
    const curW = window.innerWidth;
    const curH = window.innerHeight;
    if (Math.abs(curW - baselineWidth) > 40) {
      baselineWidth = curW;
      baselineHeight = curH;
    } else if (curH > baselineHeight) {
      baselineHeight = curH;
    }

    const vv = window.visualViewport;
    const layout = computeModalViewportLayout({
      layoutHeight: curH,
      visualHeight: vv?.height ?? curH,
      visualOffsetTop: vv?.offsetTop ?? 0,
      baselineHeight,
    });

    if (wasKeyboardOpen && !layout.isKeyboardOpen) {
      triggerResetSequence(true);
    }
    wasKeyboardOpen = layout.isKeyboardOpen;
  };

  const vv = window.visualViewport;
  handleViewportResize();
  window.addEventListener('focusin', handleFocusIn);
  window.addEventListener('focusout', handleFocusOut);
  vv?.addEventListener('resize', handleViewportResize);
  window.addEventListener('resize', handleViewportResize);

  return () => {
    clearTimers();
    window.removeEventListener('focusin', handleFocusIn);
    window.removeEventListener('focusout', handleFocusOut);
    vv?.removeEventListener('resize', handleViewportResize);
    window.removeEventListener('resize', handleViewportResize);
  };
}

/**
 * Global fallback for iOS WeChat / WeCom WKWebView keyboard dismissal.
 */
export function useWeChatKeyboardScrollReset(): void {
  useEffect(() => attachWeChatKeyboardScrollReset(), []);
}
