import { useEffect, useRef } from 'react';

interface OverlayStackEntry {
  id: string;
  close: () => void;
  closeByGesture: () => void;
}

const overlayStack: OverlayStackEntry[] = [];
let ignoringPopCount = 0;
let seq = 0;
let listenerBound = false;

function handleGlobalPopState(): void {
  if (ignoringPopCount > 0) {
    ignoringPopCount -= 1;
    return;
  }
  const top = overlayStack.pop();
  if (top) {
    top.close();
  }
}

function ensurePopStateListener(): void {
  if (listenerBound || typeof window === 'undefined') return;
  window.addEventListener('popstate', handleGlobalPopState);
  listenerBound = true;
}

// --- Edge-swipe: replace iOS native "page slides away" back animation with a finger-following sheet dismiss ---
const EDGE_ZONE_PX = 24;
const ENGAGE_DX = 6;
const DRAG_RATIO = 2.2; // px of downward sheet travel per px of rightward finger travel
const DISMISS_DX = 80;
const DISMISS_VELOCITY = 0.5; // px/ms
const CLOSE_ANIM_MS = 200;
const SPRING_BACK_MS = 220;

interface EdgeTracking {
  x: number;
  y: number;
  id: number;
  engaged: boolean;
  dx: number;
  samples: Array<{ x: number; t: number }>;
  panel: HTMLElement | null;
  backdrop: HTMLElement | null;
  sheetHeight: number;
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
  // Not marked closedByPop → effect cleanup will pop the pushed history entry silently.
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

  const backdrop = findTopDialog();
  const panel = backdrop?.querySelector<HTMLElement>('[data-sheet-panel="true"]') ?? null;
  edgeTracking = {
    x: t.clientX,
    y: t.clientY,
    id: t.identifier,
    engaged: false,
    dx: 0,
    samples: [{ x: t.clientX, t: performance.now() }],
    panel,
    backdrop,
    sheetHeight: panel?.getBoundingClientRect().height || 480,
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

  if (s.panel) {
    const offset = Math.min(s.dx * DRAG_RATIO, s.sheetHeight);
    s.panel.style.transform = `translate3d(0, ${offset}px, 0)`;
    if (s.backdrop) s.backdrop.style.opacity = String(Math.max(0, 1 - offset / s.sheetHeight));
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

  const shouldDismiss =
    e.type !== 'touchcancel' && (s.dx >= DISMISS_DX || velocity >= DISMISS_VELOCITY);

  if (!shouldDismiss) {
    springBack(s);
    return;
  }

  edgeClosing = true;
  if (s.panel) {
    s.panel.style.transition = `transform ${CLOSE_ANIM_MS}ms ease-out`;
    s.panel.style.transform = 'translate3d(0, 100%, 0)';
  }
  if (s.backdrop) {
    s.backdrop.style.transition = `opacity ${CLOSE_ANIM_MS}ms ease-out`;
    s.backdrop.style.opacity = '0';
  }
  // Overlays without a [data-sheet-panel] have nothing to animate → close right away.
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

/**
 * Intercepts mobile/WeChat back swipe or hardware back button while an overlay
 * (drawer/sheet/modal) is open so the top-most overlay closes instead of exiting
 * the web app. Supports nested overlays via a global LIFO stack.
 */
export function useOverlayBackGuard(isOpen: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined' || !window.history?.pushState) {
      return;
    }

    ensurePopStateListener();
    ensureEdgeListeners();

    const id = `ov_${++seq}_${Date.now().toString(36)}`;
    let closedByPop = false;

    const entry: OverlayStackEntry = {
      id,
      close: () => {
        closedByPop = true;
        onCloseRef.current();
      },
      closeByGesture: () => {
        onCloseRef.current();
      },
    };

    overlayStack.push(entry);
    try {
      window.history.pushState({ yqhpOverlay: id }, '');
    } catch {
      // Ignore restricted history environments
    }

    return () => {
      const idx = overlayStack.findIndex((item) => item.id === id);
      if (idx !== -1) {
        overlayStack.splice(idx, 1);
      }
      if (!closedByPop) {
        ignoringPopCount += 1;
        try {
          window.history.back();
        } catch {
          ignoringPopCount = Math.max(0, ignoringPopCount - 1);
        }
      }
    };
  }, [isOpen]);
}
