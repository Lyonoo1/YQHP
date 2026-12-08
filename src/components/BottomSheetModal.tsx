import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  computeBackdropOpacity,
  computeDragOffset,
  shouldActivateVerticalDrag,
  shouldDismissSheet,
} from '../lib/sheetDrag';
import {
  computeModalViewportLayout,
  type ModalViewportLayout,
} from '../lib/visualViewport';
import { useOverlayBackGuard } from '../lib/useOverlayBackGuard';

interface BottomSheetModalProps {
  ariaLabel: string;
  onClose: () => void;
  children: React.ReactNode;
  zIndexClass?: string;
  panelClassName?: string;
  showHandle?: boolean;
  dismissDisabled?: boolean;
  dragDisabled?: boolean;
  onDismissAttempt?: () => void;
  onKeyboardChange?: (isOpen: boolean) => void;
}

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, [role="button"], [role="tab"]';

let activeSheetLockCount = 0;
let lockedMainEl: HTMLElement | null = null;
let lockedMainPrevOverflowY = '';

function acquireMainScrollLock(): () => void {
  if (typeof document === 'undefined') return () => {};
  if (activeSheetLockCount === 0) {
    const main = document.querySelector<HTMLElement>('main');
    if (main) {
      lockedMainEl = main;
      lockedMainPrevOverflowY = main.style.overflowY;
      main.style.overflowY = 'hidden';
    }
  }
  activeSheetLockCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeSheetLockCount = Math.max(0, activeSheetLockCount - 1);
    if (activeSheetLockCount === 0 && lockedMainEl) {
      lockedMainEl.style.overflowY = lockedMainPrevOverflowY;
      lockedMainEl = null;
      lockedMainPrevOverflowY = '';
    }
  };
}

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

