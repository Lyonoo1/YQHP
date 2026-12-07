import React, { useRef } from 'react';
import { motion } from 'motion/react';

export interface PillTabOption<T extends string> {
  value: T;
  label: React.ReactNode;
  badge?: React.ReactNode;
  disabled?: boolean;
}

export interface PillTabsProps<T extends string> {
  options: ReadonlyArray<PillTabOption<T>>;
  value: T;
  onChange: (value: T) => void;
  layoutId: string;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  variant?: 'red' | 'dark';
  fullWidth?: boolean;
  className?: string;
}

const SPRING_TRANSITION = {
  type: 'spring',
  stiffness: 400,
  damping: 32,
} as const;

export function PillTabs<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  ariaLabel,
  size = 'md',
  variant = 'red',
  fullWidth = false,
  className = '',
}: PillTabsProps<T>): React.ReactElement {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isSm = size === 'sm';

  const selectByIndex = (targetIdx: number) => {
    const opt = options[targetIdx];
    if (!opt || opt.disabled) return;
    tabRefs.current[targetIdx]?.focus();
    if (opt.value !== value) {
      onChange(opt.value);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    if (options.length === 0) return;

    const findNextEnabled = (start: number, step: 1 | -1): number => {
      for (let offset = 1; offset <= options.length; offset += 1) {
        const idx = (start + offset * step + options.length) % options.length;
        if (!options[idx]?.disabled) return idx;
      }
      return -1;
    };

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = findNextEnabled(currentIdx, 1);
      if (next !== -1) selectByIndex(next);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = findNextEnabled(currentIdx, -1);
      if (prev !== -1) selectByIndex(prev);
    } else if (e.key === 'Home') {
      e.preventDefault();
      const first = options.findIndex((o) => !o.disabled);
      if (first !== -1) selectByIndex(first);
    } else if (e.key === 'End') {
      e.preventDefault();
      for (let idx = options.length - 1; idx >= 0; idx -= 1) {
        if (!options[idx]?.disabled) {
          selectByIndex(idx);
          break;
        }
      }
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`${
        fullWidth ? 'w-full grid auto-cols-fr grid-flow-col' : 'inline-flex'
      } items-center bg-[#F1F3F6] p-1 rounded-full select-none ${className}`}
    >
      {options.map((opt, idx) => {
        const isActive = opt.value === value;
        const hasBadge =
          opt.badge !== undefined &&
          opt.badge !== null &&
          typeof opt.badge !== 'boolean';

        return (
          <button
            key={opt.value}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-disabled={opt.disabled ? true : undefined}
            disabled={opt.disabled}
            onClick={() => {
              if (opt.disabled || isActive) return;
              onChange(opt.value);
            }}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`relative inline-flex items-center justify-center rounded-full font-semibold whitespace-nowrap min-w-0 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 ${
              variant === 'dark'
                ? 'focus-visible:outline-[#141518]'
                : 'focus-visible:outline-[#C60100]'
            } ${
              isSm ? 'h-7 px-3 text-[12px]' : 'h-8 px-3.5 text-[13px]'
            } ${
              isActive
                ? 'text-white'
                : 'text-[#6B7280] hover:text-[#141518]'
            }`}
          >
            {isActive && (
              <motion.span
                layoutId={layoutId}
                aria-hidden="true"
                transition={SPRING_TRANSITION}
                className={`absolute inset-0 rounded-full shadow-[0_1px_4px_rgba(20,21,24,0.16)] ${
                  variant === 'dark' ? 'bg-[#141518]' : 'bg-[#C60100]'
                }`}
              />
            )}
            <span className="relative z-10 inline-flex items-center justify-center gap-1.5 min-w-0">
              <span className="truncate">{opt.label}</span>
              {hasBadge && (
                <span
                  className={`inline-flex items-center justify-center rounded-full tabular-nums font-bold leading-none shrink-0 transition-colors ${
                    isSm
                      ? 'min-w-[16px] h-[16px] px-1 text-[10px]'
                      : 'min-w-[18px] h-[18px] px-1.5 text-[10px]'
                  } ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : 'bg-white text-[#6B7280] shadow-[0_1px_2px_rgba(20,21,24,0.06)]'
                  }`}
                >
                  {opt.badge}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
