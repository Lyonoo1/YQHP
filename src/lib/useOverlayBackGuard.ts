import { useEffect, useRef } from 'react';

interface OverlayStackEntry {
  id: string;
  close: () => void;
  closeByGesture: () => void;
  canClose: () => boolean;
}

const overlayStack: OverlayStackEntry[] = [];
let sentinelPushed = false;
let pendingSentinelPopTimer: number | null = null;
let backFallbackTimer: number | null = null;
let ignoringPopCount = 0;
let seq = 0;
let listenerBound = false;

function cancelPendingSentinelPop(): void {
  if (pendingSentinelPopTimer !== null) {
    window.clearTimeout(pendingSentinelPopTimer);
    pendingSentinelPopTimer = null;
  }
}

function clearBackFallbackTimer(): void {
  if (backFallbackTimer !== null) {
    window.clearTimeout(backFallbackTimer);
    backFallbackTimer = null;
  }
}

function pushSentinel(): void {
  if (sentinelPushed || typeof window === 'undefined' || !window.history?.pushState) return;
  // Wait for any in-flight history.back() to settle before pushing a new sentinel so the
  // browser history pointer never drifts forward and leaks entries.
  if (ignoringPopCount > 0) return;
  try {
    window.history.pushState({ yqhpOverlay: 'sentinel' }, '');
    sentinelPushed = true;
  } catch {
    // Ignore restricted history environments
  }
}

function scheduleSentinelPop(): void {
  if (overlayStack.length > 0 || !sentinelPushed || pendingSentinelPopTimer !== null) return;
  pendingSentinelPopTimer = window.setTimeout(() => {
    pendingSentinelPopTimer = null;
    if (overlayStack.length > 0 || !sentinelPushed) return;
    sentinelPushed = false;
    ignoringPopCount += 1;
    clearBackFallbackTimer();
    backFallbackTimer = window.setTimeout(() => {
      backFallbackTimer = null;
      ignoringPopCount = 0;
      if (overlayStack.length > 0 && !sentinelPushed) {
        pushSentinel();
      }
    }, 300);
    try {
      window.history.back();
    } catch {
      ignoringPopCount = Math.max(0, ignoringPopCount - 1);
      clearBackFallbackTimer();
    }
  }, 0);
}

function handleGlobalPopState(): void {
  if (ignoringPopCount > 0) {
    ignoringPopCount -= 1;
    if (ignoringPopCount === 0) {
      clearBackFallbackTimer();
      if (overlayStack.length > 0 && !sentinelPushed) {
        pushSentinel();
      }
    }
    return;
  }

  // The browser just consumed our sentinel history entry.
  sentinelPushed = false;
  cancelPendingSentinelPop();

  const top = overlayStack[overlayStack.length - 1];
  if (!top) return;
  if (!top.canClose()) {
    // Overlay is busy (e.g. submitting): swallow the back action by restoring the sentinel entry.
    pushSentinel();
    return;
  }
  overlayStack.pop();
  if (overlayStack.length > 0) {
    // Keep a single sentinel active for remaining nested overlays.
    pushSentinel();
  }
  top.close();
}

function ensurePopStateListener(): void {
  if (listenerBound || typeof window === 'undefined') return;
  window.addEventListener('popstate', handleGlobalPopState);
  listenerBound = true;
}

// --- Edge-swipe: replace iOS native "page slides away" back animation with a finger-following dismiss ---
// Two modes, chosen by the topmost dialog's panel:
//  - sheet   ([data-sheet-panel])  : bottom sheet follows the finger downward, backdrop fades to 90%.
//  - page    ([data-overlay-page]) : full-screen page follows the finger to the right (WeChat style) at >=90% opacity.
const EDGE_ZONE_PX = 24;
const ENGAGE_DX = 6;
const DRAG_RATIO = 2.2; // sheet mode: px of downward travel per px of rightward finger travel
const DISMISS_DX = 80; // sheet mode threshold
const PAGE_DISMISS_RATIO = 0.3; // page mode threshold, fraction of page width
const DISMISS_VELOCITY = 0.5; // px/ms
const CLOSE_ANIM_MS = 200;
const SPRING_BACK_MS = 220;
const MIN_SWIPE_OPACITY = 0.9;

function computeSwipeOpacity(offset: number, extent: number): string {
  const safeExtent = extent > 0 ? extent : 1;
  const ratio = Math.min(1, Math.max(0, offset / safeExtent));
  return String(Number((1 - ratio * (1 - MIN_SWIPE_OPACITY)).toFixed(3)));
}

interface EdgeTracking {
  x: number;
  y: number;
  id: number;
  engaged: boolean;
  dx: number;
  samples: Array<{ x: number; t: number }>;
  panel: HTMLElement | null;
  backdrop: HTMLElement | null;
  horizontal: boolean;
  extent: number; // sheet height (sheet mode) or page width (page mode)
  prevPanelTransition: string;
  prevPanelTransform: string;
  prevBackdropTransition: string;
  prevBackdropOpacity: string;
}

