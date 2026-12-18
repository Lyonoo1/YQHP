import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectViewportEnvironment,
  isIOSDevice,
  isIOSLiquidGlassWebKit,
  isIOSSafariBrowser,
  isIPadDevice,
  isStandalonePWA,
  isWeChatBrowser,
  resolveViewportContainer,
  shouldUseHistorySentinel,
} from './viewportEnv';

const UA = {
  ios26WeChat:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.56(0x18003830) NetType/WIFI Language/zh_CN',
  ios26WeCom:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 wxwork/4.1.32 MicroMessenger/7.0.1',
  ios18WeChat:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50(0x18003230) NetType/5G Language/zh_CN',
  ios16WeChat:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.40',
  ios26Safari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  ios18Safari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1',
  ios26Pwa:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  ios26Chrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  ios26Firefox:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/132.0 Mobile/15E148 Safari/605.1.15',
  ios26Edge:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/131.0.2903.51 Mobile/15E148 Safari/605.1.15',
  ios26QQ:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 QQ/9.1.15.612 V1_IPH_SQ_9.1.15_1_APP_A',
  ios26Lark:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Lark/7.26.2 Safari/604.1',
  ios26DingTalk:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 AliApp(DingTalk/7.6.0)',
  ios26Taobao:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1 AliApp(TB/10.40.0)',
  ios26Bilibili:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1 BiliApp/8.10',
  ios26BaiduBrowser:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1 BaiduBrowser/6.0',
  ios26OperaTouch:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 OPT/5.0 Mobile/15E148 Safari/604.1',
  ios26Zhihu:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1 ZhihuHybrid/9.0',
  ios26Kwai:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1 Kwai/12.0',
  ios26UnfrozenOS:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.58',
  ipadLegacyUA:
    'Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  ipadDesktopSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
  ipadDesktopWeChat:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.56',
  androidWeChat:
    'Mozilla/5.0 (Linux; Android 14; 23116PN5BC Build/UKQ1.230804.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260117 MMWEBSDK/20240501 MicroMessenger/8.0.50.2701',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36',
  harmonyOS:
    'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile',
  macDesktopSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
  macWeChatDesktop:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36 MicroMessenger/6.8.0(0x16080000) MacWechat/3.8.9',
};

test('detectViewportEnvironment classifies iOS 26 WeChat & WeCom as ios26-wechat and disables history sentinel', () => {
  const wx = detectViewportEnvironment({
    userAgent: UA.ios26WeChat,
    supportsLiquidGlassCSS: true,
  });
  assert.equal(wx.isIOS, true);
  assert.equal(wx.isIPad, false);
  assert.equal(wx.isWeChat, true);
  assert.equal(wx.isStandalone, false);
  assert.equal(wx.isMobileSafari, false);
  assert.equal(wx.isIOSLiquidGlass, true);
  assert.equal(wx.container, 'ios26-wechat');
  assert.equal(shouldUseHistorySentinel(wx), false);

  const wecom = detectViewportEnvironment({
    userAgent: UA.ios26WeCom,
    supportsLiquidGlassCSS: true,
  });
  assert.equal(wecom.container, 'ios26-wechat');
  assert.equal(wecom.isWeChat, true);
  assert.equal(shouldUseHistorySentinel(wecom), false);
});

test('detectViewportEnvironment guards against iOS 26 WeChat misreporting standalone=true', () => {
  const spoofed = detectViewportEnvironment({
    userAgent: UA.ios26WeChat,
    isStandalone: true,
    supportsLiquidGlassCSS: true,
  });
  assert.equal(spoofed.isWeChat, true);
  assert.equal(spoofed.isStandalone, false);
  assert.equal(spoofed.container, 'ios26-wechat');
  assert.equal(isStandalonePWA({ userAgent: UA.ios26WeChat, isStandalone: true }), false);
  assert.equal(isStandalonePWA({ userAgent: UA.ios26WeCom, isStandalone: true }), false);
});

