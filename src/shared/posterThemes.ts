export type PosterBackdropVariant =
  | 'ambient_mesh'
  | 'silk_beam'
  | 'hairline_frame'
  | 'horizon_glow'
  | 'pattern_basketball_corner'
  | 'pattern_court_arc'
  | 'pattern_crown_rays'
  | 'pattern_parquet_weave'
  | 'pattern_net_mesh'
  | 'pattern_dot_halftone';

export interface PosterBackdropTheme {
  id: string;
  label: string;
  /** Whether this theme includes a subtle, low-contrast basketball/editorial pattern */
  hasPattern: boolean;
  /** Primary smooth atmospheric gradient stops [top, mid, bottom] */
  gradient: readonly [string, string, string];
  /** Soft diffused radial spotlight glow (rgba) near top-right */
  spotlightColor: string;
  /** Secondary subtle ambient glow (rgba) near bottom-left */
  accentGlowColor: string;
  /** Third soft ambient tint for mesh/beam depth (rgba) */
  meshGlowColor: string;
  /** Whisper-quiet pattern / hairline tint (rgba, kept subtle so it never competes with text) */
  subtleLineColor: string;
  /** Clean editorial backdrop variant — intentionally restrained behind typography */
  variant: PosterBackdropVariant;
  /** Fallback loading placeholder background hex */
  placeholderBg: string;
}