let edgeListenersBound = false;
let edgeTracking: EdgeTracking | null = null;
let edgeClosing = false;

function closeTopOverlayByGesture(): void {
  const top = overlayStack[overlayStack.length - 1];
  // Effect cleanup will pop the single sentinel entry once the stack becomes empty.
  top?.closeByGesture();
}

/** Topmost [role=dialog] by z-index, DOM order as tie-breaker. */
function findTopDialog(): HTMLElement | null {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
  let best: HTMLElement | null = null;
  let bestZ = -Infinity;
  for (const el of dialogs) {
    const z = Number.parseInt(window.getComputedStyle(el).zIndex, 10) || 0;
    if (z >= bestZ) {
      best = el;
      bestZ = z;
    }
  }
  return best;
}

function onEdgeTouchStart(e: TouchEvent): void {
  if (edgeClosing || overlayStack.length === 0 || e.touches.length !== 1) return;
  const t = e.touches[0];
  if (t.clientX > EDGE_ZONE_PX) return;
  // Blocks iOS native swipe-back animation (listener must be non-passive).
  if (e.cancelable) e.preventDefault();
  if (!overlayStack[overlayStack.length - 1].canClose()) return; // busy overlay: block native back, don't animate

  const backdrop = findTopDialog();
  const pagePanel = backdrop?.querySelector<HTMLElement>('[data-overlay-page="true"]') ?? null;
  const panel = pagePanel ?? backdrop?.querySelector<HTMLElement>('[data-sheet-panel="true"]') ?? null;
  const horizontal = Boolean(pagePanel);
  const rect = panel?.getBoundingClientRect();
  edgeTracking = {
    x: t.clientX,
    y: t.clientY,
    id: t.identifier,
    engaged: false,
    dx: 0,
    samples: [{ x: t.clientX, t: performance.now() }],
    panel,
    backdrop,
    horizontal,
    extent: (horizontal ? rect?.width : rect?.height) || (horizontal ? window.innerWidth : 480),
    prevPanelTransition: panel?.style.transition ?? '',
    prevPanelTransform: panel?.style.transform ?? '',
    prevBackdropTransition: backdrop?.style.transition ?? '',
    prevBackdropOpacity: backdrop?.style.opacity ?? '',
  };
}

function onEdgeTouchMove(e: TouchEvent): void {
  const s = edgeTracking;
  if (!s) return;
  const t = Array.from(e.touches).find((it) => it.identifier === s.id);
  if (!t) return;
  const dx = t.clientX - s.x;
  const dy = t.clientY - s.y;
  if (e.cancelable) e.preventDefault();

  if (!s.engaged) {
    if (dx < ENGAGE_DX || dx < Math.abs(dy)) return;
    s.engaged = true;
    if (s.panel) s.panel.style.transition = 'none';
    if (s.backdrop) s.backdrop.style.transition = 'none';
  }

  s.dx = Math.max(0, dx);
  const now = performance.now();
  s.samples.push({ x: t.clientX, t: now });
  while (s.samples.length > 2 && now - s.samples[0].t > 100) s.samples.shift();

  if (!s.panel) return;
  if (s.horizontal) {
    const offset = Math.min(s.dx, s.extent);
    s.panel.style.transform = `translate3d(${offset}px, 0, 0)`;
    if (s.backdrop) s.backdrop.style.opacity = computeSwipeOpacity(offset, s.extent);
  } else {
    const offset = Math.min(s.dx * DRAG_RATIO, s.extent);
    s.panel.style.transform = `translate3d(0, ${offset}px, 0)`;
    if (s.backdrop) s.backdrop.style.opacity = computeSwipeOpacity(offset, s.extent);
  }
}

function springBack(s: EdgeTracking): void {
  const { panel, backdrop } = s;
  if (panel) {
    panel.style.transition = `transform ${SPRING_BACK_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`;
    panel.style.transform = 'translate3d(0, 0, 0)';
  }
  if (backdrop) {
    backdrop.style.transition = `opacity ${SPRING_BACK_MS}ms ease-out`;
    backdrop.style.opacity = '1';
  }
  window.setTimeout(() => {
    if (panel) {
      panel.style.transition = s.prevPanelTransition;
      panel.style.transform = s.prevPanelTransform;
    }
    if (backdrop) {
      backdrop.style.transition = s.prevBackdropTransition;
      backdrop.style.opacity = s.prevBackdropOpacity;
    }
  }, SPRING_BACK_MS + 20);
}

