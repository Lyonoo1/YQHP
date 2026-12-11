import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import {
  computeModalViewportLayout,
  hasIOSFilePickerOpenedInSession,
  isIOSAccessoryInsetRecovered,
  isIOSDevice,
  isIOSSafariFloatingAccessoryBrowser,
  isIPadDevice,
  isStandalonePWA,
  isWeChatBrowser,
  recordIOSKeyboardHeightDrop,
  resolveSessionBaselineHeight,
  subscribeIOSFilePickerOpened,
  type ModalViewportLayout,
} from '../lib/visualViewport';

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

function isEditableActiveElement(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement) {
    return false;
  }
  if (active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) {
    return true;
  }
  if (active instanceof HTMLInputElement) {
    return !NON_KEYBOARD_INPUT_TYPES.has(active.type);
  }
  return (active as HTMLElement).isContentEditable === true;
}

/**
 * Reactively tracks whether an `<input type="file">` native picker has been opened in this
 * session, allowing iOS Standalone PWA overlays to compensate once WebKit enters its post-PHPicker
 * visualViewport desync state.
 */
export function useIOSFilePickerOpened(): boolean {
  return useSyncExternalStore(
    subscribeIOSFilePickerOpened,
    hasIOSFilePickerOpenedInSession,
    () => false,
  );
}

/**
 * Reactively tracks whether post-picker keyboard measurements on iOS Standalone PWA confirmed
 * that WebKit resumed subtracting the (~60px) accessory bar from `visualViewport.height`.
 */
export function useIOSAccessoryInsetRecovered(): boolean {
  return useSyncExternalStore(
    subscribeIOSFilePickerOpened,
    isIOSAccessoryInsetRecovered,
    () => false,
  );
}

interface UseVisualViewportLockOptions {
  backdropRef: RefObject<HTMLDivElement | null>;
  /**
   * When true, sets `paddingTop = max(env(safe-area-inset-top, 0px), 8px)` on the locked backdrop
   * while the keyboard is open (used by BottomSheetModal).
   */
  applyKeyboardTopPadding?: boolean;
  onKeyboardChange?: (isOpen: boolean) => void;
}

interface UseVisualViewportLockResult {
  isKeyboardOpen: boolean;
  triggerViewportSync: () => void;
}

/**
 * Synchronizes a fixed modal/overlay backdrop directly to `window.visualViewport` via DOM style
 * mutations inside `requestAnimationFrame` — zero React re-renders during scroll or pixel-level
 * viewport shifts, triggering React state updates ONLY on `isKeyboardOpen` edge transitions.
 */