export const POSTER_BACKDROP_THEMES: readonly PosterBackdropTheme[] = [
  // --- 6 Subtle Patterned Styles (patterns softly tucked to corners/edges, never obstructing text) ---
  {
    id: 'crimson_arena',
    label: '绯红主场',
    hasPattern: true,
    gradient: ['#7C3944', '#5A2E38', '#3B1F27'],
    spotlightColor: 'rgba(227, 68, 76, 0.22)',
    accentGlowColor: 'rgba(185, 28, 28, 0.14)',
    meshGlowColor: 'rgba(251, 146, 138, 0.08)',
    subtleLineColor: 'rgba(255, 255, 255, 0.065)',
    variant: 'pattern_basketball_corner',
    placeholderBg: '#5A2E38',
  },
  {
    id: 'midnight_court',
    label: '深夜球馆',
    hasPattern: true,
    gradient: ['#263B5E', '#1A2A46', '#101A2E'],
    spotlightColor: 'rgba(96, 165, 250, 0.20)',
    accentGlowColor: 'rgba(37, 99, 235, 0.13)',
    meshGlowColor: 'rgba(147, 197, 253, 0.07)',
    subtleLineColor: 'rgba(255, 255, 255, 0.065)',
    variant: 'pattern_court_arc',
    placeholderBg: '#1A2A46',
  },
  {
    id: 'obsidian_gold',
    label: '黑金冠军',
    hasPattern: true,
    gradient: ['#3A3126', '#231F1B', '#141312'],
    spotlightColor: 'rgba(245, 190, 80, 0.20)',
    accentGlowColor: 'rgba(180, 120, 32, 0.12)',
    meshGlowColor: 'rgba(253, 224, 130, 0.06)',
    subtleLineColor: 'rgba(253, 230, 138, 0.075)',
    variant: 'pattern_crown_rays',
    placeholderBg: '#231F1B',
  },
  {
    id: 'celtic_emerald',
    label: '翠绿铁血',
    hasPattern: true,
    gradient: ['#235042', '#17382F', '#0E241E'],
    spotlightColor: 'rgba(52, 211, 153, 0.16)',
    accentGlowColor: 'rgba(16, 185, 129, 0.12)',
    meshGlowColor: 'rgba(167, 243, 208, 0.06)',
    subtleLineColor: 'rgba(255, 255, 255, 0.055)',
    variant: 'pattern_parquet_weave',
    placeholderBg: '#17382F',
  },
  {
    id: 'sunset_streetball',
    label: '落日球场',
    hasPattern: true,
    gradient: ['#844A39', '#5A3134', '#331E26'],
    spotlightColor: 'rgba(251, 146, 60, 0.22)',
    accentGlowColor: 'rgba(225, 29, 72, 0.12)',
    meshGlowColor: 'rgba(253, 186, 116, 0.08)',
    subtleLineColor: 'rgba(255, 255, 255, 0.06)',
    variant: 'pattern_net_mesh',
    placeholderBg: '#5A3134',
  },
  {
    id: 'indigo_velvet',
    label: '星夜靛蓝',
    hasPattern: true,
    gradient: ['#37396B', '#25274D', '#161732'],
    spotlightColor: 'rgba(129, 140, 248, 0.22)',
    accentGlowColor: 'rgba(99, 102, 241, 0.14)',
    meshGlowColor: 'rgba(199, 210, 254, 0.07)',
    subtleLineColor: 'rgba(199, 210, 254, 0.085)',
    variant: 'pattern_dot_halftone',
    placeholderBg: '#25274D',
  },

  // --- 6 Pure Atmospheric Styles (zero patterns, ultra-minimal light & color) ---
  {
    id: 'titanium_slate',
    label: '钛灰极简',
    hasPattern: false,
    gradient: ['#444852', '#2E3138', '#1C1E22'],
    spotlightColor: 'rgba(226, 232, 240, 0.14)',
    accentGlowColor: 'rgba(148, 163, 184, 0.10)',
    meshGlowColor: 'rgba(255, 255, 255, 0.05)',
    subtleLineColor: 'rgba(255, 255, 255, 0.05)',
    variant: 'ambient_mesh',
    placeholderBg: '#2E3138',
  },
  {
    id: 'showtime_purple',
    label: '紫金荣耀',
    hasPattern: false,
    gradient: ['#543468', '#39234B', '#22142F'],
    spotlightColor: 'rgba(250, 204, 21, 0.16)',
    accentGlowColor: 'rgba(168, 85, 247, 0.16)',
    meshGlowColor: 'rgba(233, 213, 255, 0.07)',
    subtleLineColor: 'rgba(254, 240, 138, 0.05)',
    variant: 'silk_beam',
    placeholderBg: '#39234B',
  },
  {
    id: 'nordic_steel',
    label: '冰川暮蓝',
    hasPattern: false,
    gradient: ['#344E5C', '#243844', '#16242D'],
    spotlightColor: 'rgba(125, 211, 252, 0.18)',
    accentGlowColor: 'rgba(56, 189, 248, 0.11)',
    meshGlowColor: 'rgba(224, 242, 254, 0.06)',
    subtleLineColor: 'rgba(255, 255, 255, 0.05)',
    variant: 'ambient_mesh',
    placeholderBg: '#243844',
  },
  {
    id: 'mocha_leather',
    label: '复古棕革',
    hasPattern: false,
    gradient: ['#5B4234', '#3E2D24', '#261B16'],
    spotlightColor: 'rgba(217, 150, 92, 0.20)',
    accentGlowColor: 'rgba(180, 83, 9, 0.13)',
    meshGlowColor: 'rgba(254, 215, 170, 0.07)',
    subtleLineColor: 'rgba(255, 244, 230, 0.055)',
    variant: 'hairline_frame',
    placeholderBg: '#3E2D24',
  },
  {
    id: 'olive_vintage',
    label: '复古橄榄',
    hasPattern: false,
    gradient: ['#49523D', '#333A2B', '#20251C'],
    spotlightColor: 'rgba(190, 208, 130, 0.16)',
    accentGlowColor: 'rgba(132, 169, 92, 0.11)',
    meshGlowColor: 'rgba(236, 252, 203, 0.055)',
    subtleLineColor: 'rgba(255, 255, 255, 0.05)',
    variant: 'hairline_frame',
    placeholderBg: '#333A2B',
  },
  {
    id: 'rosewood_dusk',
    label: '暮色玫瑰',
    hasPattern: false,
    gradient: ['#6A3D52', '#4B2B3B', '#2E1A25'],
    spotlightColor: 'rgba(244, 143, 177, 0.19)',
    accentGlowColor: 'rgba(190, 24, 93, 0.13)',
    meshGlowColor: 'rgba(252, 231, 243, 0.065)',
    subtleLineColor: 'rgba(255, 255, 255, 0.05)',
    variant: 'horizon_glow',
    placeholderBg: '#4B2B3B',
  },
] as const;

export function getPosterThemeById(id?: string): PosterBackdropTheme | undefined {
  if (!id) return undefined;
  return POSTER_BACKDROP_THEMES.find((t) => t.id === id);
}

/**
 * Picks a random poster backdrop theme, avoiding immediate repeats when `excludeId` is provided.
 */
export function pickRandomPosterTheme(
  excludeId?: string,
  rng: () => number = Math.random,
): PosterBackdropTheme {
  const candidates = excludeId
    ? POSTER_BACKDROP_THEMES.filter((t) => t.id !== excludeId)
    : POSTER_BACKDROP_THEMES;
  const pool = candidates.length > 0 ? candidates : POSTER_BACKDROP_THEMES;
  const raw = rng();
  const clamped = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  const index = Math.floor(clamped * pool.length);
  return pool[index] ?? POSTER_BACKDROP_THEMES[0];
}
