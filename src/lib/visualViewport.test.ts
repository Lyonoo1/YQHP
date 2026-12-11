import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeComposerViewportPlacement,
  computeModalViewportLayout,
  getComposerKeyboardPaddingBottom,
  hasIOSFilePickerOpenedInSession,
  IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX,
  isIOSAccessoryInsetRecovered,
  isIOSDevice,
  isIOSSafariFloatingAccessoryBrowser,
  isIPadDevice,
  isWeChatBrowser,
  markIOSFilePickerOpened,
  needsIOSAccessoryClearance,
  recordIOSKeyboardHeightDrop,
  resetIOSFilePickerOpenedForTest,
  resolveSessionBaselineHeight,
  subscribeIOSFilePickerOpened,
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

test('needsIOSAccessoryClearance covers iOS Safari always and iOS Standalone PWA after file picker unless recovered', () => {
  assert.equal(needsIOSAccessoryClearance(true, false, false, false, false), true);
  assert.equal(needsIOSAccessoryClearance(true, false, true, false, false), false);
  assert.equal(needsIOSAccessoryClearance(true, false, true, true, false), true);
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

test('PWA upload-first flow (no prior keyboard open) detects full vs missing accessory inset across iPhone screen sizes', () => {
  // Exact screenshot scenario: 393x852 iPhone Standalone PWA, upload image first, then focus textarea.
  // WebKit reports visualViewport.height = 436 (heightDrop = 416), already excluding (^ v ✓).
  resetIOSFilePickerOpenedForTest();
  markIOSFilePickerOpened();
  recordIOSKeyboardHeightDrop(393, 416, true, 852);
  assert.equal(isIOSAccessoryInsetRecovered(), true);
  assert.deepEqual(
    computeComposerViewportPlacement({
      isKeyboardOpen: true,
      isIOS: true,
      isIPad: false,
      isWeChat: false,
      isSafariFloatingBar: true,
      isStandalone: true,
      filePickerOpened: hasIOSFilePickerOpenedInSession(),
      accessoryInsetRecovered: isIOSAccessoryInsetRecovered(),
      restingMinPx: 8,
      keyboardMinPx: 8,
    }),
    {
      floating: false,
      floatingBottomOffsetPx: 0,
      paddingBottom: '8px',
    },
  );

  // Matrix across iPhone sizes: SE (667), mini (812), 15/16 (852), 16 Pro (874), 15 Pro Max (932), 16/17 Pro Max (956)
  const cases = [
    { w: 375, base: 667, fullDrop: 318, missingDrop: 260 },
    { w: 375, base: 812, fullDrop: 396, missingDrop: 336 },
    { w: 393, base: 852, fullDrop: 416, missingDrop: 348 },
    { w: 402, base: 874, fullDrop: 417, missingDrop: 358 },
    { w: 430, base: 932, fullDrop: 406, missingDrop: 346 },
    { w: 440, base: 956, fullDrop: 406, missingDrop: 346 },
  ];

  for (const c of cases) {
    resetIOSFilePickerOpenedForTest();
    markIOSFilePickerOpened();
    recordIOSKeyboardHeightDrop(c.w, c.missingDrop, true, c.base);
    assert.equal(
      isIOSAccessoryInsetRecovered(),
      false,
      `missing accessory inset on ${c.w}x${c.base} (drop=${c.missingDrop}) should reserve 68px`,
    );
    assert.equal(
      computeComposerViewportPlacement({
        isKeyboardOpen: true,
        isIOS: true,
        isIPad: false,
        isWeChat: false,
        isStandalone: true,
        filePickerOpened: true,
        accessoryInsetRecovered: isIOSAccessoryInsetRecovered(),
        restingMinPx: 8,
        keyboardMinPx: 8,
      }).paddingBottom,
      `${IOS_KEYBOARD_ACCESSORY_CLEARANCE_PX + 8}px`,
    );

    recordIOSKeyboardHeightDrop(c.w, c.fullDrop, true, c.base);
    assert.equal(
      isIOSAccessoryInsetRecovered(),
      true,
      `full accessory inset on ${c.w}x${c.base} (drop=${c.fullDrop}) should recover to 8px`,
    );
    assert.equal(
      computeComposerViewportPlacement({
        isKeyboardOpen: true,
        isIOS: true,
        isIPad: false,
        isWeChat: false,
        isStandalone: true,
        filePickerOpened: true,
        accessoryInsetRecovered: isIOSAccessoryInsetRecovered(),
        restingMinPx: 8,
        keyboardMinPx: 8,
      }).paddingBottom,
      '8px',
    );
  }

  // Tablet or landscape mode in Standalone PWA marks recovered (zero clearance)
  resetIOSFilePickerOpenedForTest();
  markIOSFilePickerOpened();
  recordIOSKeyboardHeightDrop(852, 220, true, 393);
  assert.equal(isIOSAccessoryInsetRecovered(), true);

  resetIOSFilePickerOpenedForTest();
  markIOSFilePickerOpened();
  recordIOSKeyboardHeightDrop(768, 300, true, 1024);
  assert.equal(isIOSAccessoryInsetRecovered(), true);

  resetIOSFilePickerOpenedForTest();
});

test('device and browser classification covers iOS 26 Safari, iOS 18 Safari, 3rd-party iOS browsers, WeCom/Lark/WKWebView, and iPad', () => {
  const ios26SafariUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1';
  const ios18SafariUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
  const iosChromeUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/136.0.7103.56 Mobile/15E148 Safari/604.1';
  const iosFirefoxUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/138.0 Mobile/15E148 Safari/605.1.15';
  const iosEdgeUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/136.0.3240.50 Version/18.0 Mobile/15E148 Safari/604.1';
  const iosWeChatUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22E240 MicroMessenger/8.0.59';
  const iosWeComUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22E240 wxwork/4.1.30';
  const iosLarkUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22E240 Lark/7.30.0';
  const iosDingTalkUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22E240 DingTalk/7.6.0';
  const rawWKWebViewUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22E240';
  const ipadDesktopUA =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15';
  const ipadMobileUA =
    'Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1';

  assert.equal(isIOSDevice(ios26SafariUA, 5), true);
  assert.equal(isIPadDevice(ios26SafariUA, 5, 393), false);
  assert.equal(isIOSSafariFloatingAccessoryBrowser(ios26SafariUA), true);
  assert.equal(
    needsIOSAccessoryClearance(
      isIOSDevice(ios26SafariUA, 5),
      isWeChatBrowser(ios26SafariUA),
      false,
      false,
      false,
      isIPadDevice(ios26SafariUA, 5, 393),
      isIOSSafariFloatingAccessoryBrowser(ios26SafariUA),
    ),
    true,
  );

  // iOS 18.5 Safari -> false
  assert.equal(isIOSSafariFloatingAccessoryBrowser(ios18SafariUA), false);
  assert.equal(
    needsIOSAccessoryClearance(
      true,
      false,
      false,
      false,
      false,
      false,
      isIOSSafariFloatingAccessoryBrowser(ios18SafariUA),
    ),
    false,
  );

  // Third-party iOS browsers & embedded WKWebViews -> false before picker
  for (const ua of [iosChromeUA, iosFirefoxUA, iosEdgeUA, iosLarkUA, iosDingTalkUA, rawWKWebViewUA]) {
    assert.equal(isIOSSafariFloatingAccessoryBrowser(ua), false, `expected false for ${ua}`);
    assert.equal(
      needsIOSAccessoryClearance(
        isIOSDevice(ua, 5),
        isWeChatBrowser(ua),
        false,
        false,
        false,
        isIPadDevice(ua, 5, 393),
        isIOSSafariFloatingAccessoryBrowser(ua),
      ),
      false,
    );
  }

  // WeChat & WeCom -> always false
  assert.equal(isWeChatBrowser(iosWeChatUA), true);
  assert.equal(isWeChatBrowser(iosWeComUA), true);
  assert.equal(needsIOSAccessoryClearance(true, isWeChatBrowser(iosWeComUA), false, true, false), false);

  // iPadOS -> false; iPhone in "Request Desktop Website" (screen min dim 393) -> NOT iPad
  assert.equal(isIPadDevice(ipadMobileUA, 5, 820), true);
  assert.equal(isIPadDevice(ipadDesktopUA, 5, 820), true);
  assert.equal(needsIOSAccessoryClearance(true, false, false, true, false, true, true), false);
  assert.equal(isIOSDevice(ipadDesktopUA, 5), true);
  assert.equal(isIPadDevice(ipadDesktopUA, 5, 393), false);
});

test('resolveSessionBaselineHeight protects iPhone PWA shrink and Android resizes-content while allowing desktop resizes', () => {
  // 1. iPhone Standalone PWA -59px WebKit shrink (852 -> 793) preserves 852 baseline
  resetIOSFilePickerOpenedForTest();
  assert.equal(
    resolveSessionBaselineHeight({
      layoutWidth: 393,
      layoutHeight: 852,
      visualHeight: 852,
      hasEditableFocus: false,
      isIOS: true,
      isIPad: false,
    }),
    852,
  );
  assert.equal(
    resolveSessionBaselineHeight({
      layoutWidth: 393,
      layoutHeight: 793,
      visualHeight: 793,
      hasEditableFocus: false,
      isIOS: true,
      isIPad: false,
    }),
    852,
  );

  // 2. Android resizes-content sheet mounted while keyboard already open (844 -> 460 with focus) keeps 844
  resetIOSFilePickerOpenedForTest();
  assert.equal(
    resolveSessionBaselineHeight({
      layoutWidth: 412,
      layoutHeight: 844,
      visualHeight: 844,
      hasEditableFocus: false,
      isIOS: false,
      isIPad: false,
    }),
    844,
  );
  assert.equal(
    resolveSessionBaselineHeight({
      layoutWidth: 412,
      layoutHeight: 460,
      visualHeight: 460,
      hasEditableFocus: true,
      isIOS: false,
      isIPad: false,
    }),
    844,
  );

  // 3. Desktop browser window resized vertically without focus updates baseline cleanly (900 -> 620)
  resetIOSFilePickerOpenedForTest();
  assert.equal(
    resolveSessionBaselineHeight({
      layoutWidth: 1280,
      layoutHeight: 900,
      visualHeight: 900,
      hasEditableFocus: false,
      isIOS: false,
      isIPad: false,
    }),
    900,
  );
  assert.equal(
    resolveSessionBaselineHeight({
      layoutWidth: 1280,
      layoutHeight: 620,
      visualHeight: 620,
      hasEditableFocus: false,
      isIOS: false,
      isIPad: false,
    }),
    620,
  );

  resetIOSFilePickerOpenedForTest();
});