export function useVisualViewportLock({
  backdropRef,
  applyKeyboardTopPadding = false,
  onKeyboardChange,
}: UseVisualViewportLockOptions): UseVisualViewportLockResult {
  const onKeyboardChangeRef = useRef(onKeyboardChange);
  onKeyboardChangeRef.current = onKeyboardChange;
  const scheduleFocusSyncRef = useRef<(() => void) | null>(null);

  const [isKeyboardOpen, setIsKeyboardOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const vv = window.visualViewport;
    const curW = window.innerWidth;
    const curH = window.innerHeight;
    const visualHeight = vv?.height ?? curH;
    const baselineHeight = resolveSessionBaselineHeight({
      layoutWidth: curW,
      layoutHeight: curH,
      visualHeight,
      hasEditableFocus: isEditableActiveElement(),
    });
    return computeModalViewportLayout({
      layoutHeight: curH,
      visualHeight,
      visualOffsetTop: vv?.offsetTop ?? 0,
      baselineHeight,
    }).isKeyboardOpen;
  });
  const prevKeyboardOpenRef = useRef<boolean>(isKeyboardOpen);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    let rafId = 0;
    let blurRecoveryTimer: number | null = null;
    let forceKeyboardClosed = false;
    const timers: number[] = [];
    let lastAppliedLock = false;
    let lastAppliedTop = -1;
    let lastAppliedHeight = -1;
    let lastAppliedKbd = false;

    const clearBlurRecoveryTimer = () => {
      if (blurRecoveryTimer !== null) {
        window.clearTimeout(blurRecoveryTimer);
        blurRecoveryTimer = null;
      }
    };

    const applyBackdropBox = (next: ModalViewportLayout) => {
      const el = backdropRef.current;
      if (!el) return;
      if (
        next.shouldLockViewport === lastAppliedLock &&
        next.top === lastAppliedTop &&
        next.height === lastAppliedHeight &&
        next.isKeyboardOpen === lastAppliedKbd
      ) {
        return;
      }
      lastAppliedLock = next.shouldLockViewport;
      lastAppliedTop = next.top;
      lastAppliedHeight = next.height;
      lastAppliedKbd = next.isKeyboardOpen;

      if (next.shouldLockViewport) {
        el.style.top = `${next.top}px`;
        el.style.height = `${next.height}px`;
        el.style.bottom = 'auto';
        if (applyKeyboardTopPadding) {
          el.style.paddingTop = next.isKeyboardOpen
            ? 'max(env(safe-area-inset-top, 0px), 8px)'
            : '';
        }
      } else {
        el.style.top = '';
        el.style.height = '';
        el.style.bottom = '';
        if (applyKeyboardTopPadding) {
          el.style.paddingTop = '';
        }
      }
    };

    const sync = () => {
      rafId = 0;
      const curW = window.innerWidth;
      const curH = window.innerHeight;
      const visualHeight = vv?.height ?? curH;
      const hasFocus = isEditableActiveElement();
      const baselineHeight = resolveSessionBaselineHeight({
        layoutWidth: curW,
        layoutHeight: curH,
        visualHeight,
        hasEditableFocus: hasFocus,
      });

      const rawNext = computeModalViewportLayout({
        layoutHeight: curH,
        visualHeight,
        visualOffsetTop: vv?.offsetTop ?? 0,
        baselineHeight,
      });

      if (!rawNext.isKeyboardOpen || hasFocus) {
        forceKeyboardClosed = false;
      }

      const next: ModalViewportLayout = forceKeyboardClosed
        ? {
            isKeyboardOpen: false,
            shouldLockViewport: false,
            top: 0,
            height: Math.round(curH),
          }
        : rawNext;

      if (next.isKeyboardOpen) {
        const tracksWebKitPickerInset =
          isStandalonePWA() ||
          (isIOSDevice() &&
            !isIPadDevice() &&
            !isWeChatBrowser() &&
            !isIOSSafariFloatingAccessoryBrowser());
        recordIOSKeyboardHeightDrop(
          curW,
          baselineHeight - visualHeight,
          tracksWebKitPickerInset,
          baselineHeight,
        );
      }

      applyBackdropBox(next);

      if (prevKeyboardOpenRef.current !== next.isKeyboardOpen) {
        prevKeyboardOpenRef.current = next.isKeyboardOpen;
        setIsKeyboardOpen(next.isKeyboardOpen);
        onKeyboardChangeRef.current?.(next.isKeyboardOpen);
        if (
          !next.isKeyboardOpen &&
          (window.scrollY > 0 || window.scrollX > 0 || (vv?.offsetTop ?? 0) > 1)
        ) {
          window.scrollTo(0, 0);
        }
      }
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(sync);
    };

    const scheduleFocusSync = () => {
      schedule();
      timers.push(window.setTimeout(schedule, 120));
      timers.push(window.setTimeout(schedule, 320));
      // iOS keyboard / accessory bar can settle late (e.g. after returning from the photo picker)
      timers.push(window.setTimeout(schedule, 650));
      timers.push(window.setTimeout(schedule, 1100));
    };

    const handleFocusIn = () => {
      clearBlurRecoveryTimer();
      forceKeyboardClosed = false;
      scheduleFocusSync();
    };

    const handleFocusOut = () => {
      scheduleFocusSync();
      clearBlurRecoveryTimer();
      // Guard against iOS 26 leaving visualViewport.height stuck at keyboard height after the
      // keyboard dismisses (WebKit bug), which would otherwise strand the composer mid-screen.
      blurRecoveryTimer = window.setTimeout(() => {
        blurRecoveryTimer = null;
        if (!isEditableActiveElement() && prevKeyboardOpenRef.current) {
          forceKeyboardClosed = true;
          schedule();
        }
      }, 420);
    };

    const handleVisibilityOrPageShow = () => {
      if (document.visibilityState !== 'hidden') {
        scheduleFocusSync();
      }
    };

    scheduleFocusSyncRef.current = scheduleFocusSync;
    sync();
    const unsubscribePicker = subscribeIOSFilePickerOpened(schedule);
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('focusin', handleFocusIn);
    window.addEventListener('focusout', handleFocusOut);
    window.addEventListener('pageshow', handleVisibilityOrPageShow);
    document.addEventListener('visibilitychange', handleVisibilityOrPageShow);

    return () => {
      scheduleFocusSyncRef.current = null;
      unsubscribePicker();
      clearBlurRecoveryTimer();
      if (rafId) window.cancelAnimationFrame(rafId);
      for (const t of timers) window.clearTimeout(t);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('focusout', handleFocusOut);
      window.removeEventListener('pageshow', handleVisibilityOrPageShow);
      document.removeEventListener('visibilitychange', handleVisibilityOrPageShow);
    };
  }, [backdropRef, applyKeyboardTopPadding]);

  // While the keyboard is open, iOS pans the whole page / visualViewport on swipes that are not
  // consumed by an inner scroller. The fixed overlay then slides away from the visual viewport and
  // the page behind it shows through the dimmed backdrop. Only let swipes scroll an inner element
  // that can still scroll in that direction; block everything else.
  useEffect(() => {
    const el = backdropRef.current;
    if (!isKeyboardOpen || !el) return;
    let lastY = 0;
    let startX = 0;
    let startY = 0;
    let axis: 'x' | 'y' | null = null;

    const findScrollable = (start: EventTarget | null, dy: number): HTMLElement | null => {
      let node = start instanceof Element ? (start as HTMLElement) : null;
      while (node && node !== el.parentElement) {
        if (node.scrollHeight > node.clientHeight + 1) {
          const overflowY = window.getComputedStyle(node).overflowY;
          if (overflowY === 'auto' || overflowY === 'scroll') {
            // dy > 0: finger moving down -> content scrolls up (needs scrollTop > 0)
            const canScroll =
              dy > 0
                ? node.scrollTop > 0
                : node.scrollTop + node.clientHeight < node.scrollHeight - 1;
            if (canScroll) return node;
          }
        }
        if (node === el) break;
        node = node.parentElement;
      }
      return null;
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = lastY = e.touches[0].clientY;
      axis = null;
    };
    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const x = e.touches[0].clientX;
      const y = e.touches[0].clientY;
      if (axis === null) {
        const adx = Math.abs(x - startX);
        const ady = Math.abs(y - startY);
        if (adx < 4 && ady < 4) return;
        axis = adx > ady ? 'x' : 'y';
      }
      if (axis === 'x') return;
      const dy = y - lastY;
      lastY = y;
      if (dy === 0) return;
      if (!findScrollable(e.target, dy) && e.cancelable) {
        e.preventDefault();
      }
    };

    el.addEventListener('touchstart', handleTouchStart, { passive: true });
    el.addEventListener('touchmove', handleTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchstart', handleTouchStart);
      el.removeEventListener('touchmove', handleTouchMove);
    };
  }, [backdropRef, isKeyboardOpen]);

  const triggerViewportSync = useCallback(() => {
    scheduleFocusSyncRef.current?.();
  }, []);

  return {
    isKeyboardOpen,
    triggerViewportSync,
  };
}
