import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dataUrlToBlob,
  detectPosterEnvironment,
  getLongPressGuidanceMessage,
  getPosterSaveUiCopy,
  preparePosterAsset,
  resolvePosterSaveStrategy,
  sanitizePosterFileName,
  sharePosterImage,
} from './posterSave';

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test('sanitizePosterFileName cleans illegal path chars and enforces .png suffix', () => {
  assert.equal(sanitizePosterFileName('园区评分-阿伟/2026:12*04'), '园区评分-阿伟-2026-12-04.png');
  assert.equal(sanitizePosterFileName('  ...demo.PNG  '), 'demo.PNG');
  assert.equal(sanitizePosterFileName('   '), 'poster.png');
});

test('detectPosterEnvironment identifies iOS, iPadOS desktop mode, Android, WeChat, Desktop, and secure context', () => {
  const iphone = detectPosterEnvironment({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    maxTouchPoints: 5,
    isSecureContext: true,
  });
  assert.equal(iphone.isIOS, true);
  assert.equal(iphone.isAndroid, false);
  assert.equal(iphone.isWeChat, false);
  assert.equal(iphone.isInAppWebView, false);
  assert.equal(iphone.isSecureContext, true);

  const ipadDesktop = detectPosterEnvironment({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    platform: 'MacIntel',
    maxTouchPoints: 5,
    isSecureContext: false,
  });
  assert.equal(ipadDesktop.isIOS, true);
  assert.equal(ipadDesktop.isMobile, true);
  assert.equal(ipadDesktop.isSecureContext, false);

  const macSafari = detectPosterEnvironment({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    platform: 'MacIntel',
    maxTouchPoints: 0,
  });
  assert.equal(macSafari.isIOS, false);
  assert.equal(macSafari.isMobile, false);

  const wechatAndroid = detectPosterEnvironment({
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.50',
    platform: 'Linux armv8l',
    maxTouchPoints: 5,
  });
  assert.equal(wechatAndroid.isAndroid, true);
  assert.equal(wechatAndroid.isWeChat, true);
  assert.equal(wechatAndroid.isInAppWebView, true);

  const androidChrome = detectPosterEnvironment({
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    maxTouchPoints: 5,
  });
  assert.equal(androidChrome.isAndroid, true);
  assert.equal(androidChrome.isWeChat, false);
  assert.equal(androidChrome.isInAppWebView, false);
});

test('resolvePosterSaveStrategy picks native-share, wechat-preview, download, or long-press per device', () => {
  const iosSafariHttps = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1',
    platform: 'iPhone',
    maxTouchPoints: 5,
    isSecureContext: true,
  });
  assert.equal(
    resolvePosterSaveStrategy({ env: iosSafariHttps, canShareFile: true }),
    'native-share',
  );
  assert.equal(
    resolvePosterSaveStrategy({ env: iosSafariHttps, canShareFile: false }),
    'long-press',
  );

  // iOS WeChat uses native WeChat imagePreview bridge (works over HTTP and HTTPS)
  const iosWeChat = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) MicroMessenger/8.0.50',
    platform: 'iPhone',
    maxTouchPoints: 5,
    isSecureContext: false,
  });
  assert.equal(
    resolvePosterSaveStrategy({ env: iosWeChat, canShareFile: false }),
    'wechat-preview',
  );

  // Android WeChat also uses native WeChat imagePreview bridge
  const androidWeChat = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (Linux; Android 14) MicroMessenger/8.0.50',
    platform: 'Linux armv8l',
    maxTouchPoints: 5,
  });
  assert.equal(
    resolvePosterSaveStrategy({ env: androidWeChat, canShareFile: false }),
    'wechat-preview',
  );

  // Android Chrome primary download strategy (UI still exposes dedicated Share button when canShareFile is true)
  const androidChrome = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/128.0.0.0 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    maxTouchPoints: 5,
  });
  assert.equal(
    resolvePosterSaveStrategy({ env: androidChrome, canShareFile: true }),
    'download',
  );

  // Desktop macOS Safari downloads directly
  const macSafari = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15',
    platform: 'MacIntel',
    maxTouchPoints: 0,
  });
  assert.equal(resolvePosterSaveStrategy({ env: macSafari, canShareFile: true }), 'download');
});

