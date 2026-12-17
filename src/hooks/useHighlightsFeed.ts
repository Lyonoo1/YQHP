import { useCallback, useEffect, useRef, useState } from 'react';
import type { HighlightPostRecord, HighlightSortMode } from '../shared/types';
import { highlightsApi } from '../lib/highlightsApi';

const PAGE_SIZE = 16;

export interface UseHighlightsFeedOptions {
  externalRefreshSeq?: number;
  onFeedSynced?: (latestCreatedAt: string | null) => void;
}

function getLatestPostCreatedAt(posts: HighlightPostRecord[]): string | null {
  let best: string | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const post of posts) {
    const ms = Date.parse(post.createdAt);
    if (Number.isFinite(ms) && ms > bestMs) {
      bestMs = ms;
      best = post.createdAt;
    }
  }
  return best;
}

export function useHighlightsFeed(
  active: boolean,
  currentUserId?: string | null,
  options?: UseHighlightsFeedOptions,
) {
  const [sort, setSort] = useState<HighlightSortMode>('latest');
  const [posts, setPosts] = useState<HighlightPostRecord[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);
  const nextOffsetRef = useRef(0);
  const initializedRef = useRef(false);
  const lastExternalRefreshSeqRef = useRef(options?.externalRefreshSeq ?? 0);
  const onFeedSyncedRef = useRef(options?.onFeedSynced);
  onFeedSyncedRef.current = options?.onFeedSynced;

  const fetchFirstPage = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++requestSeqRef.current;
      if (opts?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await highlightsApi.listPosts({
          sort,
          limit: PAGE_SIZE,
          offset: 0,
        });
        if (seq !== requestSeqRef.current) return;
        setPosts(res.posts);
        setHasMore(res.hasMore);
        setTotal(res.total);
        nextOffsetRef.current = res.nextOffset;
        initializedRef.current = true;
        onFeedSyncedRef.current?.(getLatestPostCreatedAt(res.posts));
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : '加载集锦失败，请稍后重试');
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [sort],
  );

  useEffect(() => {
    if (!active) return;
    void fetchFirstPage({ silent: initializedRef.current && posts.length > 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, sort, currentUserId]);

  useEffect(() => {
    const seq = options?.externalRefreshSeq ?? 0;
    if (!active || seq <= 0 || seq === lastExternalRefreshSeqRef.current) return;
    lastExternalRefreshSeqRef.current = seq;
    void fetchFirstPage({ silent: initializedRef.current && posts.length > 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, options?.externalRefreshSeq]);

  const refresh = useCallback(async () => {
    await fetchFirstPage({ silent: posts.length > 0 });
  }, [fetchFirstPage, posts.length]);

  const loadMore = useCallback(async () => {
    if (loading || loadingMore || !hasMore) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    try {
      const res = await highlightsApi.listPosts({
        sort,
        limit: PAGE_SIZE,
        offset: nextOffsetRef.current,
      });
      if (seq !== requestSeqRef.current) return;
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const appended = res.posts.filter((p) => !seen.has(p.id));
        return [...prev, ...appended];
      });
      setHasMore(res.hasMore);
      setTotal(res.total);
      nextOffsetRef.current = res.nextOffset;
    } catch {
      // keep existing posts
    } finally {
      if (seq === requestSeqRef.current) {
        setLoadingMore(false);
      }
    }
  }, [hasMore, loading, loadingMore, sort]);

  const prependPost = useCallback((post: HighlightPostRecord) => {
    setPosts((prev) => {
      const filtered = prev.filter((p) => p.id !== post.id);
      const pinned = filtered.filter((p) => p.pinned);
      const unpinned = filtered.filter((p) => !p.pinned);
      return [...pinned, post, ...unpinned];
    });
    setTotal((t) => t + 1);
    nextOffsetRef.current += 1;
    onFeedSyncedRef.current?.(post.createdAt);
  }, []);

  const patchPost = useCallback(
    (postId: string, updater: (prev: HighlightPostRecord) => HighlightPostRecord) => {
      setPosts((prev) => prev.map((p) => (p.id === postId ? updater(p) : p)));
    },
    [],
  );

  const removePost = useCallback((postId: string) => {
    setPosts((prev) => prev.filter((p) => p.id !== postId));
    setTotal((t) => Math.max(0, t - 1));
    nextOffsetRef.current = Math.max(0, nextOffsetRef.current - 1);
  }, []);

  return {
    sort,
    setSort,
    posts,
    hasMore,
    total,
    loading,
    loadingMore,
    refreshing,
    error,
    refresh,
    loadMore,
    prependPost,
    patchPost,
    removePost,
  };
}
