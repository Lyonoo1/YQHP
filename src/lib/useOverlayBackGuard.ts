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

// --- Edge-swipe: replace iOS native "page slides away" back animation with a plain overlay close ---
const EDGE_ZONE_PX = 24;
const EDGE_CLOSE_DX = 56;
let edgeListenersBound = false;
let edgeTracking: { x: number; y: number; id: number } | null = null;

function closeTopOverlayByGesture(): void {
  const top = overlayStack[overlayStack.length - 1];
  // Not marked closedByPop → effect cleanup will pop the pushed history entry silently.
  top?.closeByGesture();
}

function onEdgeTouchStart(e: TouchEvent): void {
  if (overlayStack.length === 0 || e.touches.length !== 1) return;
  const t = e.touches[0];
  if (t.clientX > EDGE_ZONE_PX) return;
  // Blocks iOS native swipe-back animation (listener must be non-passive).
  if (e.cancelable) e.preventDefault();
  edgeTracking = { x: t.clientX, y: t.clientY, id: t.identifier };
}

function onEdgeTouchMove(e: TouchEvent): void {
  if (!edgeTracking) return;
  const t = Array.from(e.touches).find((it) => it.identifier === edgeTracking!.id);
  if (!t) return;
  const dx = t.clientX - edgeTracking.x;
  const dy = t.clientY - edgeTracking.y;
  if (e.cancelable) e.preventDefault();
  if (dx >= EDGE_CLOSE_DX && dx > Math.abs(dy) * 1.5) {
    edgeTracking = null;
    closeTopOverlayByGesture();
  }
}

function onEdgeTouchEnd(): void {
  edgeTracking = null;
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
