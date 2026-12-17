import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBackSwipeDragPx,
  computeBackSwipeReleaseVelocity,
  resolveBackSwipeAxis,
  resolveBackSwipeRelease,
  shouldPreLockHorizontalTouchMove,
} from './playerStackSwipe';

test('shouldPreLockHorizontalTouchMove: pre-locks clear horizontal early touchmove without blocking vertical scroll', () => {
  assert.equal(shouldPreLockHorizontalTouchMove(4, 1, 180), true);
  assert.equal(shouldPreLockHorizontalTouchMove(4, 4, 180), false);
  assert.equal(shouldPreLockHorizontalTouchMove(1, 0, 180), false);
});

test('resolveBackSwipeAxis: left edge zone (<=40px) locks horizontal at gentle angle', () => {
  assert.equal(resolveBackSwipeAxis(3, 1, 18), null);
  assert.equal(resolveBackSwipeAxis(7, 5, 18), 'horizontal');
  assert.equal(resolveBackSwipeAxis(4, 14, 18), 'cancel');
  assert.equal(resolveBackSwipeAxis(-6, 0, 18), 'cancel');
});

test('resolveBackSwipeAxis: mid-screen (>40px) requires <=32 deg horizontal cone to prevent vertical thumb-arc misfire', () => {
  // Pending while movement is tiny
  assert.equal(resolveBackSwipeAxis(5, 1, 180), null);
  // Right-handed vertical scroll with slight rightward thumb arc (dx=10, dy=9 -> ~42 deg) must cancel to vertical scroll
  assert.equal(resolveBackSwipeAxis(10, -9, 180), 'cancel');
  assert.equal(resolveBackSwipeAxis(9, 8, 180), 'cancel');
  // Clear horizontal swipe in middle of screen (dx=12, dy=4 -> ~18 deg) locks horizontal
  assert.equal(resolveBackSwipeAxis(12, 4, 180), 'horizontal');
  // Leftward drag cancels immediately
  assert.equal(resolveBackSwipeAxis(-7, 1, 180), 'cancel');
});

test('computeBackSwipeDragPx: subtracts engageDx so first engaged frame starts smoothly without 8-12px jump', () => {
  // Locked at engageDx=9 from resting page (startOffsetPx=0): first frame is 0px, next +15px is 15px
  assert.equal(computeBackSwipeDragPx(9, 9, 0, 390), 0);
  assert.equal(computeBackSwipeDragPx(24, 9, 0, 390), 15);
  // Clamped within [0, width]
  assert.equal(computeBackSwipeDragPx(2, 9, 0, 390), 0);
  assert.equal(computeBackSwipeDragPx(500, 9, 0, 390), 390);
  // Catching an in-flight page at startOffsetPx=110 with engageDx=0 moves 1:1 from 110px
  assert.equal(computeBackSwipeDragPx(30, 0, 110, 390), 140);
  assert.equal(computeBackSwipeDragPx(-40, 0, 110, 390), 70);
});

test('computeBackSwipeReleaseVelocity: decays to 0 when finger pauses stationary before lifting', () => {
  const samples = [
    { x: 40, t: 100 },
    { x: 95, t: 130 },
    { x: 160, t: 160 },
  ];
  // Immediate release right after fast flick (~2.0 px/ms)
  const fastV = computeBackSwipeReleaseVelocity(samples, 162, 162);
  assert.ok(fastV > 1.8, `expected fast flick velocity > 1.8, got ${fastV}`);

  // Finger stopped dead on screen for 140ms before lifting -> velocity must drop to 0 (no ghost flick!)
  const pausedV = computeBackSwipeReleaseVelocity(samples, 160, 300);
  assert.equal(pausedV, 0);
});

test('resolveBackSwipeRelease: light flick pops briskly, pushing back left cancels even past 30% width', () => {
  // Light rightward flick in mid-screen (offset 36px, velocity 0.35 px/ms) -> pops!
  const flick = resolveBackSwipeRelease({
    offsetPx: 36,
    width: 390,
    velocityPxPerMs: 0.35,
    cancelled: false,
  });
  assert.equal(flick.shouldPop, true);

  // Fast flick (velocity 2.4 px/ms) gets shorter duration than slow release (velocity 0.05 px/ms)
  const fastFlick = resolveBackSwipeRelease({
    offsetPx: 60,
    width: 390,
    velocityPxPerMs: 2.4,
    cancelled: false,
  });
  const slowDrag = resolveBackSwipeRelease({
    offsetPx: 140,
    width: 390,
    velocityPxPerMs: 0.05,
    cancelled: false,
  });
  assert.equal(fastFlick.shouldPop, true);
  assert.equal(slowDrag.shouldPop, true);
  assert.ok(
    fastFlick.durationMs < slowDrag.durationMs,
    `expected fastFlick (${fastFlick.durationMs}ms) < slowDrag (${slowDrag.durationMs}ms)`,
  );

  // Dragged to 45% width (175px) then pushed back left (velocity -0.25 px/ms) -> regrets & springs back!
  const pushBack = resolveBackSwipeRelease({
    offsetPx: 175,
    width: 390,
    velocityPxPerMs: -0.25,
    cancelled: false,
  });
  assert.equal(pushBack.shouldPop, false);

  // Short slow drag (60px, 0.05 px/ms) -> springs back
  const shortDrag = resolveBackSwipeRelease({
    offsetPx: 60,
    width: 390,
    velocityPxPerMs: 0.05,
    cancelled: false,
  });
  assert.equal(shortDrag.shouldPop, false);
});
