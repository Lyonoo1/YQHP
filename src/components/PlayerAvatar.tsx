import React, { useEffect, useId, useState } from 'react';
import { extractUploadedAvatarFilename } from '../shared/avatarRules';
import {
  formatJerseyNumber,
  getDefaultSpectatorAvatarPreset,
  normalizeCustomAvatarPreset,
  normalizeSpectatorAvatarPreset,
  type CustomAvatarPresetId,
  type SpectatorAvatarPresetId,
} from '../shared/scoring';
import type { UserRole } from '../shared/types';
import crowPlaneAvatar from '../assets/images/crow_plane_hd_1796353576896.webp';
import blackMambaAvatar from '../assets/images/mamba_hoop_avatar_1796353577756.webp';
import threeSplashAvatar from '../assets/images/three_point_splash_1796353579413.webp';
import slamDunkAvatar from '../assets/images/slam_dunk_spirit_1796353581685.webp';
import hupuFlameAvatar from '../assets/images/hupu_crimson_flame_1796353580735.webp';
import streetShibaAvatar from '../assets/images/streetball_cool_cat_1796353582443.webp';
import nightNightAvatar from '../assets/images/night_night_avatar_1796375063163.webp';
import goneFishingAvatar from '../assets/images/gone_fishing_avatar_1796375061471.webp';
import brickSmithAvatar from '../assets/images/brick_smith_avatar_1796375060665.webp';
import tacoKingAvatar from '../assets/images/taco_king_avatar_1796375058833.webp';
import alienBlockAvatar from '../assets/images/alien_block_avatar_1796375060095.webp';
import iceVeinsAvatar from '../assets/images/ice_veins_avatar_1796375061141.webp';
import gooseEggAvatar from '../assets/images/goose_egg_avatar.svg';
import carryTeamAvatar from '../assets/images/carry_team_avatar.svg';
import buzzerBeaterAvatar from '../assets/images/buzzer_beater_avatar.svg';
import jokerHorseAvatar from '../assets/images/joker_horse_avatar.svg';

export const CROW_PLANE_AVATAR_SRC = crowPlaneAvatar;

export const CUSTOM_AVATAR_IMAGE_MAP: Record<CustomAvatarPresetId, string> = {
  crow_plane: crowPlaneAvatar,
  black_mamba: blackMambaAvatar,
  three_splash: threeSplashAvatar,
  slam_dunk: slamDunkAvatar,
  hupu_flame: hupuFlameAvatar,
  street_shiba: streetShibaAvatar,
  night_night: nightNightAvatar,
  gone_fishing: goneFishingAvatar,
  brick_smith: brickSmithAvatar,
  taco_king: tacoKingAvatar,
  alien_block: alienBlockAvatar,
  ice_veins: iceVeinsAvatar,
  goose_egg: gooseEggAvatar,
  carry_team: carryTeamAvatar,
  buzzer_beater: buzzerBeaterAvatar,
  joker_horse: jokerHorseAvatar,
};

const AVATAR_BASE_PATH = (import.meta.env?.BASE_URL ?? '/').replace(/\/$/, '');

export function getCustomAvatarImageSrc(preset?: string): string | undefined {
  const uploadedFilename = extractUploadedAvatarFilename(preset);
  if (uploadedFilename) {
    return `${AVATAR_BASE_PATH}/api/avatars/${uploadedFilename}`;
  }
  const normalized = normalizeCustomAvatarPreset(preset);
  return normalized ? CUSTOM_AVATAR_IMAGE_MAP[normalized] : undefined;
}

/**
 * 园区虎扑专属兜底默认头像：极简冷灰球场底色 + 戴园区红发带球友剪影 + 迷你篮球徽记
 */
