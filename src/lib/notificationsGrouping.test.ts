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

test('filterNotifications keeps sessionReadIds visible under onlyUnread mode and routes 4 tabs accurately', () => {
  const items = [
    makeNotification({ id: 'n1', kind: 'rating', read: false }),
    makeNotification({ id: 'n2', kind: 'comment', read: true }),
    makeNotification({ id: 'n3', kind: 'reply', read: true }),
    makeNotification({ id: 'n4', kind: 'like', read: false, likeCount: 2 }),
    makeNotification({ id: 'n5', kind: 'room_invite', read: false, roomId: 'r1' }),
    makeNotification({ id: 'n6', kind: 'dining_application', read: true, roomId: 'r2' }),
    makeNotification({ id: 'n7', kind: 'post_match_rate', read: false, roomId: 'r3' }),
  ];
  const sessionReadIds = new Set(['n2']);

  assert.deepEqual(
    filterNotifications(items, 'all', true, sessionReadIds).map((x) => x.id),
    ['n1', 'n2', 'n4', 'n5', 'n7'],
  );
  assert.deepEqual(
    filterNotifications(items, 'interaction', false, new Set()).map((x) => x.id),
    ['n2', 'n3', 'n4'],
  );
  assert.deepEqual(
    filterNotifications(items, 'rating', false, new Set()).map((x) => x.id),
    ['n1'],
  );
  assert.deepEqual(
    filterNotifications(items, 'room', false, new Set()).map((x) => x.id),
    ['n5', 'n6', 'n7'],
  );
});

test('countUnreadByFilter tallies unread counts across all 4 categories', () => {
  const items = [
    makeNotification({ id: '1', kind: 'rating', read: false }),
    makeNotification({ id: '2', kind: 'comment', read: false }),
    makeNotification({ id: '3', kind: 'reply', read: true }),
    makeNotification({ id: '4', kind: 'like', read: false, likeCount: 3 }),
    makeNotification({ id: '5', kind: 'room_invite', read: false, roomId: 'r1' }),
    makeNotification({ id: '6', kind: 'post_match_rate', read: false, roomId: 'r2' }),
    makeNotification({ id: '7', kind: 'weekly_settlement', read: false }),
  ];

  assert.deepEqual(countUnreadByFilter(items, 6), {
    allUnread: 6,
    interactionUnread: 2,
    ratingUnread: 1,
    roomUnread: 2,
  });
});
