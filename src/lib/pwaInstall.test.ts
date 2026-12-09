import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INSTALL_BANNER_DISMISS_COOLDOWN_MS,
  INSTALL_BANNER_DISMISS_KEY,
  IOS_SHARE_ILLUSTRATION_ID,
  detectInstallEnvironment,
  getInstallGuideContent,
  isInstallBannerDismissed,
  isPwaInstallEligible,
  persistInstallBannerDismiss,
  shouldShowInstallBanner,
} from './pwaInstall';

test('detectInstallEnvironment classifies iOS Safari, iOS WeChat, and iPadOS', () => {
  const iosSafari = detectInstallEnvironment({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    isStandalone: false,
  });
  assert.equal(iosSafari.platform, 'ios');
  assert.equal(iosSafari.browser, 'safari');
  assert.equal(iosSafari.isMobile, true);
  assert.equal(iosSafari.isInApp, false);

  const iosWechat = detectInstallEnvironment({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50',
    isStandalone: false,
  });
  assert.equal(iosWechat.platform, 'ios');
  assert.equal(iosWechat.browser, 'wechat');
  assert.equal(iosWechat.isInApp, true);

  const ipad = detectInstallEnvironment({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    platform: 'MacIntel',
    maxTouchPoints: 5,
    isStandalone: false,
  });
  assert.equal(ipad.platform, 'ios');
  assert.equal(ipad.browser, 'safari');
});

test('detectInstallEnvironment classifies Android Chrome, WeChat, Huawei, Xiaomi, OPPO, vivo', () => {
  const androidChrome = detectInstallEnvironment({
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36',
    isStandalone: false,
  });
  assert.equal(androidChrome.platform, 'android');
  assert.equal(androidChrome.browser, 'chrome');
  assert.equal(androidChrome.isInApp, false);

  const androidWechat = detectInstallEnvironment({
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; 23113RKC6C) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.50',
    isStandalone: false,
  });
  assert.equal(androidWechat.platform, 'android');
  assert.equal(androidWechat.browser, 'wechat');
  assert.equal(androidWechat.isInApp, true);

  const huawei = detectInstallEnvironment({
    userAgent:
      'Mozilla/5.0 (Linux; Android 12; HarmonyOS; NOH-AN00) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 HuaweiBrowser/14.0.1.300 Mobile Safari/537.36',
    isStandalone: false,
  });
  assert.equal(huawei.platform, 'android');
  assert.equal(huawei.browser, 'huawei');

  const xiaomi = detectInstallEnvironment({
    userAgent:
      'Mozilla/5.0 (Linux; U; Android 14; zh-cn; 23116PN5BC) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/112.0.0.0 Mobile Safari/537.36 XiaoMi/MiuiBrowser/18.2.10',
    isStandalone: false,
  });
  assert.equal(xiaomi.platform, 'android');
  assert.equal(xiaomi.browser, 'xiaomi');

  const oppo = detectInstallEnvironment({
    userAgent:
      'Mozilla/5.0 (Linux; U; Android 14; zh-cn; PHZ110) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Mobile Safari/537.36 HeyTapBrowser/45.10.2.1',
    isStandalone: false,
  });
  assert.equal(oppo.platform, 'android');
  assert.equal(oppo.browser, 'oppo');

  const vivo = detectInstallEnvironment({
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; V2324A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Mobile Safari/537.36 VivoBrowser/18.3.0.0',
    isStandalone: false,
  });
  assert.equal(vivo.platform, 'android');
  assert.equal(vivo.browser, 'vivo');
});

test('getInstallGuideContent uses rigorous Apple 共享 wording and universal Android browser guide', () => {
  const iosWechatGuide = getInstallGuideContent(
    detectInstallEnvironment({
      userAgent: 'iPhone MicroMessenger/8.0',
      isStandalone: false,
    }),
  );
  assert.equal(iosWechatGuide.showCopyLink, true);
  assert.equal(iosWechatGuide.steps.length, 2);
  assert.match(iosWechatGuide.steps[0].detail, /在默认浏览器中打开/);
  assert.match(iosWechatGuide.steps[1].title, /共享/);
  assert.doesNotMatch(JSON.stringify(iosWechatGuide), /分享/);
  assert.equal(iosWechatGuide.illustrationSrc, IOS_SHARE_ILLUSTRATION_ID);
  assert.doesNotMatch(iosWechatGuide.illustrationSrc ?? '', /aistudio/);

  const iosSafariGuide = getInstallGuideContent(
    detectInstallEnvironment({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1',
      isStandalone: false,
    }),
  );
  assert.equal(iosSafariGuide.showCopyLink, false);
  assert.equal(iosSafariGuide.steps.length, 2);
  assert.match(iosSafariGuide.steps[0].title, /共享/);
  assert.match(iosSafariGuide.steps[1].title, /添加到主屏幕/);
  assert.doesNotMatch(JSON.stringify(iosSafariGuide), /分享/);
  assert.equal(iosSafariGuide.illustrationSrc, IOS_SHARE_ILLUSTRATION_ID);

  const androidNativeGuide = getInstallGuideContent(
    detectInstallEnvironment({
      userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/128.0 Mobile Safari/537.36',
      isStandalone: false,
    }),
    true,
  );
  assert.equal(androidNativeGuide.steps.length, 1);
  assert.match(androidNativeGuide.steps[0].title, /一键添加/);
  assert.equal(androidNativeGuide.illustrationSrc, null);

  const universalAndroidGuide = getInstallGuideContent(
    detectInstallEnvironment({
      userAgent: 'Mozilla/5.0 (Linux; Android 12; HarmonyOS) HuaweiBrowser/14.0',
      isStandalone: false,
    }),
    false,
  );
  assert.equal(universalAndroidGuide.badgeLabel, '安卓 · 浏览器');
  assert.match(universalAndroidGuide.tip ?? '', /创建桌面快捷方式/);
  assert.equal(universalAndroidGuide.illustrationSrc, null);
});