function isPointerOnVerticalScrollbar(
  target: HTMLElement | null,
  boundary: HTMLElement | null,
  clientX: number,
): boolean {
  let node = target;
  while (node && node !== boundary) {
    if (node.scrollHeight > node.clientHeight + 1) {
      const style = window.getComputedStyle(node);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
        const rect = node.getBoundingClientRect();
        if (clientX >= rect.left + node.clientLeft + node.clientWidth) {
          return true;
        }
      }
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * 全项目统一弹窗容器（见 PROJECT_GUIDELINES.md）：
 * - 项目中所有弹窗均须复用本组件，统一走同一套遮罩、进出场动效、手势下拉与系统返回拦截逻辑；
 * - 遵循项目风格规范：弹窗内部不放置右上角 `X` 关闭按钮图标，统一通过下拉手柄、点击遮罩、ESC 键、
 *   边缘右滑返回或底部操作按钮关闭；
 * - 通过双帧 requestAnimationFrame 调度进场过渡并缓存高度，消除挂载与高度变化时的布局抖动；
 * - 下拉手势位移使用 requestAnimationFrame 节流直接写入 GPU transform（零中间 React 重渲染）。
 */
export const BottomSheetModal: React.FC<BottomSheetModalProps> = ({
  ariaLabel,
  onClose,
  children,
  zIndexClass = 'z-50',
  panelClassName = 'w-full max-w-[460px] max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-3 pb-6 shadow-2xl flex flex-col overflow-hidden',
  showHandle = true,
  dismissDisabled = false,
  dragDisabled = false,
  onDismissAttempt,
  onKeyboardChange,
}) => {
  const dismissDisabledRef = useRef(dismissDisabled);
  dismissDisabledRef.current = dismissDisabled;
  const onDismissAttemptRef = useRef(onDismissAttempt);
  onDismissAttemptRef.current = onDismissAttempt;

  // 所有底部弹窗统一接管系统返回手势/返回键(边缘右滑跟手关闭)。
  // 始终注册(避免 dismissDisabled 切换时重复 pushState/back 的竞态),不可关闭时由 canClose 拦截。
  useOverlayBackGuard(true, onClose, () => !dismissDisabled);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const sheetHeightRef = useRef<number>(480);
  const closeCalledRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const pendingOffsetRef = useRef<number>(0);
  const baselineHeightRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerHeight : 0,
  );
  const baselineWidthRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerWidth : 0,
  );
  const prevKeyboardOpenRef = useRef<boolean>(false);

  const [isEntered, setIsEntered] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [viewportLayout, setViewportLayout] = useState<ModalViewportLayout>(() => {
    if (typeof window === 'undefined') {
      return { isKeyboardOpen: false, shouldLockViewport: false, top: 0, height: 0 };
    }
    const vv = window.visualViewport;
    return computeModalViewportLayout({
      layoutHeight: window.innerHeight,
      visualHeight: vv?.height ?? window.innerHeight,
      visualOffsetTop: vv?.offsetTop ?? 0,
      baselineHeight: window.innerHeight,
    });
  });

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

  // 弹窗打开期间锁定底层 <main> 滚动，防止短弹窗/滚动边界触发背景穿透滚动
  useEffect(() => {
    return acquireMainScrollLock();
  }, []);

  // 双帧 requestAnimationFrame 进场 + 异步测量高度，避免挂载首帧同步 reflow 引起的抖动
  useEffect(() => {
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      const measured = panelRef.current?.getBoundingClientRect().height;
      if (measured && measured > 0) {
        sheetHeightRef.current = measured;
      }
      raf2 = window.requestAnimationFrame(() => {
        setIsEntered(true);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, []);

  // 使用 rAF 节流的 ResizeObserver 追踪内容高度变化，避免拖拽时同步测量抖动
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || typeof ResizeObserver === 'undefined') return;
    let measureRaf = 0;
    const observer = new ResizeObserver(() => {
      if (measureRaf) window.cancelAnimationFrame(measureRaf);
      measureRaf = window.requestAnimationFrame(() => {
        const h = panel.getBoundingClientRect().height;
        if (h > 0) {
          sheetHeightRef.current = h;
        }
      });
    });
    observer.observe(panel);
    return () => {
      observer.disconnect();
      if (measureRaf) window.cancelAnimationFrame(measureRaf);
    };
  }, []);

  // Sync modal backdrop with window.visualViewport so iOS/Android virtual keyboards
  // shrink the modal cleanly and never push the header above the status bar.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    let syncRaf = 0;

    const syncViewport = () => {
      syncRaf = 0;
      const curWidth = window.innerWidth;
      const curHeight = window.innerHeight;
      // Reset baseline when device orientation or desktop window width changes
      if (Math.abs(curWidth - baselineWidthRef.current) > 40) {
        baselineWidthRef.current = curWidth;
        baselineHeightRef.current = curHeight;
      } else if (curHeight > baselineHeightRef.current) {
        baselineHeightRef.current = curHeight;
      }

      const next = computeModalViewportLayout({
        layoutHeight: curHeight,
        visualHeight: vv?.height ?? curHeight,
        visualOffsetTop: vv?.offsetTop ?? 0,
        baselineHeight: baselineHeightRef.current,
      });

      setViewportLayout((prev) => {
        if (
          prev.isKeyboardOpen === next.isKeyboardOpen &&
          prev.shouldLockViewport === next.shouldLockViewport &&
          prev.top === next.top &&
          prev.height === next.height
        ) {
          return prev;
        }
        return next;
      });

      if (prevKeyboardOpenRef.current !== next.isKeyboardOpen) {
        prevKeyboardOpenRef.current = next.isKeyboardOpen;
        onKeyboardChange?.(next.isKeyboardOpen);
        if (!next.isKeyboardOpen && window.scrollY > 0) {
          window.scrollTo(0, 0);
        }
      }
    };

    const scheduleSync = () => {
      if (syncRaf) return;
      syncRaf = window.requestAnimationFrame(syncViewport);
    };

    const timers: number[] = [];
    const scheduleFocusSync = () => {
      scheduleSync();
      timers.push(window.setTimeout(scheduleSync, 120));
      timers.push(window.setTimeout(scheduleSync, 320));
    };

    syncViewport();
    vv?.addEventListener('resize', scheduleSync);
    vv?.addEventListener('scroll', scheduleSync);
    window.addEventListener('resize', scheduleSync);
    window.addEventListener('focusin', scheduleFocusSync);
    window.addEventListener('focusout', scheduleFocusSync);
    return () => {
      if (syncRaf) window.cancelAnimationFrame(syncRaf);
      for (const t of timers) window.clearTimeout(t);
      vv?.removeEventListener('resize', scheduleSync);
      vv?.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
      window.removeEventListener('focusin', scheduleFocusSync);
      window.removeEventListener('focusout', scheduleFocusSync);
    };
  }, [onKeyboardChange]);

  const cancelPendingDragFrame = useCallback(() => {
    if (dragRafRef.current !== null) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
  }, []);

  const triggerAnimatedClose = useCallback(() => {
    if (dismissDisabled || closeCalledRef.current) return;
    closeCalledRef.current = true;
    cancelPendingDragFrame();
    setIsDragging(false);
    setIsClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      onClose();
    }, 180);
  }, [cancelPendingDragFrame, dismissDisabled, onClose]);

  useEffect(() => {
    return () => {
      cancelPendingDragFrame();
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, [cancelPendingDragFrame]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (dismissDisabled && !onDismissAttemptRef.current) return;
      const selfEl = backdropRef.current;
      if (selfEl) {
        const selfZ = Number.parseInt(window.getComputedStyle(selfEl).zIndex, 10) || 0;
        const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
        const selfIdx = dialogs.indexOf(selfEl);
        const hasModalAbove = dialogs.some((el, idx) => {
          if (el === selfEl) return false;
          const z = Number.parseInt(window.getComputedStyle(el).zIndex, 10) || 0;
          return z > selfZ || (z === selfZ && idx > selfIdx);
        });
        if (hasModalAbove) return;
      }
      if (dismissDisabled) {
        onDismissAttemptRef.current?.();
        return;
      }
      triggerAnimatedClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dismissDisabled, triggerAnimatedClose]);

  useEffect(() => {
    const applyDragFrame = () => {
      dragRafRef.current = null;
      const offset = pendingOffsetRef.current;
      const panel = panelRef.current;
      const backdrop = backdropRef.current;
      if (panel) {
        panel.style.transform = `translate3d(0, ${offset}px, 0)`;
      }
      if (backdrop) {
        backdrop.style.opacity = String(computeBackdropOpacity(offset, sheetHeightRef.current));
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      const state = dragStateRef.current;
      if (!state.active || e.pointerId !== state.pointerId) return;

      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;

      if (!state.engaged) {
        if (dy < -6) {
          state.active = false;
          return;
        }
        if (!shouldActivateVerticalDrag(dx, dy)) {
          return;
        }
        if (
          !state.fromHandle &&
          hasScrolledAncestor(e.target as HTMLElement | null, panelRef.current)
        ) {
          state.active = false;
          return;
        }
        state.engaged = true;
        setIsDragging(true);
      }

      if (e.cancelable) {
        e.preventDefault();
      }

      pendingOffsetRef.current = computeDragOffset(dy);
      if (dragRafRef.current === null) {
        dragRafRef.current = window.requestAnimationFrame(applyDragFrame);
      }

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
      cancelPendingDragFrame();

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

      const sheetHeight = sheetHeightRef.current || 480;
      if (shouldDismissSheet({ offsetY: finalOffset, sheetHeight, velocityY })) {
        if (dismissDisabledRef.current) {
          pendingOffsetRef.current = 0;
          setIsDragging(false);
          window.requestAnimationFrame(() => {
            if (panelRef.current) {
              panelRef.current.style.transform = 'translate3d(0, 0, 0)';
            }
            if (backdropRef.current) {
              backdropRef.current.style.opacity = '1';
            }
          });
          onDismissAttemptRef.current?.();
        } else {
          triggerAnimatedClose();
        }
      } else {
        pendingOffsetRef.current = 0;
        setIsDragging(false);
        window.requestAnimationFrame(() => {
          if (panelRef.current) {
            panelRef.current.style.transform = 'translate3d(0, 0, 0)';
          }
          if (backdropRef.current) {
            backdropRef.current.style.opacity = '1';
          }
        });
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
  }, [cancelPendingDragFrame, triggerAnimatedClose]);

  const handlePanelPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragDisabled || isClosing) return;
    if (dismissDisabled && !onDismissAttempt) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    const isExplicitHandle = Boolean(target?.closest('[data-sheet-handle="true"]'));

    if (
      !isExplicitHandle &&
      (target?.closest(INTERACTIVE_SELECTOR) || target?.closest('[data-sheet-no-drag="true"]'))
    ) {
      return;
    }

    const fromHeaderZone =
      isExplicitHandle || Boolean(target?.closest('[data-sheet-drag-zone="true"]'));

    if (
      !fromHeaderZone &&
      (hasScrolledAncestor(target, panelRef.current) ||
        isPointerOnVerticalScrollbar(target, panelRef.current, e.clientX))
    ) {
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

  const isAnimatingOrDragging = isDragging || isClosing || !isEntered;

  const backdropStyle: React.CSSProperties = {
    margin: 0,
    opacity: isClosing ? 0 : isEntered ? 1 : 0,
    transition: isDragging ? 'none' : 'opacity 180ms ease-out',
    willChange: isAnimatingOrDragging ? 'opacity' : 'auto',
    ...(viewportLayout.shouldLockViewport
      ? {
          top: `${viewportLayout.top}px`,
          height: `${viewportLayout.height}px`,
          bottom: 'auto',
          paddingTop: viewportLayout.isKeyboardOpen
            ? 'max(env(safe-area-inset-top, 0px), 8px)'
            : undefined,
        }
      : {}),
  };

  const panelStyle: React.CSSProperties = {
    transform: isClosing
      ? 'translate3d(0, 100%, 0)'
      : !isEntered
        ? 'translate3d(0, 28px, 0)'
        : isDragging
          ? undefined
          : 'none',
    opacity: isEntered && !isClosing ? 1 : isClosing ? 0.92 : 0.72,
    transition: isDragging
      ? 'none'
      : isClosing
        ? 'transform 180ms ease-out, opacity 180ms ease-out'
        : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out',
    willChange: isAnimatingOrDragging ? 'transform' : 'auto',
    ...(viewportLayout.isKeyboardOpen
      ? {
          maxHeight: '100%',
          paddingBottom: '0px',
        }
      : {}),
  };

  return (
    <div
      ref={backdropRef}
      data-keyboard-open={String(viewportLayout.isKeyboardOpen)}
      className={`fixed inset-0 !m-0 ${zIndexClass} flex items-end sm:items-center justify-center bg-black/50 overflow-hidden overscroll-none touch-pan-y`}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      style={backdropStyle}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          if (!dismissDisabled) {
            triggerAnimatedClose();
          } else {
            onDismissAttempt?.();
          }
        }
      }}
    >
      <div
        ref={panelRef}
        onPointerDown={handlePanelPointerDown}
        data-sheet-panel="true"
        className={`sheet-panel-gpu overflow-x-hidden overscroll-x-none touch-pan-y ${panelClassName}`}
        style={panelStyle}
      >
        {showHandle && (
          <div
            data-sheet-handle="true"
            className="relative z-10 w-full pt-1 pb-2.5 flex justify-center cursor-grab active:cursor-grabbing touch-none select-none shrink-0"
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
