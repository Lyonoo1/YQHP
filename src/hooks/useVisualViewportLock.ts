import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import {
  clearSafariKeyboardViewportState,
  clearWeChatKeyboardViewportState,
  computeModalViewportLayout,
  detectViewportEnvironment,
  hasIOSFilePickerOpenedInSession,
  isIOSAccessoryInsetRecovered,
  isSafariViewportExcludingAccessory,
  isWeChatViewportExcludingAccessory,
  recordIOSKeyboardHeightDrop,
  recordSafariKeyboardViewport,
  recordWeChatKeyboardViewport,
  subscribeIOSFilePickerOpened,
  subscribeSafariViewportExcludesAccessory,
  subscribeWeChatViewportExcludesAccessory,
  type ModalViewportLayout,
} from '../lib/visualViewport';
import { isEditableActiveElement, isEditableElement } from './useWeChatKeyboardScrollReset';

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

/**
 * Reactively tracks whether iOS Safari (non-standalone tab) is currently in the "URL pill shown"
 * keyboard state where visualViewport already ends above the (^ v ✓) bar.
 */
export function useSafariViewportExcludesAccessory(): boolean {
  return useSyncExternalStore(
    subscribeSafariViewportExcludesAccessory,
    isSafariViewportExcludingAccessory,
    () => false,
  );
}

/**
 * Reactively tracks whether iOS 26+ WeChat WKWebView's keyboard-open `visualViewport` already
 * ends above the floating (^ v ✓) accessory capsule.
 */
export function useWeChatViewportExcludesAccessory(): boolean {
  return useSyncExternalStore(
    subscribeWeChatViewportExcludesAccessory,
    isWeChatViewportExcludingAccessory,
    () => false,
  );
}

export interface ViewportLockMetrics {
  visualHeight: number;
  baselineHeight: number;
  keyboardDropPx: number;
  isKeyboardOpen: boolean;
}

