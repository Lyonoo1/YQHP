import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBackdropOpacity,
  computeDragOffset,
  shouldActivateVerticalDrag,
  shouldDismissSheet,
} from './sheetDrag';

test('shouldActivateVerticalDrag requires downward vertical motion exceeding slop', () => {
  assert.equal(shouldActivateVerticalDrag(0, 3), false);
  assert.equal(shouldActivateVerticalDrag(0, -15), false);
  assert.equal(shouldActivateVerticalDrag(18, 12), false);
  assert.equal(shouldActivateVerticalDrag(2, 10), true);
  assert.equal(shouldActivateVerticalDrag(-4, 12), true);
});

test('computeDragOffset clamps upward drag to 0 and preserves downward offset', () => {
  assert.equal(computeDragOffset(-40), 0);
  assert.equal(computeDragOffset(0), 0);
  assert.equal(computeDragOffset(42.6), 43);
});

test('shouldDismissSheet dismisses by distance threshold or fast downward flick', () => {
  // Small slow drag -> spring back
  assert.equal(
    shouldDismissSheet({ offsetY: 32, sheetHeight: 600, velocityY: 0.1 }),
    false,
  );
  // Dragging past 96px on tall sheet -> dismiss
  assert.equal(
    shouldDismissSheet({ offsetY: 96, sheetHeight: 600, velocityY: 0.05 }),
    true,
  );
  // Short sheet uses proportional 22% height (min 64px)
  assert.equal(
    shouldDismissSheet({ offsetY: 70, sheetHeight: 300, velocityY: 0.05 }),
    true,
  );
  // Fast flick with >= 36px distance -> dismiss
  assert.equal(
    shouldDismissSheet({ offsetY: 42, sheetHeight: 640, velocityY: 0.72 }),
    true,
  );
  // Fast flick with tiny distance (< 36px) -> do not dismiss accidentally
  assert.equal(
    shouldDismissSheet({ offsetY: 18, sheetHeight: 640, velocityY: 0.9 }),
    false,
  );
});

test('computeBackdropOpacity fades smoothly as sheet is pulled down', () => {
  assert.equal(computeBackdropOpacity(0, 500), 1);
  const mid = computeBackdropOpacity(250, 500);
  assert.ok(mid < 1 && mid > 0.35);
  assert.equal(computeBackdropOpacity(1000, 500), 0.35);
});
