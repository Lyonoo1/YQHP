import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyWeChatViewportExcludesAccessory,
  clearWeChatKeyboardViewportState,
  isWeChatViewportExcludingAccessory,
  recordWeChatKeyboardViewport,
  resetWeChatKeyboardViewportForTest,
  subscribeWeChatViewportExcludesAccessory,
} from './wechatKeyboardViewport';
import { computeComposerViewportPlacement, needsIOSAccessoryClearance } from './visualViewport';

test('classifyWeChatViewportExcludesAccessory distinguishes WeType excluded capsule from Apple overlap on field-verified iPhones', () => {
  // Field-verified 393x852 iOS 26 WeChat (baseline 754pt):
  // - WeType (vv=338, drop=416 = 55.2%) -> already excludes ^ v ✓ -> true
  assert.equal(classifyWeChatViewportExcludesAccessory(754, 338, 393), true);
  // - Apple 9-key (vv=381, drop=373 = 49.5%) -> capsule overlaps -> false (keep clearance)
  assert.equal(classifyWeChatViewportExcludesAccessory(754, 381, 393), false);

  // iPhone SE (375x667, WeChat baseline ~603pt):
  // - Keyboard + capsule (vv=275, drop=328 = 54.4%) -> true
  assert.equal(classifyWeChatViewportExcludesAccessory(603, 275, 375), true);
  // - Keyboard only (vv=315, drop=288 = 47.8%) -> false
  assert.equal(classifyWeChatViewportExcludesAccessory(603, 315, 375), false);

  // iPhone 16 Pro Max (430x932, WeChat baseline ~826pt):
  // - Keyboard + capsule (vv=390, drop=436 = 52.8%) -> true
  assert.equal(classifyWeChatViewportExcludesAccessory(826, 390, 430), true);
  // - Keyboard only (vv=445, drop=381 = 46.1%) -> false
  assert.equal(classifyWeChatViewportExcludesAccessory(826, 445, 430), false);

  // Landscape & iPad never trigger portrait classifier -> safe default false
  assert.equal(classifyWeChatViewportExcludesAccessory(340, 140, 754), false);
  assert.equal(classifyWeChatViewportExcludesAccessory(900, 400, 768), false);
});

test('recordWeChatKeyboardViewport reactive store updates subscribers and drops WeChat clearance when capsule is already excluded', () => {
  resetWeChatKeyboardViewportForTest();
  let notifications = 0;
  const unsub = subscribeWeChatViewportExcludesAccessory(() => {
    notifications += 1;
  });

  assert.equal(isWeChatViewportExcludingAccessory(), false);

  // Field-verified WeChat WeType reading: baseline 754, vv 338 -> drops clearance to 0px
  recordWeChatKeyboardViewport(393, 754, 338);
  assert.equal(isWeChatViewportExcludingAccessory(), true);
  assert.equal(notifications, 1);

  assert.equal(
    needsIOSAccessoryClearance(true, true, false, false, false, false, true, false, false, true),
    false,
  );
  assert.equal(
    computeComposerViewportPlacement({
      isKeyboardOpen: true,
      isIOS: true,
      isWeChat: true,
      isStandalone: false,
      isIOSLiquidGlass: true,
      isIPad: false,
      isMobileSafari: false,
      weChatViewportExcludesAccessory: true,
      restingMinPx: 12,
      keyboardMinPx: 10,
    }).paddingBottom,
    '10px',
  );

  // Switching to Apple 9-key overlap reading (vv 381) immediately restores clearance
  recordWeChatKeyboardViewport(393, 754, 381);
  assert.equal(isWeChatViewportExcludingAccessory(), false);
  assert.equal(notifications, 2);

  // Keyboard close resets back to safe default
  recordWeChatKeyboardViewport(393, 754, 338);
  clearWeChatKeyboardViewportState();
  assert.equal(isWeChatViewportExcludingAccessory(), false);

  unsub();
  resetWeChatKeyboardViewportForTest();
});
