import { useCallback, useEffect, useRef, useState } from 'react';
import type { HighlightPostRecord, HighlightSortMode } from '../shared/types';
import { highlightsApi } from '../lib/highlightsApi';

const PAGE_SIZE = 16;

interface CachedHighlightsEntry {
  posts: HighlightPostRecord[];
  hasMore: boolean;
  total: number;
  nextOffset: number;
  fetchedAt: number;
}

const highlightsFeedCache = new Map<string, CachedHighlightsEntry>();
const inFlightPrefetch = new Map<string, Promise<CachedHighlightsEntry | null>>();

function getCacheKey(currentUserId: string | null | undefined, sort: HighlightSortMode): string {
  return `${currentUserId || 'anon'}:${sort}`;
}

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

/**
 * 在进入「热度榜」主 Tab 时静默预热集锦首屏数据，写入模块级 SWR 缓存：
 * 手指滑到集锦页时首帧秒出真实内容（或空态），彻底消除滑动切换时的骨架屏闪烁。
 */
export function prefetchHighlightsFeed(
  currentUserId?: string | null,
  sort: HighlightSortMode = 'latest',
): Promise<CachedHighlightsEntry | null> {
  const key = getCacheKey(currentUserId, sort);
  const existing = highlightsFeedCache.get(key);
  if (existing && Date.now() - existing.fetchedAt < 15_000) {
    return Promise.resolve(existing);
  }
  const pending = inFlightPrefetch.get(key);
  if (pending) return pending;

  const task = highlightsApi
    .listPosts({ sort, limit: PAGE_SIZE, offset: 0 })
    .then((res) => {
      const entry: CachedHighlightsEntry = {
        posts: res.posts,
        hasMore: res.hasMore,
        total: res.total,
        nextOffset: res.nextOffset,
        fetchedAt: Date.now(),
      };
      highlightsFeedCache.set(key, entry);
      return entry;
    })
    .catch(() => null)
    .finally(() => {
      inFlightPrefetch.delete(key);
    });

  inFlightPrefetch.set(key, task);
  return task;
}

