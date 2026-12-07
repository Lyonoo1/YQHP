import test from 'node:test';
import assert from 'node:assert/strict';
import type { UserNotification } from '../shared/types';
import {
  classifyNotificationBucket,
  countUnreadByFilter,
  filterNotifications,
  formatNotificationTime,
  groupNotificationsByTime,
} from './notificationsGrouping';

function makeNotification(overrides: Partial<UserNotification> & { id: string }): UserNotification {
  return {
    recipientId: 'u-me',
    kind: 'comment',
    actorId: 'u-other',
    actorNickname: '球友A',
    playerId: 'u-me',
    playerNickname: '我',
    read: false,
    createdAt: '2026-12-06T12:00:00.000Z',
    ...overrides,
  };
}

test('classifyNotificationBucket splits today, yesterday, and earlier by local calendar day', () => {
  const now = new Date(2026, 11, 6, 15, 30, 0);
  const todayMorning = new Date(2026, 11, 6, 0, 5, 0).toISOString();
  const yesterdayLate = new Date(2026, 11, 5, 23, 55, 0).toISOString();
  const yesterdayStart = new Date(2026, 11, 5, 0, 0, 0).toISOString();
  const twoDaysAgo = new Date(2026, 11, 4, 23, 59, 0).toISOString();

  assert.equal(classifyNotificationBucket(todayMorning, now), 'today');
  assert.equal(classifyNotificationBucket(yesterdayLate, now), 'yesterday');
  assert.equal(classifyNotificationBucket(yesterdayStart, now), 'yesterday');
  assert.equal(classifyNotificationBucket(twoDaysAgo, now), 'earlier');
  assert.equal(classifyNotificationBucket('invalid-date', now), 'earlier');
});

test('formatNotificationTime renders concise iOS-style timestamps per time bucket', () => {
  const now = new Date(2026, 11, 6, 15, 30, 0);

  assert.equal(formatNotificationTime(new Date(2026, 11, 6, 15, 29, 30).toISOString(), now), '刚刚');
  assert.equal(
    formatNotificationTime(new Date(2026, 11, 6, 15, 12, 0).toISOString(), now),
    '18分钟前',
  );
  assert.equal(
    formatNotificationTime(new Date(2026, 11, 6, 9, 5, 0).toISOString(), now),
    '09:05',
  );
  assert.equal(
    formatNotificationTime(new Date(2026, 11, 5, 21, 8, 0).toISOString(), now),
    '21:08',
  );
  assert.equal(
    formatNotificationTime(new Date(2026, 10, 28, 18, 0, 0).toISOString(), now),
    '11月28日',
  );
  assert.equal(
    formatNotificationTime(new Date(2025, 11, 31, 20, 0, 0).toISOString(), now),
    '2025/12/31',
  );
});

test('groupNotificationsByTime omits empty buckets and preserves order inside each group', () => {
  const now = new Date(2026, 11, 6, 15, 30, 0);
  const items = [
    makeNotification({ id: 'n1', createdAt: new Date(2026, 11, 6, 15, 20, 0).toISOString() }),
    makeNotification({ id: 'n2', createdAt: new Date(2026, 11, 6, 10, 0, 0).toISOString() }),
    makeNotification({ id: 'n3', createdAt: new Date(2026, 11, 2, 10, 0, 0).toISOString() }),
  ];

  const groups = groupNotificationsByTime(items, now);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].bucket, 'today');
  assert.equal(groups[0].label, '今天');
  assert.deepEqual(
    groups[0].items.map((x) => x.id),
    ['n1', 'n2'],
  );
  assert.equal(groups[1].bucket, 'earlier');
  assert.equal(groups[1].label, '更早');
  assert.deepEqual(
    groups[1].items.map((x) => x.id),
    ['n3'],
  );
});

test('filterNotifications keeps sessionReadIds visible under onlyUnread mode', () => {
  const items = [
    makeNotification({ id: 'n1', kind: 'rating', read: false }),
    makeNotification({ id: 'n2', kind: 'comment', read: true }),
    makeNotification({ id: 'n3', kind: 'reply', read: true }),
  ];
  const sessionReadIds = new Set(['n2']);

  assert.deepEqual(
    filterNotifications(items, 'all', true, sessionReadIds).map((x) => x.id),
    ['n1', 'n2'],
  );
  assert.deepEqual(
    filterNotifications(items, 'interaction', false, new Set()).map((x) => x.id),
    ['n2', 'n3'],
  );
  assert.deepEqual(
    filterNotifications(items, 'rating', false, new Set()).map((x) => x.id),
    ['n1'],
  );
});

test('countUnreadByFilter tallies unread counts per category', () => {
  const items = [
    makeNotification({ id: '1', kind: 'rating', read: false }),
    makeNotification({ id: '2', kind: 'comment', read: false }),
    makeNotification({ id: '3', kind: 'reply', read: true }),
    makeNotification({ id: '4', kind: 'weekly_settlement', read: false }),
  ];

  assert.deepEqual(countUnreadByFilter(items, 3), {
    allUnread: 3,
    interactionUnread: 1,
    ratingUnread: 1,
  });
});
