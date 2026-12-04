export type PosterBackdropVariant =
  | 'ambient_mesh'
  | 'silk_beam'
  | 'hairline_frame'
  | 'horizon_glow'
  | 'arena_spotlight'
  | 'duotone_aurora'
  | 'champagne_rim'
  | 'diagonal_sheen'
  | 'horizon_mist'
  | 'studio_halo'
  | 'court_lines'
  | 'hardwood_parquet'
  | 'net_mesh'
  | 'jersey_pinstripe'
  | 'micro_dot_matrix'
  | 'hoop_rings';

export interface PosterBackdropTheme {
  id: string;
  label: string;
  /** Primary smooth atmospheric gradient stops [top, mid, bottom] */
  gradient: readonly [string, string, string];
  /** Soft diffused radial spotlight glow (rgba) near top-right */
  spotlightColor: string;
  /** Secondary subtle ambient glow (rgba) near bottom-left */
  accentGlowColor: string;
  /** Third soft ambient tint for mesh/beam depth (rgba) */
  meshGlowColor: string;
  /** Whisper-quiet hairline / pattern ink tint (rgba, kept subtle so it never competes with text) */
  subtleLineColor: string;
  /** Clean editorial or restrained basketball-patterned backdrop variant */
  variant: PosterBackdropVariant;
  /** Whether this backdrop renders a subtle geometric/basketball texture pattern */
  patterned?: boolean;
  /** Fallback loading placeholder background hex */
  placeholderBg: string;
}

