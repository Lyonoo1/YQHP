import { useEffect, useRef } from 'react';

interface OverlayStackEntry {
  id: string;
  close: () => void;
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

    const id = `ov_${++seq}_${Date.now().toString(36)}`;
    let closedByPop = false;

    const entry: OverlayStackEntry = {
      id,
      close: () => {
        closedByPop = true;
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
