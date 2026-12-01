import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  clampVerticalRatio,
  computeHorizontalVelocityPxMs,
  isDragMovement,
  resolveBallDropGesture,
  shouldPreviewEdgeCollapse,
  shouldPreviewPullExpand,
  type AiDockSide,
  type AiUserPreferences,
  type PointerSample,
} from '../lib/aiDock';

interface AiFloatingBallProps {
  prefs: AiUserPreferences;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onUpdatePrefs: (updater: (prev: AiUserPreferences) => AiUserPreferences) => void;
  onOpenChat: () => void;
}

export const BasketballAiMark: React.FC = () => {
  const uid = useId().replace(/:/g, '');
  const gradId = `yqhp-ball-grad-${uid}`;
  const sheenId = `yqhp-ball-sheen-${uid}`;
  const goldArcId = `yqhp-gold-arc-${uid}`;

  return (
    <svg
      viewBox="0 0 38 38"
      className="w-full h-full block"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="3" x2="34" y2="35" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E11B1A" />
          <stop offset="55%" stopColor="#C60100" />
          <stop offset="100%" stopColor="#8F0000" />
        </linearGradient>
        <radialGradient id={sheenId} cx="30%" cy="24%" r="60%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={goldArcId} x1="8" y1="7" x2="31" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>

      {/* Base Hupu crimson basketball sphere */}
      <circle cx="19" cy="19" r="18.25" fill={`url(#${gradId})`} />
      <circle cx="19" cy="19" r="18.25" fill={`url(#${sheenId})`} />

      {/* Etched basketball seam geometry */}
      <path
        d="M2.5 19C8.2 17.5 13.5 17.5 19 19C24.5 20.5 29.8 20.5 35.5 19"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="1.05"
        strokeLinecap="round"
      />
      <path
        d="M19 1.5C15.5 7.5 15.5 30.5 19 36.5"
        stroke="rgba(255,255,255,0.18)"
        strokeWidth="1.05"
        strokeLinecap="round"
      />
      <path
        d="M7.2 6.4C11.4 10.6 11.4 27.4 7.2 31.6"
        stroke="rgba(255,255,255,0.18)"
        strokeWidth="1.05"
        strokeLinecap="round"
      />
      <path
        d="M30.8 6.4C26.6 10.6 26.6 27.4 30.8 31.6"
        stroke="rgba(255,255,255,0.18)"
        strokeWidth="1.05"
        strokeLinecap="round"
      />

      {/* Subtle championship gold top rim highlight */}
      <path
        d="M11 5.6A15.4 15.4 0 0 1 27 5.6"
        stroke={`url(#${goldArcId})`}
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.9"
      />

      {/* Crisp athletic AI monogram */}
      <text
        x="19"
        y="23.4"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="13.5"
        fontWeight="800"
        letterSpacing="0.03em"
        style={{
          fontFamily: 'var(--font-display), "Barlow Condensed", sans-serif',
        }}
      >
        AI
      </text>
    </svg>
  );
};

