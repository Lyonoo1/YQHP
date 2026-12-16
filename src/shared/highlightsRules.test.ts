import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHighlightMediaUrl,
  buildHighlightPostShareText,
  buildHighlightPostShareUrl,
  computeHighlightHotScore,
  formatHighlightBytes,
  formatHighlightDuration,
  formatUploadSpeed,
  isValidHighlightMediaFilename,
  parseHighlightPostSearch,
} from './highlightsRules';

test('validates highlight media filenames and builds safe URLs', () => {
  const validMp4 = '0123456789abcdef0123456789abcdef.mp4';
  const validGif = 'abcdef0123456789abcdef0123456789.gif';
  assert.equal(isValidHighlightMediaFilename(validMp4), true);
  assert.equal(isValidHighlightMediaFilename(validGif), true);
  assert.equal(isValidHighlightMediaFilename('../etc/passwd'), false);
  assert.equal(isValidHighlightMediaFilename('short.mp4'), false);
  assert.equal(isValidHighlightMediaFilename('0123456789abcdef0123456789abcdef.exe'), false);

  assert.equal(
    buildHighlightMediaUrl(validMp4, '/yqhp/'),
    `/yqhp/api/highlights/media/${validMp4}`,
  );
  assert.equal(
    buildHighlightMediaUrl(validGif, ''),
    `/api/highlights/media/${validGif}`,
  );
  assert.equal(buildHighlightMediaUrl('../bad.jpg', '/yqhp'), '');
});

test('parses and builds deep-link share URLs', () => {
  assert.equal(parseHighlightPostSearch('?post=hp_1234abcd'), 'hp_1234abcd');
  assert.equal(parseHighlightPostSearch('?foo=1&post=hp_abc-99&bar=2'), 'hp_abc-99');
  assert.equal(parseHighlightPostSearch('?post=bad/../../id'), null);
  assert.equal(parseHighlightPostSearch(''), null);

  assert.equal(
    buildHighlightPostShareUrl('hp_1234abcd', 'https://example.com/', '/yqhp/'),
    'https://example.com/yqhp/?post=hp_1234abcd',
  );
  assert.equal(
    buildHighlightPostShareUrl('hp_1234abcd', 'https://example.com', ''),
    'https://example.com/?post=hp_1234abcd',
  );

  const shareText = buildHighlightPostShareText(
    {
      authorNickname: '扣篮王',
      title: '压哨超远三分',
      content: '今晚全场最炸裂的一球',
      likeCount: 8,
      commentCount: 3,
      media: [{ kind: 'video' }, { kind: 'image' }],
    },
    'https://petpalapp.cn/yqhp/?post=hp_1234abcd',
  );
  assert.ok(shareText.includes('🏀 园区虎扑 · 集锦锐评'));
  assert.ok(shareText.includes('「压哨超远三分」'));
  assert.ok(shareText.includes('（含1个视频、1张图）'));
  assert.ok(shareText.includes('来自 扣篮王 · 8 亮了 · 3 锐评'));
  assert.ok(shareText.endsWith('👉 点击直达：https://petpalapp.cn/yqhp/?post=hp_1234abcd'));
});

test('computes time-decayed hot score accurately', () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  const recentHigh = computeHighlightHotScore({
    likeCount: 10,
    commentCount: 5,
    shareCount: 2,
    createdAtMs: now - 30 * 60_000,
    nowMs: now,
  });
  const recentLow = computeHighlightHotScore({
    likeCount: 1,
    commentCount: 0,
    shareCount: 0,
    createdAtMs: now - 30 * 60_000,
    nowMs: now,
  });
  const oldSameEngagement = computeHighlightHotScore({
    likeCount: 10,
    commentCount: 5,
    shareCount: 2,
    createdAtMs: now - 48 * 3_600_000,
    nowMs: now,
  });

  assert.ok(recentHigh > recentLow);
  assert.ok(recentHigh > oldSameEngagement);
});

test('formats duration, bytes, and upload speed', () => {
  assert.equal(formatHighlightDuration(0), '0:00');
  assert.equal(formatHighlightDuration(65.4), '1:05');
  assert.equal(formatHighlightBytes(512), '512 B');
  assert.equal(formatHighlightBytes(2048), '2 KB');
  assert.equal(formatHighlightBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatUploadSpeed(2.5 * 1024 * 1024), '2.5 MB/s');
  assert.equal(formatUploadSpeed(450 * 1024), '450 KB/s');
});
