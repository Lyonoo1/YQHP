import test from 'node:test';
import assert from 'node:assert/strict';
import { getDefaultLeaderboardSort } from './leaderboardDefaultTab';

test('selects heat on Mon-Wed and vote on Thu-Sun (Asia/Shanghai)', () => {
  // 2026-12-14 is Monday
  assert.equal(getDefaultLeaderboardSort(new Date('2026-12-14T10:00:00+08:00')), 'heat'); // Mon
  assert.equal(getDefaultLeaderboardSort(new Date('2026-12-15T10:00:00+08:00')), 'heat'); // Tue
  assert.equal(getDefaultLeaderboardSort(new Date('2026-12-16T23:59:59+08:00')), 'heat'); // Wed
  assert.equal(getDefaultLeaderboardSort(new Date('2026-12-17T00:00:00+08:00')), 'vote'); // Thu
  assert.equal(getDefaultLeaderboardSort(new Date('2026-12-18T12:00:00+08:00')), 'vote'); // Fri
  assert.equal(getDefaultLeaderboardSort(new Date('2026-12-19T12:00:00+08:00')), 'vote'); // Sat
  assert.equal(getDefaultLeaderboardSort(new Date('2026-12-20T23:59:59+08:00')), 'vote'); // Sun
  assert.equal(getDefaultLeaderboardSort(new Date('2026-12-21T00:00:00+08:00')), 'heat'); // Next Mon
});

test('respects Asia/Shanghai midnight boundary when given UTC timestamps', () => {
  // Wed 15:59:59 UTC == Wed 23:59:59 CST -> heat
  assert.equal(getDefaultLeaderboardSort(new Date('2026-12-16T15:59:59.000Z')), 'heat');
  // Wed 16:00:00 UTC == Thu 00:00:00 CST -> vote
  assert.equal(getDefaultLeaderboardSort(new Date('2026-12-16T16:00:00.000Z')), 'vote');
  // Sun 15:59:59 UTC == Sun 23:59:59 CST -> vote
  assert.equal(getDefaultLeaderboardSort(new Date('2026-12-20T15:59:59.000Z')), 'vote');
  // Sun 16:00:00 UTC == Mon 00:00:00 CST -> heat
  assert.equal(getDefaultLeaderboardSort(new Date('2026-12-20T16:00:00.000Z')), 'heat');
});
