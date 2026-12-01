import React, { useId } from 'react';
import { formatJerseyNumber } from '../shared/scoring';

export const AVATAR_BG_CLASS_MAP: Record<string, string> = {
  '#1D2432': 'bg-[#1D2432] text-white',
  '#C60100': 'bg-[#C60100] text-white',
  '#8B1A1A': 'bg-[#8B1A1A] text-white',
  '#1E3A5F': 'bg-[#1E3A5F] text-white',
  '#2C3E2D': 'bg-[#2C3E2D] text-white',
  '#4A2545': 'bg-[#4A2545] text-white',
  '#7C3A14': 'bg-[#7C3A14] text-white',
  '#1F4E5F': 'bg-[#1F4E5F] text-white',
  '#332E2B': 'bg-[#332E2B] text-white',
  '#0F766E': 'bg-[#0F766E] text-white',
  '#B45309': 'bg-[#B45309] text-white',
  '#312E81': 'bg-[#312E81] text-white',
};

const DEFAULT_JERSEY_PALETTES = [
  'bg-[#1D2432] text-white',
  'bg-[#8B1A1A] text-white',
  'bg-[#1E3A5F] text-white',
  'bg-[#2C3E2D] text-white',
  'bg-[#4A2545] text-white',
  'bg-[#7C3A14] text-white',
  'bg-[#1F4E5F] text-white',
  'bg-[#332E2B] text-white',
];

function getPaletteIndex(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % DEFAULT_JERSEY_PALETTES.length;
}

export function getDefaultAvatarBgHex(nickname: string, jerseyNumber: string): string {
  const displayJersey = formatJerseyNumber(jerseyNumber);
  const defaultHexes = [
    '#1D2432',
    '#8B1A1A',
    '#1E3A5F',
    '#2C3E2D',
    '#4A2545',
    '#7C3A14',
    '#1F4E5F',
    '#332E2B',
  ];
  return defaultHexes[getPaletteIndex(nickname + displayJersey)];
}

interface SuperAdminAvatarProps {
  size?: 'sm' | 'md' | 'lg';
}