export function useHighlightsFeed(
  active: boolean,
  currentUserId?: string | null,
  options?: UseHighlightsFeedOptions,
) {
  const [sort, setSort] = useState<HighlightSortMode>('latest');
  const initialCache = highlightsFeedCache.get(getCacheKey(currentUserId, sort));

  const [posts, setPosts] = useState<HighlightPostRecord[]>(() => initialCache?.posts ?? []);
  const [hasMore, setHasMore] = useState<boolean>(() => initialCache?.hasMore ?? false);
  const [total, setTotal] = useState<number>(() => initialCache?.total ?? 0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);
  const nextOffsetRef = useRef(initialCache?.nextOffset ?? 0);
  const initializedRef = useRef(Boolean(initialCache));
  const loadingDelayTimerRef = useRef<number | null>(null);
  const lastExternalRefreshSeqRef = useRef(options?.externalRefreshSeq ?? 0);
  const onFeedSyncedRef = useRef(options?.onFeedSynced);
  onFeedSyncedRef.current = options?.onFeedSynced;

  const clearLoadingDelayTimer = useCallback(() => {
    if (loadingDelayTimerRef.current !== null) {
      window.clearTimeout(loadingDelayTimerRef.current);
      loadingDelayTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearLoadingDelayTimer, [clearLoadingDelayTimer]);

  const syncCache = useCallback(
    (nextEntry: Omit<CachedHighlightsEntry, 'fetchedAt'>) => {
      highlightsFeedCache.set(getCacheKey(currentUserId, sort), {
        ...nextEntry,
        fetchedAt: Date.now(),
      });
    },
    [currentUserId, sort],
  );

  const fetchFirstPage = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++requestSeqRef.current;
      const cacheKey = getCacheKey(currentUserId, sort);
      const cached = highlightsFeedCache.get(cacheKey);
      const isSilent = Boolean(opts?.silent || cached || initializedRef.current);

      clearLoadingDelayTimer();
      if (isSilent) {
        setRefreshing(true);
        setLoading(false);
      } else {
        // 冷启动无缓存时延迟 180ms 再考虑展示骨架屏，快网下全程无感零闪动
        loadingDelayTimerRef.current = window.setTimeout(() => {
          loadingDelayTimerRef.current = null;
          if (seq === requestSeqRef.current) {
            setLoading(true);
          }
        }, 180);
      }
      setError(null);
      try {
        const pendingPrefetch = inFlightPrefetch.get(cacheKey);
        const prefetched = pendingPrefetch ? await pendingPrefetch : null;
        const res = prefetched
          ? {
              posts: prefetched.posts,
              hasMore: prefetched.hasMore,
              total: prefetched.total,
              nextOffset: prefetched.nextOffset,
            }
          : await highlightsApi.listPosts({
              sort,
              limit: PAGE_SIZE,
              offset: 0,
            });
        if (seq !== requestSeqRef.current) return;
        clearLoadingDelayTimer();
        setPosts(res.posts);
        setHasMore(res.hasMore);
        setTotal(res.total);
        nextOffsetRef.current = res.nextOffset;
        initializedRef.current = true;
        highlightsFeedCache.set(cacheKey, {
          posts: res.posts,
          hasMore: res.hasMore,
          total: res.total,
          nextOffset: res.nextOffset,
          fetchedAt: Date.now(),
        });
        onFeedSyncedRef.current?.(getLatestPostCreatedAt(res.posts));
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        clearLoadingDelayTimer();
        // 静默刷新失败时保留现有缓存内容，不破坏当前浏览态
        if (!isSilent) {
          setError(err instanceof Error ? err.message : '加载集锦失败，请稍后重试');
        }
      } finally {
        if (seq === requestSeqRef.current) {
          clearLoadingDelayTimer();
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [clearLoadingDelayTimer, currentUserId, sort],
  );

  // 切换 sort / currentUserId 时立即命中对应 SWR 缓存，避免短暂展示旧 sort 或空态
  useEffect(() => {
    const cached = highlightsFeedCache.get(getCacheKey(currentUserId, sort));
    if (cached) {
      setPosts(cached.posts);
      setHasMore(cached.hasMore);
      setTotal(cached.total);
      nextOffsetRef.current = cached.nextOffset;
      initializedRef.current = true;
    }
  }, [currentUserId, sort]);

  useEffect(() => {
    if (!active) return;
    const hasCached = highlightsFeedCache.has(getCacheKey(currentUserId, sort));
    void fetchFirstPage({ silent: initializedRef.current || hasCached });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, sort, currentUserId]);

  useEffect(() => {
    const seq = options?.externalRefreshSeq ?? 0;
    if (!active || seq <= 0 || seq === lastExternalRefreshSeqRef.current) return;
    lastExternalRefreshSeqRef.current = seq;
    void fetchFirstPage({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, options?.externalRefreshSeq]);

  const refresh = useCallback(async () => {
    await fetchFirstPage({ silent: true });
  }, [fetchFirstPage]);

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
        const merged = [...prev, ...appended];
        syncCache({
          posts: merged,
          hasMore: res.hasMore,
          total: res.total,
          nextOffset: res.nextOffset,
        });
        return merged;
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
  }, [hasMore, loading, loadingMore, sort, syncCache]);

  const prependPost = useCallback(
    (post: HighlightPostRecord) => {
      setPosts((prev) => {
        const filtered = prev.filter((p) => p.id !== post.id);
        const pinned = filtered.filter((p) => p.pinned);
        const unpinned = filtered.filter((p) => !p.pinned);
        const nextPosts = [...pinned, post, ...unpinned];
        const nextTotal = total + 1;
        nextOffsetRef.current += 1;
        syncCache({
          posts: nextPosts,
          hasMore,
          total: nextTotal,
          nextOffset: nextOffsetRef.current,
        });
        return nextPosts;
      });
      setTotal((t) => t + 1);
      onFeedSyncedRef.current?.(post.createdAt);
    },
    [hasMore, syncCache, total],
  );

  const patchPost = useCallback(
    (postId: string, updater: (prev: HighlightPostRecord) => HighlightPostRecord) => {
      setPosts((prev) => {
        const nextPosts = prev.map((p) => (p.id === postId ? updater(p) : p));
        syncCache({
          posts: nextPosts,
          hasMore,
          total,
          nextOffset: nextOffsetRef.current,
        });
        return nextPosts;
      });
    },
    [hasMore, syncCache, total],
  );

  const removePost = useCallback(
    (postId: string) => {
      setPosts((prev) => {
        const nextPosts = prev.filter((p) => p.id !== postId);
        const nextTotal = Math.max(0, total - 1);
        nextOffsetRef.current = Math.max(0, nextOffsetRef.current - 1);
        syncCache({
          posts: nextPosts,
          hasMore,
          total: nextTotal,
          nextOffset: nextOffsetRef.current,
        });
        return nextPosts;
      });
      setTotal((t) => Math.max(0, t - 1));
    },
    [hasMore, syncCache, total],
  );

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
