import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeComposerViewportPlacement,
  computeModalViewportLayout,
  getComposerKeyboardPaddingBottom,
  hasIOSFilePickerOpenedInSession,
  IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX,
  isIOSAccessoryInsetRecovered,
  markIOSFilePickerOpened,
  needsIOSAccessoryClearance,
  recordIOSKeyboardHeightDrop,
  resetIOSFilePickerOpenedForTest,
  subscribeIOSFilePickerOpened,
  classifySafariViewportExcludesAccessory,
  clearSafariKeyboardViewportState,
  isSafariViewportExcludingAccessory,
  recordSafariKeyboardViewport,
  resetSafariKeyboardViewportForTest,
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

test('computeModalViewportLayout locks backdrop to visualViewport and clamps overscroll offsetTop', () => {
  const iosKeyboard = computeModalViewportLayout({
    layoutHeight: 852,
    visualHeight: 482,
    visualOffsetTop: 295,
  });

  assert.equal(iosKeyboard.isKeyboardOpen, true);
  assert.equal(iosKeyboard.shouldLockViewport, true);
  assert.equal(iosKeyboard.top, 295);
  assert.equal(iosKeyboard.height, 482);

  // Overscrolled / stale offsetTop exceeding layoutHeight - visualHeight must clamp cleanly
  const overscrolled = computeModalViewportLayout({
    layoutHeight: 852,
    visualHeight: 516,
    visualOffsetTop: 500,
  });
  assert.equal(overscrolled.top, 336);
  assert.equal(overscrolled.height, 516);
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

test('computeComposerViewportPlacement always stays docked and reserves solid clearance on iOS Safari and post-picker Standalone PWA', () => {
  // iOS Standalone PWA BEFORE file picker -> visualViewport already ends above (^ v ✓), compact 8px
  assert.deepEqual(
    computeComposerViewportPlacement({
      isKeyboardOpen: true,
      isIOS: true,
      isWeChat: false,
      isStandalone: true,
      filePickerOpened: false,
      restingMinPx: 8,
      keyboardMinPx: 8,
    }),
    {
      floating: false,
      floatingBottomOffsetPx: 0,
      paddingBottom: '8px',
    },
  );

  // iOS Standalone PWA AFTER file picker -> docked solid padding clears (^ v ✓) with zero gap/bleed
  assert.deepEqual(
    computeComposerViewportPlacement({
      isKeyboardOpen: true,
      isIOS: true,
      isWeChat: false,
      isStandalone: true,
      filePickerOpened: true,
      accessoryInsetRecovered: false,
      restingMinPx: 8,
      keyboardMinPx: 8,
    }),
    {
      floating: false,
      floatingBottomOffsetPx: 0,
      paddingBottom: `${IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX + 8}px`,
    },
  );

  // iOS Safari (non-standalone, even before file picker) -> docked solid padding clears (^ v ✓)
  assert.deepEqual(
    computeComposerViewportPlacement({
      isKeyboardOpen: true,
      isIOS: true,
      isWeChat: false,
      isStandalone: false,
      filePickerOpened: false,
      restingMinPx: 8,
      keyboardMinPx: 8,
    }),
    {
      floating: false,
      floatingBottomOffsetPx: 0,
      paddingBottom: `${IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX + 8}px`,
    },
  );

  // iOS WeChat (even after file picker) -> WebView already ends above accessory bar, compact 8px
  assert.deepEqual(
    computeComposerViewportPlacement({
      isKeyboardOpen: true,
      isIOS: true,
      isWeChat: true,
      isStandalone: false,
      filePickerOpened: true,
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
      isStandalone: true,
      filePickerOpened: true,
      restingMinPx: 6,
    }),
    {
      floating: false,
      floatingBottomOffsetPx: 0,
      paddingBottom: '6px',
    },
  );

  // Keyboard closed on iOS Safari / Standalone PWA -> docked with safe-area-inset-bottom
  assert.deepEqual(
    computeComposerViewportPlacement({
      isKeyboardOpen: false,
      isIOS: true,
      isWeChat: false,
      isStandalone: false,
      filePickerOpened: true,
      restingMinPx: 8,
    }),
    {
      floating: false,
      floatingBottomOffsetPx: 0,
      paddingBottom: 'max(8px, env(safe-area-inset-bottom, 0px))',
    },
  );
});

test('computeComposerViewportPlacement drops Safari clearance only when safariViewportExcludesAccessory is set', () => {
  const base = {
    isKeyboardOpen: true,
    isIOS: true,
    isWeChat: false,
    filePickerOpened: true,
    accessoryInsetRecovered: false,
    safariViewportExcludesAccessory: true,
    restingMinPx: 8,
    keyboardMinPx: 8,
  };
  // iOS Safari tab -> compact padding (no empty band above the keyboard)
  assert.equal(
    computeComposerViewportPlacement({ ...base, isStandalone: false }).paddingBottom,
    '8px',
  );
  // Standalone PWA after file picker is unaffected by the flag
  assert.equal(
    computeComposerViewportPlacement({ ...base, isStandalone: true }).paddingBottom,
    `${IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX + 8}px`,
  );
});

test('needsIOSAccessoryClearance covers iOS Safari (unless URL pill excludes accessory) and iOS Standalone PWA after file picker unless recovered', () => {
  assert.equal(needsIOSAccessoryClearance(true, false, false, false, false), true);
  assert.equal(needsIOSAccessoryClearance(true, false, false, false, false, true), false);
  assert.equal(needsIOSAccessoryClearance(true, false, true, false, false), false);
  assert.equal(needsIOSAccessoryClearance(true, false, true, true, false), true);
  assert.equal(needsIOSAccessoryClearance(true, false, true, true, false, true), true);
  assert.equal(needsIOSAccessoryClearance(true, false, true, true, true), false);
  assert.equal(needsIOSAccessoryClearance(true, true, false, true, false), false);
  assert.equal(needsIOSAccessoryClearance(false, false, false, true, false), false);
});

test('markIOSFilePickerOpened and recordIOSKeyboardHeightDrop detect missing vs recovered accessory inset in Standalone PWA', () => {
  resetIOSFilePickerOpenedForTest();
  assert.equal(hasIOSFilePickerOpenedInSession(), false);
  assert.equal(isIOSAccessoryInsetRecovered(), false);

  let notifications = 0;
  const unsubscribe = subscribeIOSFilePickerOpened(() => {
    notifications += 1;
  });

  // Pre-picker clean keyboard open on iPhone 16 Pro (402x874): drop = 417px (358 keyboard + 59 bar)
  recordIOSKeyboardHeightDrop(402, 417, true);
  assert.equal(notifications, 0);

  // Open photo picker -> flips filePickerOpened on and notifies once
  markIOSFilePickerOpened();
  assert.equal(hasIOSFilePickerOpenedInSession(), true);
  assert.equal(isIOSAccessoryInsetRecovered(), false);
  assert.equal(notifications, 1);

  // Repeat call is idempotent
  markIOSFilePickerOpened();
  assert.equal(notifications, 1);

  // Post-picker keyboard open missing the ~59px accessory bar (drop = 358px) -> keeps clearance active
  recordIOSKeyboardHeightDrop(402, 358, true);
  assert.equal(isIOSAccessoryInsetRecovered(), false);
  assert.equal(notifications, 1);

  // If WebKit recovers and subtracts the full 417px again -> avoids double-padding
  recordIOSKeyboardHeightDrop(402, 415, true);
  assert.equal(isIOSAccessoryInsetRecovered(), true);
  assert.equal(notifications, 2);

  // If drop shrinks again (358px) -> re-enables clearance immediately
  recordIOSKeyboardHeightDrop(402, 358, true);
  assert.equal(isIOSAccessoryInsetRecovered(), false);
  assert.equal(notifications, 3);

  unsubscribe();
  resetIOSFilePickerOpenedForTest();
});

test('getComposerKeyboardPaddingBottom returns compact padding when cleared and accessory-safe padding on iOS Safari / post-picker PWA', () => {
  assert.equal(getComposerKeyboardPaddingBottom(true, true, 8, false, true, false, false), '8px');
  assert.equal(
    getComposerKeyboardPaddingBottom(true, true, 8, false, true, true, false),
    `${IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX + 8}px`,
  );
  assert.equal(
    getComposerKeyboardPaddingBottom(true, true, 8, false, false, false, false),
    `${IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX + 8}px`,
  );
  assert.equal(getComposerKeyboardPaddingBottom(true, true, 8, true, false, true, false), '8px');
  assert.equal(getComposerKeyboardPaddingBottom(true, false, 6, false, false, false, false), '6px');
  assert.equal(
    getComposerKeyboardPaddingBottom(false, true, 6, false, false, true, false),
    'max(6px, env(safe-area-inset-bottom, 0px))',
  );
});

test('Safari two-state detector: keeps clearance until a taller settled keyboard viewport proves URL-pill state', () => {
  resetSafariKeyboardViewportForTest();
  // No reference yet -> safe default (keep clearance)
  assert.equal(classifySafariViewportExcludesAccessory(undefined, 400), false);

  // First open lands in URL-pill state A (400): no taller reference -> keep clearance
  recordSafariKeyboardViewport(393, 400, true);
  assert.equal(isSafariViewportExcludingAccessory(), false);

  // State B (504) observed & settled -> becomes reference, still clearance
  recordSafariKeyboardViewport(393, 504, true);
  assert.equal(isSafariViewportExcludingAccessory(), false);

  // Back to state A (400 <= 504 - 80) -> drop clearance
  recordSafariKeyboardViewport(393, 400, false);
  assert.equal(isSafariViewportExcludingAccessory(), true);

  // Slightly taller keyboard in state B (460 > 504 - 80) -> keep clearance
  recordSafariKeyboardViewport(393, 460, false);
  assert.equal(isSafariViewportExcludingAccessory(), false);

  // Unsettled animation frame never becomes the reference
  recordSafariKeyboardViewport(393, 760, false);
  recordSafariKeyboardViewport(393, 400, false);
  assert.equal(isSafariViewportExcludingAccessory(), true);

  // Different width (landscape) has its own reference -> safe default
  recordSafariKeyboardViewport(852, 150, false);
  assert.equal(isSafariViewportExcludingAccessory(), false);

  // Keyboard closed -> reset to safe default
  recordSafariKeyboardViewport(393, 400, false);
  assert.equal(isSafariViewportExcludingAccessory(), true);
  clearSafariKeyboardViewportState();
  assert.equal(isSafariViewportExcludingAccessory(), false);
  resetSafariKeyboardViewportForTest();
});

test('Safari cold-start detector recognizes portrait URL-pill state immediately without prior State B history', () => {
  resetSafariKeyboardViewportForTest();

  // iPhone 15/16 Pro (393x852): first-ever keyboard open lands in State A (URL pill + ^ v ✓ + keyboard -> vv ~385-400)
  recordSafariKeyboardViewport(393, 385, false, 852);
  assert.equal(isSafariViewportExcludingAccessory(), true);

  // Even after State A settles and is stored as the only sample, it must remain classified as State A
  recordSafariKeyboardViewport(393, 395, true, 852);
  assert.equal(isSafariViewportExcludingAccessory(), true);

  // iPhone SE (375x667): State A (vv = 280, drop = 387, 58%) -> true; State B (vv = 375, drop = 292, 43.8%) -> false
  assert.equal(
    classifySafariViewportExcludesAccessory(undefined, 280, { viewportWidth: 375, fullHeight: 667 }),
    true,
  );
  assert.equal(
    classifySafariViewportExcludesAccessory(undefined, 375, { viewportWidth: 375, fullHeight: 667 }),
    false,
  );

  // iPhone 16 Pro Max (430x932): State A (vv = 445, drop = 487, 52.3%) -> true; State B (vv = 550, drop = 382, 41.0%) -> false
  assert.equal(
    classifySafariViewportExcludesAccessory(undefined, 445, { viewportWidth: 430, fullHeight: 932 }),
    true,
  );
  assert.equal(
    classifySafariViewportExcludesAccessory(undefined, 550, { viewportWidth: 430, fullHeight: 932 }),
    false,
  );

  // State B settled on 393x852 (vv = 504) becomes a proven non-pill reference -> taller State B keyboard (vv = 455) keeps clearance
  recordSafariKeyboardViewport(393, 504, true, 852);
  assert.equal(isSafariViewportExcludingAccessory(), false);
  recordSafariKeyboardViewport(393, 455, false, 852);
  assert.equal(isSafariViewportExcludingAccessory(), false);

  // Returning to State A (vv = 400 <= 504 - 80) drops clearance immediately
  recordSafariKeyboardViewport(393, 400, false, 852);
  assert.equal(isSafariViewportExcludingAccessory(), true);

  // Landscape iPhone & iPad portrait do not trigger portrait cold-start heuristic
  assert.equal(
    classifySafariViewportExcludesAccessory(undefined, 150, { viewportWidth: 852, fullHeight: 393 }),
    false,
  );
  assert.equal(
    classifySafariViewportExcludesAccessory(undefined, 480, { viewportWidth: 768, fullHeight: 1024 }),
    false,
  );

  resetSafariKeyboardViewportForTest();
});