export const DefaultCommentAvatar: React.FC<{ className?: string }> = ({
  className = 'w-7 h-7',
}) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `park-fallback-bg-${uid}`;
  const ballId = `park-fallback-ball-${uid}`;

  return (
    <span
      aria-hidden="true"
      className={`${className} rounded-full overflow-hidden inline-flex items-center justify-center shrink-0 ring-1 ring-[#E4E6EC] shadow-2xs`}
    >
      <svg viewBox="0 0 36 36" className="w-full h-full block" fill="none">
        <defs>
          <linearGradient id={bgId} x1="4" y1="2" x2="32" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F8F9FB" />
            <stop offset="100%" stopColor="#ECEEF3" />
          </linearGradient>
          <radialGradient id={ballId} cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#FB923C" />
            <stop offset="65%" stopColor="#EA580C" />
            <stop offset="100%" stopColor="#C2410C" />
          </radialGradient>
        </defs>

        {/* Clean Apple-gray circular backdrop with subtle half-court arc */}
        <circle cx="18" cy="18" r="18" fill={`url(#${bgId})`} />
        <path
          d="M5 12.5C9.5 8.5 26.5 8.5 31 12.5"
          stroke="#DCE0E8"
          strokeWidth="1.1"
          strokeLinecap="round"
        />

        {/* Park baller jersey shoulders (dark slate + crisp Hupu red collar trim) */}
        <path
          d="M6.8 34.5C7.9 27.6 11.7 23.6 17.5 23.6C23.3 23.6 27.1 27.6 28.2 34.5H6.8Z"
          fill="#2B313E"
        />
        <path
          d="M13.6 24.1L17.5 28.4L21.4 24.1"
          stroke="#C60100"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M15.1 23.9L17.5 26.5L19.9 23.9H15.1Z"
          fill="#F3F4F6"
        />

        {/* Baller head + signature Hupu crimson headband */}
        <circle cx="17.5" cy="15.2" r="5.6" fill="#3A4150" />
        <path
          d="M12.1 13.6C13.7 12.6 21.3 12.6 22.9 13.6V15.5C21.2 14.7 13.8 14.7 12.1 15.5V13.6Z"
          fill="#C60100"
        />
        {/* Tiny headband knot tail */}
        <path
          d="M22.7 14.2L25.2 13.4M22.7 14.9L24.9 15.6"
          stroke="#C60100"
          strokeWidth="1.35"
          strokeLinecap="round"
        />

        {/* Mini basketball badge tucked on lower-right */}
        <circle cx="27.2" cy="25.6" r="4.8" fill={`url(#${ballId})`} stroke="#FFFFFF" strokeWidth="1.2" />
        <path
          d="M22.9 25.6H31.5M27.2 21.3V29.9M24.4 22.7C25.9 24.3 25.9 26.9 24.4 28.5M30 22.7C28.5 24.3 28.5 26.9 30 28.5"
          stroke="#7C2D12"
          strokeOpacity="0.65"
          strokeWidth="0.75"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
};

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
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  shape?: 'rounded' | 'circle';
}

export const SuperAdminAvatar: React.FC<SuperAdminAvatarProps> = ({
  size = 'md',
  shape = 'rounded',
}) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `sa-bg-${uid}`;
  const glowId = `sa-glow-${uid}`;
  const crownId = `sa-crown-${uid}`;
  const gemId = `sa-gem-${uid}`;
  const rimId = `sa-rim-${uid}`;

  const radius =
    shape === 'circle'
      ? 'rounded-full'
      : size === 'xs' || size === 'sm'
        ? 'rounded-lg'
        : size === 'lg' || size === 'xl'
          ? 'rounded-2xl'
          : 'rounded-xl';

  const dims =
    size === 'xs'
      ? `w-6 h-6 ${radius}`
      : size === 'sm'
        ? `w-9 h-9 ${radius}`
        : size === 'xl'
          ? `w-20 h-20 ${radius}`
          : size === 'lg'
            ? `w-12 h-12 ${radius}`
            : `w-11 h-11 ${radius}`;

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
        {shape === 'circle' ? (
          <circle cx="24" cy="24" r="22.5" stroke={`url(#${rimId})`} strokeWidth="1.2" />
        ) : (
          <rect
            x="1"
            y="1"
            width="46"
            height="46"
            rx="11"
            stroke={`url(#${rimId})`}
            strokeWidth="1.2"
          />
        )}
      </svg>
    </div>
  );
};

