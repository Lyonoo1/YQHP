import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { markIOSFilePickerOpened } from '../lib/visualViewport';

interface UseImagePickerGuardOptions {
  fileInputRef: RefObject<HTMLInputElement | null>;
  onPickStart?: () => void;
  onPickChange?: () => void;
  onPickCancel?: () => void;
  onViewportResync?: () => void;
}

interface UseImagePickerGuardResult {
  isPickingImage: boolean;
  /**
   * Triggers `fileInputRef.current?.click()` synchronously inside the native user click gesture
   * without calling `blur()` on any textarea, while shielding overlays and composer expansion
   * until `change`, native `cancel`, or foreground return settles.
   */
  triggerFilePick: () => void;
  /** Call at the start of `<input type="file" onChange={...} />`. */
  markFileChangeHandled: (hasFiles: boolean) => void;
}

const FOREGROUND_CANCEL_GRACE_MS = 600;
const POINTER_RESUME_MIN_ELAPSED_MS = 450;
const POINTER_CANCEL_GRACE_MS = 180;

/**
 * Coordinates the native OS photo-picker lifecycle across iOS Safari, WeChat WKWebView,
 * Standalone PWA, Android, and desktop browsers.
 */
export function useImagePickerGuard({
  fileInputRef,
  onPickStart,
  onPickChange,
  onPickCancel,
  onViewportResync,
}: UseImagePickerGuardOptions): UseImagePickerGuardResult {
  const [isPickingImage, setIsPickingImage] = useState(false);
  const isPickingRef = useRef(false);
  const pickStartedAtRef = useRef(0);
  const fallbackTimerRef = useRef<number | null>(null);

  const callbacksRef = useRef({
    onPickStart,
    onPickChange,
    onPickCancel,
    onViewportResync,
  });
  callbacksRef.current = {
    onPickStart,
    onPickChange,
    onPickCancel,
    onViewportResync,
  };

  const clearFallbackTimer = useCallback(() => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  const finishAsCancel = useCallback(() => {
    clearFallbackTimer();
    if (!isPickingRef.current) return;
    isPickingRef.current = false;
    setIsPickingImage(false);
    callbacksRef.current.onPickCancel?.();
    callbacksRef.current.onViewportResync?.();
  }, [clearFallbackTimer]);

  const markFileChangeHandled = useCallback(
    (hasFiles: boolean) => {
      clearFallbackTimer();
      markIOSFilePickerOpened();
      const wasPicking = isPickingRef.current;
      isPickingRef.current = false;
      setIsPickingImage(false);
      if (hasFiles) {
        callbacksRef.current.onPickChange?.();
      } else if (wasPicking) {
        callbacksRef.current.onPickCancel?.();
      }
    },
    [clearFallbackTimer],
  );

  const triggerFilePick = useCallback(() => {
    const input = fileInputRef.current;
    if (!input) return;
    clearFallbackTimer();
    markIOSFilePickerOpened();
    isPickingRef.current = true;
    pickStartedAtRef.current = Date.now();
    setIsPickingImage(true);
    callbacksRef.current.onPickStart?.();
    // Must invoke synchronously within the native user click gesture (never blur textarea first).
    input.click();
  }, [clearFallbackTimer, fileInputRef]);

  // Listen to native HTMLInputElement `cancel` event (supported in iOS 16.4+ Safari/WKWebView & Chrome)
  useEffect(() => {
    const input = fileInputRef.current;
    if (!input) return;
    const handleNativeCancel = () => {
      finishAsCancel();
    };
    input.addEventListener('cancel', handleNativeCancel);
    return () => {
      input.removeEventListener('cancel', handleNativeCancel);
    };
  }, [fileInputRef, finishAsCancel]);

  // Return-to-foreground fallback for WeChat WKWebView / older browsers where `cancel` may not fire
  useEffect(() => {
    if (!isPickingImage || typeof window === 'undefined') return;

    const scheduleCancelFallback = (delayMs: number) => {
      clearFallbackTimer();
      fallbackTimerRef.current = window.setTimeout(() => {
        fallbackTimerRef.current = null;
        finishAsCancel();
      }, delayMs);
    };

    const handleWindowFocus = () => {
      if (!isPickingRef.current) return;
      // On iOS WebKit, window `focus` fires slightly before `input.onchange` delivers selected files.
      scheduleCancelFallback(FOREGROUND_CANCEL_GRACE_MS);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isPickingRef.current) {
        scheduleCancelFallback(FOREGROUND_CANCEL_GRACE_MS);
      }
    };

    const handlePointerDown = () => {
      if (!isPickingRef.current) return;
      if (Date.now() - pickStartedAtRef.current >= POINTER_RESUME_MIN_ELAPSED_MS) {
        scheduleCancelFallback(POINTER_CANCEL_GRACE_MS);
      }
    };

    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pointerdown', handlePointerDown, true);

    return () => {
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [isPickingImage, clearFallbackTimer, finishAsCancel]);

  useEffect(() => {
    return () => {
      clearFallbackTimer();
    };
  }, [clearFallbackTimer]);

  return {
    isPickingImage,
    triggerFilePick,
    markFileChangeHandled,
  };
}