test('detectViewportEnvironment isolates legacy iOS 15-18 WeChat, Safari, and PWA into ios-legacy', () => {
  const ios18Wx = detectViewportEnvironment({
    userAgent: UA.ios18WeChat,
    supportsLiquidGlassCSS: false,
  });
  assert.equal(ios18Wx.container, 'ios-legacy');
  assert.equal(ios18Wx.isIOSLiquidGlass, false);
  assert.equal(shouldUseHistorySentinel(ios18Wx), false);

  const ios16Wx = detectViewportEnvironment({
    userAgent: UA.ios16WeChat,
    supportsLiquidGlassCSS: false,
  });
  assert.equal(ios16Wx.container, 'ios-legacy');
  assert.equal(shouldUseHistorySentinel(ios16Wx), false);

  const ios18Safari = detectViewportEnvironment({
    userAgent: UA.ios18Safari,
    supportsLiquidGlassCSS: false,
  });
  assert.equal(ios18Safari.container, 'ios-legacy');
  assert.equal(ios18Safari.isMobileSafari, true);
  assert.equal(shouldUseHistorySentinel(ios18Safari), true);

  const ios18Pwa = detectViewportEnvironment({
    userAgent: UA.ios26Pwa,
    isStandalone: true,
    supportsLiquidGlassCSS: false,
  });
  assert.equal(ios18Pwa.container, 'ios-legacy');
  assert.equal(ios18Pwa.isStandalone, true);
  assert.equal(shouldUseHistorySentinel(ios18Pwa), false);
});

test('detectViewportEnvironment accurately distinguishes iOS 26 Safari and iOS 26 Standalone PWA', () => {
  const safari = detectViewportEnvironment({
    userAgent: UA.ios26Safari,
    supportsLiquidGlassCSS: true,
  });
  assert.equal(safari.container, 'ios26-safari');
  assert.equal(safari.isMobileSafari, true);
  assert.equal(safari.isStandalone, false);
  assert.equal(shouldUseHistorySentinel(safari), true);

  // Without CSS support injection, Version/26.1 fallback still identifies WebKit 26+
  const safariFallback = detectViewportEnvironment({ userAgent: UA.ios26Safari });
  assert.equal(safariFallback.container, 'ios26-safari');
  assert.equal(safariFallback.isIOSLiquidGlass, true);

  // Unfrozen OS 26_0 token fallback also works
  assert.equal(isIOSLiquidGlassWebKit({ userAgent: UA.ios26UnfrozenOS }), true);

  const pwa = detectViewportEnvironment({
    userAgent: UA.ios26Pwa,
    isStandalone: true,
    supportsLiquidGlassCSS: true,
  });
  assert.equal(pwa.container, 'ios26-pwa');
  assert.equal(pwa.isStandalone, true);
  assert.equal(pwa.isMobileSafari, false);
  assert.equal(shouldUseHistorySentinel(pwa), false);
});

test('detectViewportEnvironment routes Chrome iOS, Firefox iOS, Edge iOS, QQ, Lark, DingTalk, and bare WKWebView to ios26-webview', () => {
  for (const ua of [
    UA.ios26Chrome,
    UA.ios26Firefox,
    UA.ios26Edge,
    UA.ios26QQ,
    UA.ios26Lark,
    UA.ios26DingTalk,
    UA.ios26Taobao,
    UA.ios26Bilibili,
    UA.ios26BaiduBrowser,
    UA.ios26OperaTouch,
    UA.ios26Zhihu,
    UA.ios26Kwai,
    UA.ios26Pwa, // bare WKWebView without standalone flag
  ]) {
    assert.equal(isIOSSafariBrowser(ua), false, `expected non-Safari for UA: ${ua}`);
    const env = detectViewportEnvironment({
      userAgent: ua,
      isStandalone: false,
      supportsLiquidGlassCSS: true,
    });
    assert.equal(env.container, 'ios26-webview', `expected ios26-webview for UA: ${ua}`);
    assert.equal(env.isMobileSafari, false);
    assert.equal(shouldUseHistorySentinel(env), true);
  }
});

test('detectViewportEnvironment isolates iPadOS (explicit iPad UA and desktop-UA with touch) into ipad', () => {
  const ipadClassic = detectViewportEnvironment({
    userAgent: UA.ipadLegacyUA,
    supportsLiquidGlassCSS: true,
  });
  assert.equal(ipadClassic.isIOS, true);
  assert.equal(ipadClassic.isIPad, true);
  assert.equal(ipadClassic.container, 'ipad');
  assert.equal(shouldUseHistorySentinel(ipadClassic), true);

  const ipadDesktopSafari = detectViewportEnvironment({
    userAgent: UA.ipadDesktopSafari,
    maxTouchPoints: 5,
    supportsLiquidGlassCSS: true,
  });
  assert.equal(ipadDesktopSafari.isIOS, true);
  assert.equal(ipadDesktopSafari.isIPad, true);
  assert.equal(ipadDesktopSafari.container, 'ipad');
  assert.equal(shouldUseHistorySentinel(ipadDesktopSafari), true);

  const ipadDesktopWeChat = detectViewportEnvironment({
    userAgent: UA.ipadDesktopWeChat,
    maxTouchPoints: 5,
    supportsLiquidGlassCSS: true,
  });
  assert.equal(ipadDesktopWeChat.isIOS, true);
  assert.equal(ipadDesktopWeChat.isIPad, true);
  assert.equal(ipadDesktopWeChat.isWeChat, true);
  assert.equal(ipadDesktopWeChat.container, 'ipad');
  assert.equal(shouldUseHistorySentinel(ipadDesktopWeChat), false);
});

