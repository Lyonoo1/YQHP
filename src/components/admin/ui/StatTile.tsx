import React from 'react';
import { motion } from 'motion/react';

export interface StatTileProps {
  label: string;
  value: React.ReactNode;
  delta?: React.ReactNode;
  accent?: boolean;
  loading?: boolean;
  onClick?: () => void;
  className?: string;
}

const CARD_BASE_CLASS =
  'bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 flex flex-col justify-between text-left';

const TAP_TRANSITION = {
  type: 'spring',
  stiffness: 400,
  damping: 32,
} as const;

export const StatTile: React.FC<StatTileProps> = ({
  label,
  value,
  delta,
  accent = false,
  loading = false,
  onClick,
  className = '',
}) => {
  const hasDelta =
    delta !== undefined && delta !== null && typeof delta !== 'boolean';

  const content = (
    <>
      <span className="block text-[12px] font-medium text-[#6B7280] leading-snug truncate">
        {label}
      </span>

      {loading ? (
        <div className="mt-2.5 space-y-2" aria-busy="true" aria-label={`${label} 加载中`}>
          <div className="h-[28px] w-20 rounded-lg bg-[#F1F3F6] animate-pulse" />
          {hasDelta && (
            <div className="h-3.5 w-14 rounded-md bg-[#F1F3F6] animate-pulse" />
          )}
        </div>
      ) : (
        <>
          <div
            className={`mt-2 text-[26px] sm:text-[28px] leading-none font-black tabular-nums italic tracking-tight truncate ${
              accent ? 'text-[#C60100]' : 'text-[#141518]'
            }`}
          >
            {value}
          </div>
          {hasDelta && (
            <div className="mt-2 text-[11px] font-medium text-[#6B7280] tabular-nums leading-tight truncate">
              {delta}
            </div>
          )}
        </>
      )}
    </>
  );

  if (onClick) {
    return (
      <motion.button
        type="button"
        onClick={onClick}
        whileTap={{ scale: 0.97 }}
        transition={TAP_TRANSITION}
        className={`w-full ${CARD_BASE_CLASS} cursor-pointer hover:border-[#C60100]/25 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C60100] ${className}`}
      >
        {content}
      </motion.button>
    );
  }

  return <div className={`${CARD_BASE_CLASS} ${className}`}>{content}</div>;
};
