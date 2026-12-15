import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getMsUntilSummaryDigestBannerCutoff,
  isSummaryDigestBannerVisibleNow,
} from './summaryDigestBanner';

test('visible before 14:00 Asia/Shanghai and hidden at/after 14:00', () => {
  // 06:00:00 CST = 22:00:00 UTC previous day
  assert.equal(isSummaryDigestBannerVisibleNow(new Date('2026-12-15T06:00:00+08:00')), true);
  assert.equal(isSummaryDigestBannerVisibleNow(new Date('2026-12-15T13:59:59.900+08:00')), true);
  assert.equal(isSummaryDigestBannerVisibleNow(new Date('2026-12-15T14:00:00+08:00')), false);
  assert.equal(isSummaryDigestBannerVisibleNow(new Date('2026-12-15T14:00:01+08:00')), false);
  assert.equal(isSummaryDigestBannerVisibleNow(new Date('2026-12-15T23:59:59+08:00')), false);
  // Midnight 00:00:00 CST -> hour 0 < 14
  assert.equal(isSummaryDigestBannerVisibleNow(new Date('2026-12-16T00:00:00+08:00')), true);
});

test('handles UTC timestamps across timezone boundary accurately', () => {
  // 05:59:59 UTC == 13:59:59 CST
  assert.equal(isSummaryDigestBannerVisibleNow(new Date('2026-12-15T05:59:59.000Z')), true);
  // 06:00:00 UTC == 14:00:00 CST
  assert.equal(isSummaryDigestBannerVisibleNow(new Date('2026-12-15T06:00:00.000Z')), false);
});

test('computes remaining ms until 14:00 CST and returns null after cutoff', () => {
  assert.equal(
    getMsUntilSummaryDigestBannerCutoff(new Date('2026-12-15T13:59:00.000+08:00')),
    60_000,
  );
  assert.equal(
    getMsUntilSummaryDigestBannerCutoff(new Date('2026-12-15T13:59:59.250+08:00')),
    750,
  );
  assert.equal(
    getMsUntilSummaryDigestBannerCutoff(new Date('2026-12-15T14:00:00.000+08:00')),
    null,
  );
  assert.equal(
    getMsUntilSummaryDigestBannerCutoff(new Date('2026-12-15T18:30:00.000+08:00')),
    null,
  );
});
