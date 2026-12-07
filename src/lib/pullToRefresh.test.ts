import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTeardropPath,
  computeDampedPull,
  computeWaterDropGeometry,
  PULL_ACTIVATION_PX,
  PULL_MAX_PX,
  PULL_THRESHOLD_PX,
  resolvePullPhase,
  shouldActivatePullGesture,
} from './pullToRefresh';

test('shouldActivatePullGesture only activates when at top and pulling predominantly downward', () => {
  assert.equal(shouldActivatePullGesture(0, PULL_ACTIVATION_PX, 0), true);
  assert.equal(shouldActivatePullGesture(5, 18, 0), true);
  assert.equal(shouldActivatePullGesture(0, PULL_ACTIVATION_PX - 1, 0), false);
  // Horizontal swipe should not activate pull-to-refresh
  assert.equal(shouldActivatePullGesture(20, 15, 0), false);
  assert.equal(shouldActivatePullGesture(-16, 12, 0), false);
  // Upward drag should not activate
  assert.equal(shouldActivatePullGesture(0, -25, 0), false);
  // Not at top of scroll container should not activate
  assert.equal(shouldActivatePullGesture(0, 40, 12), false);
  assert.equal(shouldActivatePullGesture(0, 40, 0.5), true);
});

test('computeDampedPull increases monotonically with rubber-band resistance and caps at PULL_MAX_PX', () => {
  assert.equal(computeDampedPull(0), 0);
  assert.equal(computeDampedPull(-30), 0);
  assert.equal(computeDampedPull(Number.NaN), 0);

  const d40 = computeDampedPull(40);
  const d100 = computeDampedPull(100);
  const d180 = computeDampedPull(180);
  const d1000 = computeDampedPull(1000);

  assert.ok(d40 > 0 && d40 < 40);
  assert.ok(d100 > d40);
  assert.ok(d180 > d100);
  assert.ok(d180 >= PULL_THRESHOLD_PX, `Expected d180 (${d180}) to cross threshold (${PULL_THRESHOLD_PX})`);
  assert.ok(d1000 <= PULL_MAX_PX);
  // Diminishing incremental gain (rubber-band feel)
  assert.ok(d100 - d40 > d180 - d100);
});

test('resolvePullPhase maps damped distance to idle, pulling, and ready', () => {
  assert.equal(resolvePullPhase(0), 'idle');
  assert.equal(resolvePullPhase(0.4), 'idle');
  assert.equal(resolvePullPhase(24), 'pulling');
  assert.equal(resolvePullPhase(PULL_THRESHOLD_PX - 0.1), 'pulling');
  assert.equal(resolvePullPhase(PULL_THRESHOLD_PX), 'ready');
  assert.equal(resolvePullPhase(PULL_MAX_PX), 'ready');
});

test('computeWaterDropGeometry transitions smoothly from attached sticky neck to detached droplet', () => {
  // Small pull: attached, droplet fits inside pulled space
  const small = computeWaterDropGeometry(16, 'pulling');
  assert.equal(small.detached, false);
  assert.ok(small.attachedPathD.startsWith('M '));
  assert.ok(small.attachedPathD.endsWith('Z'));
  assert.ok(!small.attachedPathD.includes('NaN'));
  assert.ok(small.bulbCenterY + small.bulbRadius <= 18);

  // Mid pull: larger radius, icon begins rotating
  const mid = computeWaterDropGeometry(42, 'pulling');
  assert.equal(mid.detached, false);
  assert.ok(mid.bulbRadius > small.bulbRadius);
  assert.ok(mid.iconRotationDeg > 80 && mid.iconRotationDeg < 150);
  assert.ok(mid.labelOpacity > 0.5);

  // Ready pull: detached water drop with 180deg icon
  const ready = computeWaterDropGeometry(PULL_THRESHOLD_PX + 10, 'ready');
  assert.equal(ready.detached, true);
  assert.equal(ready.progress, 1);
  assert.equal(ready.iconRotationDeg, 180);
  assert.ok(ready.detachedPathD.startsWith('M '));
  assert.ok(!ready.detachedPathD.includes('NaN'));

  // Refreshing & done: stable compact layout
  const refreshing = computeWaterDropGeometry(58, 'refreshing');
  assert.equal(refreshing.detached, true);
  assert.equal(refreshing.bulbCenterY, 23.5);
  assert.equal(refreshing.labelTopY, 40);

  const done = computeWaterDropGeometry(58, 'done');
  assert.equal(done.detached, true);
  assert.equal(done.opacity, 1);
});

test('buildTeardropPath produces valid closed SVG path without NaN', () => {
  const path = buildTeardropPath(80, 24, 13);
  assert.ok(path.startsWith('M 80 '));
  assert.ok(path.includes('A 13 13 0 0 0'));
  assert.ok(path.endsWith('Z'));
  assert.ok(!path.includes('NaN'));
});
