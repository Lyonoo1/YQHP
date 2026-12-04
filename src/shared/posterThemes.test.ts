import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPosterThemeById,
  pickRandomPosterTheme,
  POSTER_BACKDROP_THEMES,
} from './posterThemes';

test('POSTER_BACKDROP_THEMES provides 12 unique curated themes including 6 subtle patterned styles', () => {
  assert.ok(POSTER_BACKDROP_THEMES.length >= 12);
  const ids = new Set(POSTER_BACKDROP_THEMES.map((t) => t.id));
  assert.equal(ids.size, POSTER_BACKDROP_THEMES.length);
  const patterned = POSTER_BACKDROP_THEMES.filter((t) => t.hasPattern);
  assert.equal(patterned.length, 6);
  const patternVariants = new Set(patterned.map((t) => t.variant));
  assert.equal(patternVariants.size, 6);
  for (const theme of POSTER_BACKDROP_THEMES) {
    assert.equal(theme.gradient.length, 3);
    assert.ok(theme.label.trim().length > 0);
    assert.ok(theme.placeholderBg.startsWith('#'));
  }
});

test('pickRandomPosterTheme selects valid themes across rng range and avoids excludeId', () => {
  const first = pickRandomPosterTheme(undefined, () => 0);
  assert.equal(first.id, POSTER_BACKDROP_THEMES[0].id);

  const last = pickRandomPosterTheme(undefined, () => 0.999);
  assert.equal(last.id, POSTER_BACKDROP_THEMES[POSTER_BACKDROP_THEMES.length - 1].id);

  for (const excluded of POSTER_BACKDROP_THEMES) {
    for (const r of [0, 0.2, 0.5, 0.85, 0.999]) {
      const picked = pickRandomPosterTheme(excluded.id, () => r);
      assert.notEqual(picked.id, excluded.id);
    }
  }
});

test('getPosterThemeById resolves known ids and returns undefined for unknown ids', () => {
  assert.equal(getPosterThemeById('obsidian_gold')?.label, '黑金冠军');
  assert.equal(getPosterThemeById('non_existent_id'), undefined);
  assert.equal(getPosterThemeById(undefined), undefined);
});