export const AiFloatingBall: React.FC<AiFloatingBallProps> = ({
  prefs,
  containerRef,
  onUpdatePrefs,
  onOpenChat,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [edgePreviewSide, setEdgePreviewSide] = useState<AiDockSide | null>(null);
  const [pullExpandPreview, setPullExpandPreview] = useState(false);

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    startCenterX: number;
    startCenterY: number;
    containerRect: DOMRect | null;
    currentDx: number;
    currentDy: number;
    samples: PointerSample[];
  }>({
    active: false,
    moved: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    startCenterX: 0,
    startCenterY: 0,
    containerRect: null,
    currentDx: 0,
    currentDy: 0,
    samples: [],
  });

  useEffect(() => {
    const applyFrame = () => {
      rafRef.current = null;
      const el = wrapperRef.current;
      if (!el) return;
      const { currentDx, currentDy } = dragRef.current;
      el.style.transform = `translate3d(${currentDx}px, ${currentDy}px, 0)`;
    };

    const handlePointerMove = (e: PointerEvent) => {
      const state = dragRef.current;
      if (!state.active || e.pointerId !== state.pointerId) return;

      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;
      if (!state.moved && isDragMovement(dx, dy)) {
        state.moved = true;
        setDragging(true);
      }
      if (!state.moved) return;

      if (e.cancelable) e.preventDefault();
      state.currentDx = dx;
      state.currentDy = dy;

      const now = e.timeStamp || performance.now();
      state.samples.push({ x: e.clientX, t: now });
      if (state.samples.length > 8) {
        state.samples.shift();
      }

      const rect = state.containerRect;
      if (rect && rect.width > 0) {
        if (prefs.collapsed) {
          const pulling = shouldPreviewPullExpand({ dockSide: prefs.dockSide, dx });
          setPullExpandPreview((prev) => (prev === pulling ? prev : pulling));
        } else {
          const currentCenterX = state.startCenterX + dx;
          const preview = shouldPreviewEdgeCollapse({
            centerX: currentCenterX,
            dx,
            containerWidth: rect.width,
          });
          setEdgePreviewSide((prev) => (prev === preview ? prev : preview));
        }
      }

      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(applyFrame);
      }
    };

    const handlePointerEnd = (e: PointerEvent) => {
      const state = dragRef.current;
      if (!state.active || e.pointerId !== state.pointerId) return;
      const wasMoved = state.moved;
      const rect = state.containerRect;
      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;
      const startCenterX = state.startCenterX;
      const startCenterY = state.startCenterY;
      const now = e.timeStamp || performance.now();
      const samples = [...state.samples, { x: e.clientX, t: now }];

      state.active = false;
      state.moved = false;
      state.pointerId = -1;
      state.currentDx = 0;
      state.currentDy = 0;
      state.samples = [];

      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      if (wrapperRef.current) {
        wrapperRef.current.style.transform = 'translate3d(0, 0, 0)';
      }
      setDragging(false);
      setEdgePreviewSide(null);
      setPullExpandPreview(false);

      if (!wasMoved) {
        if (prefs.collapsed) {
          onUpdatePrefs((prev) => ({ ...prev, collapsed: false }));
        } else {
          onOpenChat();
        }
        return;
      }

      if (rect && rect.width > 0 && rect.height > 0) {
        const endCenterX = startCenterX + dx;
        const endCenterY = startCenterY + dy;
        const nextRatio = clampVerticalRatio(endCenterY / rect.height);
        const velocityX = computeHorizontalVelocityPxMs(samples, now);
        const gesture = resolveBallDropGesture({
          currentDockSide: prefs.dockSide,
          wasCollapsed: prefs.collapsed,
          endCenterX,
          dx,
          dy,
          velocityX,
          containerWidth: rect.width,
        });

        onUpdatePrefs((prev) => ({
          ...prev,
          dockSide: gesture.dockSide,
          verticalRatio: nextRatio,
          collapsed: gesture.collapsed,
        }));
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, [onOpenChat, onUpdatePrefs, prefs.collapsed, prefs.dockSide]);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors on synthetic events
    }

    const container = containerRef.current;
    const containerRect = container ? container.getBoundingClientRect() : null;
    const targetRect = e.currentTarget.getBoundingClientRect();
    const startCenterX = containerRect
      ? targetRect.left + targetRect.width / 2 - containerRect.left
      : 0;
    const startCenterY = containerRect
      ? targetRect.top + targetRect.height / 2 - containerRect.top
      : 0;
    const now = e.timeStamp || performance.now();

    dragRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startCenterX,
      startCenterY,
      containerRect,
      currentDx: 0,
      currentDy: 0,
      samples: [{ x: e.clientX, t: now }],
    };
  };

  const topPercent = `${(clampVerticalRatio(prefs.verticalRatio) * 100).toFixed(2)}%`;
  const isRight = prefs.dockSide === 'right';
  const horizontalEdgeClass = prefs.collapsed
    ? isRight
      ? 'right-0'
      : 'left-0'
    : isRight
      ? 'right-3'
      : 'left-3';

  return (
    <div
      ref={wrapperRef}
      data-testid="ai-floating-ball-wrap"
      data-dock-side={prefs.dockSide}
      data-collapsed={String(prefs.collapsed)}
      style={{
        top: topPercent,
        transform: 'translate3d(0, 0, 0)',
        transition: dragging
          ? 'none'
          : 'top 180ms cubic-bezier(0.16, 1, 0.3, 1), left 180ms cubic-bezier(0.16, 1, 0.3, 1), right 180ms cubic-bezier(0.16, 1, 0.3, 1), transform 180ms cubic-bezier(0.16, 1, 0.3, 1)',
        willChange: 'transform',
      }}
      className={`absolute z-[35] -mt-[22px] select-none ${horizontalEdgeClass}`}
    >
      {prefs.collapsed ? (
        <button
          type="button"
          onPointerDown={handlePointerDown}
          aria-label="展开 AI 球探悬浮球"
          title="点击或向内拖出展开 AI 球探"
          className={`relative overflow-hidden min-h-[46px] w-[22px] bg-gradient-to-b from-[#DC1A19] via-[#C60100] to-[#980000] hover:brightness-105 text-white shadow-[0_6px_16px_rgba(198,1,0,0.28)] border border-white/30 flex flex-col items-center justify-center gap-0.5 touch-none active:scale-95 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C60100] focus-visible:ring-offset-1 ${
            isRight ? 'rounded-l-2xl border-r-0 pl-0.5' : 'rounded-r-2xl border-l-0 pr-0.5'
          } ${pullExpandPreview ? 'scale-110 brightness-110' : ''}`}
        >
          {/* Subtle basketball seam accent along the collapsed tab */}
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-1.5 bottom-1.5 w-[2px] rounded-full bg-white/20 ${
              isRight ? 'right-0.5' : 'left-0.5'
            }`}
          />
          {isRight ? (
            <ChevronLeft className="w-3.5 h-3.5 text-white/95" aria-hidden="true" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-white/95" aria-hidden="true" />
          )}
          <span className="font-score text-[10px] font-extrabold tracking-wide leading-none text-[#FDE68A]">
            AI
          </span>
        </button>
      ) : (
        <button
          type="button"
          onPointerDown={handlePointerDown}
          aria-label="打开 AI 球探对话"
          title="点击打开 AI 球探（拖动可换边，滑向左右边界即可收起）"
          className={`w-[44px] h-[44px] rounded-full overflow-hidden ring-2 ring-white/95 shadow-[0_8px_22px_rgba(20,21,24,0.18),0_3px_10px_rgba(198,1,0,0.3)] touch-none transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C60100] focus-visible:ring-offset-2 ${
            edgePreviewSide
              ? 'scale-[0.86] opacity-70 ring-[#FDE68A]'
              : dragging
                ? 'scale-105 shadow-[0_12px_28px_rgba(20,21,24,0.24),0_4px_12px_rgba(198,1,0,0.34)]'
                : 'hover:scale-[1.04] active:scale-95'
          }`}
        >
          <BasketballAiMark />
        </button>
      )}
    </div>
  );
};