test('detectViewportEnvironment classifies Android WeChat, Android Chrome, HarmonyOS, and Desktop as non-ios', () => {
  for (const ua of [
    UA.androidWeChat,
    UA.androidChrome,
    UA.harmonyOS,
    UA.macDesktopSafari,
    UA.macWeChatDesktop,
    '',
  ]) {
    const env = detectViewportEnvironment({
      userAgent: ua,
      maxTouchPoints: 0,
      supportsLiquidGlassCSS: true, // even when Chromium/desktop Safari supports anchor-name
    });
    assert.equal(env.isIOS, false, `expected non-iOS for UA: ${ua}`);
    assert.equal(env.isIPad, false);
    assert.equal(env.isIOSLiquidGlass, false);
    assert.equal(env.container, 'non-ios');
    assert.equal(shouldUseHistorySentinel(env), true);
  }
  assert.equal(isWeChatBrowser(UA.androidWeChat), true);
  assert.equal(isWeChatBrowser(UA.macWeChatDesktop), true);
  assert.equal(isIOSDevice(UA.macDesktopSafari, 0), false);
  assert.equal(isIPadDevice(UA.macDesktopSafari, 0), false);
});

test('isIOSLiquidGlassWebKit uses global CSS.supports feature detection at runtime and tolerates throwing CSS.supports', () => {
  const originalCSS = (globalThis as { CSS?: unknown }).CSS;
  try {
    // WebKit 26+ supporting anchor-name on frozen OS 18_7 WeChat UA
    (globalThis as { CSS?: unknown }).CSS = {
      supports: (prop: string, val?: string) => prop === 'anchor-name' && val === '--a',
    };
    assert.equal(isIOSLiquidGlassWebKit({ userAgent: UA.ios26WeChat }), true);
    assert.equal(isIOSLiquidGlassWebKit({ userAgent: UA.androidChrome }), false);

    // WebKit 26+ supporting text-wrap: pretty
    (globalThis as { CSS?: unknown }).CSS = {
      supports: (prop: string, val?: string) => prop === 'text-wrap' && val === 'pretty',
    };
    assert.equal(isIOSLiquidGlassWebKit({ userAgent: UA.ios26WeChat }), true);

    // iOS 18 WebKit supporting neither (authoritative even if UA has a spoofed/app Version/26 token)
    (globalThis as { CSS?: unknown }).CSS = {
      supports: () => false,
    };
    assert.equal(isIOSLiquidGlassWebKit({ userAgent: UA.ios18WeChat }), false);
    assert.equal(isIOSLiquidGlassWebKit({ userAgent: UA.ios18Safari }), false);
    assert.equal(
      isIOSLiquidGlassWebKit({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 MicroMessenger/8.0.50',
      }),
      false,
    );

    // Throwing CSS.supports falls back cleanly to UA version check, without matching non-OS tokens like Photos 27
    (globalThis as { CSS?: unknown }).CSS = {
      supports: () => {
        throw new Error('restricted');
      },
    };
    assert.equal(isIOSLiquidGlassWebKit({ userAgent: UA.ios26Safari }), true);
    assert.equal(isIOSLiquidGlassWebKit({ userAgent: UA.ios18Safari }), false);
    assert.equal(
      isIOSLiquidGlassWebKit({
        userAgent: 'Mozilla/5.0 (iPhone; Photos 27) AppleWebKit/605.1.15 Mobile/15E148',
      }),
      false,
    );
  } finally {
    if (originalCSS === undefined) {
      delete (globalThis as { CSS?: unknown }).CSS;
    } else {
      (globalThis as { CSS?: unknown }).CSS = originalCSS;
    }
  }
});

