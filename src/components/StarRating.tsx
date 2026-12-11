import React, { useRef } from 'react';
import {
  canCommitStarTap,
  captureScrollSnapshot,
  classifyStarGestureMove,
  ensureGlobalScrollTracker,
  getLastGlobalScrollAt,
  hasScrollMoved,
  isWithinScrollCooldown,
  type ScrollSnapshot,
  type StarGesturePhase,
} from '../lib/starGesture';

export type StarTone = 'red' | 'gold';

/**
 * 饱满圆角五角星矢量图形（园区红统一视觉质感）
 */
export const PlumpStarSvg: React.FC<{
  className?: string;
}> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
    className={`block shrink-0 ${className}`}
  >
    <path d="M11.15 2.66c.35-.72 1.35-.72 1.7 0l2.36 4.86c.14.29.41.49.73.53l5.35.76c.79.11 1.1 1.08.53 1.64l-3.88 3.77c-.23.22-.33.54-.28.86l.93 5.33c.14.78-.68 1.38-1.39 1.01l-4.76-2.53a.96.96 0 0 0-.88 0l-4.76 2.53c-.71.37-1.53-.23-1.39-1.01l.93-5.33a.96.96 0 0 0-.28-.86L2.18 10.45c-.57-.56-.26-1.53.53-1.64l5.35-.76c.32-.04.59-.24.73-.53l2.36-4.86Z" />
  </svg>
);

const HalfStarIcon: React.FC<{
  state: 'full' | 'half' | 'empty';
  className: string;
  tone?: StarTone;
  blurEmpty?: boolean;
}> = ({ state, className, tone = 'red', blurEmpty = false }) => {
  const activeColor = tone === 'red' ? 'text-[#C60100]' : 'text-[#F59E0B]';
  const emptyColor = blurEmpty
    ? tone === 'red'
      ? 'text-[#F4BFC0] star-unlit-red'
      : 'text-[#C4CAD4] star-unlit-blurred'
    : 'text-[#C8CFD8]';

  if (state === 'full') {
    return <PlumpStarSvg className={`${className} ${activeColor} transition-all duration-150`} />;
  }
  if (state === 'empty') {
    return <PlumpStarSvg className={`${className} ${emptyColor} transition-all duration-200`} />;
  }
  return (
    <span className={`relative inline-flex items-center justify-center ${className}`}>
      <PlumpStarSvg className={`${className} ${emptyColor} transition-all duration-200`} />
      <span className="absolute inset-y-0 left-0 w-1/2 overflow-hidden">
        <PlumpStarSvg className={`${className} ${activeColor}`} />
      </span>
    </span>
  );
};

interface StarDisplayProps {
  score: number | null; // 0.0 - 10.0
  size?: 'xs' | 'sm';
  tone?: StarTone;
  blurUnlit?: boolean;
}

export const StarDisplay: React.FC<StarDisplayProps> = ({
  score,
  size = 'xs',
  tone = 'red',
  blurUnlit = false,
}) => {
  const halfUnits = score !== null ? Math.max(0, Math.min(10, Math.round(score))) : 0;
  const iconClass = size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5';
  const shouldBlurEmpty = blurUnlit && score !== null;

  return (
    <div className="inline-flex items-center gap-0.5" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((idx) => {
        const threshold = idx * 2;
        const state: 'full' | 'half' | 'empty' =
          halfUnits >= threshold ? 'full' : halfUnits === threshold - 1 ? 'half' : 'empty';
        return (
          <HalfStarIcon
            key={idx}
            state={state}
            className={iconClass}
            tone={tone}
            blurEmpty={shouldBlurEmpty}
          />
        );
      })}
    </div>
  );
};

