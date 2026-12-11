import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeModalViewportLayout,
  getComposerKeyboardPaddingBottom,
  IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX,
} from './visualViewport';

test('computeModalViewportLayout keeps default inset-0 when no keyboard is open', () => {
  const desktop = computeModalViewportLayout({
    layoutHeight: 900,
    visualHeight: 900,
    visualOffsetTop: 0,
  });
  assert.deepEqual(desktop, {
    isKeyboardOpen: false,
    shouldLockViewport: false,
    top: 0,
    height: 900,
  });

  // Minor iOS Safari address bar delta (<120px) should not misclassify as keyboard
  const minorBar = computeModalViewportLayout({
    layoutHeight: 852,
    visualHeight: 790,
    visualOffsetTop: 0,
  });
  assert.equal(minorBar.isKeyboardOpen, false);
  assert.equal(minorBar.shouldLockViewport, false);
});

test('computeModalViewportLayout locks backdrop to visualViewport when iOS keyboard shifts page up', () => {
  const iosKeyboard = computeModalViewportLayout({
    layoutHeight: 852,
    visualHeight: 482,
    visualOffsetTop: 295,
  });

  assert.equal(iosKeyboard.isKeyboardOpen, true);
  assert.equal(iosKeyboard.shouldLockViewport, true);
  assert.equal(iosKeyboard.top, 295);
  assert.equal(iosKeyboard.height, 482);
});

test('computeModalViewportLayout detects keyboard on Android resizes-content using baselineHeight', () => {
  const androidResized = computeModalViewportLayout({
    layoutHeight: 460,
    visualHeight: 460,
    visualOffsetTop: 0,
    baselineHeight: 844,
  });

  assert.equal(androidResized.isKeyboardOpen, true);
  assert.equal(androidResized.shouldLockViewport, true);
  assert.equal(androidResized.top, 0);
  assert.equal(androidResized.height, 460);
});

test('getComposerKeyboardPaddingBottom reserves clearance on non-standalone iOS and stays compact on Standalone PWA & Android', () => {
  assert.equal(
    getComposerKeyboardPaddingBottom(true, true, 8, false),
    `${IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX}px`,
  );
  assert.equal(getComposerKeyboardPaddingBottom(true, true, 8, true), '8px');
  assert.equal(getComposerKeyboardPaddingBottom(true, false, 6, false), '6px');
  assert.equal(
    getComposerKeyboardPaddingBottom(false, true, 6, false),
    'max(6px, env(safe-area-inset-bottom, 0px))',
  );
});