export const SpectatorAvatarIcon: React.FC<{
  preset: SpectatorAvatarPresetId;
  className?: string;
}> = ({ preset, className = 'w-full h-full' }) => {
  switch (preset) {
    case 'melon':
      return (
        <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden="true">
          {/* Watermelon rind */}
          <path
            d="M9 20.5C9 29.6 15.7 37 24 37C32.3 37 39 29.6 39 20.5H9Z"
            fill="#22C55E"
          />
          <path
            d="M11.6 20.5C11.6 28 17.2 34.2 24 34.2C30.8 34.2 36.4 28 36.4 20.5H11.6Z"
            fill="#DCFCE7"
          />
          {/* Watermelon flesh */}
          <path
            d="M13.5 20.5C13.5 26.9 18.2 32.1 24 32.1C29.8 32.1 34.5 26.9 34.5 20.5H13.5Z"
            fill="#EF4444"
          />
          {/* Seeds */}
          <ellipse cx="19" cy="24.5" rx="1.15" ry="1.8" transform="rotate(-18 19 24.5)" fill="#18181B" />
          <ellipse cx="24" cy="27.2" rx="1.15" ry="1.8" fill="#18181B" />
          <ellipse cx="29" cy="24.5" rx="1.15" ry="1.8" transform="rotate(18 29 24.5)" fill="#18181B" />
          <ellipse cx="21.5" cy="22.8" rx="0.95" ry="1.4" transform="rotate(-10 21.5 22.8)" fill="#18181B" />
          <ellipse cx="26.5" cy="22.8" rx="0.95" ry="1.4" transform="rotate(10 26.5 22.8)" fill="#18181B" />
          {/* Top sparkle */}
          <path d="M24 11V14.5M18 13.5L20 15.8M30 13.5L28 15.8" stroke="#FEF08A" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'popcorn':
      return (
        <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden="true">
          {/* Puffy popcorn top */}
          <circle cx="17.5" cy="17.5" r="4.2" fill="#FEF3C7" />
          <circle cx="24" cy="15" r="4.8" fill="#FFFBEB" />
          <circle cx="30.5" cy="17.5" r="4.2" fill="#FDE68A" />
          <circle cx="20.5" cy="19.5" r="3.6" fill="#FDE68A" />
          <circle cx="27.5" cy="19.5" r="3.6" fill="#FEF3C7" />
          {/* Bucket */}
          <path d="M14 21H34L31.4 37.5H16.6L14 21Z" fill="#FFFFFF" />
          <path d="M17.5 21H21.2L20.3 37.5H17.6L17.5 21Z" fill="#EF4444" />
          <path d="M26.8 21H30.5L29.6 37.5H27L26.8 21Z" fill="#EF4444" />
          <rect x="13" y="19.5" width="22" height="2.6" rx="1.3" fill="#F59E0B" />
        </svg>
      );
    case 'camera':
      return (
        <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden="true">
          {/* Camera top hump */}
          <path d="M18.5 14.5L20.5 12H27.5L29.5 14.5H18.5Z" fill="#E5E7EB" />
          {/* Body */}
          <rect x="10.5" y="15" width="27" height="20" rx="4.5" fill="#F9FAFB" />
          <rect x="10.5" y="19" width="27" height="4" fill="#EF4444" />
          {/* Lens */}
          <circle cx="24" cy="25.5" r="6.8" fill="#1F2937" stroke="#E5E7EB" strokeWidth="1.6" />
          <circle cx="24" cy="25.5" r="3.8" fill="#38BDF8" />
          <circle cx="22.4" cy="24" r="1.2" fill="#FFFFFF" />
          {/* Flash */}
          <circle cx="32.5" cy="17.5" r="1.4" fill="#FACC15" />
        </svg>
      );
    case 'whistle':
      return (
        <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden="true">
          {/* Lanyard ring */}
          <circle cx="13.5" cy="17.5" r="3.2" stroke="#FDE68A" strokeWidth="2" />
          {/* Whistle body */}
          <path
            d="M15.5 20H35.5C36.8 20 37.5 21 37.2 22.2L36 25.5H29.5C28.8 31.2 24.4 35 19.2 35C13.8 35 10.2 31.2 10.2 26.2C10.2 22.8 12.4 20 15.5 20Z"
            fill="#F3F4F6"
          />
          <circle cx="19.5" cy="27.2" r="3.6" fill="#F59E0B" />
          <path d="M26 20H31V22.8H26V20Z" fill="#1F2937" />
          {/* Sound waves */}
          <path d="M36 14.5L39 12.5M38.5 18H41.5" stroke="#FEF08A" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case 'megaphone':
      return (
        <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden="true">
          {/* Handle */}
          <path d="M16.5 28L19 36.2C19.3 37.1 20.2 37.6 21.1 37.4L23 36.8L20.5 28H16.5Z" fill="#E5E7EB" />
          {/* Cone */}
          <path d="M13 21.5L32.5 13.5V34.5L13 26.5V21.5Z" fill="#F9FAFB" />
          <path d="M29 14.9L32.5 13.5V34.5L29 33.1V14.9Z" fill="#EF4444" />
          <rect x="10.5" y="20.5" width="4.2" height="7" rx="2" fill="#F59E0B" />
          {/* Cheer waves */}
          <path d="M36 19L39.5 17M36.5 24H40.5M36 29L39.5 31" stroke="#FEF08A" strokeWidth="1.9" strokeLinecap="round" />
        </svg>
      );
    case 'ticket':
      return (
        <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden="true">
          {/* Ticket body */}
          <path
            d="M10 17C10 15.3 11.3 14 13 14H35C36.7 14 38 15.3 38 17V21C36.3 21 35 22.3 35 24C35 25.7 36.3 27 38 27V31C38 32.7 36.7 34 35 34H13C11.3 34 10 32.7 10 31V27C11.7 27 13 25.7 13 24C13 22.3 11.7 21 10 21V17Z"
            fill="#FDE68A"
          />
          {/* Stub divider */}
          <path d="M28.5 15.5V32.5" stroke="#B45309" strokeWidth="1.5" strokeDasharray="2.2 2.2" />
          {/* Star emblem */}
          <path
            d="M19.5 19.2L21 22.3L24.4 22.8L21.9 25.2L22.5 28.6L19.5 27L16.5 28.6L17.1 25.2L14.6 22.8L18 22.3L19.5 19.2Z"
            fill="#DC2626"
          />
          <rect x="31" y="20" width="3" height="8" rx="1.2" fill="#B45309" fillOpacity="0.65" />
        </svg>
      );
    case 'clipboard':
      return (
        <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden="true">
          {/* Board */}
          <rect x="12.5" y="13.5" width="23" height="25" rx="3.2" fill="#F8FAFC" />
          {/* Clip */}
          <rect x="18.5" y="10.5" width="11" height="5" rx="2" fill="#F59E0B" />
          {/* Court lines & X/O play */}
          <circle cx="19" cy="22" r="2.2" stroke="#DC2626" strokeWidth="1.8" />
          <path d="M27.5 20L31 23.5M31 20L27.5 23.5" stroke="#2563EB" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M19 26.5C21 31 27 31 29.5 26.5" stroke="#16A34A" strokeWidth="1.8" strokeLinecap="round" strokeDasharray="2 2" />
          <path d="M27.8 26.2L30 25.8L30.2 28.1" stroke="#16A34A" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'sunglasses':
      return (
        <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden="true">
          {/* Bridge & frame */}
          <path d="M8.5 20.5H39.5" stroke="#FDE68A" strokeWidth="2.4" strokeLinecap="round" />
          {/* Left lens */}
          <path
            d="M10 20.5H22.2V25.5C22.2 28.8 19.5 31.2 16.1 31.2C12.7 31.2 10 28.8 10 25.5V20.5Z"
            fill="#111827"
            stroke="#FDE68A"
            strokeWidth="1.6"
          />
          {/* Right lens */}
          <path
            d="M25.8 20.5H38V25.5C38 28.8 35.3 31.2 31.9 31.2C28.5 31.2 25.8 28.8 25.8 25.5V20.5Z"
            fill="#111827"
            stroke="#FDE68A"
            strokeWidth="1.6"
          />
          {/* Glint */}
          <path d="M13 23.2L16.2 27.2" stroke="#FFFFFF" strokeOpacity="0.65" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M28.8 23.2L32 27.2" stroke="#FFFFFF" strokeOpacity="0.65" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'drink':
      return (
        <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden="true">
          {/* Straw */}
          <path d="M26 19L28.5 11.5L33 10.5" stroke="#FEF08A" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          {/* Cup */}
          <path d="M15.5 19.5H32.5L30.2 37.5H17.8L15.5 19.5Z" fill="#F8FAFC" />
          {/* Cold soda / sports drink fill */}
          <path d="M17.2 24H30.8L29.4 35.8H18.6L17.2 24Z" fill="#38BDF8" />
          {/* Ice cubes */}
          <rect x="19.5" y="25.8" width="4" height="4" rx="0.9" fill="#E0F2FE" />
          <rect x="24.8" y="27.2" width="3.8" height="3.8" rx="0.9" fill="#BAE6FD" />
          {/* Lid */}
          <rect x="14" y="17.5" width="20" height="3" rx="1.5" fill="#EF4444" />
        </svg>
      );
  }
};

interface PlayerAvatarProps {
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  previewImageSrc?: string;
  role?: UserRole;
  isSystemAdmin?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  shape?: 'rounded' | 'circle' | 'card';
}

const PlayerAvatarInner: React.FC<PlayerAvatarProps> = ({
  nickname,
  jerseyNumber,
  avatarBg,
  avatarPreset,
  previewImageSrc,
  role,
  isSystemAdmin,
  size = 'md',
  shape = 'rounded',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const resolvedImageSrc = previewImageSrc || getCustomAvatarImageSrc(avatarPreset);

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedImageSrc]);

  if (isSystemAdmin || (role === 'super_admin' && jerseyNumber === '--')) {
    return <SuperAdminAvatar size={size} shape={shape === 'circle' ? 'circle' : 'rounded'} />;
  }

  const displayJersey = formatJerseyNumber(jerseyNumber);
  const isSpectatorAvatar = role === 'spectator' || displayJersey === '--';
  const normalizedBg = avatarBg?.trim().toUpperCase();
  const palette =
    (normalizedBg && AVATAR_BG_CLASS_MAP[normalizedBg]) ||
    DEFAULT_JERSEY_PALETTES[getPaletteIndex(nickname + displayJersey)];
  const radius =
    shape === 'circle'
      ? 'rounded-full'
      : shape === 'card'
        ? 'rounded-[6px]'
        : size === 'xs' || size === 'sm'
          ? 'rounded-lg'
          : size === 'xl'
            ? 'rounded-[22px]'
            : 'rounded-xl';
  const dims =
    shape === 'card'
      ? `w-[60px] h-[64px] ${radius} text-[23px]`
      : size === 'xs'
        ? `w-6 h-6 ${radius} text-[10px]`
        : size === 'sm'
          ? `w-9 h-9 ${radius} text-sm`
          : size === 'xl'
            ? `w-20 h-20 ${radius} text-3xl`
            : size === 'lg'
              ? `w-14 h-14 ${radius} text-2xl`
              : `w-11 h-11 ${radius} text-lg`;

  if (resolvedImageSrc) {
    const fallbackChar = nickname.trim().slice(0, 1).toUpperCase() || '球';
    return (
      <div
        className={`${dims} relative shrink-0 select-none overflow-hidden bg-[#ECEEF3] shadow-xs ring-1 ring-black/[0.06]`}
        aria-hidden="true"
      >
        {!imgFailed ? (
          <img
            src={resolvedImageSrc}
            alt={nickname || '球手头像'}
            decoding="async"
            onError={() => setImgFailed(true)}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover block"
          />
        ) : (
          <div className="w-full h-full bg-[#1D2432] flex items-center justify-center text-white font-black text-xs">
            {fallbackChar}
          </div>
        )}
      </div>
    );
  }

  if (isSpectatorAvatar) {
    const resolvedPreset =
      normalizeSpectatorAvatarPreset(avatarPreset) ??
      getDefaultSpectatorAvatarPreset(nickname || 'spectator');
    return (
      <div
        className={`${dims} ${palette} relative flex items-center justify-center shrink-0 select-none overflow-hidden shadow-xs`}
        aria-hidden="true"
      >
        <div className="absolute inset-0 bg-gradient-to-b from-white/15 via-transparent to-black/20 pointer-events-none" />
        <SpectatorAvatarIcon preset={resolvedPreset} className="w-[84%] h-[84%] relative z-[1]" />
      </div>
    );
  }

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

export const PlayerAvatar = React.memo(PlayerAvatarInner);

