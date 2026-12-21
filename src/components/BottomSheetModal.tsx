import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  useIOSAccessoryInsetRecovered,
  useIOSFilePickerOpened,
  useSafariViewportExcludesAccessory,
  useVisualViewportLock,
  useWeChatViewportExcludesAccessory,
  type ViewportLockMetrics,
} from '../hooks/useVisualViewportLock';
import {
  computeBackdropOpacity,
  computeDragOffset,
  shouldActivateVerticalDrag,
  shouldDismissSheet,
} from '../lib/sheetDrag';
import {
  detectViewportEnvironment,
  IOS_FLOATING_ACCESSORY_OFFSET_PX,
  needsIOSAccessoryClearance,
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
  /**
   * Renders the panel as a centered floating card inside the dimmed backdrop rather than
   * pinning it to the bottom edge. When iOS 26's floating (^ v ✓) accessory bar overlaps
   * visualViewport (Standalone PWA after `<input type="file">`), reserves clearance on the
   * transparent backdrop so the capsule never overlaps the card.
   */
  floatingCard?: boolean;
  /**
   * Set true when the child manages its own floating composer lift (e.g. AiChatSheet) so
   * BottomSheetModal does not double-pad the bottom of the panel.
   */
  handlesOwnKeyboardAccessory?: boolean;
  viewportSyncRef?: React.MutableRefObject<(() => void) | null>;
  onDismissAttempt?: () => void;
  onKeyboardChange?: (isOpen: boolean) => void;
  onViewportMetrics?: (metrics: ViewportLockMetrics) => void;
}

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, [contenteditable="true"], label, [role="button"], [role="tab"]';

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
  floatingCard = false,
  handlesOwnKeyboardAccessory = false,
  viewportSyncRef,
  onDismissAttempt,
  onKeyboardChange,
  onViewportMetrics,
}) => {
  const dismissDisabledRef = useRef(dismissDisabled);
  dismissDisabledRef.current = dismissDisabled;
  const onDismissAttemptRef = useRef(onDismissAttempt);
  onDismissAttemptRef.current = onDismissAttempt;

  // 所有底部弹窗统一接管系统返回手势/返回键(边缘右滑跟手关闭)。
  // 始终注册(避免 dismissDisabled 切换时重复 pushState/back 的竞态),不可关闭时由 canClose 拦截。
  useOverlayBackGuard(true, onClose, () => !dismissDisabledRef.current);
  const dialogRootRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const sheetHeightRef = useRef<number>(480);
  const closeCalledRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const pendingOffsetRef = useRef<number>(0);
  const pointerDownInsidePanelRef = useRef<boolean>(false);
  const viewportEnv = useMemo(() => detectViewportEnvironment(), []);
  const filePickerOpened = useIOSFilePickerOpened();
  const accessoryInsetRecovered = useIOSAccessoryInsetRecovered();
  const safariViewportExcludesAccessory = useSafariViewportExcludesAccessory();
  const weChatViewportExcludesAccessory = useWeChatViewportExcludesAccessory();

  const [isEntered, setIsEntered] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [skirtMetrics, setSkirtMetrics] = useState<{
    backgroundColor: string;
    maxWidth: string;
    showPanelSkirt: boolean;
  }>({
    backgroundColor: '#ffffff',
    maxWidth: '460px',
    showPanelSkirt: !floatingCard,
  });

  const { isKeyboardOpen, triggerViewportSync } = useVisualViewportLock({
    backdropRef,
    applyKeyboardTopPadding: true,
    onKeyboardChange,
    onViewportMetrics,
  });

  useEffect(() => {
    if (!viewportSyncRef) return;
    viewportSyncRef.current = triggerViewportSync;
    return () => {
      if (viewportSyncRef.current === triggerViewportSync) {
        viewportSyncRef.current = null;
      }
    };
  }, [viewportSyncRef, triggerViewportSync]);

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
    const active = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    if (active && panelRef.current?.contains(active) && typeof active.blur === 'function') {
      active.blur();
    }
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
      const selfEl = dialogRootRef.current;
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
      const scrim = dialogRootRef.current;
      if (panel) {
        panel.style.transform = `translate3d(0, ${offset}px, 0)`;
      }
      if (scrim) {
        scrim.style.opacity = String(computeBackdropOpacity(offset, sheetHeightRef.current));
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
            if (dialogRootRef.current) {
              dialogRootRef.current.style.opacity = '1';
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
          if (dialogRootRef.current) {
            dialogRootRef.current.style.opacity = '1';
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

  useEffect(() => {
    if (!isKeyboardOpen) return;
    const panel = panelRef.current;
    if (!panel || typeof window === 'undefined') return;
    const computed = window.getComputedStyle(panel);
    const bg = computed.backgroundColor;
    const maxW =
      computed.maxWidth && computed.maxWidth !== 'none'
        ? computed.maxWidth
        : `${Math.round(panel.getBoundingClientRect().width)}px`;
    const isBottomDocked = !floatingCard && window.innerWidth < 640;
    setSkirtMetrics({
      backgroundColor: bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent' ? bg : '#ffffff',
      maxWidth: maxW,
      showPanelSkirt: isBottomDocked,
    });
  }, [isKeyboardOpen, floatingCard, panelClassName]);

  const isAnimatingOrDragging = isDragging || isClosing || !isEntered;
  const needsAccessoryClearance =
    isKeyboardOpen &&
    needsIOSAccessoryClearance(
      viewportEnv.isIOS,
      viewportEnv.isWeChat,
      viewportEnv.isStandalone,
      filePickerOpened,
      accessoryInsetRecovered,
      safariViewportExcludesAccessory,
      viewportEnv.isIOSLiquidGlass,
      viewportEnv.isIPad,
      viewportEnv.isMobileSafari,
      weChatViewportExcludesAccessory,
    );
  const reserveFloatingAccessorySpace = floatingCard && needsAccessoryClearance;
  const needsPanelAccessoryClearance =
    !floatingCard && needsAccessoryClearance && !handlesOwnKeyboardAccessory;

  // 全屏超视口灰遮罩样式：不随 visualViewport 改动 top/height，彻底消除切换键盘/表情时的白闪与顶部白缝隙
  const scrimStyle: React.CSSProperties = {
    margin: 0,
    opacity: isClosing ? 0 : isEntered ? 1 : 0,
    transition: isDragging ? 'none' : 'opacity 180ms ease-out',
    willChange: isAnimatingOrDragging ? 'opacity' : 'auto',
  };

  // 内层透明视口对齐容器样式
  const viewportLayerStyle: React.CSSProperties = {
    margin: 0,
    ...(reserveFloatingAccessorySpace
      ? { paddingBottom: `${IOS_FLOATING_ACCESSORY_OFFSET_PX}px` }
      : {}),
  };

  const panelStyle: React.CSSProperties & { '--sheet-accessory-clearance'?: string } = {
    transform: isClosing
      ? floatingCard
        ? 'translate3d(0, 24px, 0)'
        : 'translate3d(0, 100%, 0)'
      : !isEntered
        ? floatingCard
          ? 'translate3d(0, 20px, 0)'
          : 'translate3d(0, 64px, 0)'
        : isDragging
          ? undefined
          : 'none',
    opacity: isEntered && !isClosing ? 1 : isClosing ? 0.92 : 0.72,
    transition: isDragging
      ? 'none'
      : isClosing
        ? 'transform 180ms ease-out, opacity 180ms ease-out'
        : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out',
    willChange: isAnimatingOrDragging ? 'transform' : 'auto',
    ...(isKeyboardOpen ? { maxHeight: '100%' } : {}),
    ...(needsPanelAccessoryClearance
      ? { '--sheet-accessory-clearance': `${IOS_FLOATING_ACCESSORY_OFFSET_PX}px` }
      : {}),
  };

  const modalNode = (
    <div
      ref={dialogRootRef}
      data-keyboard-open={String(isKeyboardOpen)}
      className={`fixed inset-x-0 -top-[200px] -bottom-[240px] !m-0 ${zIndexClass} bg-black/50 overscroll-none pointer-events-none`}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      style={scrimStyle}
    >
      <div
        ref={backdropRef}
        data-keyboard-open={String(isKeyboardOpen)}
        className={`fixed inset-0 !m-0 flex ${
          floatingCard ? 'items-center px-3' : 'items-end sm:items-center'
        } justify-center bg-transparent overscroll-none touch-pan-y pointer-events-auto`}
        style={viewportLayerStyle}
        onPointerDown={(e) => {
          pointerDownInsidePanelRef.current = e.target !== e.currentTarget;
        }}
        onClick={(e) => {
          const startedInsidePanel = pointerDownInsidePanelRef.current;
          pointerDownInsidePanelRef.current = false;
          if (e.target === e.currentTarget && !startedInsidePanel) {
            if (!dismissDisabled) {
              triggerAnimatedClose();
            } else {
              onDismissAttempt?.();
            }
          }
        }}
      >
        {isKeyboardOpen && skirtMetrics.showPanelSkirt && (
          // iOS 26 Safari / PWA / WeChat: visualViewport 底部与键盘之间的透明悬浮胶囊区，
          // 用同色纯白裙边无缝托底，并拦截点击/失焦，确保点击空白带不关闭弹窗也不收起键盘。
          <div
            aria-hidden="true"
            data-testid="sheet-keyboard-skirt"
            className="absolute inset-x-0 top-full flex justify-center pointer-events-none"
            style={{ height: '180px' }}
          >
            <div
              className="w-full h-full -mt-px pointer-events-auto"
              style={{
                maxWidth: skirtMetrics.maxWidth,
                backgroundColor: skirtMetrics.backgroundColor,
              }}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        )}
        <div
          ref={panelRef}
          onPointerDown={handlePanelPointerDown}
          onClick={(e) => e.stopPropagation()}
          data-sheet-panel="true"
          data-sheet-docked={floatingCard ? undefined : 'true'}
          data-keyboard-open={isKeyboardOpen ? 'true' : undefined}
          data-accessory-clearance={needsPanelAccessoryClearance ? 'true' : undefined}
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
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
};
