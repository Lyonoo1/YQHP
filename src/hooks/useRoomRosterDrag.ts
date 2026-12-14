import { useCallback, useEffect, useRef, useState } from 'react';
import type { RoomRepositionTarget } from '../shared/scoring';
import type { RoomSlotMember, RoomStarterTeamSlot } from '../shared/types';

export interface ActiveRosterDrag {
  roomId: string;
  member: RoomSlotMember;
  pointerX: number;
  pointerY: number;
  offsetX: number;
  offsetY: number;
  cardWidth: number;
  hoverTarget: RoomRepositionTarget | null;
  hoverKey: string | null;
  hoverMode: 'move' | 'swap' | null;
}

interface PendingDrag {
  roomId: string;
  member: RoomSlotMember;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  cardWidth: number;
  timerId: number | null;
}

interface UseRoomRosterDragOptions {
  onDrop: (
    roomId: string,
    sourceUserId: string,
    target: RoomRepositionTarget,
  ) => void;
  canDropOnBenchZone?: (
    roomId: string,
    sourceUserId: string,
    side: 'red' | 'blue',
  ) => boolean;
}

const TOUCH_LONG_PRESS_MS = 300;
const TOUCH_CANCEL_MOVE_PX = 8;
const MOUSE_DRAG_THRESHOLD_PX = 6;

export function getDropTargetKey(target: RoomRepositionTarget): string {
  if (target.kind === 'starter') {
    return `starter:${target.team}:${target.slotIndex}`;
  }
  if (target.kind === 'bench_member') {
    return `bench_member:${target.targetUserId}`;
  }
  return `bench_zone:${target.side}`;
}