test('resolveViewportContainer enforces strict priority order across all 7 container kinds', () => {
  assert.equal(
    resolveViewportContainer({
      isIOS: false,
      isIPad: true,
      isWeChat: true,
      isStandalone: true,
      isMobileSafari: true,
      isIOSLiquidGlass: true,
    }),
    'non-ios',
  );
  assert.equal(
    resolveViewportContainer({
      isIOS: true,
      isIPad: true,
      isWeChat: true,
      isStandalone: false,
      isMobileSafari: false,
      isIOSLiquidGlass: true,
    }),
    'ipad',
  );
  assert.equal(
    resolveViewportContainer({
      isIOS: true,
      isIPad: false,
      isWeChat: true,
      isStandalone: false,
      isMobileSafari: false,
      isIOSLiquidGlass: false,
    }),
    'ios-legacy',
  );
  assert.equal(
    resolveViewportContainer({
      isIOS: true,
      isIPad: false,
      isWeChat: true,
      isStandalone: true,
      isMobileSafari: true,
      isIOSLiquidGlass: true,
    }),
    'ios26-wechat',
  );
  assert.equal(
    resolveViewportContainer({
      isIOS: true,
      isIPad: false,
      isWeChat: false,
      isStandalone: true,
      isMobileSafari: true,
      isIOSLiquidGlass: true,
    }),
    'ios26-pwa',
  );
  assert.equal(
    resolveViewportContainer({
      isIOS: true,
      isIPad: false,
      isWeChat: false,
      isStandalone: false,
      isMobileSafari: true,
      isIOSLiquidGlass: true,
    }),
    'ios26-safari',
  );
  assert.equal(
    resolveViewportContainer({
      isIOS: true,
      isIPad: false,
      isWeChat: false,
      isStandalone: false,
      isMobileSafari: false,
      isIOSLiquidGlass: true,
    }),
    'ios26-webview',
  );
});

test('isStandalonePWA reads window.navigator.standalone and matchMedia at runtime, while still blocking WeChat', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  try {
    // navigator.standalone === true -> standalone
    (globalThis as { window?: unknown }).window = {
      navigator: { standalone: true },
      matchMedia: () => ({ matches: false }),
    };
    assert.equal(isStandalonePWA({ userAgent: UA.ios26Pwa }), true);
    // Even if WeChat WebView falsely sets navigator.standalone === true, guard keeps it false
    assert.equal(isStandalonePWA({ userAgent: UA.ios26WeChat }), false);
    assert.equal(isStandalonePWA({ userAgent: UA.ios26WeCom }), false);

    // display-mode: standalone media query -> standalone
    (globalThis as { window?: unknown }).window = {
      navigator: { standalone: false },
      matchMedia: (query: string) => ({ matches: query === '(display-mode: standalone)' }),
    };
    assert.equal(isStandalonePWA({ userAgent: UA.ios26Pwa }), true);
    assert.equal(isStandalonePWA({ userAgent: UA.ios26WeChat }), false);

    // Neither -> false
    (globalThis as { window?: unknown }).window = {
      navigator: { standalone: false },
      matchMedia: () => ({ matches: false }),
    };
    assert.equal(isStandalonePWA({ userAgent: UA.ios26Safari }), false);

    // Partial window object without navigator should not throw
    (globalThis as { window?: unknown }).window = {};
    assert.equal(isStandalonePWA({ userAgent: UA.ios26Pwa }), false);
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('isIOSSafariBrowser with omitted args reads runtime navigator including desktop-UA iPadOS touch points', () => {
  const originalDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: UA.ipadDesktopSafari, maxTouchPoints: 5 },
    });
    assert.equal(isIPadDevice(), true);
    assert.equal(isIOSDevice(), true);
    assert.equal(isIOSSafariBrowser(), true);
    assert.equal(detectViewportEnvironment({ supportsLiquidGlassCSS: true }).container, 'ipad');

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: UA.macDesktopSafari, maxTouchPoints: 0 },
    });
    assert.equal(isIPadDevice(), false);
    assert.equal(isIOSDevice(), false);
    assert.equal(isIOSSafariBrowser(), false);
    assert.equal(detectViewportEnvironment({ supportsLiquidGlassCSS: true }).container, 'non-ios');
  } finally {
    if (originalDesc) {
      Object.defineProperty(globalThis, 'navigator', originalDesc);
    }
  }
});
