import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeDampedPull,
  computeWaterDropGeometry,
  MIN_REFRESH_DURATION_MS,
  PULL_MAX_PX,
  PULL_REFRESHING_HEIGHT_PX,
  PULL_THRESHOLD_PX,
  REFRESH_DONE_DURATION_MS,
  resolvePullPhase,
  shouldActivatePullGesture,
  WATER_DROP_CENTER_X,
  WATER_DROP_SVG_WIDTH,
  type PullRefreshPhase,
} from '../lib/pullToRefresh';

interface UseWaterDropPullToRefreshOptions {
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  onRefresh?: () => Promise<boolean | void> | boolean | void;
  disabled?: boolean;
}

export interface PullToRefreshState {
  phase: PullRefreshPhase;
  pullDistance: number;
  isDragging: boolean;
  /** 是否刚结束一次有效下拉，用于抑制松手后的误触 click */
  shouldSuppressClick: () => boolean;
}

function isIgnoredPullTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      '[data-rating-hotspot="true"], [data-no-pull-refresh="true"], input, textarea, select, [contenteditable="true"]',
    ),
  );
}

function triggerThresholdHaptic(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(10);
    }
  } catch {
    // Ignore unsupported vibration API errors
  }
}

export function useWaterDropPullToRefresh({
  scrollContainerRef,
  onRefresh,
  disabled = false,
}: UseWaterDropPullToRefreshOptions): PullToRefreshState {
  const [phase, setPhase] = useState<PullRefreshPhase>('idle');
  const [pullDistance, setPullDistance] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const phaseRef = useRef<PullRefreshPhase>('idle');
  const pullDistanceRef = useRef(0);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  const lastPullReleaseAtRef = useRef(0);
  const lastTouchAtRef = useRef(0);
  const doneTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const updateState = useCallback((nextPhase: PullRefreshPhase, nextDistance: number) => {
    phaseRef.current = nextPhase;
    pullDistanceRef.current = nextDistance;
    setPhase(nextPhase);
    setPullDistance(nextDistance);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (doneTimerRef.current !== null) {
        window.clearTimeout(doneTimerRef.current);
        doneTimerRef.current = null;
      }
    };
  }, []);

  // 如果外部打开了弹窗或切换状态导致禁用，立刻回弹未完成的拖动
  useEffect(() => {
    if (!disabled) return;
    if (phaseRef.current === 'pulling' || phaseRef.current === 'ready') {
      setIsDragging(false);
      updateState('idle', 0);
    }
  }, [disabled, updateState]);

  const runRefresh = useCallback(async () => {
    if (doneTimerRef.current !== null) {
      window.clearTimeout(doneTimerRef.current);
      doneTimerRef.current = null;
    }

    updateState('refreshing', PULL_REFRESHING_HEIGHT_PX);
    const startedAt = Date.now();
    let succeeded = true;

    try {
      const result = await onRefreshRef.current?.();
      if (result === false) {
        succeeded = false;
      }
    } catch {
      succeeded = false;
    }

    const elapsed = Date.now() - startedAt;
    const waitMs = Math.max(0, MIN_REFRESH_DURATION_MS - elapsed);
    if (waitMs > 0) {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, waitMs);
      });
    }

    if (!mountedRef.current) return;

    if (!succeeded) {
      updateState('idle', 0);
      return;
    }

    updateState('done', PULL_REFRESHING_HEIGHT_PX);
    doneTimerRef.current = window.setTimeout(() => {
      doneTimerRef.current = null;
      if (!mountedRef.current) return;
      updateState('idle', 0);
    }, REFRESH_DONE_DURATION_MS);
  }, [updateState]);

  useEffect(() => {
    const el = scrollContainerRef?.current;
    if (!el || disabled || !onRefreshRef.current) return;

    let tracking = false;
    let activePull = false;
    let gestureSource: 'touch' | 'mouse' | null = null;
    let startX = 0;
    let startY = 0;
    let startScrollTop = 0;
    let lockedUserSelect = false;

    const unlockUserSelect = () => {
      if (!lockedUserSelect) return;
      lockedUserSelect = false;
      document.body.style.userSelect = '';
    };

    const resetGesture = () => {
      tracking = false;
      activePull = false;
      gestureSource = null;
      unlockUserSelect();
      setIsDragging(false);
    };

    const finishGesture = () => {
      if (!tracking && !activePull) return;
      const wasActivePull = activePull;
      const currentPhase = phaseRef.current;
      resetGesture();

      if (!wasActivePull) return;

      lastPullReleaseAtRef.current = Date.now();

      if (currentPhase === 'ready') {
        void runRefresh();
      } else if (currentPhase === 'pulling') {
        updateState('idle', 0);
      }
    };

    const beginTracking = (
      source: 'touch' | 'mouse',
      clientX: number,
      clientY: number,
      target: EventTarget | null,
    ) => {
      if (phaseRef.current === 'refreshing' || phaseRef.current === 'done') return;
      if (isIgnoredPullTarget(target)) return;
      if (el.scrollTop > 1) return;

      tracking = true;
      activePull = false;
      gestureSource = source;
      startX = clientX;
      startY = clientY;
      startScrollTop = el.scrollTop;
    };

    const moveTracking = (
      clientX: number,
      clientY: number,
      preventNativeScroll?: () => void,
    ) => {
      if (!tracking) return;

      const dx = clientX - startX;
      const dy = clientY - startY;

      // 在顶部往下拉时阻止 iOS / 微信原生弹性露白，同时避免误拦截横向手势
      if (el.scrollTop <= 0 && dy > 0 && Math.abs(dy) >= Math.abs(dx)) {
        preventNativeScroll?.();
      }

      if (!activePull) {
        if (dy < -4 || Math.abs(dx) > Math.max(18, Math.abs(dy) * 1.25)) {
          resetGesture();
          return;
        }
        if (!shouldActivatePullGesture(dx, dy, Math.max(startScrollTop, el.scrollTop))) {
          return;
        }
        activePull = true;
        if (gestureSource === 'mouse') {
          lockedUserSelect = true;
          document.body.style.userSelect = 'none';
          window.getSelection()?.removeAllRanges();
        }
        setIsDragging(true);
      }

      preventNativeScroll?.();

      const damped = computeDampedPull(Math.max(0, dy), PULL_MAX_PX);
      const nextPhase = resolvePullPhase(damped, PULL_THRESHOLD_PX);

      if (nextPhase === 'ready' && phaseRef.current !== 'ready') {
        triggerThresholdHaptic();
      }

      updateState(nextPhase, damped);
    };

    const handleTouchStart = (e: TouchEvent) => {
      lastTouchAtRef.current = Date.now();
      if (e.touches.length !== 1) {
        if (activePull) finishGesture();
        else resetGesture();
        return;
      }
      beginTracking('touch', e.touches[0].clientX, e.touches[0].clientY, e.target);
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (gestureSource !== 'touch' || e.touches.length !== 1) return;
      moveTracking(e.touches[0].clientX, e.touches[0].clientY, () => {
        if (e.cancelable) e.preventDefault();
      });
    };

    const handleTouchEnd = () => {
      if (gestureSource !== 'touch') return;
      lastTouchAtRef.current = Date.now();
      finishGesture();
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (Date.now() - lastTouchAtRef.current < 500) return;
      beginTracking('mouse', e.clientX, e.clientY, e.target);
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (gestureSource !== 'mouse') return;
      if ((e.buttons & 1) === 0) {
        finishGesture();
        return;
      }
      moveTracking(e.clientX, e.clientY, () => {
        e.preventDefault();
      });
    };

    const handleMouseUp = () => {
      if (gestureSource !== 'mouse') return;
      finishGesture();
    };

    // 捕获阶段屏蔽下拉松手后紧随其后的穿透点击
    const handleClickCapture = (e: MouseEvent) => {
      if (Date.now() - lastPullReleaseAtRef.current < 320) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    el.addEventListener('touchstart', handleTouchStart, { passive: true });
    el.addEventListener('touchmove', handleTouchMove, { passive: false });
    el.addEventListener('touchend', handleTouchEnd, { passive: true });
    el.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    el.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove, { passive: false });
    window.addEventListener('mouseup', handleMouseUp);
    el.addEventListener('click', handleClickCapture, true);

    return () => {
      unlockUserSelect();
      el.removeEventListener('touchstart', handleTouchStart);
      el.removeEventListener('touchmove', handleTouchMove);
      el.removeEventListener('touchend', handleTouchEnd);
      el.removeEventListener('touchcancel', handleTouchEnd);
      el.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      el.removeEventListener('click', handleClickCapture, true);
    };
  }, [scrollContainerRef, disabled, runRefresh, updateState]);

  const shouldSuppressClick = useCallback(
    () => Date.now() - lastPullReleaseAtRef.current < 320,
    [],
  );

  return {
    phase,
    pullDistance,
    isDragging,
    shouldSuppressClick,
  };
}