export const POSTER_BACKDROP_THEMES: readonly PosterBackdropTheme[] = [
  // --- 6 Restrained Patterned Basketball & Editorial Styles (subtle texture, never overpowering) ---
  {
    id: 'court_blueprint',
    label: '球场战术线',
    gradient: ['#1D3458', '#13233E', '#0B1526'],
    spotlightColor: 'rgba(96, 165, 250, 0.16)',
    accentGlowColor: 'rgba(37, 99, 235, 0.11)',
    meshGlowColor: 'rgba(147, 197, 253, 0.07)',
    subtleLineColor: 'rgba(191, 219, 254, 0.125)',
    variant: 'court_lines',
    patterned: true,
    placeholderBg: '#13233E',
  },
  {
    id: 'celtic_parquet',
    label: '凯尔特拼花',
    gradient: ['#1D3E33', '#132B24', '#0B1A15'],
    spotlightColor: 'rgba(250, 204, 21, 0.12)',
    accentGlowColor: 'rgba(16, 185, 129, 0.10)',
    meshGlowColor: 'rgba(167, 243, 208, 0.06)',
    subtleLineColor: 'rgba(236, 253, 245, 0.115)',
    variant: 'hardwood_parquet',
    patterned: true,
    placeholderBg: '#132B24',
  },
  {
    id: 'swish_mesh',
    label: '篮网菱格',
    gradient: ['#4E1F2A', '#34141D', '#1E0B11'],
    spotlightColor: 'rgba(248, 113, 113, 0.16)',
    accentGlowColor: 'rgba(159, 18, 57, 0.12)',
    meshGlowColor: 'rgba(254, 202, 202, 0.06)',
    subtleLineColor: 'rgba(255, 241, 242, 0.115)',
    variant: 'net_mesh',
    patterned: true,
    placeholderBg: '#34141D',
  },
  {
    id: 'classic_pinstripe',
    label: '复古条纹',
    gradient: ['#232735', '#171A25', '#0E1018'],
    spotlightColor: 'rgba(226, 232, 240, 0.13)',
    accentGlowColor: 'rgba(198, 1, 0, 0.11)',
    meshGlowColor: 'rgba(241, 245, 249, 0.055)',
    subtleLineColor: 'rgba(255, 255, 255, 0.10)',
    variant: 'jersey_pinstripe',
    patterned: true,
    placeholderBg: '#171A25',
  },
  {
    id: 'arena_dotgrid',
    label: '赛场点阵',
    gradient: ['#262E3D', '#191F2B', '#10141C'],
    spotlightColor: 'rgba(125, 211, 252, 0.15)',
    accentGlowColor: 'rgba(99, 102, 241, 0.10)',
    meshGlowColor: 'rgba(224, 242, 254, 0.06)',
    subtleLineColor: 'rgba(226, 232, 240, 0.155)',
    variant: 'micro_dot_matrix',
    patterned: true,
    placeholderBg: '#191F2B',
  },
  {
    id: 'championship_rings',
    label: '冠军同心纹',
    gradient: ['#47285C', '#2F1A3F', '#1B0F26'],
    spotlightColor: 'rgba(250, 204, 21, 0.17)',
    accentGlowColor: 'rgba(147, 51, 234, 0.14)',
    meshGlowColor: 'rgba(254, 240, 138, 0.065)',
    subtleLineColor: 'rgba(253, 224, 71, 0.13)',
    variant: 'hoop_rings',
    patterned: true,
    placeholderBg: '#2F1A3F',
  },

  // --- 6 Curated Studio & Atmospheric Styles (zero distracting patterns, clean typographic contrast) ---
  {
    id: 'deep_sapphire',
    label: '深海午夜',
    gradient: ['#233758', '#17253D', '#0E1728'],
    spotlightColor: 'rgba(96, 165, 250, 0.16)',
    accentGlowColor: 'rgba(37, 99, 235, 0.11)',
    meshGlowColor: 'rgba(147, 197, 253, 0.07)',
    subtleLineColor: 'rgba(255, 255, 255, 0.05)',
    variant: 'arena_spotlight',
    placeholderBg: '#17253D',
  },
  {
    id: 'obsidian_gold',
    label: '黑金殿堂',
    gradient: ['#332B22', '#201C17', '#12100E'],
    spotlightColor: 'rgba(245, 190, 80, 0.16)',
    accentGlowColor: 'rgba(180, 120, 32, 0.10)',
    meshGlowColor: 'rgba(253, 224, 130, 0.055)',
    subtleLineColor: 'rgba(253, 230, 138, 0.07)',
    variant: 'champagne_rim',
    placeholderBg: '#201C17',
  },
  {
    id: 'pine_court',
    label: '松林墨绿',
    gradient: ['#1F4439', '#152F28', '#0D1E1A'],
    spotlightColor: 'rgba(52, 211, 153, 0.14)',
    accentGlowColor: 'rgba(16, 185, 129, 0.09)',
    meshGlowColor: 'rgba(167, 243, 208, 0.065)',
    subtleLineColor: 'rgba(255, 255, 255, 0.045)',
    variant: 'diagonal_sheen',
    placeholderBg: '#152F28',
  },
  {
    id: 'burgundy_velvet',
    label: '酒红丝绒',
    gradient: ['#5A2735', '#3F1B26', '#261018'],
    spotlightColor: 'rgba(244, 114, 134, 0.16)',
    accentGlowColor: 'rgba(159, 18, 57, 0.13)',
    meshGlowColor: 'rgba(253, 164, 175, 0.065)',
    subtleLineColor: 'rgba(255, 255, 255, 0.05)',
    variant: 'duotone_aurora',
    placeholderBg: '#3F1B26',
  },
  {
    id: 'midnight_ink',
    label: '星夜墨靛',
    gradient: ['#2B2F58', '#1E2140', '#12142A'],
    spotlightColor: 'rgba(129, 140, 248, 0.17)',
    accentGlowColor: 'rgba(79, 70, 229, 0.12)',
    meshGlowColor: 'rgba(199, 210, 254, 0.065)',
    subtleLineColor: 'rgba(255, 255, 255, 0.05)',
    variant: 'horizon_mist',
    placeholderBg: '#1E2140',
  },
  {
    id: 'graphite_carbon',
    label: '炭黑曜石',
    gradient: ['#27292E', '#1B1D21', '#111215'],
    spotlightColor: 'rgba(203, 213, 225, 0.13)',
    accentGlowColor: 'rgba(100, 116, 139, 0.09)',
    meshGlowColor: 'rgba(241, 245, 249, 0.055)',
    subtleLineColor: 'rgba(255, 255, 255, 0.05)',
    variant: 'studio_halo',
    placeholderBg: '#1B1D21',
  },

  // --- 6 Pure Atmospheric Styles (zero patterns, ultra-minimal light & color) ---
  {
    id: 'titanium_slate',
    label: '钛灰极简',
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
