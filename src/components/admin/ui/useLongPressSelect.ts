import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

export interface UseLongPressSelectOptions {
  delayMs?: number;
  moveThresholdPx?: number;
}

export interface UseLongPressSelectResult {
  selectedIds: Set<string>;
  selecting: boolean;
  selectedCount: number;
  isSelected: (id: string) => boolean;
  toggle: (id: string) => void;
  selectAll: (ids: string[]) => void;
  clear: () => void;
  getPressHandlers: (
    id: string,
    canSelect?: boolean,
  ) => {
    onPointerDown: (e: React.PointerEvent) => void;
    onPointerMove: (e: React.PointerEvent) => void;
    onPointerUp: (e: React.PointerEvent) => void;
    onPointerCancel: () => void;
    onPointerLeave: () => void;
    onContextMenu: (e: React.MouseEvent) => void;
  };
  consumeLongPress: () => boolean;
}

interface ActivePressState {
  pointerId: number | undefined;
  id: string;
  startX: number;
  startY: number;
  active: boolean;
}

export function useLongPressSelect(
  options: UseLongPressSelectOptions = {},
): UseLongPressSelectResult {
  const delayMs = options.delayMs ?? 450;
  const moveThresholdPx = options.moveThresholdPx ?? 10;

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressRef = useRef<ActivePressState | null>(null);
  const longPressTriggeredRef = useRef(false);

  const clearPressTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const clearResetTimer = useCallback(() => {
    if (resetTimerRef.current !== null) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  const scheduleFlagReset = useCallback(() => {
    if (!longPressTriggeredRef.current) return;
    clearResetTimer();
    resetTimerRef.current = setTimeout(() => {
      longPressTriggeredRef.current = false;
      resetTimerRef.current = null;
    }, 80);
  }, [clearResetTimer]);

  const cancelPress = useCallback(() => {
    clearPressTimer();
    if (pressRef.current) {
      pressRef.current.active = false;
      pressRef.current = null;
    }
    if (longPressTriggeredRef.current) {
      scheduleFlagReset();
    }
  }, [clearPressTimer, scheduleFlagReset]);

  useEffect(() => {
    return () => {
      clearPressTimer();
      clearResetTimer();
    };
  }, [clearPressTimer, clearResetTimer]);

  const isSelected = useCallback(
    (id: string) => selectedIds.has(id),
    [selectedIds],
  );

  const toggle = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const selectAll = useCallback((ids: string[]) => {
    setSelectedIds(new Set(ids));
  }, []);

  const clear = useCallback(() => {
    setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()));
  }, []);

  const consumeLongPress = useCallback(() => {
    if (!longPressTriggeredRef.current) {
      return false;
    }
    longPressTriggeredRef.current = false;
    clearResetTimer();
    return true;
  }, [clearResetTimer]);

  const getPressHandlers = useCallback(
    (id: string, canSelect = true) => ({
      onPointerDown: (e: React.PointerEvent) => {
        if (!canSelect) return;
        if (
          e.pointerType === 'mouse' &&
          typeof e.button === 'number' &&
          e.button !== 0
        ) {
          return;
        }

        clearPressTimer();
        clearResetTimer();
        longPressTriggeredRef.current = false;

        pressRef.current = {
          pointerId: e.pointerId,
          id,
          startX: e.clientX,
          startY: e.clientY,
          active: true,
        };

        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          const current = pressRef.current;
          if (!current || !current.active || current.id !== id) {
            return;
          }
          current.active = false;
          longPressTriggeredRef.current = true;

          if (
            typeof navigator !== 'undefined' &&
            typeof navigator.vibrate === 'function'
          ) {
            try {
              navigator.vibrate(10);
            } catch {
              // Ignore vibration errors in unsupported environments
            }
          }

          setSelectedIds((prev) => {
            if (prev.has(id)) return prev;
            const next = new Set(prev);
            next.add(id);
            return next;
          });
        }, delayMs);
      },

      onPointerMove: (e: React.PointerEvent) => {
        const current = pressRef.current;
        if (!current || !current.active) return;
        if (
          e.pointerId !== undefined &&
          current.pointerId !== undefined &&
          current.pointerId !== e.pointerId
        ) {
          return;
        }

        const dx = e.clientX - current.startX;
        const dy = e.clientY - current.startY;
        if (Math.hypot(dx, dy) > moveThresholdPx) {
          cancelPress();
        }
      },

      onPointerUp: (e: React.PointerEvent) => {
        const current = pressRef.current;
        if (
          current &&
          (e.pointerId === undefined ||
            current.pointerId === undefined ||
            current.pointerId === e.pointerId)
        ) {
          cancelPress();
        } else if (longPressTriggeredRef.current) {
          scheduleFlagReset();
        }
      },

      onPointerCancel: () => {
        cancelPress();
      },

      onPointerLeave: () => {
        cancelPress();
      },

      onContextMenu: (e: React.MouseEvent) => {
        if (canSelect) {
          e.preventDefault();
        }
      },
    }),
    [
      cancelPress,
      clearPressTimer,
      clearResetTimer,
      delayMs,
      moveThresholdPx,
      scheduleFlagReset,
    ],
  );

  return {
    selectedIds,
    selecting: selectedIds.size > 0,
    selectedCount: selectedIds.size,
    isSelected,
    toggle,
    selectAll,
    clear,
    getPressHandlers,
    consumeLongPress,
  };
}