export const SuperAdminAvatar: React.FC<SuperAdminAvatarProps> = ({ size = 'md' }) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `sa-bg-${uid}`;
  const glowId = `sa-glow-${uid}`;
  const crownId = `sa-crown-${uid}`;
  const gemId = `sa-gem-${uid}`;
  const rimId = `sa-rim-${uid}`;

  const dims =
    size === 'sm'
      ? 'w-10 h-10 rounded-xl'
      : size === 'lg'
        ? 'w-12 h-12 rounded-2xl'
        : 'w-11 h-11 rounded-xl';

  return (
    <div
      className={`${dims} relative shrink-0 select-none overflow-hidden shadow-[0_4px_12px_rgba(20,21,24,0.28)]`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 48 48" className="w-full h-full block" fill="none">
        <defs>
          <linearGradient id={bgId} x1="4" y1="2" x2="44" y2="46" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#262A36" />
            <stop offset="52%" stopColor="#141518" />
            <stop offset="100%" stopColor="#090A0D" />
          </linearGradient>
          <radialGradient id={glowId} cx="50%" cy="22%" r="64%">
            <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.28" />
            <stop offset="55%" stopColor="#C60100" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#090A0D" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={crownId} x1="12" y1="12" x2="36" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="50%" stopColor="#F59E0B" />
            <stop offset="100%" stopColor="#B45309" />
          </linearGradient>
          <linearGradient id={gemId} x1="24" y1="22" x2="24" y2="30" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F87171" />
            <stop offset="50%" stopColor="#DC2626" />
            <stop offset="100%" stopColor="#991B1B" />
          </linearGradient>
          <linearGradient id={rimId} x1="2" y1="2" x2="46" y2="46" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FDE68A" stopOpacity="0.55" />
            <stop offset="50%" stopColor="#F59E0B" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#FDE68A" stopOpacity="0.4" />
          </linearGradient>
        </defs>

        {/* Obsidian base + warm championship spotlight */}
        <rect width="48" height="48" fill={`url(#${bgId})`} />
        <rect width="48" height="48" fill={`url(#${glowId})`} />

        {/* Subtle etched basketball crest arcs */}
        <circle cx="24" cy="24" r="19" stroke="rgba(251,191,36,0.14)" strokeWidth="1" />
        <path
          d="M6.5 28.5C13 24.5 35 24.5 41.5 28.5"
          stroke="rgba(251,191,36,0.12)"
          strokeWidth="1"
          strokeLinecap="round"
        />
        <path
          d="M15 7.5C19 15 19 33 15 40.5"
          stroke="rgba(251,191,36,0.1)"
          strokeWidth="1"
          strokeLinecap="round"
        />
        <path
          d="M33 7.5C29 15 29 33 33 40.5"
          stroke="rgba(251,191,36,0.1)"
          strokeWidth="1"
          strokeLinecap="round"
        />

        {/* Championship 3-peak crown */}
        <path
          d="M12.5 31.5L10.5 18.2L18.4 23.4L24 13.8L29.6 23.4L37.5 18.2L35.5 31.5H12.5Z"
          fill={`url(#${crownId})`}
          stroke="#FEF3C7"
          strokeOpacity="0.45"
          strokeWidth="0.7"
          strokeLinejoin="round"
        />
        {/* Crown peak pearls */}
        <circle cx="10.5" cy="16.4" r="1.6" fill="#FEF08A" />
        <circle cx="24" cy="11.6" r="2.05" fill="#FEF08A" />
        <circle cx="37.5" cy="16.4" r="1.6" fill="#FEF08A" />

        {/* Hupu crimson centerpiece gem */}
        <path d="M24 22.3L26.8 26.2L24 29.8L21.2 26.2L24 22.3Z" fill={`url(#${gemId})`} />
        <path d="M24 23.2L25.4 25.5L24 26.2L22.6 25.5L24 23.2Z" fill="#FCA5A5" fillOpacity="0.65" />

        {/* Crown base band */}
        <rect x="12.5" y="33.2" width="23" height="2.8" rx="1.4" fill={`url(#${crownId})`} />

        {/* Subtle inner gold rim */}
        <rect
          x="1"
          y="1"
          width="46"
          height="46"
          rx="11"
          stroke={`url(#${rimId})`}
          strokeWidth="1.2"
        />
      </svg>
    </div>
  );
};

interface PlayerAvatarProps {
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  shape?: 'rounded' | 'circle';
}

export const PlayerAvatar: React.FC<PlayerAvatarProps> = ({
  nickname,
  jerseyNumber,
  avatarBg,
  size = 'md',
  shape = 'rounded',
}) => {
  const displayJersey = formatJerseyNumber(jerseyNumber);
  const normalizedBg = avatarBg?.trim().toUpperCase();
  const palette =
    (normalizedBg && AVATAR_BG_CLASS_MAP[normalizedBg]) ||
    DEFAULT_JERSEY_PALETTES[getPaletteIndex(nickname + displayJersey)];
  const radius =
    shape === 'circle'
      ? 'rounded-full'
      : size === 'xs' || size === 'sm'
        ? 'rounded-lg'
        : 'rounded-xl';
  const dims =
    size === 'xs'
      ? `w-6 h-6 ${radius} text-[10px]`
      : size === 'sm'
        ? `w-9 h-9 ${radius} text-sm`
        : size === 'lg'
          ? `w-14 h-14 ${radius} text-2xl`
          : `w-11 h-11 ${radius} text-lg`;

  const initial = nickname.trim().slice(0, 1).toUpperCase();

  return (
    <div
      className={`${dims} ${palette} relative flex flex-col items-center justify-center shrink-0 select-none overflow-hidden shadow-xs`}
      aria-hidden="true"
    >
      <span className="font-score font-extrabold leading-none tracking-tight">
        {displayJersey}
      </span>
      {size !== 'sm' && size !== 'xs' && (
        <span className="text-[9px] leading-none opacity-80 mt-0.5 font-medium">
          {initial}
        </span>
      )}
    </div>
  );
};
