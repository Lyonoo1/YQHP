import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canCommitStarTap,
  classifyStarGestureMove,
  isWithinScrollCooldown,
} from './starGesture';

test('classifyStarGestureMove locks horizontal scrub only on clear horizontal intent', () => {
  // Small jitter stays pending
  assert.equal(classifyStarGestureMove(4, 2), 'pending');
  assert.equal(classifyStarGestureMove(9, 0), 'pending');

  // Clear horizontal scrub locks
  assert.equal(classifyStarGestureMove(12, 3), 'horizontal');
  assert.equal(classifyStarGestureMove(-15, 5), 'horizontal');

  // Diagonal thumb swipe (45 deg) must NOT lock horizontal
  assert.equal(classifyStarGestureMove(12, 10), 'pending');
  assert.equal(classifyStarGestureMove(10, 12), 'scroll');

  // Vertical scroll immediately cancels to scroll
  assert.equal(classifyStarGestureMove(2, 9), 'scroll');
  assert.equal(classifyStarGestureMove(-3, -10), 'scroll');
});

test('isWithinScrollCooldown detects recent scroll activity within 150ms', () => {
  assert.equal(isWithinScrollCooldown(1000, 0), false);
  assert.equal(isWithinScrollCooldown(1100, 1000), true);
  assert.equal(isWithinScrollCooldown(1149, 1000), true);
  assert.equal(isWithinScrollCooldown(1150, 1000), false);
});

test('canCommitStarTap blocks momentum-stop taps, scrolled taps, and long holds on touch', () => {
  // Clean quick touch tap -> allowed
  assert.equal(
    canCommitStarTap({
      dx: 2,
      dy: 1,
      durationMs: 120,
      inScrollCooldown: false,
      scrollMoved: false,
      pointerType: 'touch',
    }),
    true,
  );

  // Touch tap right after momentum scroll -> blocked
  assert.equal(
    canCommitStarTap({
      dx: 0,
      dy: 0,
      durationMs: 90,
      inScrollCooldown: true,
      scrollMoved: false,
      pointerType: 'touch',
    }),
    false,
  );

  // Scroll container moved during press -> blocked
  assert.equal(
    canCommitStarTap({
      dx: 1,
      dy: 1,
      durationMs: 100,
      inScrollCooldown: false,
      scrollMoved: true,
      pointerType: 'touch',
    }),
    false,
  );

  // Resting thumb long press (> 450ms) -> blocked on touch
  assert.equal(
    canCommitStarTap({
      dx: 1,
      dy: 1,
      durationMs: 600,
      inScrollCooldown: false,
      scrollMoved: false,
      pointerType: 'touch',
    }),
    false,
  );

  // Desktop mouse click ignores scroll cooldown and hold duration
  assert.equal(
    canCommitStarTap({
      dx: 1,
      dy: 1,
      durationMs: 700,
      inScrollCooldown: true,
      scrollMoved: false,
      pointerType: 'mouse',
    }),
    true,
  );
});