interface WaterDropRefreshIndicatorProps {
  phase: PullRefreshPhase;
  pullDistance: number;
  isDragging?: boolean;
  /** 顶部是否紧邻红底「今日球手赛后打分」区域（是则粘性水滴从红边无缝拉出） */
  hasRedEdge?: boolean;
}

export const WaterDropRefreshIndicator: React.FC<WaterDropRefreshIndicatorProps> = ({
  phase,
  pullDistance,
  isDragging = false,
  hasRedEdge = true,
}) => {
  const isIdle = phase === 'idle' && pullDistance <= 0.5;
  const geom = useMemo(
    () => computeWaterDropGeometry(pullDistance, phase, PULL_THRESHOLD_PX),
    [pullDistance, phase],
  );

  const svgHeight = Math.max(66, Math.ceil(pullDistance + 12));
  const cx = WATER_DROP_CENTER_X;
  const cy = geom.bulbCenterY;
  const r = geom.bulbRadius;

  const statusText =
    phase === 'ready'
      ? '松手刷新'
      : phase === 'refreshing'
        ? '正在刷新...'
        : phase === 'done'
          ? '已刷新'
          : '下拉刷新';

  const useAttachedBody = hasRedEdge && !geom.detached && Boolean(geom.attachedPathD);
  const activeBodyPath = useAttachedBody ? geom.attachedPathD : geom.detachedPathD;

  // 晶莹水滴左上边缘柔和高光（贴合左侧水珠弧面，不遮挡居中刷新图标）
  const glintRx = Math.max(1.2, r * 0.14);
  const glintRy = Math.max(2.2, r * 0.32);
  const glintCx = cx - r * 0.58;
  const glintCy = cy - r * 0.22;

  return (
    <div
      data-testid="water-drop-refresh"
      data-phase={phase}
      data-pull-distance={Math.round(pullDistance)}
      role="status"
      aria-live="polite"
      aria-hidden={isIdle}
      className="pointer-events-none select-none absolute inset-x-0 top-0 z-[1] flex flex-col items-center overflow-hidden"
      style={{
        height: `${isIdle ? 0 : Math.max(0, Math.ceil(pullDistance))}px`,
        opacity: isIdle ? 0 : 1,
        transition: isDragging
          ? 'none'
          : 'height 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease-out',
      }}
    >
      <svg
        width={WATER_DROP_SVG_WIDTH}
        height={svgHeight}
        viewBox={`0 0 ${WATER_DROP_SVG_WIDTH} ${svgHeight}`}
        fill="none"
        aria-hidden="true"
        className="block shrink-0 overflow-visible"
        style={{ opacity: geom.opacity }}
      >
        <defs>
          {/* 虎扑红液态微光泽渐变：顶部纯 #C60100 与红条 100% 无缝融接，球底微亮更有水滴通透感 */}
          <linearGradient id="yqhp-waterdrop-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#C60100" />
            <stop offset="68%" stopColor="#C60100" />
            <stop offset="100%" stopColor="#DE1A19" />
          </linearGradient>
        </defs>

        {/* 刚拉断瞬间红条底边收口的极浅弯月水膜 */}
        {hasRedEdge && geom.detached && geom.meniscusPathD && (
          <path d={geom.meniscusPathD} fill="#C60100" />
        )}

        {/* 拉断到达松手阈值时的轻盈水波扩散环 */}
        {phase === 'ready' && (
          <circle
            cx={cx}
            cy={cy}
            r={r + 1}
            stroke="#C60100"
            strokeWidth="1.5"
            fill="none"
            className="water-drop-ripple"
            style={{ transformOrigin: `${cx}px ${cy}px` }}
          />
        )}

        {/* 水滴主体（拉伸态无缝衔接红边；拉断/刷新/完成态为独立饱满水滴） */}
        <g
          className={phase === 'ready' ? 'water-drop-pop' : undefined}
          style={{ transformOrigin: `${cx}px ${cy}px` }}
        >
          {activeBodyPath && <path d={activeBodyPath} fill="url(#yqhp-waterdrop-fill)" />}

          {/* 水滴左上柔和晶莹高光 */}
          {r >= 7 && (
            <ellipse
              cx={glintCx}
              cy={glintCy}
              rx={glintRx}
              ry={glintRy}
              transform={`rotate(-26 ${glintCx} ${glintCy})`}
              fill="#FFFFFF"
              fillOpacity={phase === 'done' ? 0.24 : 0.28}
            />
          )}

          {/* 水滴内部极简白色图标：下拉旋转箭头 / 刷新转环 / 完成对勾 */}
          {phase === 'refreshing' ? (
            <g
              className="water-drop-spin"
              style={{ transformOrigin: `${cx}px ${cy}px` }}
            >
              <circle
                cx={cx}
                cy={cy}
                r={5.8}
                stroke="#FFFFFF"
                strokeOpacity="0.28"
                strokeWidth="1.75"
              />
              <path
                d={`M ${cx} ${cy - 5.8} A 5.8 5.8 0 0 1 ${cx + 5.8} ${cy}`}
                stroke="#FFFFFF"
                strokeWidth="1.85"
                strokeLinecap="round"
              />
            </g>
          ) : phase === 'done' ? (
            <path
              d={`M ${cx - 4.4} ${cy + 0.3} L ${cx - 1.3} ${cy + 3.4} L ${cx + 4.8} ${cy - 3.1}`}
              stroke="#FFFFFF"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : (
            geom.iconOpacity > 0.02 && (
              <g
                opacity={geom.iconOpacity}
                transform={`rotate(${geom.iconRotationDeg} ${cx} ${cy})`}
              >
                {/* 极简顺时针刷新圆弧 + 小箭头 */}
                <path
                  d={`M ${cx + 4.6} ${cy - 1.2} A 4.8 4.8 0 1 1 ${cx + 1.8} ${cy - 4.45}`}
                  stroke="#FFFFFF"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
                <path
                  d={`M ${cx + 0.6} ${cy - 6.3} L ${cx + 3.5} ${cy - 4.5} L ${cx + 1.1} ${cy - 2.3}`}
                  stroke="#FFFFFF"
                  strokeWidth="1.65"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            )
          )}
        </g>
      </svg>

      {/* 状态提示文字：克制单行，无胶囊边框 */}
      {geom.labelOpacity > 0.02 && (
        <span
          className={`absolute left-1/2 -translate-x-1/2 text-[11px] font-medium leading-none tracking-[0.01em] whitespace-nowrap transition-colors duration-150 ${
            phase === 'ready' ? 'text-[#C60100]' : 'text-[#86868B]'
          }`}
          style={{
            top: `${geom.labelTopY}px`,
            opacity: geom.labelOpacity,
          }}
        >
          {statusText}
        </span>
      )}
    </div>
  );
};
