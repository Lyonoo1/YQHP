import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSwipeDragOffset,
  computeSwipeReleaseVelocity,
  computeTabIndicatorProgress,
  getAdjacentLeaderboardTab,
  getLeaderboardTabIndex,
  isEdgeGuardTouch,
  resolveSwipeAxis,
  resolveSwipeTargetTab,
} from './leaderboardTabSwipe';

test('getAdjacentLeaderboardTab traverses heat <-> highlights <-> vote without wrapping', () => {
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

test('isEdgeGuardTouch protects left and right system back gesture margins', () => {
  assert.equal(isEdgeGuardTouch(10, 390), true);
  assert.equal(isEdgeGuardTouch(23.9, 390), true);
  assert.equal(isEdgeGuardTouch(24, 390), false);
  assert.equal(isEdgeGuardTouch(200, 390), false);
  assert.equal(isEdgeGuardTouch(366, 390), false);
  assert.equal(isEdgeGuardTouch(375, 390), true);
});

test('resolveSwipeAxis locks horizontal only when dx dominates dy past threshold', () => {
  assert.equal(resolveSwipeAxis(5, 4), null);
  assert.equal(resolveSwipeAxis(12, 6), 'horizontal');
  assert.equal(resolveSwipeAxis(-16, 8), 'horizontal');
  assert.equal(resolveSwipeAxis(12, 12), 'vertical');
  assert.equal(resolveSwipeAxis(4, 15), 'vertical');
});

test('computeSwipeDragOffset tracks 1:1 toward adjacent tabs and applies iOS rubber-band at boundaries', () => {
  // 1:1 tracking toward available neighbor (clamped to viewportWidth)
  assert.equal(computeSwipeDragOffset(-100, false, true, 390), -100);
  assert.equal(computeSwipeDragOffset(-500, false, true, 390), -390);
  assert.equal(computeSwipeDragOffset(120, true, false, 390), 120);

  // Rubber-band damping at boundaries (much smaller than raw dx, monotonic)
  const b1 = computeSwipeDragOffset(-100, true, false, 390);
  const b2 = computeSwipeDragOffset(-300, true, false, 390);
  assert.ok(b1 < 0 && Math.abs(b1) < 30);
  assert.ok(b2 < b1 && Math.abs(b2) < 60);

  const r1 = computeSwipeDragOffset(100, false, true, 390);
  assert.ok(r1 > 0 && r1 < 30);
});

test('computeSwipeReleaseVelocity uses recent 90ms window instead of full-drag average', () => {
  // Slow drag for 500ms, then quick flick in the last 60ms
  const samples = [
    { x: 200, t: 0 },
    { x: 195, t: 400 },
    { x: 190, t: 460 },
    { x: 150, t: 520 },
  ];
  const velocity = computeSwipeReleaseVelocity(samples);
  // Last ~120ms moved -45px (~-0.375 px/ms)
  assert.ok(velocity < -0.35);
});

test('computeTabIndicatorProgress maps drag offset continuously across 0..2', () => {
  assert.equal(computeTabIndicatorProgress(1, 0, 400), 1);
  assert.equal(computeTabIndicatorProgress(1, -200, 400), 1.5);
  assert.equal(computeTabIndicatorProgress(1, 200, 400), 0.5);
  assert.equal(computeTabIndicatorProgress(0, 100, 400), 0);
  assert.equal(computeTabIndicatorProgress(2, -100, 400), 2);
});

test('resolveSwipeTargetTab switches on distance ratio or directional flick and respects boundaries', () => {
  // Distance ratio >= 26% of 390 (~101.4px)
  assert.equal(
    resolveSwipeTargetTab('heat', -110, 450, { viewportWidth: 390, velocityX: -0.1 }),
    'highlights',
  );
  // Quick directional flick (>= 20px and velocity >= 0.28 px/ms)
  assert.equal(
    resolveSwipeTargetTab('highlights', -28, 300, { viewportWidth: 390, velocityX: -0.45 }),
    'vote',
  );
  // Reversed velocity (dragged left then pushed back right) does NOT switch on flick
  assert.equal(
    resolveSwipeTargetTab('highlights', -45, 200, { viewportWidth: 390, velocityX: 0.4 }),
    null,
  );
  // Slow short drag does not switch
  assert.equal(
    resolveSwipeTargetTab('heat', -32, 300, { viewportWidth: 390, velocityX: -0.1 }),
    null,
  );
  // Right swipe from vote -> highlights
  assert.equal(
    resolveSwipeTargetTab('vote', 110, 350, { viewportWidth: 390, velocityX: 0.1 }),
    'highlights',
  );
  // Boundary swipes return null
  assert.equal(
    resolveSwipeTargetTab('heat', 140, 100, { viewportWidth: 390, velocityX: 0.8 }),
    null,
  );
  assert.equal(
    resolveSwipeTargetTab('vote', -140, 100, { viewportWidth: 390, velocityX: -0.8 }),
    null,
  );
});