export const SCORE_LABELS: Record<number, string> = {
  0: '0分 · 建议直接没收呼吸权',
  1: '1分 · 卧底实锤，对面第六人',
  2: '2分 · 建议下场歇歇',
  3: '3分 · 手感冻成冰棍',
  4: '4分 · 状态低迷，多传少投',
  5: '5分 · 功过相抵，中规中矩',
  6: '6分 · 及格线，正常发挥',
  7: '7分 · 稳健输出，值得信赖',
  8: '8分 · 园区主力，攻防在线',
  9: '9分 · 准MVP，差点封神',
  10: '10分 · 今日MVP，无解统治',
};

export interface StarTierBadge {
  shortTag: string;
  label: string;
}

const STAR_TIER_SHORT_TAGS: Record<number, string> = {
  0: '没收呼吸',
  1: '对面卧底',
  2: '建议歇歇',
  3: '手感冰凉',
  4: '铁匠预警',
  5: '功过相抵',
  6: '养生划水',
  7: '低调输出',
  8: '稳健大腿',
  9: '准MVP级',
  10: '园区乔丹',
};

/**
 * 将 0~5 星（步长 0.5）映射为 4 字趣味档位梗标签与完整文案，用轻松熟人调侃给中段分脱敏。
 */
export function getStarTierBadge(stars: number): StarTierBadge {
  const score = Number.isFinite(stars) ? Math.max(0, Math.min(10, Math.round(stars * 2))) : 0;
  return {
    shortTag: STAR_TIER_SHORT_TAGS[score] ?? '正常发挥',
    label: SCORE_LABELS[score] ?? `${score}分`,
  };
}

interface InteractiveStarRatingProps {
  value: number | null; // null = unset, 0 to 5 in 0.5 steps (0 to 10 score)
  onChange: (stars: number) => void;
  disabled?: boolean;
  size?: 'md' | 'lg';
  tone?: StarTone;
  showCaption?: boolean;
  compact?: boolean;
}