test('dataUrlToBlob and preparePosterAsset synchronously decode base64 PNG data URL', async () => {
  const blob = dataUrlToBlob(SAMPLE_PNG_DATA_URL);
  assert.equal(blob.type, 'image/png');
  assert.ok(blob.size > 0);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual(Array.from(bytes.slice(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  const asset = preparePosterAsset(SAMPLE_PNG_DATA_URL, '园区评分-库里/2026-12-04');
  assert.equal(asset.fileName, '园区评分-库里-2026-12-04.png');
  assert.equal(asset.blob.size, blob.size);
  if (typeof File !== 'undefined') {
    assert.ok(asset.file instanceof File);
    assert.equal(asset.file.name, '园区评分-库里-2026-12-04.png');
    assert.equal(asset.file.type, 'image/png');
  }
});

test('getPosterSaveUiCopy returns forwarding-first copy on iOS/WeChat/Android HTTPS and explains HTTP limitation', () => {
  const iosHttps = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1',
    isSecureContext: true,
  });
  const iosHttpsCopy = getPosterSaveUiCopy({ env: iosHttps, canShareFile: true });
  assert.equal(iosHttpsCopy.primaryAction, 'share');
  assert.equal(iosHttpsCopy.primaryLabel, '转发 / 保存海报');
  assert.equal(iosHttpsCopy.secondaryAction, null);
  assert.ok(iosHttpsCopy.hint?.includes('转发'));

  const iosHttp = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1',
    isSecureContext: false,
  });
  const iosFallbackCopy = getPosterSaveUiCopy({ env: iosHttp, canShareFile: false });
  assert.equal(iosFallbackCopy.primaryAction, 'share');
  assert.ok(iosFallbackCopy.hint?.includes('共享'));
  assert.ok(getLongPressGuidanceMessage(iosHttp).includes('共享'));

  const wechatEnv = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) MicroMessenger/8.0.50',
    isSecureContext: false,
  });
  const wechatCopy = getPosterSaveUiCopy({ env: wechatEnv, canShareFile: false });
  assert.equal(wechatCopy.primaryAction, 'share');
  assert.equal(wechatCopy.primaryLabel, '转发 / 保存海报');
  assert.ok(wechatCopy.hint?.includes('微信大图'));

  const androidHttps = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/128.0.0.0 Mobile Safari/537.36',
    isSecureContext: true,
  });
  const androidCopy = getPosterSaveUiCopy({ env: androidHttps, canShareFile: true });
  assert.equal(androidCopy.primaryAction, 'share');
  assert.equal(androidCopy.primaryLabel, '转发海报');
  assert.equal(androidCopy.secondaryAction, 'download');
  assert.equal(androidCopy.secondaryLabel, '保存相册');

  const desktopEnv = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/128.0.0.0 Safari/537.36',
    platform: 'MacIntel',
    maxTouchPoints: 0,
  });
  const desktopNoShare = getPosterSaveUiCopy({ env: desktopEnv, canShareFile: false });
  assert.equal(desktopNoShare.primaryAction, 'download');
  assert.equal(desktopNoShare.primaryLabel, '保存图片');
  assert.equal(desktopNoShare.secondaryAction, null);
  assert.equal(desktopNoShare.hint, null);

  const desktopWithShare = getPosterSaveUiCopy({ env: desktopEnv, canShareFile: true });
  assert.equal(desktopWithShare.primaryAction, 'download');
  assert.equal(desktopWithShare.secondaryAction, 'share');
  assert.equal(desktopWithShare.secondaryLabel, '转发');
});

test('sharePosterImage invokes WeixinJSBridge imagePreview in WeChat and caches uploaded URL', async () => {
  const asset = preparePosterAsset(SAMPLE_PNG_DATA_URL, '园区评分-库里-2026-12-04');
  const wechatEnv = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) MicroMessenger/8.0.50',
    isSecureContext: false,
  });

  const invoked: Array<{ api: string; params: Record<string, unknown> }> = [];
  let uploadCalls = 0;
  const prevWindow = (globalThis as { window?: unknown }).window;

  (globalThis as { window?: unknown }).window = {
    WeixinJSBridge: {
      invoke(api: string, params: Record<string, unknown>) {
        invoked.push({ api, params });
      },
    },
  };

  try {
    const uploadPoster = async () => {
      uploadCalls += 1;
      return 'https://petpalapp.cn/yqhp/api/posters/temp/abcdef0123456789abcdef0123456789.png';
    };

    const first = await sharePosterImage(asset, wechatEnv, { uploadPoster });
    assert.equal(first.method, 'wechat-preview');
    assert.equal(first.shouldHighlightPoster, false);
    assert.equal(uploadCalls, 1);
    assert.equal(invoked.length, 1);
    assert.equal(invoked[0].api, 'imagePreview');
    assert.deepEqual(invoked[0].params, {
      current: 'https://petpalapp.cn/yqhp/api/posters/temp/abcdef0123456789abcdef0123456789.png',
      urls: ['https://petpalapp.cn/yqhp/api/posters/temp/abcdef0123456789abcdef0123456789.png'],
    });

    // Second click reuses cached temp URL without re-uploading
    const second = await sharePosterImage(asset, wechatEnv, { uploadPoster });
    assert.equal(second.method, 'wechat-preview');
    assert.equal(uploadCalls, 1);
    assert.equal(invoked.length, 2);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});
