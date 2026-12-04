import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dataUrlToBlob,
  detectPosterEnvironment,
  getPosterSaveUiCopy,
  preparePosterAsset,
  resolvePosterSaveStrategy,
  sanitizePosterFileName,
} from './posterSave';

test('sanitizePosterFileName cleans illegal path chars and enforces .png suffix', () => {
  assert.equal(sanitizePosterFileName('园区评分-阿伟/2026:12*04'), '园区评分-阿伟-2026-12-04.png');
  assert.equal(sanitizePosterFileName('  ...demo.PNG  '), 'demo.PNG');
  assert.equal(sanitizePosterFileName('   '), 'poster.png');
});

test('detectPosterEnvironment identifies iOS, iPadOS desktop mode, Android, WeChat, and Desktop', () => {
  const iphone = detectPosterEnvironment({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    maxTouchPoints: 5,
  });
  assert.equal(iphone.isIOS, true);
  assert.equal(iphone.isAndroid, false);
  assert.equal(iphone.isWeChat, false);
  assert.equal(iphone.isInAppWebView, false);

  const ipadDesktop = detectPosterEnvironment({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    platform: 'MacIntel',
    maxTouchPoints: 5,
  });
  assert.equal(ipadDesktop.isIOS, true);
  assert.equal(ipadDesktop.isMobile, true);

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

test('resolvePosterSaveStrategy picks optimal strategy per device', () => {
  const iosEnv = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1',
    platform: 'iPhone',
    maxTouchPoints: 5,
  });
  assert.equal(resolvePosterSaveStrategy({ env: iosEnv, canShareFile: true }), 'ios-share');
  assert.equal(resolvePosterSaveStrategy({ env: iosEnv, canShareFile: false }), 'long-press');

  // Android Chrome should download directly (lands in Gallery via MediaStore),
  // NOT open Android Share Sheet even if canShareFile is true.
  const androidChrome = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/128.0.0.0 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    maxTouchPoints: 5,
  });
  assert.equal(
    resolvePosterSaveStrategy({ env: androidChrome, canShareFile: true }),
    'download',
  );

  // Desktop macOS Safari should download directly, NOT open macOS Share Sheet.
  const macSafari = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15',
    platform: 'MacIntel',
    maxTouchPoints: 0,
  });
  assert.equal(resolvePosterSaveStrategy({ env: macSafari, canShareFile: true }), 'download');

  // WeChat Android cannot rely on <a download>; must guide long-press.
  const wechatAndroid = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (Linux; Android 14) MicroMessenger/8.0.50',
    platform: 'Linux armv8l',
    maxTouchPoints: 5,
  });
  assert.equal(
    resolvePosterSaveStrategy({ env: wechatAndroid, canShareFile: false }),
    'long-press',
  );
});

test('dataUrlToBlob and preparePosterAsset synchronously decode base64 PNG data URL', async () => {
  // 1x1 transparent PNG
  const pngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  const blob = dataUrlToBlob(pngDataUrl);
  assert.equal(blob.type, 'image/png');
  assert.ok(blob.size > 0);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // PNG magic header: 89 50 4E 47
  assert.deepEqual(Array.from(bytes.slice(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  const asset = preparePosterAsset(pngDataUrl, '园区评分-库里/2026-12-04');
  assert.equal(asset.fileName, '园区评分-库里-2026-12-04.png');
  assert.equal(asset.blob.size, blob.size);
  if (typeof File !== 'undefined') {
    assert.ok(asset.file instanceof File);
    assert.equal(asset.file.name, '园区评分-库里-2026-12-04.png');
    assert.equal(asset.file.type, 'image/png');
  }
});

test('getPosterSaveUiCopy returns platform-specific labels and hints', () => {
  const iosEnv = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1',
  });
  assert.equal(getPosterSaveUiCopy({ env: iosEnv, canShareFile: true }).buttonLabel, '保存到照片');
  assert.ok(getPosterSaveUiCopy({ env: iosEnv, canShareFile: true }).hint?.includes('存储图像'));

  const wechatEnv = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) MicroMessenger/8.0.50',
  });
  assert.ok(
    getPosterSaveUiCopy({ env: wechatEnv, canShareFile: false }).hint?.includes('长按上方海报'),
  );

  const desktopEnv = detectPosterEnvironment({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/128.0.0.0 Safari/537.36',
    platform: 'MacIntel',
    maxTouchPoints: 0,
  });
  assert.equal(getPosterSaveUiCopy({ env: desktopEnv, canShareFile: false }).buttonLabel, '保存图片');
  assert.equal(getPosterSaveUiCopy({ env: desktopEnv, canShareFile: false }).hint, null);
});