export function useRoomRosterDrag({
  onDrop,
  canDropOnBenchZone,
}: UseRoomRosterDragOptions) {
  const [activeDrag, setActiveDrag] = useState<ActiveRosterDrag | null>(null);
  const activeDragRef = useRef<ActiveRosterDrag | null>(null);
  const pendingRef = useRef<PendingDrag | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;
  const canDropOnBenchZoneRef = useRef(canDropOnBenchZone);
  canDropOnBenchZoneRef.current = canDropOnBenchZone;

  const setDragState = useCallback((next: ActiveRosterDrag | null) => {
    activeDragRef.current = next;
    setActiveDrag(next);
  }, []);

  const hitTestTarget = useCallback(
    (
      clientX: number,
      clientY: number,
      roomId: string,
      sourceUserId: string,
    ): {
      target: RoomRepositionTarget | null;
      key: string | null;
      mode: 'move' | 'swap' | null;
    } => {
      if (typeof document === 'undefined' || !document.elementsFromPoint) {
        return { target: null, key: null, mode: null };
      }
      const elements = document.elementsFromPoint(clientX, clientY);
      let fallbackBenchZone: { side: 'red' | 'blue' } | null = null;

      for (const el of elements) {
        if (!(el instanceof HTMLElement)) continue;
        const dropEl = el.closest<HTMLElement>('[data-drop-room]');
        if (!dropEl) continue;
        if (dropEl.dataset.dropRoom !== roomId) continue;

        const kind = dropEl.dataset.dropKind;
        if (kind === 'starter') {
          const team = dropEl.dataset.dropTeam as RoomStarterTeamSlot | undefined;
          const slotIdx = Number(dropEl.dataset.dropSlot);
          const occupantId = dropEl.dataset.dropUser || '';
          if (team && Number.isInteger(slotIdx) && slotIdx >= 0) {
            if (occupantId === sourceUserId) {
              return { target: null, key: null, mode: null };
            }
            const target: RoomRepositionTarget = {
              kind: 'starter',
              team,
              slotIndex: slotIdx,
            };
            return {
              target,
              key: getDropTargetKey(target),
              mode: occupantId ? 'swap' : 'move',
            };
          }
        } else if (kind === 'bench_member') {
          const targetUserId = dropEl.dataset.dropUser || '';
          if (targetUserId) {
            if (targetUserId === sourceUserId) {
              return { target: null, key: null, mode: null };
            }
            const target: RoomRepositionTarget = {
              kind: 'bench_member',
              targetUserId,
            };
            return {
              target,
              key: getDropTargetKey(target),
              mode: 'swap',
            };
          }
        } else if (kind === 'bench_zone' && !fallbackBenchZone) {
          const side = dropEl.dataset.dropSide;
          if (side === 'red' || side === 'blue') {
            fallbackBenchZone = { side };
          }
        }
      }

      if (fallbackBenchZone) {
        const allowed = canDropOnBenchZoneRef.current
          ? canDropOnBenchZoneRef.current(roomId, sourceUserId, fallbackBenchZone.side)
          : true;
        if (allowed) {
          const target: RoomRepositionTarget = {
            kind: 'bench_zone',
            side: fallbackBenchZone.side,
          };
          return {
            target,
            key: getDropTargetKey(target),
            mode: 'move',
          };
        }
      }

      return { target: null, key: null, mode: null };
    },
    [],
  );

  const clearPending = useCallback(() => {
    const p = pendingRef.current;
    if (p?.timerId != null) {
      window.clearTimeout(p.timerId);
    }
    pendingRef.current = null;
  }, []);

  const activatePendingDrag = useCallback(
    (p: PendingDrag, clientX: number, clientY: number) => {
      if (p.timerId != null) {
        window.clearTimeout(p.timerId);
      }
      pendingRef.current = null;
      suppressClickUntilRef.current = Date.now() + 400;
      if (p.pointerType !== 'mouse' && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(15);
        } catch {
          // Ignore unsupported vibration errors
        }
      }
      const hit = hitTestTarget(clientX, clientY, p.roomId, p.member.userId);
      setDragState({
        roomId: p.roomId,
        member: p.member,
        pointerX: clientX,
        pointerY: clientY,
        offsetX: p.offsetX,
        offsetY: p.offsetY,
        cardWidth: p.cardWidth,
        hoverTarget: hit.target,
        hoverKey: hit.key,
        hoverMode: hit.mode,
      });
    },
    [hitTestTarget, setDragState],
  );

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const active = activeDragRef.current;
      if (active) {
        const hit = hitTestTarget(e.clientX, e.clientY, active.roomId, active.member.userId);
        setDragState({
          ...active,
          pointerX: e.clientX,
          pointerY: e.clientY,
          hoverTarget: hit.target,
          hoverKey: hit.key,
          hoverMode: hit.mode,
        });
        return;
      }

      const pending = pendingRef.current;
      if (!pending || pending.pointerId !== e.pointerId) return;

      const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
      if (pending.pointerType === 'mouse') {
        if (dist >= MOUSE_DRAG_THRESHOLD_PX) {
          activatePendingDrag(pending, e.clientX, e.clientY);
        }
      } else if (dist > TOUCH_CANCEL_MOVE_PX) {
        // User is scrolling on touch device before long-press threshold
        clearPending();
      }
    };

    const handlePointerEnd = () => {
      const active = activeDragRef.current;
      if (active) {
        suppressClickUntilRef.current = Date.now() + 350;
        const { roomId, member, hoverTarget } = active;
        setDragState(null);
        if (hoverTarget) {
          onDropRef.current(roomId, member.userId, hoverTarget);
        }
      }
      clearPending();
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (activeDragRef.current) {
        e.preventDefault();
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
      window.removeEventListener('touchmove', handleTouchMove);
      clearPending();
    };
  }, [activatePendingDrag, clearPending, hitTestTarget, setDragState]);

  const startCardPointerDown = useCallback(
    (
      e: React.PointerEvent<HTMLElement>,
      roomId: string,
      member: RoomSlotMember,
      enabled: boolean,
    ) => {
      if (!enabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('[data-no-drag="true"]')) return;

      clearPending();
      const rect = e.currentTarget.getBoundingClientRect();
      const pending: PendingDrag = {
        roomId,
        member,
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
        cardWidth: Math.min(Math.max(rect.width, 132), 220),
        timerId: null,
      };
      pending.timerId = window.setTimeout(() => {
        if (pendingRef.current === pending) {
          activatePendingDrag(pending, pending.startX, pending.startY);
        }
      }, TOUCH_LONG_PRESS_MS);
      pendingRef.current = pending;
    },
    [activatePendingDrag, clearPending],
  );

  const shouldSuppressClick = useCallback(() => {
    return Boolean(activeDragRef.current) || Date.now() < suppressClickUntilRef.current;
  }, []);

  return {
    activeDrag,
    startCardPointerDown,
    shouldSuppressClick,
  };
}
