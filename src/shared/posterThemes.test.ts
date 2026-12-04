import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getPosterThemeById,
  pickRandomPosterTheme,
  POSTER_BACKDROP_THEMES,
} from './posterThemes';
import {
  CUSTOM_AVATAR_PRESETS,
  isValidCustomAvatarPreset,
  normalizeCustomAvatarPreset,
} from './scoring';

test('POSTER_BACKDROP_THEMES includes 6 subtle patterned themes and unique IDs', () => {
  assert.ok(POSTER_BACKDROP_THEMES.length >= 18);
  const ids = new Set(POSTER_BACKDROP_THEMES.map((t) => t.id));
  assert.equal(ids.size, POSTER_BACKDROP_THEMES.length);

  const patternedThemes = POSTER_BACKDROP_THEMES.filter((t) => t.patterned);
  assert.equal(patternedThemes.length, 6);

  const expectedPatternVariants = new Set([
    'court_lines',
    'hardwood_parquet',
    'net_mesh',
    'jersey_pinstripe',
    'micro_dot_matrix',
    'hoop_rings',
  ]);
  assert.deepEqual(
    new Set(patternedThemes.map((t) => t.variant)),
    expectedPatternVariants,
  );

  for (const t of POSTER_BACKDROP_THEMES) {
    assert.equal(getPosterThemeById(t.id)?.id, t.id);
    assert.equal(t.gradient.length, 3);
  }
});

test('pickRandomPosterTheme never immediately repeats excludeId', () => {
  for (const theme of POSTER_BACKDROP_THEMES) {
    for (const seed of [0, 0.25, 0.5, 0.75, 0.9999]) {
      const picked = pickRandomPosterTheme(theme.id, () => seed);
      assert.notEqual(picked.id, theme.id);
    }
  }
});

test('CUSTOM_AVATAR_PRESETS contains 16 unique basketball/NBA/Hupu presets', () => {
  assert.equal(CUSTOM_AVATAR_PRESETS.length, 16);
  const ids = new Set(CUSTOM_AVATAR_PRESETS.map((p) => p.id));
  assert.equal(ids.size, 16);

  for (const preset of CUSTOM_AVATAR_PRESETS) {
    assert.equal(isValidCustomAvatarPreset(preset.id), true);
    assert.equal(normalizeCustomAvatarPreset(preset.id.toUpperCase()), preset.id);
    assert.ok(preset.label.trim().length > 0);
    assert.ok(preset.subtitle.trim().length > 0);
  }
});