export const InteractiveStarRating: React.FC<InteractiveStarRatingProps> = ({
  value,
  onChange,
  disabled = false,
  size = 'lg',
  tone = 'red',
  showCaption = true,
  compact = false,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const currentScore = value !== null ? Math.round(value * 2) : null;
  const hasRated = value !== null;

  const calcStarsFromX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = (clientX - rect.left) / rect.width;
    if (ratio <= 0.03) return 0;
    const clamped = Math.min(1, Math.max(0, ratio));
    return Math.ceil(clamped * 10) / 2;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    const next = calcStarsFromX(e.clientX);
    if (next === 0.5 && value === 0.5) {
      onChange(0);
    } else {
      onChange(next);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || !draggingRef.current) return;
    const next = calcStarsFromX(e.clientX);
    if (next !== value) {
      onChange(next);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const starBoxClass = compact
    ? 'w-8 h-8'
    : size === 'md'
      ? 'w-9 h-9'
      : 'w-10 h-10';
  const starIconClass = compact
    ? 'w-7 h-7'
    : size === 'md'
      ? 'w-8 h-8'
      : 'w-9 h-9';

  return (
    <div className="flex flex-col items-center">
      <div
        ref={trackRef}
        role="slider"
        aria-label="滑动或点击星星打分（0 至 10 分）"
        aria-valuemin={0}
        aria-valuemax={10}
        aria-valuenow={currentScore ?? 0}
        tabIndex={disabled ? -1 : 0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={(e) => {
          if (disabled) return;
          const base = value ?? 0;
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault();
            onChange(Math.min(5, base + 0.5));
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault();
            onChange(Math.max(0, base - 0.5));
          }
        }}
        className={`inline-flex items-center ${compact ? 'gap-1.5 py-0.5' : 'gap-2 py-1'} px-1 touch-none select-none cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-[#C60100] ${
          disabled ? 'opacity-50 pointer-events-none' : ''
        }`}
      >
        {[1, 2, 3, 4, 5].map((star) => {
          const threshold = star * 2;
          const state: 'full' | 'half' | 'empty' =
            currentScore === null
              ? 'empty'
              : currentScore >= threshold
                ? 'full'
                : currentScore === threshold - 1
                  ? 'half'
                  : 'empty';
          return (
            <span
              key={star}
              className={`${starBoxClass} flex items-center justify-center transition-transform duration-150 active:scale-90`}
            >
              <HalfStarIcon
                state={state}
                className={starIconClass}
                tone={tone}
                blurEmpty={hasRated}
              />
            </span>
          );
        })}
      </div>

      {showCaption && (
        <p className="text-[11px] text-[#6E6E73] mt-0.5 h-4 font-medium tabular-nums">
          {currentScore !== null ? (
            <span>
              <strong className="font-score text-[13px] text-[#C60100] mr-1">
                {currentScore}分
              </strong>
              {SCORE_LABELS[currentScore].split(' · ')[1]}
            </span>
          ) : (
            '点击或滑动星星打分（半星=1分，最左可打0分）'
          )}
        </p>
      )}
    </div>
  );
};

interface HupuInlineStarRaterProps {
  value: number | null; // null = unset, 0 to 5 in 0.5 steps (0 to 10 score)
  onCommit: (stars: number) => void;
  disabled?: boolean;
  onRequireAuth?: () => void;
  size?: 'sm' | 'md';
  tone?: StarTone;
  stopPropagation?: boolean;
}

interface ActiveStarGesture {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  downAt: number;
  inScrollCooldown: boolean;
  scrollSnapshot: ScrollSnapshot;
  phase: StarGesturePhase;
}

export const HupuInlineStarRater: React.FC<HupuInlineStarRaterProps> = ({
  value,
  onCommit,
  disabled = false,
  onRequireAuth,
  size = 'md',
  tone = 'red',
  stopPropagation = false,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<ActiveStarGesture | null>(null);
  const draftStarsRef = useRef<number | null>(null);
  const prevDisabledRef = useRef(disabled);
  const [previewStars, setPreviewStars] = React.useState<number | null>(null);
  const [committedStars, setCommittedStars] = React.useState<number | null>(null);

  React.useEffect(() => {
    ensureGlobalScrollTracker();
  }, []);

  React.useEffect(() => {
    if (committedStars !== null && value === committedStars) {
      setCommittedStars(null);
    }
  }, [value, committedStars]);

  React.useEffect(() => {
    if (prevDisabledRef.current && !disabled && committedStars !== null) {
      setCommittedStars(null);
    }
    prevDisabledRef.current = disabled;
  }, [disabled, committedStars]);

  const displayStars =
    previewStars !== null ? previewStars : committedStars !== null ? committedStars : value;
  const displayScore = displayStars !== null ? Math.round(displayStars * 2) : null;
  const hasRated = displayStars !== null;

  const calcStarsFromX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = (clientX - rect.left) / rect.width;
    if (ratio <= 0.04) return 0;
    const clamped = Math.min(1, Math.max(0, ratio));
    return Math.ceil(clamped * 10) / 2;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stopPropagation) e.stopPropagation();
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const now = Date.now();
    gestureRef.current = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      downAt: now,
      inScrollCooldown: isWithinScrollCooldown(now, getLastGlobalScrollAt()),
      scrollSnapshot: captureScrollSnapshot(trackRef.current),
      phase: 'pending',
    };
    draftStarsRef.current = null;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stopPropagation) e.stopPropagation();
    const gesture = gestureRef.current;
    if (disabled || !gesture || gesture.pointerId !== e.pointerId || gesture.phase === 'scroll') {
      return;
    }

    if (hasScrollMoved(gesture.scrollSnapshot)) {
      gesture.phase = 'scroll';
      draftStarsRef.current = null;
      setPreviewStars(null);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      return;
    }

    const dx = e.clientX - gesture.startX;
    const dy = e.clientY - gesture.startY;

    if (gesture.phase === 'pending') {
      const nextPhase =
        gesture.pointerType === 'mouse'
          ? Math.abs(dx) >= 4
            ? 'horizontal'
            : 'pending'
          : classifyStarGestureMove(dx, dy);

      if (nextPhase === 'scroll') {
        gesture.phase = 'scroll';
        return;
      }
      if (nextPhase === 'horizontal') {
        if (onRequireAuth) {
          gestureRef.current = null;
          onRequireAuth();
          return;
        }
        gesture.phase = 'horizontal';
        e.currentTarget.setPointerCapture(e.pointerId);
        const next = calcStarsFromX(e.clientX);
        draftStarsRef.current = next;
        setPreviewStars(next);
      }
      return;
    }

    if (gesture.phase === 'horizontal') {
      const next = calcStarsFromX(e.clientX);
      if (next !== draftStarsRef.current) {
        draftStarsRef.current = next;
        setPreviewStars(next);
      }
    }
  };

  const finishGesture = (e: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
    if (stopPropagation) e.stopPropagation();
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== e.pointerId) return;

    gestureRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const draft = draftStarsRef.current;
    draftStarsRef.current = null;

    if (!commit || gesture.phase === 'scroll') {
      setPreviewStars(null);
      return;
    }

    const scrollMoved = hasScrollMoved(gesture.scrollSnapshot);
    if (scrollMoved) {
      setPreviewStars(null);
      return;
    }

    if (gesture.phase === 'horizontal') {
      if (draft !== null) {
        setCommittedStars(draft);
        setPreviewStars(null);
        onCommit(draft);
      } else {
        setPreviewStars(null);
      }
      return;
    }

    // phase === 'pending': validate as intentional tap
    const isValidTap = canCommitStarTap({
      dx: e.clientX - gesture.startX,
      dy: e.clientY - gesture.startY,
      durationMs: Date.now() - gesture.downAt,
      inScrollCooldown: gesture.inScrollCooldown,
      scrollMoved,
      pointerType: gesture.pointerType,
    });
    if (!isValidTap) {
      setPreviewStars(null);
      return;
    }

    if (onRequireAuth) {
      setPreviewStars(null);
      onRequireAuth();
      return;
    }

    const next = calcStarsFromX(e.clientX);
    const baseStars = committedStars !== null ? committedStars : value;
    const resolved = next === 0.5 && baseStars === 0.5 ? 0 : next;
    setCommittedStars(resolved);
    setPreviewStars(null);
    onCommit(resolved);
  };

  const gapClass = size === 'sm' ? 'gap-[2.5px] py-0' : 'gap-1.5 py-0.5 px-0.5';
  const btnDimClass = size === 'sm' ? 'w-[22.5px] h-[23px]' : 'w-8 h-8';
  const iconDimClass = size === 'sm' ? 'w-[21px] h-[21px]' : 'w-[26px] h-[26px]';

  return (
    <div
      ref={trackRef}
      data-rating-hotspot="true"
      onClick={stopPropagation ? (e) => e.stopPropagation() : undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishGesture(e, true)}
      onPointerCancel={(e) => finishGesture(e, false)}
      className={`inline-flex items-center ${gapClass} touch-pan-y select-none ${
        disabled ? 'opacity-75 cursor-default' : 'cursor-pointer'
      }`}
    >
      {[1, 2, 3, 4, 5].map((star) => {
        const threshold = star * 2;
        const state: 'full' | 'half' | 'empty' =
          displayScore === null
            ? 'empty'
            : displayScore >= threshold
              ? 'full'
              : displayScore === threshold - 1
                ? 'half'
                : 'empty';
        return (
          <button
            key={star}
            type="button"
            aria-disabled={disabled}
            aria-label={`给球员打 ${star * 2} 分`}
            onClick={(e) => {
              if (stopPropagation) e.stopPropagation();
              if (disabled) return;
              if (e.detail !== 0) return;
              if (onRequireAuth) {
                onRequireAuth();
                return;
              }
              setCommittedStars(star);
              onCommit(star);
            }}
            className={`${btnDimClass} flex items-center justify-center rounded-md transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-[#C60100]`}
          >
            <HalfStarIcon
              state={state}
              className={iconDimClass}
              tone={tone}
              blurEmpty={hasRated}
            />
          </button>
        );
      })}
    </div>
  );
};