interface UseVisualViewportLockOptions {
  backdropRef: RefObject<HTMLDivElement | null>;
  /**
   * When true, sets `paddingTop = max(env(safe-area-inset-top, 0px), 8px)` on the locked backdrop
   * while the keyboard is open (used by BottomSheetModal).
   */
  applyKeyboardTopPadding?: boolean;
  onKeyboardChange?: (isOpen: boolean) => void;
  /** 在每次 applyBackdropBox 后的同一 rAF 帧内同步通知最新视口与键盘高度（用于零跳动原子联动） */
  onViewportMetrics?: (metrics: ViewportLockMetrics) => void;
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
  onViewportMetrics,
}: UseVisualViewportLockOptions): UseVisualViewportLockResult {
  const baselineHeightRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerHeight : 0,
  );
  const baselineWidthRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerWidth : 0,
  );
  const onKeyboardChangeRef = useRef(onKeyboardChange);
  onKeyboardChangeRef.current = onKeyboardChange;
  const onViewportMetricsRef = useRef(onViewportMetrics);
  onViewportMetricsRef.current = onViewportMetrics;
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
    let blurRecoveryTimer: number | null = null;
    let focusUnlockFallbackTimer: number | null = null;
    let forceKeyboardClosed = false;
    let stuckForceCloseMetrics: { height: number; offsetTop: number } | null = null;
    let pendingFocusUnlock = false;
    const activeTimers = new Set<number>();
    const weChatResetTimers = new Set<number>();
    let lastAppliedLock = false;
    let lastAppliedTop = -1;
    let lastAppliedHeight = -1;
    let lastAppliedKbd = false;
    const env = detectViewportEnvironment();
    const isSafariTab = env.container === 'ios26-safari';
    const isIOS26Pwa = env.container === 'ios26-pwa';
    const isIOS26WeChat = env.container === 'ios26-wechat';
    const isIOSWeChat = env.isIOS && env.isWeChat;
    const SAFARI_SETTLE_MS = 250;
    const FOCUS_UNLOCK_FALLBACK_MS = 240;
    let safariSampleHeight = -1;
    let safariSampleSince = 0;

    const clearFocusUnlockFallbackTimer = () => {
      if (focusUnlockFallbackTimer !== null) {
        window.clearTimeout(focusUnlockFallbackTimer);
        focusUnlockFallbackTimer = null;
      }
    };

    const clearStuckForceClose = () => {
      forceKeyboardClosed = false;
      pendingFocusUnlock = false;
      stuckForceCloseMetrics = null;
      clearFocusUnlockFallbackTimer();
    };

    const scheduleTimer = (fn: () => void, delayMs: number): number => {
      const id = window.setTimeout(() => {
        activeTimers.delete(id);
        fn();
      }, delayMs);
      activeTimers.add(id);
      return id;
    };

    const clearWeChatResetTimers = () => {
      for (const id of weChatResetTimers) {
        window.clearTimeout(id);
      }
      weChatResetTimers.clear();
    };

    const scheduleWeChatScrollReset = (delayMs: number) => {
      const id = window.setTimeout(() => {
        weChatResetTimers.delete(id);
        if (!isEditableActiveElement()) {
          window.scrollTo(0, 0);
        }
      }, delayMs);
      weChatResetTimers.add(id);
    };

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
      if (Math.abs(curW - baselineWidthRef.current) > 40) {
        baselineWidthRef.current = curW;
        baselineHeightRef.current = curH;
      } else if (curH > baselineHeightRef.current) {
        baselineHeightRef.current = curH;
      }

      const visualHeight = vv?.height ?? curH;
      const visualOffsetTop = vv?.offsetTop ?? 0;
      const rawNext = computeModalViewportLayout({
        layoutHeight: curH,
        visualHeight,
        visualOffsetTop,
        baselineHeight: baselineHeightRef.current,
      });

      if (!rawNext.isKeyboardOpen) {
        clearStuckForceClose();
      } else if (forceKeyboardClosed && pendingFocusUnlock && isEditableActiveElement()) {
        // After post-PHPicker forced keyboard-close, wait until visualViewport genuinely changes
        // (or the fallback timer fires) before unlocking, preventing frame-0 collapse onto a stale
        // stuck visualViewport height that flashes a blank curtain sliding up across the screen.
        const viewportMoved =
          !stuckForceCloseMetrics ||
          Math.abs(visualHeight - stuckForceCloseMetrics.height) > 4 ||
          Math.abs(visualOffsetTop - stuckForceCloseMetrics.offsetTop) > 4;
        if (viewportMoved) {
          clearStuckForceClose();
        }
      } else if (isEditableActiveElement() && !stuckForceCloseMetrics) {
        clearStuckForceClose();
      }

      const next: ModalViewportLayout = forceKeyboardClosed
        ? {
            isKeyboardOpen: false,
            shouldLockViewport: false,
            top: 0,
            height: Math.round(curH),
          }
        : rawNext;

      if (isIOS26Pwa && next.isKeyboardOpen) {
        recordIOSKeyboardHeightDrop(curW, baselineHeightRef.current - visualHeight, true);
      }

      if (isIOS26WeChat) {
        if (next.isKeyboardOpen) {
          recordWeChatKeyboardViewport(vv?.width ?? curW, baselineHeightRef.current, visualHeight);
        } else {
          clearWeChatKeyboardViewportState();
        }
      }

      if (isSafariTab) {
        if (next.isKeyboardOpen) {
          const now = Date.now();
          if (Math.abs(visualHeight - safariSampleHeight) > 2) {
            safariSampleHeight = visualHeight;
            safariSampleSince = now;
            // Re-sample once the value has had time to settle (keyboard / URL pill animation).
            scheduleTimer(schedule, SAFARI_SETTLE_MS + 60);
          }
          const sampleWidth = vv?.width ?? curW;
          const screenPortraitH =
            typeof window.screen?.height === 'number' && window.screen.height > 0
              ? window.screen.height
              : 0;
          const safariFullHeight =
            baselineHeightRef.current > sampleWidth
              ? Math.max(baselineHeightRef.current, screenPortraitH)
              : baselineHeightRef.current;
          recordSafariKeyboardViewport(
            sampleWidth,
            visualHeight,
            // Reference only from a settled, focused, full-height keyboard (drop >= 200px) so
            // animation frames or iOS stuck-viewport glitches can never become the reference.
            now - safariSampleSince >= SAFARI_SETTLE_MS &&
              isEditableActiveElement() &&
              baselineHeightRef.current - visualHeight >= 200,
            safariFullHeight,
          );
        } else {
          safariSampleHeight = -1;
          clearSafariKeyboardViewportState();
        }
      }

      applyBackdropBox(next);
      onViewportMetricsRef.current?.({
        visualHeight,
        baselineHeight: baselineHeightRef.current,
        keyboardDropPx: next.isKeyboardOpen
          ? Math.max(0, Math.round(baselineHeightRef.current - visualHeight))
          : 0,
        isKeyboardOpen: next.isKeyboardOpen,
      });

      if (prevKeyboardOpenRef.current !== next.isKeyboardOpen) {
        prevKeyboardOpenRef.current = next.isKeyboardOpen;
        setIsKeyboardOpen(next.isKeyboardOpen);
        onKeyboardChangeRef.current?.(next.isKeyboardOpen);
        if (!next.isKeyboardOpen && (isIOSWeChat || window.scrollY > 0 || (vv?.offsetTop ?? 0) > 1)) {
          window.scrollTo(0, 0);
        }
      }
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(sync);
    };

    const scheduleFocusSync = () => {
      schedule();
      scheduleTimer(schedule, 120);
      scheduleTimer(schedule, 320);
      // iOS keyboard / accessory bar can settle late (e.g. after returning from the photo picker)
      scheduleTimer(schedule, 650);
      scheduleTimer(schedule, 1100);
    };

    const handleFocusIn = () => {
      clearBlurRecoveryTimer();
      clearWeChatResetTimers();
      if (forceKeyboardClosed && stuckForceCloseMetrics) {
        pendingFocusUnlock = true;
        clearFocusUnlockFallbackTimer();
        focusUnlockFallbackTimer = window.setTimeout(() => {
          focusUnlockFallbackTimer = null;
          if (isEditableActiveElement()) {
            clearStuckForceClose();
            schedule();
          }
        }, FOCUS_UNLOCK_FALLBACK_MS);
      } else {
        clearStuckForceClose();
      }
      scheduleFocusSync();
    };

    const handleFocusOut = (event: FocusEvent) => {
      scheduleFocusSync();
      clearBlurRecoveryTimer();
      clearFocusUnlockFallbackTimer();
      pendingFocusUnlock = false;
      if (isIOSWeChat && (isEditableElement(event.target) || prevKeyboardOpenRef.current)) {
        // iOS WeChat WKWebView can leave its native scroll container offset after keyboard
        // dismissal (white bottom strip / shifted tap targets); reset once focus leaves inputs.
        clearWeChatResetTimers();
        scheduleWeChatScrollReset(140);
        scheduleWeChatScrollReset(340);
      }
      // Guard against iOS 26 leaving visualViewport.height stuck at keyboard height after the
      // keyboard dismisses (WebKit bug), which would otherwise strand the composer mid-screen.
      blurRecoveryTimer = window.setTimeout(() => {
        blurRecoveryTimer = null;
        if (!isEditableActiveElement() && prevKeyboardOpenRef.current) {
          forceKeyboardClosed = true;
          stuckForceCloseMetrics = {
            height: vv?.height ?? window.innerHeight,
            offsetTop: vv?.offsetTop ?? 0,
          };
          pendingFocusUnlock = false;
          if (env.isIOS) {
            window.scrollTo(0, 0);
          }
          schedule();
        } else if (isIOSWeChat && !isEditableActiveElement()) {
          window.scrollTo(0, 0);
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
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    window.addEventListener('focusin', handleFocusIn);
    window.addEventListener('focusout', handleFocusOut);
    window.addEventListener('pageshow', handleVisibilityOrPageShow);
    document.addEventListener('visibilitychange', handleVisibilityOrPageShow);

    return () => {
      scheduleFocusSyncRef.current = null;
      clearBlurRecoveryTimer();
      clearFocusUnlockFallbackTimer();
      clearWeChatResetTimers();
      if (isIOSWeChat && prevKeyboardOpenRef.current && !isEditableActiveElement()) {
        window.scrollTo(0, 0);
      }
      if (rafId) window.cancelAnimationFrame(rafId);
      for (const t of activeTimers) window.clearTimeout(t);
      activeTimers.clear();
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
        if (adx < 10 && ady < 10) return;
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
