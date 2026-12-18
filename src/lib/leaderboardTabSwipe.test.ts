import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyFallbackLeaderboardHeaderSync,
  clearFallbackLeaderboardHeaderSync,
  computeTabProgressFromScrollLeft,
  getAdjacentLeaderboardTab,
  getLeaderboardTabIndex,
  resolveRevealNeighborTab,
  resolveTabIndexFromScrollLeft,
} from './leaderboardTabSwipe';

test('getLeaderboardTabIndex and getAdjacentLeaderboardTab traverse heat <-> highlights <-> vote without wrapping', () => {
  assert.equal(getLeaderboardTabIndex('heat'), 0);
  assert.equal(getLeaderboardTabIndex('highlights'), 1);
  assert.equal(getLeaderboardTabIndex('vote'), 2);

  assert.equal(getAdjacentLeaderboardTab('heat', 'prev'), null);
  assert.equal(getAdjacentLeaderboardTab('heat', 'next'), 'highlights');
  assert.equal(getAdjacentLeaderboardTab('highlights', 'prev'), 'heat');
  assert.equal(getAdjacentLeaderboardTab('highlights', 'next'), 'vote');
  assert.equal(getAdjacentLeaderboardTab('vote', 'prev'), 'highlights');
  assert.equal(getAdjacentLeaderboardTab('vote', 'next'), null);
});

test('resolveTabIndexFromScrollLeft and computeTabProgressFromScrollLeft map scrollLeft continuously across 0..2', () => {
  assert.equal(resolveTabIndexFromScrollLeft(0, 390), 0);
  assert.equal(resolveTabIndexFromScrollLeft(190, 390), 0);
  assert.equal(resolveTabIndexFromScrollLeft(210, 390), 1);
  assert.equal(resolveTabIndexFromScrollLeft(390, 390), 1);
  assert.equal(resolveTabIndexFromScrollLeft(780, 390), 2);
  assert.equal(resolveTabIndexFromScrollLeft(999, 390), 2);
  assert.equal(resolveTabIndexFromScrollLeft(-20, 390), 0);

  assert.equal(computeTabProgressFromScrollLeft(0, 400), 0);
  assert.equal(computeTabProgressFromScrollLeft(200, 400), 0.5);
  assert.equal(computeTabProgressFromScrollLeft(600, 400), 1.5);
  assert.equal(computeTabProgressFromScrollLeft(800, 400), 2);
});

test('resolveRevealNeighborTab triggers lazy mount once user scrolls past threshold toward neighbor', () => {
  assert.equal(resolveRevealNeighborTab('heat', 2, 390), null);
  assert.equal(resolveRevealNeighborTab('heat', 10, 390), 'highlights');
  assert.equal(resolveRevealNeighborTab('highlights', 380, 390), 'heat');
  assert.equal(resolveRevealNeighborTab('highlights', 400, 390), 'vote');
  assert.equal(resolveRevealNeighborTab('vote', 790, 390), null);
  assert.equal(resolveRevealNeighborTab('vote', 760, 390), 'highlights');
});

test('applyFallbackLeaderboardHeaderSync writes unrounded fractional % transform and updates badge/label colors', () => {
  const badge = { style: {} as Record<string, string> };
  const tabs = [0, 1, 2].map((i) => ({
    style: {} as Record<string, string>,
    querySelector: (sel: string) =>
      i === 1 && sel.includes('leaderboard-highlights-unread-badge') ? badge : null,
  }));
  const indicator = {
    style: {} as Record<string, string>,
    parentElement: {
      querySelectorAll: () => tabs,
    },
  };

  applyFallbackLeaderboardHeaderSync(indicator as unknown as HTMLElement, 0.75);
  assert.equal(indicator.style.transform, 'translate3d(75%, 0, 0)');
  assert.equal(tabs[1].style.fontWeight, '600');
  assert.equal(badge.style.backgroundColor, '#C60100');
  assert.equal(badge.style.color, '#FFFFFF');

  clearFallbackLeaderboardHeaderSync(indicator as unknown as HTMLElement);
  assert.equal(tabs[1].style.color, '');
  assert.equal(badge.style.backgroundColor, '');
});