function onEdgeTouchEnd(e: TouchEvent): void {
  const s = edgeTracking;
  edgeTracking = null;
  if (!s || !s.engaged) return;

  let velocity = 0;
  if (s.samples.length >= 2) {
    const first = s.samples[0];
    const last = s.samples[s.samples.length - 1];
    const dt = last.t - first.t;
    if (dt > 0) velocity = (last.x - first.x) / dt;
  }

  const distanceThreshold = s.horizontal ? s.extent * PAGE_DISMISS_RATIO : DISMISS_DX;
  const shouldDismiss =
    e.type !== 'touchcancel' && (s.dx >= distanceThreshold || velocity >= DISMISS_VELOCITY);

  if (!shouldDismiss) {
    springBack(s);
    return;
  }

  edgeClosing = true;
  if (s.panel) {
    s.panel.style.transition = `transform ${CLOSE_ANIM_MS}ms ease-out`;
    s.panel.style.transform = s.horizontal ? 'translate3d(100%, 0, 0)' : 'translate3d(0, 100%, 0)';
  }
  if (s.backdrop) {
    s.backdrop.style.transition = `opacity ${CLOSE_ANIM_MS}ms ease-out`;
    s.backdrop.style.opacity = String(MIN_SWIPE_OPACITY);
  }
  // Overlays without an animatable panel → close right away.
  window.setTimeout(
    () => {
      edgeClosing = false;
      closeTopOverlayByGesture();
    },
    s.panel ? CLOSE_ANIM_MS : 0,
  );
}

function ensureEdgeListeners(): void {
  if (edgeListenersBound || typeof window === 'undefined') return;
  window.addEventListener('touchstart', onEdgeTouchStart, { passive: false });
  window.addEventListener('touchmove', onEdgeTouchMove, { passive: false });
  window.addEventListener('touchend', onEdgeTouchEnd);
  window.addEventListener('touchcancel', onEdgeTouchEnd);
  edgeListenersBound = true;
}

export interface OverlayHistorySentinelEnv {
  isIOS?: boolean;
  isWeChat?: boolean;
  userAgent?: string;
  maxTouchPoints?: number;
}

/**
 * Determines whether overlay back-guard should push a sentinel `window.history` entry.
 *
 * iOS WeChat / WeCom WKWebView reveals a persistent native bottom `< >` navigation bar as soon as
 * `WKWebView.canGoBack || canGoForward` becomes true (and keeps it visible even after
 * `history.back()` because `canGoForward` turns true). Skipping the history sentinel ONLY on
 * iOS WeChat / WeCom prevents that bottom bar from ever appearing while keeping our custom JS
 * left-edge swipe, `<` back button, drag handle, and backdrop close fully functional.
 * Android (including Android WeChat), iOS Safari, Standalone PWA, and desktop keep the sentinel.
 */
export function shouldUseHistorySentinel(env?: OverlayHistorySentinelEnv): boolean {
  const ua =
    env?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
  const maxTouchPoints =
    env?.maxTouchPoints ??
    (typeof navigator !== 'undefined' && typeof navigator.maxTouchPoints === 'number'
      ? navigator.maxTouchPoints
      : 0);
  const isIOS =
    env?.isIOS ??
    (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1));
  const isWeChat = env?.isWeChat ?? /MicroMessenger|wxwork/i.test(ua);
  return !(isIOS && isWeChat);
}

/**
 * Intercepts mobile/WeChat back swipe or hardware back button while an overlay
 * (drawer/sheet/modal) is open so the top-most overlay closes instead of exiting
 * the web app. Supports nested overlays via a global LIFO stack backed by a
 * single sentinel history entry (preventing WebKit from coalescing rapid
 * history.back() calls and leaking stale history entries).
 *
 * On iOS WeChat / WeCom, history sentinel pushing is skipped so the native
 * bottom `< >` toolbar is never triggered; custom JS edge-swipe handling stays active.
 */
export function useOverlayBackGuard(
  isOpen: boolean,
  onClose: () => void,
  canClose: () => boolean = () => true,
): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const canCloseRef = useRef(canClose);
  canCloseRef.current = canClose;

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') {
      return;
    }

    const useHistory = shouldUseHistorySentinel() && Boolean(window.history?.pushState);

    if (useHistory) {
      ensurePopStateListener();
      cancelPendingSentinelPop();
    }
    ensureEdgeListeners();

    const id = `ov_${++seq}_${Date.now().toString(36)}`;

    const entry: OverlayStackEntry = {
      id,
      close: () => {
        onCloseRef.current();
      },
      closeByGesture: () => {
        onCloseRef.current();
      },
      canClose: () => canCloseRef.current(),
    };

    overlayStack.push(entry);
    if (useHistory) {
      pushSentinel();
    }

    return () => {
      const idx = overlayStack.findIndex((item) => item.id === id);
      if (idx !== -1) {
        overlayStack.splice(idx, 1);
      }
      if (useHistory && overlayStack.length === 0 && sentinelPushed) {
        scheduleSentinelPop();
      }
    };
  }, [isOpen]);
}
