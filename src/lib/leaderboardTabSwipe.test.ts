import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSwipeDragOffset,
  getAdjacentLeaderboardTab,
  isEdgeGuardTouch,
  resolveSwipeAxis,
  resolveSwipeTargetTab,
} from './leaderboardTabSwipe';

test('getAdjacentLeaderboardTab traverses heat <-> highlights <-> vote without wrapping', () => {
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
  assert.equal(resolveSwipeAxis(18, 8), 'horizontal');
  assert.equal(resolveSwipeAxis(-20, 10), 'horizontal');
  assert.equal(resolveSwipeAxis(12, 12), 'vertical');
  assert.equal(resolveSwipeAxis(4, 15), 'vertical');
});

test('computeSwipeDragOffset applies softer damping for valid targets and tight resistance at boundaries', () => {
  // Left swipe (dx < 0) toward next tab when available vs at boundary
  assert.equal(computeSwipeDragOffset(-100, false, true), -32);
  assert.equal(computeSwipeDragOffset(-300, false, true), -48);
  assert.equal(computeSwipeDragOffset(-100, true, false), -12);
  assert.equal(computeSwipeDragOffset(-300, true, false), -14);

  // Right swipe (dx > 0) toward prev tab when available vs at boundary
  assert.equal(computeSwipeDragOffset(100, true, false), 32);
  assert.equal(computeSwipeDragOffset(100, false, true), 12);
});

test('resolveSwipeTargetTab switches on sufficient distance or fast flick and respects boundaries', () => {
  // Left swipe from heat -> highlights (distance threshold)
  assert.equal(resolveSwipeTargetTab('heat', -60, 400), 'highlights');
  // Left swipe from highlights -> vote (fast flick)
  assert.equal(resolveSwipeTargetTab('highlights', -32, 70), 'vote');
  // Slow short drag does not switch
  assert.equal(resolveSwipeTargetTab('heat', -32, 300), null);
  // Right swipe from vote -> highlights
  assert.equal(resolveSwipeTargetTab('vote', 60, 350), 'highlights');
  // Right swipe from highlights -> heat
  assert.equal(resolveSwipeTargetTab('highlights', 35, 80), 'heat');
  // Boundary swipes return null
  assert.equal(resolveSwipeTargetTab('heat', 120, 100), null);
  assert.equal(resolveSwipeTargetTab('vote', -120, 100), null);
});
