import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { highlightsApi } from '../lib/highlightsApi';
import {
  computeHighlightsUnreadCount,
  parseIsoMs,
  pickLaterIso,
  readLocalHighlightsSeenAt,
  resolveHighlightsSeenCursor,
  writeLocalHighlightsSeenAt,
} from '../lib/highlightsUnread';
import type { HighlightsActivityMeta } from '../shared/types';

interface UseHighlightsUnreadOptions {
  activity: HighlightsActivityMeta | null | undefined;
  currentUserId: string | null | undefined;
  isViewingHighlights: boolean;
}

export interface HighlightsUnreadController {
  unreadCount: number;
  markSeenNow: (extraPostCreatedAt?: string | null) => void;
}

export function useHighlightsUnread({
  activity,
  currentUserId,
  isViewingHighlights,
}: UseHighlightsUnreadOptions): HighlightsUnreadController {
  const [localSeenAt, setLocalSeenAt] = useState<string | null>(() =>
    readLocalHighlightsSeenAt(currentUserId),
  );
  const lastSyncedServerCursorRef = useRef<string | null>(null);
  const markedOnCurrentVisitRef = useRef(false);
  const activityRef = useRef(activity);
  activityRef.current = activity;

  // Reload local cursor when authenticated user changes
  useEffect(() => {
    setLocalSeenAt(readLocalHighlightsSeenAt(currentUserId));
    lastSyncedServerCursorRef.current = null;
  }, [currentUserId]);

  // Keep local storage in sync if server holds a newer read cursor (cross-device sync)
  useEffect(() => {
    const serverSeenAt = activity?.lastSeenAt;
    if (!serverSeenAt) return;
    setLocalSeenAt((prev) => {
      const merged = pickLaterIso(prev, serverSeenAt);
      if (merged && merged !== prev) {
        writeLocalHighlightsSeenAt(currentUserId, merged);
        return merged;
      }
      return prev;
    });
  }, [activity?.lastSeenAt, currentUserId]);

  const markSeenNow = useCallback(
    (extraPostCreatedAt?: string | null) => {
      const currentActivity = activityRef.current;
      const cursor = resolveHighlightsSeenCursor(currentActivity, extraPostCreatedAt);
      if (!cursor) return;

      const persisted = writeLocalHighlightsSeenAt(currentUserId, cursor);
      if (persisted) {
        setLocalSeenAt((prev) => pickLaterIso(prev, persisted));
      }

      if (!currentUserId) return;
      const serverSeenMs = parseIsoMs(currentActivity?.lastSeenAt);
      const lastSyncedMs = parseIsoMs(lastSyncedServerCursorRef.current);
      const cursorMs = parseIsoMs(cursor);
      const alreadySynced =
        (!Number.isNaN(serverSeenMs) && !Number.isNaN(cursorMs) && serverSeenMs >= cursorMs) ||
        (!Number.isNaN(lastSyncedMs) && !Number.isNaN(cursorMs) && lastSyncedMs >= cursorMs);
      if (alreadySynced) return;

      lastSyncedServerCursorRef.current = cursor;
      void highlightsApi
        .markSeen(cursor)
        .then((res) => {
          if (res?.lastSeenAt) {
            lastSyncedServerCursorRef.current = res.lastSeenAt;
            writeLocalHighlightsSeenAt(currentUserId, res.lastSeenAt);
            setLocalSeenAt((prev) => pickLaterIso(prev, res.lastSeenAt));
          }
        })
        .catch(() => {
          // Non-blocking: local cursor already updated, next view will retry sync
          if (lastSyncedServerCursorRef.current === cursor) {
            lastSyncedServerCursorRef.current = null;
          }
        });
    },
    [currentUserId],
  );

  // Mark seen immediately when transitioning into the Highlights tab (or once bootstrap arrives on direct landing)
  const hasActivity = Boolean(activity);
  useEffect(() => {
    if (!isViewingHighlights) {
      markedOnCurrentVisitRef.current = false;
      return;
    }
    if (!hasActivity || markedOnCurrentVisitRef.current) return;
    markedOnCurrentVisitRef.current = true;
    markSeenNow();
  }, [isViewingHighlights, hasActivity, markSeenNow]);

  const unreadCount = useMemo(
    () => computeHighlightsUnreadCount(activity, localSeenAt),
    [activity, localSeenAt],
  );

  return {
    unreadCount,
    markSeenNow,
  };
}
