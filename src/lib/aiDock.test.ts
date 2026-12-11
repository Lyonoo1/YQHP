import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_PREFS_VERSION,
  AI_VERTICAL_MAX_RATIO,
  AI_VERTICAL_MIN_RATIO,
  DEFAULT_AI_PREFERENCES,
  clampVerticalRatio,
  computeHorizontalVelocityPxMs,
  isDragMovement,
  loadAiPreferences,
  resolveBallDropGesture,
  resolveDockSide,
  saveAiPreferences,
  shouldCollapseOnEdgeDrag,
  shouldPreviewEdgeCollapse,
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

test('computeHorizontalVelocityPxMs calculates recent flick velocity and resets after pause', () => {
  const fastRight = computeHorizontalVelocityPxMs(
    [
      { x: 300, t: 100 },
      { x: 330, t: 130 },
      { x: 372, t: 160 },
    ],
    170,
  );
  assert.ok(fastRight > 0.8);

  const pausedThenRelease = computeHorizontalVelocityPxMs(
    [
      { x: 300, t: 100 },
      { x: 372, t: 150 },
    ],
    320,
  );
  assert.equal(pausedThenRelease, 0);
});

test('shouldPreviewEdgeCollapse detects right and left edge proximity during drag', () => {
  assert.equal(
    shouldPreviewEdgeCollapse({ centerX: 468, dx: 18, containerWidth: 480 }),
    'right',
  );
  assert.equal(
    shouldPreviewEdgeCollapse({ centerX: 12, dx: -18, containerWidth: 480 }),
    'left',
  );
  assert.equal(
    shouldPreviewEdgeCollapse({ centerX: 380, dx: 20, containerWidth: 480 }),
    null,
  );
});

test('resolveBallDropGesture supports fast flick collapse, slow edge collapse, dock switch, and pull-to-expand', () => {
  // Fast flick right from right side -> collapses right
  assert.deepEqual(
    resolveBallDropGesture({
      currentDockSide: 'right',
      wasCollapsed: false,
      endCenterX: 448,
      dx: 24,
      dy: 2,
      velocityX: 0.72,
      containerWidth: 480,
    }),
    { dockSide: 'right', collapsed: true },
  );

  // Fast flick left from left side -> collapses left
  assert.deepEqual(
    resolveBallDropGesture({
      currentDockSide: 'left',
      wasCollapsed: false,
      endCenterX: 28,
      dx: -24,
      dy: -4,
      velocityX: -0.68,
      containerWidth: 480,
    }),
    { dockSide: 'left', collapsed: true },
  );

  // Slow drag past right boundary -> collapses right
  assert.deepEqual(
    resolveBallDropGesture({
      currentDockSide: 'right',
      wasCollapsed: false,
      endCenterX: 470,
      dx: 22,
      dy: 3,
      velocityX: 0.05,
      containerWidth: 480,
    }),
    { dockSide: 'right', collapsed: true },
  );

  // Slow drag past left boundary -> collapses left
  assert.deepEqual(
    resolveBallDropGesture({
      currentDockSide: 'right',
      wasCollapsed: false,
      endCenterX: 10,
      dx: -420,
      dy: 5,
      velocityX: -0.05,
      containerWidth: 480,
    }),
    { dockSide: 'left', collapsed: true },
  );

  // Normal cross-screen drag to left half -> stays expanded docked on left
  assert.deepEqual(
    resolveBallDropGesture({
      currentDockSide: 'right',
      wasCollapsed: false,
      endCenterX: 90,
      dx: -350,
      dy: 12,
      velocityX: -0.1,
      containerWidth: 480,
    }),
    { dockSide: 'left', collapsed: false },
  );

  // Collapsed right tab dragged vertically only -> stays collapsed right
  assert.deepEqual(
    resolveBallDropGesture({
      currentDockSide: 'right',
      wasCollapsed: true,
      endCenterX: 470,
      dx: -4,
      dy: -60,
      velocityX: 0,
      containerWidth: 480,
    }),
    { dockSide: 'right', collapsed: true },
  );

  // Collapsed right tab pulled inward -> expands
  assert.deepEqual(
    resolveBallDropGesture({
      currentDockSide: 'right',
      wasCollapsed: true,
      endCenterX: 410,
      dx: -55,
      dy: 4,
      velocityX: -0.3,
      containerWidth: 480,
    }),
    { dockSide: 'right', collapsed: false },
  );

  // Collapsed left tab pulled inward -> expands
  assert.deepEqual(
    resolveBallDropGesture({
      currentDockSide: 'left',
      wasCollapsed: true,
      endCenterX: 70,
      dx: 55,
      dy: 0,
      velocityX: 0.3,
      containerWidth: 480,
    }),
    { dockSide: 'left', collapsed: false },
  );
});

test('AI preferences v3 defaults enableThinking to false and migrates legacy v1/v2 prefs once', () => {
  assert.equal(AI_PREFS_VERSION, 3);
  assert.equal(DEFAULT_AI_PREFERENCES.enableThinking, false);

  const backing = new Map<string, string>();
  const fakeWindow = {
    localStorage: {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, v);
      },
    },
  };
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = fakeWindow;

  try {
    // v2 user who previously had enableThinking=true and visible=true
    backing.set(
      'yqhp_ai_prefs_v1_u_v2',
      JSON.stringify({
        visible: true,
        dockSide: 'left',
        collapsed: true,
        verticalRatio: 0.6,
        enableThinking: true,
        prefsVersion: 2,
      }),
    );
    const migratedV2 = loadAiPreferences('u_v2');
    assert.equal(migratedV2.enableThinking, false);
    assert.equal(migratedV2.visible, true);
    assert.equal(migratedV2.dockSide, 'left');
    assert.equal(migratedV2.prefsVersion, 3);
    const persistedV2 = JSON.parse(backing.get('yqhp_ai_prefs_v1_u_v2') ?? '{}') as {
      enableThinking?: boolean;
      prefsVersion?: number;
    };
    assert.equal(persistedV2.enableThinking, false);
    assert.equal(persistedV2.prefsVersion, 3);

    // v1 user gets both visible and enableThinking migrated to false
    backing.set(
      'yqhp_ai_prefs_v1_u_v1',
      JSON.stringify({
        visible: true,
        dockSide: 'right',
        collapsed: false,
        verticalRatio: 0.5,
        enableThinking: true,
      }),
    );
    const migratedV1 = loadAiPreferences('u_v1');
    assert.equal(migratedV1.visible, false);
    assert.equal(migratedV1.enableThinking, false);
    assert.equal(migratedV1.prefsVersion, 3);

    // Once on v3, user opting back into enableThinking=true is respected
    saveAiPreferences('u_v2', { ...migratedV2, enableThinking: true });
    const afterOptIn = loadAiPreferences('u_v2');
    assert.equal(afterOptIn.enableThinking, true);
    assert.equal(afterOptIn.prefsVersion, 3);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
});
