import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeComposerViewportPlacement,
  computeModalViewportLayout,
  getComposerKeyboardPaddingBottom,
  IOS_FLOATING_ACCESSORY_OFFSET_PX,
  needsIOSAccessoryClearance,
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

test('computeModalViewportLayout releases lock on iOS 26 stale visualOffsetTop after keyboard dismissal', () => {
  const staleAfterDismiss = computeModalViewportLayout({
    layoutHeight: 852,
    visualHeight: 852,
    visualOffsetTop: 24,
    baselineHeight: 852,
  });
  assert.equal(staleAfterDismiss.isKeyboardOpen, false);
  assert.equal(staleAfterDismiss.shouldLockViewport, false);
  assert.equal(staleAfterDismiss.top, 0);
  assert.equal(staleAfterDismiss.height, 852);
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

test('computeComposerViewportPlacement floats composer above iOS 26 (^ v ✓) bar on Standalone PWA/Safari and stays docked compact on WeChat & Android', () => {
  // iOS Standalone PWA / Safari + keyboard open -> capsule overlaps visualViewport, lift floating card
  assert.deepEqual(
    computeComposerViewportPlacement({
      isKeyboardOpen: true,
      isIOS: true,
      isWeChat: false,
      restingMinPx: 8,
      keyboardMinPx: 8,
      floatingMinPx: 10,
    }),
    {
      floating: true,
      floatingBottomOffsetPx: IOS_FLOATING_ACCESSORY_OFFSET_PX,
      paddingBottom: '10px',
    },
  );

  // iOS WeChat + keyboard open -> WebView already ends above the accessory bar, dock flush
  assert.deepEqual(
    computeComposerViewportPlacement({
      isKeyboardOpen: true,
      isIOS: true,
      isWeChat: true,
      restingMinPx: 8,
    }),
    {
      floating: false,
      floatingBottomOffsetPx: 0,
      paddingBottom: '8px',
    },
  );

  // Android / Desktop + keyboard open -> docked flush with compact padding
  assert.deepEqual(
    computeComposerViewportPlacement({
      isKeyboardOpen: true,
      isIOS: false,
      isWeChat: false,
      restingMinPx: 6,
    }),
    {
      floating: false,
      floatingBottomOffsetPx: 0,
      paddingBottom: '6px',
    },
  );

  // Keyboard closed on any device -> docked with safe-area-inset-bottom
  assert.deepEqual(
    computeComposerViewportPlacement({
      isKeyboardOpen: false,
      isIOS: true,
      isWeChat: false,
      restingMinPx: 8,
    }),
    {
      floating: false,
      floatingBottomOffsetPx: 0,
      paddingBottom: 'max(8px, env(safe-area-inset-bottom, 0px))',
    },
  );
});

test('needsIOSAccessoryClearance only on non-WeChat iOS', () => {
  assert.equal(needsIOSAccessoryClearance(true, false), true);
  assert.equal(needsIOSAccessoryClearance(true, true), false);
  assert.equal(needsIOSAccessoryClearance(false, false), false);
});

test('getComposerKeyboardPaddingBottom never returns a hardcoded 68px white bottom slab', () => {
  assert.equal(getComposerKeyboardPaddingBottom(true, true, 8, false), '8px');
  assert.equal(getComposerKeyboardPaddingBottom(true, true, 8, true), '8px');
  assert.equal(getComposerKeyboardPaddingBottom(true, false, 6, false), '6px');
  assert.equal(
    getComposerKeyboardPaddingBottom(false, true, 6, false),
    'max(6px, env(safe-area-inset-bottom, 0px))',
  );
});
