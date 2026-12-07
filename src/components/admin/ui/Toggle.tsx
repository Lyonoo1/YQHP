import React from 'react';
import { Loader2 } from 'lucide-react';
import { motion } from 'motion/react';

export interface ToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  loading?: boolean;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  dataTestId?: string;
}

const SPRING_TRANSITION = {
  type: 'spring',
  stiffness: 400,
  damping: 32,
} as const;

export const Toggle: React.FC<ToggleProps> = ({
  checked,
  onChange,
  disabled = false,
  loading = false,
  ariaLabel,
  size = 'md',
  dataTestId,
}) => {
  const isSm = size === 'sm';
  const isDisabled = disabled || loading;
  const travel = isSm ? 16 : 20;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-busy={loading || undefined}
      aria-label={ariaLabel}
      data-testid={dataTestId}
      disabled={isDisabled}
      onClick={() => {
        if (isDisabled) return;
        onChange(!checked);
      }}
      className={`relative inline-flex items-center rounded-full p-[2px] shrink-0 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C60100] ${
        isSm ? 'w-[38px] h-[22px]' : 'w-[46px] h-[26px]'
      } ${checked ? 'bg-[#C60100]' : 'bg-[#D1D5DB]'} ${
        disabled && !loading
          ? 'opacity-50 cursor-not-allowed'
          : loading
            ? 'opacity-80 cursor-not-allowed'
            : 'cursor-pointer'
      }`}
    >
      <motion.span
        aria-hidden="true"
        initial={false}
        animate={{ x: checked ? travel : 0 }}
        transition={SPRING_TRANSITION}
        className={`flex items-center justify-center rounded-full bg-white shadow-[0_2px_6px_rgba(20,21,24,0.18)] pointer-events-none ${
          isSm ? 'w-[18px] h-[18px]' : 'w-[22px] h-[22px]'
        }`}
      >
        {loading && (
          <Loader2
            className={`animate-spin ${
              checked ? 'text-[#C60100]' : 'text-[#6B7280]'
            } ${isSm ? 'w-2.5 h-2.5' : 'w-3 h-3'}`}
            strokeWidth={2.6}
            aria-hidden="true"
          />
        )}
      </motion.span>
    </button>
  );
};
