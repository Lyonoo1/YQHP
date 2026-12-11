import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { computeModalViewportLayout, type ModalViewportLayout } from '../lib/visualViewport';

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
  const baselineHeightRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerHeight : 0,
  );
  const baselineWidthRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerWidth : 0,
  );
  const onKeyboardChangeRef = useRef(onKeyboardChange);
  onKeyboardChangeRef.current = onKeyboardChange;
  const scheduleFocusSyncRef = useRef<(() => void) | null>(null);

  const [isKeyboardOpen, setIsKeyboardOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const vv = window.visualViewport;
    return computeModalViewportLayout({
      layoutHeight: window.innerHeight,
      visualHeight: vv?.height ?? window.innerHeight,
      visualOffsetTop: vv?.offsetTop ?? 0,
      baselineHeight: window.innerHeight,
    }).isKeyboardOpen;
  });
  const prevKeyboardOpenRef = useRef<boolean>(isKeyboardOpen);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    let rafId = 0;
    const timers: number[] = [];
    let lastAppliedLock = false;
    let lastAppliedTop = -1;
    let lastAppliedHeight = -1;
    let lastAppliedKbd = false;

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
      if (Math.abs(curW - baselineWidthRef.current) > 40) {
        baselineWidthRef.current = curW;
        baselineHeightRef.current = curH;
      } else if (curH > baselineHeightRef.current) {
        baselineHeightRef.current = curH;
      }

      const next = computeModalViewportLayout({
        layoutHeight: curH,
        visualHeight: vv?.height ?? curH,
        visualOffsetTop: vv?.offsetTop ?? 0,
        baselineHeight: baselineHeightRef.current,
      });

      applyBackdropBox(next);

      if (prevKeyboardOpenRef.current !== next.isKeyboardOpen) {
        prevKeyboardOpenRef.current = next.isKeyboardOpen;
        setIsKeyboardOpen(next.isKeyboardOpen);
        onKeyboardChangeRef.current?.(next.isKeyboardOpen);
        if (!next.isKeyboardOpen && (window.scrollY > 0 || (vv?.offsetTop ?? 0) > 1)) {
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

    const handleVisibilityOrPageShow = () => {
      if (document.visibilityState !== 'hidden') {
        scheduleFocusSync();
      }
    };

    scheduleFocusSyncRef.current = scheduleFocusSync;
    sync();
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('focusin', scheduleFocusSync);
    window.addEventListener('focusout', scheduleFocusSync);
    window.addEventListener('pageshow', handleVisibilityOrPageShow);
    document.addEventListener('visibilitychange', handleVisibilityOrPageShow);

    return () => {
      scheduleFocusSyncRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      for (const t of timers) window.clearTimeout(t);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('focusin', scheduleFocusSync);
      window.removeEventListener('focusout', scheduleFocusSync);
      window.removeEventListener('pageshow', handleVisibilityOrPageShow);
      document.removeEventListener('visibilitychange', handleVisibilityOrPageShow);
    };
  }, [backdropRef, applyKeyboardTopPadding]);

  const triggerViewportSync = useCallback(() => {
    scheduleFocusSyncRef.current?.();
  }, []);

  return {
    isKeyboardOpen,
    triggerViewportSync,
  };
}
