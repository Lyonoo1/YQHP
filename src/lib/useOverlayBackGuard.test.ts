import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isInteractiveEdgeTarget,
  isWithinNativeStackPopCooldown,
  markNativeStackPop,
  resetNativeStackPopCooldownForTest,
  shouldUseHistorySentinel,
} from './useOverlayBackGuard';

test('shouldUseHistorySentinel disables pushState on iOS WeChat, iOS WeCom, and iOS Standalone PWA', () => {
  const ios26WeChatUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.56(0x18003830) NetType/WIFI Language/zh_CN';
  const ios18WeChatUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50(0x18003230) NetType/5G Language/zh_CN';
  const iosWeComUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 wxwork/4.1.32 MicroMessenger/7.0.1';
  const ipadDesktopWeChatUA =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.56';
  const iosPwaUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

  assert.equal(shouldUseHistorySentinel({ userAgent: ios26WeChatUA }), false);
  assert.equal(shouldUseHistorySentinel({ userAgent: ios18WeChatUA }), false);
  assert.equal(shouldUseHistorySentinel({ userAgent: iosWeComUA }), false);
  assert.equal(
    shouldUseHistorySentinel({ userAgent: ipadDesktopWeChatUA, maxTouchPoints: 5 }),
    false,
  );
  assert.equal(shouldUseHistorySentinel({ isIOS: true, isWeChat: true }), false);
  assert.equal(shouldUseHistorySentinel({ userAgent: iosPwaUA, isStandalone: true }), false);
  assert.equal(shouldUseHistorySentinel({ isIOS: true, isStandalone: true }), false);
});

test('shouldUseHistorySentinel keeps pushState enabled on Android, iOS Safari tabs, Chrome iOS, and Desktop', () => {
  const androidWeChatUA =
    'Mozilla/5.0 (Linux; Android 14; 23116PN5BC Build/UKQ1.230804.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260117 MMWEBSDK/20240501 MicroMessenger/8.0.50.2701';
  const iosSafariUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
  const iosChromeUA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';
  const macWeChatDesktopUA =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36 MicroMessenger/6.8.0(0x16080000) MacWechat/3.8.9';

  assert.equal(shouldUseHistorySentinel({ userAgent: androidWeChatUA }), true);
  assert.equal(shouldUseHistorySentinel({ userAgent: iosSafariUA, isStandalone: false }), true);
  assert.equal(shouldUseHistorySentinel({ userAgent: iosChromeUA, isStandalone: false }), true);
  assert.equal(
    shouldUseHistorySentinel({ userAgent: macWeChatDesktopUA, maxTouchPoints: 0 }),
    true,
  );
  assert.equal(shouldUseHistorySentinel({ isIOS: false, isWeChat: true }), true);
  assert.equal(shouldUseHistorySentinel({ isIOS: false, isStandalone: true }), true);
  assert.equal(shouldUseHistorySentinel({ isIOS: true, isWeChat: false, isStandalone: false }), true);
});

test('markNativeStackPop opens a short cooldown window to swallow duplicate popstate events', () => {
  resetNativeStackPopCooldownForTest();
  assert.equal(isWithinNativeStackPopCooldown(), false);

  const now = Date.now();
  markNativeStackPop(500);
  assert.equal(isWithinNativeStackPopCooldown(now + 100), true);
  assert.equal(isWithinNativeStackPopCooldown(now + 600), false);
  resetNativeStackPopCooldownForTest();
});

test('isInteractiveEdgeTarget skips edge-swipe interception for interactive controls and text children', () => {
  const button = { closest: (sel: string) => (sel.includes('button') ? {} : null) };
  const textInsideButton = { parentElement: button };
  const plainDiv = { closest: () => null };

  assert.equal(isInteractiveEdgeTarget(button as unknown as EventTarget), true);
  assert.equal(isInteractiveEdgeTarget(textInsideButton as unknown as EventTarget), true);
  assert.equal(isInteractiveEdgeTarget(plainDiv as unknown as EventTarget), false);
  assert.equal(isInteractiveEdgeTarget(null), false);
});
