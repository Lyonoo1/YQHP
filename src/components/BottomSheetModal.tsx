import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  computeBackdropOpacity,
  computeDragOffset,
  shouldActivateVerticalDrag,
  shouldDismissSheet,
} from '../lib/sheetDrag';

interface BottomSheetModalProps {
  ariaLabel: string;
  onClose: () => void;
  children: React.ReactNode;
  zIndexClass?: string;
  panelClassName?: string;
  showHandle?: boolean;
  dismissDisabled?: boolean;
}

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, [role="button"], [role="tab"]';

function hasScrolledAncestor(target: HTMLElement | null, boundary: HTMLElement | null): boolean {
  let node = target;
  while (node && node !== boundary) {
    if (node.scrollTop > 1) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * 通用底部弹窗容器：支持顶部把手/标题栏及内容滚到顶部时向下滑动关闭（兼容触屏与鼠标拖拽），
 * 同时支持点击遮罩层与按 ESC 关闭。
 */
export const BottomSheetModal: React.FC<BottomSheetModalProps> = ({
  ariaLabel,
  onClose,
  children,
  zIndexClass = 'z-50',
  panelClassName = 'w-full max-w-[460px] max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-3 pb-6 shadow-2xl flex flex-col',
  showHandle = true,
  dismissDisabled = false,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeCalledRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);

  const [offsetY, setOffsetY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isClosing, setIsClosing] = useState(false);

  const dragStateRef = useRef<{
    active: boolean;
    engaged: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    fromHandle: boolean;
    samples: Array<{ y: number; t: number }>;
  }>({
    active: false,
    engaged: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    fromHandle: false,
    samples: [],
  });

  const triggerAnimatedClose = useCallback(() => {
    if (dismissDisabled || closeCalledRef.current) return;
    closeCalledRef.current = true;
    setIsDragging(false);
    setIsClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      onClose();
    }, 175);
  }, [dismissDisabled, onClose]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !dismissDisabled) {
        triggerAnimatedClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dismissDisabled, triggerAnimatedClose]);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const state = dragStateRef.current;
      if (!state.active || e.pointerId !== state.pointerId) return;

      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;

      if (!state.engaged) {
        if (dy < -6) {
          // 用户向上滑动（正常浏览内容），立即放弃下拉关闭追踪
          state.active = false;
          return;
        }
        if (!shouldActivateVerticalDrag(dx, dy)) {
          return;
        }
        if (!state.fromHandle && hasScrolledAncestor(e.target as HTMLElement | null, panelRef.current)) {
          state.active = false;
          return;
        }
        state.engaged = true;
        setIsDragging(true);
      }

      if (e.cancelable) {
        e.preventDefault();
      }

      const nextOffset = computeDragOffset(dy);
      setOffsetY(nextOffset);

      const now = performance.now();
      state.samples.push({ y: e.clientY, t: now });
      while (state.samples.length > 2 && now - state.samples[0].t > 100) {
        state.samples.shift();
      }
    };

    const finishDrag = (e: PointerEvent) => {
      const state = dragStateRef.current;
      if (!state.active || e.pointerId !== state.pointerId) return;
      const wasEngaged = state.engaged;
      const samples = state.samples;
      const finalOffset = computeDragOffset(e.clientY - state.startY);

      state.active = false;
      state.engaged = false;
      state.pointerId = -1;
      state.samples = [];

      if (!wasEngaged) return;

      let velocityY = 0;
      if (samples.length >= 2) {
        const first = samples[0];
        const last = samples[samples.length - 1];
        const dt = last.t - first.t;
        if (dt > 0) {
          velocityY = (last.y - first.y) / dt;
        }
      }

      const sheetHeight = panelRef.current?.getBoundingClientRect().height ?? 480;
      if (shouldDismissSheet({ offsetY: finalOffset, sheetHeight, velocityY })) {
        triggerAnimatedClose();
      } else {
        setIsDragging(false);
        setOffsetY(0);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
    };
  }, [triggerAnimatedClose]);

  const handlePanelPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dismissDisabled || isClosing) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    const isExplicitHandle = Boolean(target?.closest('[data-sheet-handle="true"]'));

    if (!isExplicitHandle && target?.closest(INTERACTIVE_SELECTOR)) {
      return;
    }

    const fromHeaderZone =
      isExplicitHandle || Boolean(target?.closest('[data-sheet-drag-zone="true"]'));

    if (!fromHeaderZone && hasScrolledAncestor(target, panelRef.current)) {
      return;
    }

    dragStateRef.current = {
      active: true,
      engaged: false,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      fromHandle: fromHeaderZone,
      samples: [{ y: e.clientY, t: performance.now() }],
    };
  };

  const sheetHeight = panelRef.current?.getBoundingClientRect().height ?? 480;
  const backdropOpacity = isClosing ? 0 : computeBackdropOpacity(offsetY, sheetHeight);

  const panelTransform = isClosing
    ? 'translate3d(0, 100%, 0)'
    : offsetY > 0
      ? `translate3d(0, ${offsetY}px, 0)`
      : 'translate3d(0, 0, 0)';

  const panelTransition = isDragging
    ? 'none'
    : isClosing
      ? 'transform 175ms ease-out'
      : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px]`}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      style={{
        opacity: backdropOpacity,
        transition: isDragging ? 'none' : 'opacity 180ms ease-out',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !dismissDisabled) {
          triggerAnimatedClose();
        }
      }}
    >
      <div
        ref={panelRef}
        onPointerDown={handlePanelPointerDown}
        data-sheet-panel="true"
        className={panelClassName}
        style={{
          transform: panelTransform,
          transition: panelTransition,
          willChange: isDragging || isClosing ? 'transform' : undefined,
        }}
      >
        {showHandle && (
          <div
            data-sheet-handle="true"
            className="w-full pt-1 pb-2.5 flex justify-center cursor-grab active:cursor-grabbing touch-none select-none shrink-0"
            title="向下滑动关闭"
          >
            <div className="w-10 h-1 bg-[#D8DCE2] rounded-full" />
          </div>
        )}
        {children}
      </div>
    </div>
  );
};