test('install banner dismissal respects 7-day cooldown window', () => {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };

  assert.equal(isInstallBannerDismissed(1_000, storage), false);

  persistInstallBannerDismiss(1_000, storage);
  assert.equal(mem.get(INSTALL_BANNER_DISMISS_KEY), '1000');
  assert.equal(isInstallBannerDismissed(1_000 + 60_000, storage), true);
  assert.equal(
    isInstallBannerDismissed(1_000 + INSTALL_BANNER_DISMISS_COOLDOWN_MS + 1, storage),
    false,
  );
});

test('isPwaInstallEligible enforces uninstalled state and PWA install criteria', () => {
  const desktopEnv = detectInstallEnvironment({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    isStandalone: false,
  });
  assert.equal(
    isPwaInstallEligible({
      env: desktopEnv,
      hasDeferredPrompt: true,
      isSecureContext: true,
      hasManifest: true,
    }),
    true,
  );
  assert.equal(
    isPwaInstallEligible({
      env: desktopEnv,
      hasDeferredPrompt: false,
      isSecureContext: true,
      hasManifest: true,
    }),
    false,
  );

  const iosWechatHttpEnv = detectInstallEnvironment({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 MicroMessenger/8.0.50',
    isStandalone: true, // WeChat WebView may falsely report standalone/minimal-ui
  });
  assert.equal(iosWechatHttpEnv.isStandalone, false);
  assert.equal(
    isPwaInstallEligible({
      env: iosWechatHttpEnv,
      hasDeferredPrompt: false,
      isSecureContext: false,
      hasManifest: false,
    }),
    true,
  );

  const iosSafariEnv = detectInstallEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1',
    isStandalone: false,
  });
  assert.equal(
    isPwaInstallEligible({
      env: iosSafariEnv,
      hasDeferredPrompt: false,
      isSecureContext: false,
      hasManifest: true,
    }),
    true,
  );

  const standaloneEnv = detectInstallEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1',
    isStandalone: true,
  });
  assert.equal(
    isPwaInstallEligible({
      env: standaloneEnv,
      hasDeferredPrompt: true,
      isSecureContext: true,
      hasManifest: true,
    }),
    false,
  );
});

test('shouldShowInstallBanner hides for everyone when globalEnabled is false and preserves 7-day cooldown when true', () => {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };

  const t0 = 10_000;

  // Global switch OFF: hidden even for eligible user who never dismissed
  assert.equal(
    shouldShowInstallBanner({
      globalEnabled: false,
      isEligible: true,
      nowMs: t0,
      storage,
    }),
    false,
  );

  // Global switch ON: shown for eligible user who never dismissed
  assert.equal(
    shouldShowInstallBanner({
      globalEnabled: true,
      isEligible: true,
      nowMs: t0,
      storage,
    }),
    true,
  );

  // User dismisses at t0
  persistInstallBannerDismiss(t0, storage);

  // Within 7 days: stays hidden even when global switch is ON (and after OFF -> ON toggle)
  const day3 = t0 + 3 * 24 * 60 * 60 * 1000;
  assert.equal(
    shouldShowInstallBanner({
      globalEnabled: false,
      isEligible: true,
      nowMs: day3,
      storage,
    }),
    false,
  );
  assert.equal(
    shouldShowInstallBanner({
      globalEnabled: true,
      isEligible: true,
      nowMs: day3,
      storage,
    }),
    false,
  );

  // Past 7 days: hidden when switch is OFF, shown once when switch is ON
  const after7Days = t0 + INSTALL_BANNER_DISMISS_COOLDOWN_MS + 1;
  assert.equal(
    shouldShowInstallBanner({
      globalEnabled: false,
      isEligible: true,
      nowMs: after7Days,
      storage,
    }),
    false,
  );
  assert.equal(
    shouldShowInstallBanner({
      globalEnabled: true,
      isEligible: true,
      nowMs: after7Days,
      storage,
    }),
    true,
  );

  // Once dismissed again at after7Days, another 7-day cooldown starts
  persistInstallBannerDismiss(after7Days, storage);
  assert.equal(
    shouldShowInstallBanner({
      globalEnabled: true,
      isEligible: true,
      nowMs: after7Days + 60_000,
      storage,
    }),
    false,
  );
});
