import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_VERTICAL_MAX_RATIO,
  AI_VERTICAL_MIN_RATIO,
  clampVerticalRatio,
  isDragMovement,
  resolveDockSide,
  shouldCollapseOnEdgeDrag,
} from './aiDock';

test('clampVerticalRatio constrains floating ball within safe header and nav bounds', () => {
  assert.equal(clampVerticalRatio(0.02), AI_VERTICAL_MIN_RATIO);
  assert.equal(clampVerticalRatio(0.99), AI_VERTICAL_MAX_RATIO);
  assert.equal(clampVerticalRatio(0.55), 0.55);
  assert.equal(clampVerticalRatio(Number.NaN), 0.78);
});

test('resolveDockSide snaps to left or right half of shell container', () => {
  assert.equal(resolveDockSide(100, 480), 'left');
  assert.equal(resolveDockSide(350, 480), 'right');
});

test('isDragMovement distinguishes click from intentional drag', () => {
  assert.equal(isDragMovement(2, 3), false);
  assert.equal(isDragMovement(8, 0), true);
  assert.equal(isDragMovement(0, -10), true);
});

test('shouldCollapseOnEdgeDrag triggers collapse when pushed into left or right wall', () => {
  assert.equal(
    shouldCollapseOnEdgeDrag({
      dockSide: 'right',
      dx: 32,
      pointerRelativeX: 470,
      containerWidth: 480,
    }),
    true,
  );
  assert.equal(
    shouldCollapseOnEdgeDrag({
      dockSide: 'left',
      dx: -30,
      pointerRelativeX: 12,
      containerWidth: 480,
    }),
    true,
  );
  assert.equal(
    shouldCollapseOnEdgeDrag({
      dockSide: 'right',
      dx: 10,
      pointerRelativeX: 400,
      containerWidth: 480,
    }),
    false,
  );
});
