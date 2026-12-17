import test from 'node:test';
import assert from 'node:assert/strict';
import type { HighlightsActivityMeta } from '../shared/types';
import {
  computeHighlightsUnreadCount,
  formatHighlightsBadgeCount,
  resolveHighlightsSeenCursor,
} from './highlightsUnread';

function makeActivity(overrides: Partial<HighlightsActivityMeta> = {}): HighlightsActivityMeta {
  return {
    recentPosts: [],
    latestPostAt: null,
    lastSeenAt: null,
    serverNow: '2026-12-17T12:00:00.000Z',
    ...overrides,
  };
}

test('first visit with no cursor counts only non-mine posts within last 24h', () => {
  const activity = makeActivity({
    serverNow: '2026-12-17T12:00:00.000Z',
    latestPostAt: '2026-12-17T11:30:00.000Z',
    recentPosts: [
      { id: 'p1', createdAt: '2026-12-17T11:30:00.000Z' },
      { id: 'p2', createdAt: '2026-12-17T10:00:00.000Z', isMine: true },
      { id: 'p3', createdAt: '2026-12-16T12:00:01.000Z' },
      { id: 'p4', createdAt: '2026-12-16T11:59:59.000Z' }, // older than 24h
    ],
  });

  assert.equal(computeHighlightsUnreadCount(activity, null), 2);
});

test('uses the later of localLastSeenAt and server lastSeenAt as baseline', () => {
  const activity = makeActivity({
    lastSeenAt: '2026-12-17T08:00:00.000Z',
    latestPostAt: '2026-12-17T11:00:00.000Z',
    recentPosts: [
      { id: 'p1', createdAt: '2026-12-17T11:00:00.000Z' },
      { id: 'p2', createdAt: '2026-12-17T09:30:00.000Z' },
      { id: 'p3', createdAt: '2026-12-17T07:00:00.000Z' },
    ],
  });

  // Server cursor is 08:00 -> p1 and p2 are unread
  assert.equal(computeHighlightsUnreadCount(activity, null), 2);
  // Newer local cursor 10:00 -> only p1 is unread
  assert.equal(computeHighlightsUnreadCount(activity, '2026-12-17T10:00:00.000Z'), 1);
  // Older local cursor 06:00 -> server cursor 08:00 wins -> 2 unread
  assert.equal(computeHighlightsUnreadCount(activity, '2026-12-17T06:00:00.000Z'), 2);
  // Seen at latest post -> 0 unread
  assert.equal(computeHighlightsUnreadCount(activity, '2026-12-17T11:00:00.000Z'), 0);
});

test('excludes own posts even when created after lastSeenAt', () => {
  const activity = makeActivity({
    lastSeenAt: '2026-12-17T08:00:00.000Z',
    latestPostAt: '2026-12-17T11:00:00.000Z',
    recentPosts: [
      { id: 'p1', createdAt: '2026-12-17T11:00:00.000Z', isMine: true },
      { id: 'p2', createdAt: '2026-12-17T10:00:00.000Z', isMine: true },
    ],
  });
  assert.equal(computeHighlightsUnreadCount(activity, '2026-12-17T08:00:00.000Z'), 0);
});

test('resolveHighlightsSeenCursor picks latest server-authoritative timestamp', () => {
  const activity = makeActivity({
    latestPostAt: '2026-12-17T11:55:00.000Z',
    serverNow: '2026-12-17T12:00:00.000Z',
  });
  assert.equal(resolveHighlightsSeenCursor(activity), '2026-12-17T12:00:00.000Z');
  assert.equal(
    resolveHighlightsSeenCursor(activity, '2026-12-17T12:05:00.000Z'),
    '2026-12-17T12:05:00.000Z',
  );
  assert.equal(resolveHighlightsSeenCursor(null, null), null);
});

test('formatHighlightsBadgeCount formats counts and caps at 99+', () => {
  assert.equal(formatHighlightsBadgeCount(0), '');
  assert.equal(formatHighlightsBadgeCount(1), '1');
  assert.equal(formatHighlightsBadgeCount(99), '99');
  assert.equal(formatHighlightsBadgeCount(100), '99+');
});
