import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clapperboard, Loader2, Plus } from 'lucide-react';
import { useHighlightsFeed } from '../../hooks/useHighlightsFeed';
import { highlightsApi } from '../../lib/highlightsApi';
import { isVideoHighlightPost } from '../../shared/highlightsRules';
import type {
  HighlightPostRecord,
  PlayerSummary,
  PublicPlayer,
} from '../../shared/types';
import {
  useWaterDropPullToRefresh,
  WaterDropRefreshIndicator,
} from '../WaterDropPullToRefresh';
import { HighlightComposerSheet } from './HighlightComposerSheet';
import { HighlightDetailSheet } from './HighlightDetailSheet';
import { HighlightImageLightbox } from './HighlightImageLightbox';
import {
  HighlightPostCard,
  estimateHighlightCardWeight,
} from './HighlightPostCard';
import { HighlightPosterModal } from './HighlightPosterModal';
import { HighlightVideoFeedSheet } from './HighlightVideoFeedSheet';

export interface HighlightOpenPostRequest {
  postId: string;
  commentId?: string;
  replyId?: string;
  seq: number;
}

interface HighlightsViewProps {
  active: boolean;
  players: PlayerSummary[];
  currentUser: PublicPlayer | null;
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  openPostRequest?: HighlightOpenPostRequest | null;
  onOpenPostHandled?: () => void;
  onRequireAuth: () => void;
  onSelectPlayer: (playerId: string) => void;
  onViewActivity: (userId: string) => void;
  onOpenMentionedUser?: (userId: string) => void;
  onOverlayActiveChange?: (active: boolean) => void;
  externalRefreshSeq?: number;
  onFeedSynced?: (latestCreatedAt: string | null) => void;
  onToast: (msg: string) => void;
}

export const HighlightsView: React.FC<HighlightsViewProps> = ({
  active,
  players,
  currentUser,
  scrollContainerRef,
  openPostRequest,
  onOpenPostHandled,
  onRequireAuth,
  onSelectPlayer,
  onViewActivity,
  onOpenMentionedUser,
  onOverlayActiveChange,
  externalRefreshSeq,
  onFeedSynced,
  onToast,
}) => {
  const feed = useHighlightsFeed(active, currentUser?.id ?? null, { externalRefreshSeq, onFeedSynced });
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<HighlightPostRecord | null>(null);
  const [likingPostIds, setLikingPostIds] = useState<Set<string>>(() => new Set());
  const [lightboxTarget, setLightboxTarget] = useState<{
    post: HighlightPostRecord;
    mediaIndex: number;
  } | null>(null);
  const [detailTarget, setDetailTarget] = useState<{
    postId: string;
    initialPost?: HighlightPostRecord | null;
    focusCommentId?: string;
    focusReplyId?: string;
    autoFocusComposer?: boolean;
  } | null>(null);
  const [videoTarget, setVideoTarget] = useState<{
    postId: string;
    initialPost?: HighlightPostRecord | null;
    focusCommentId?: string;
    focusReplyId?: string;
  } | null>(null);
  const [sharePost, setSharePost] = useState<HighlightPostRecord | null>(null);
  const [showFab, setShowFab] = useState(false);

  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const lastHandledReqSeqRef = useRef(0);

  const notePosts = useMemo(
    () => feed.posts.filter((p) => !isVideoHighlightPost(p)),
    [feed.posts],
  );
  const videoPosts = useMemo(
    () => feed.posts.filter((p) => isVideoHighlightPost(p)),
    [feed.posts],
  );

  const postViewerActive = Boolean(detailTarget || videoTarget);
  const overlayOpen = Boolean(composerOpen || postViewerActive || lightboxTarget || sharePost);

  useEffect(() => {
    onOverlayActiveChange?.(postViewerActive);
  }, [postViewerActive, onOverlayActiveChange]);

  useEffect(() => {
    return () => {
      onOverlayActiveChange?.(false);
    };
  }, [onOverlayActiveChange]);

  const handleOpenMentioned = useCallback(
    (userId: string) => {
      if (onOpenMentionedUser) {
        onOpenMentionedUser(userId);
        return;
      }
      if (players.some((p) => p.id === userId)) {
        onSelectPlayer(userId);
      } else {
        onViewActivity(userId);
      }
    },
    [onOpenMentionedUser, players, onSelectPlayer, onViewActivity],
  );

  const handlePullRefresh = useCallback(async (): Promise<boolean> => {
    await feed.refresh();
    return true;
  }, [feed.refresh]);

  const {
    phase: pullPhase,
    pullDistance,
    isDragging: isPullDragging,
    shouldSuppressClick,
  } = useWaterDropPullToRefresh({
    scrollContainerRef,
    onRefresh: handlePullRefresh,
    disabled: !active || overlayOpen,
  });

  // Show floating '+' FAB once top bar scrolls out of view
  useEffect(() => {
    if (!active) {
      setShowFab(false);
      return;
    }
    const el = toolbarRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setShowFab(Boolean(entry && !entry.isIntersecting));
      },
      { threshold: 0.1 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [active]);

  // Handle external deep-link (?post=<id>) or notification jump (routes accurately to Video vs Note track)
  useEffect(() => {
    if (!openPostRequest || openPostRequest.seq <= 0) return;
    if (lastHandledReqSeqRef.current === openPostRequest.seq) return;
    lastHandledReqSeqRef.current = openPostRequest.seq;

    const req = openPostRequest;
    onOpenPostHandled?.();

    const existing = feed.posts.find((p) => p.id === req.postId) ?? null;
    if (existing) {
      if (isVideoHighlightPost(existing)) {
        setDetailTarget(null);
        setVideoTarget({
          postId: existing.id,
          initialPost: existing,
          focusCommentId: req.commentId,
          focusReplyId: req.replyId,
        });
      } else {
        setVideoTarget(null);
        setDetailTarget({
          postId: existing.id,
          initialPost: existing,
          focusCommentId: req.commentId,
          focusReplyId: req.replyId,
        });
      }
      return;
    }

    void highlightsApi
      .getPostDetail(req.postId)
      .then((res) => {
        if (isVideoHighlightPost(res.post)) {
          setDetailTarget(null);
          setVideoTarget({
            postId: res.post.id,
            initialPost: res.post,
            focusCommentId: req.commentId,
            focusReplyId: req.replyId,
          });
        } else {
          setVideoTarget(null);
          setDetailTarget({
            postId: res.post.id,
            initialPost: res.post,
            focusCommentId: req.commentId,
            focusReplyId: req.replyId,
          });
        }
      })
      .catch(() => {
        setDetailTarget({
          postId: req.postId,
          initialPost: null,
          focusCommentId: req.commentId,
          focusReplyId: req.replyId,
        });
      });
  }, [openPostRequest, feed.posts, onOpenPostHandled]);

  // Balanced 2-column Xiaohongshu masonry distribution
  const { leftColumn, rightColumn } = useMemo(() => {
    const left: HighlightPostRecord[] = [];
    const right: HighlightPostRecord[] = [];
    let leftWeight = 0;
    let rightWeight = 0;

    for (const post of feed.posts) {
      const w = estimateHighlightCardWeight(post);
      if (leftWeight <= rightWeight) {
        left.push(post);
        leftWeight += w;
      } else {
        right.push(post);
        rightWeight += w;
      }
    }
    return { leftColumn: left, rightColumn: right };
  }, [feed.posts]);

  const handleOpenComposer = () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setEditingPost(null);
    setComposerOpen(true);
  };

  const handleOpenEditor = (post: HighlightPostRecord) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setEditingPost(post);
    setComposerOpen(true);
  };

  const handleOpenNote = useCallback(
    (post: HighlightPostRecord) => {
      if (shouldSuppressClick()) return;
      if (isVideoHighlightPost(post)) {
        setDetailTarget(null);
        setVideoTarget({ postId: post.id, initialPost: post });
      } else {
        setVideoTarget(null);
        setDetailTarget({ postId: post.id, initialPost: post });
      }
    },
    [shouldSuppressClick],
  );

  const handleToggleLike = useCallback(
    async (post: HighlightPostRecord) => {
      if (!currentUser) {
        onRequireAuth();
        return;
      }
      if (likingPostIds.has(post.id)) return;

      const optimisticLiked = !post.likedByMe;
      const optimisticCount = Math.max(0, post.likeCount + (optimisticLiked ? 1 : -1));
      setLikingPostIds((prev) => new Set(prev).add(post.id));
      feed.patchPost(post.id, (p) => ({
        ...p,
        likedByMe: optimisticLiked,
        likeCount: optimisticCount,
      }));

      try {
        const res = await highlightsApi.togglePostLike(post.id);
        feed.patchPost(post.id, (p) => ({
          ...p,
          likedByMe: res.liked,
          likeCount: res.likeCount,
        }));
      } catch (err) {
        feed.patchPost(post.id, (p) => ({
          ...p,
          likedByMe: post.likedByMe,
          likeCount: post.likeCount,
        }));
        onToast(err instanceof Error ? err.message : '操作失败');
      } finally {
        setLikingPostIds((prev) => {
          const next = new Set(prev);
          next.delete(post.id);
          return next;
        });
      }
    },
    [currentUser, likingPostIds, feed, onRequireAuth, onToast],
  );

  return (
    <div data-testid="highlights-view" className="relative min-h-full bg-[#F5F5F7]">
      <WaterDropRefreshIndicator
        phase={pullPhase}
        pullDistance={pullDistance}
        isDragging={isPullDragging}
      />

      <div
        className={`relative z-[2] px-2.5 pt-2 pb-8 ${isPullDragging ? 'select-none' : ''}`}
        style={{
          transform: pullDistance > 0 ? `translate3d(0, ${pullDistance}px, 0)` : undefined,
          transition: isPullDragging
            ? 'none'
            : 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {/* Minimalist Xiaohongshu Sub-Header: Lightweight Latest/Hot text tabs + Publish pill (No refresh button) */}
        <div
          ref={toolbarRef}
          className="px-1.5 pb-2.5 flex items-center justify-between gap-2"
        >
          <div role="tablist" aria-label="集锦排序" className="flex items-center gap-5">
            {(
              [
                { key: 'latest', label: '最新' },
                { key: 'hot', label: '最热' },
              ] as const
            ).map((tab) => {
              const selected = feed.sort === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`highlights-sort-${tab.key}`}
                  onClick={() => feed.setSort(tab.key)}
                  className={`relative pb-1.5 text-[14.5px] leading-none transition-colors ${
                    selected
                      ? 'font-bold text-[#141518]'
                      : 'font-medium text-[#8E8E93] hover:text-[#4B5563]'
                  }`}
                >
                  <span>{tab.label}</span>
                  {selected && (
                    <span
                      aria-hidden="true"
                      className="absolute left-1/2 -translate-x-1/2 bottom-0 w-4 h-[2.5px] rounded-full bg-[#C60100]"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="highlights-compose-btn"
            onClick={handleOpenComposer}
            className="h-7 px-3 rounded-full bg-[#C60100] hover:bg-[#AD0100] text-white text-[12px] font-semibold inline-flex items-center gap-1 shadow-[0_2px_8px_rgba(198,1,0,0.22)] active:scale-95 transition-all"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={2.6} />
            <span>发集锦</span>
          </button>
        </div>

        {/* Feed Content: Dual-Column Xiaohongshu Waterfall */}
        {feed.loading && feed.posts.length === 0 ? (
          <div className="grid grid-cols-2 gap-2 items-start">
            {[0, 1].map((col) => (
              <div key={col} className="space-y-2">
                {[0, 1].map((row) => (
                  <div
                    key={row}
                    className="rounded-[14px] bg-white overflow-hidden ring-1 ring-black/[0.04] animate-pulse"
                  >
                    <div
                      className={`w-full bg-black/[0.06] ${
                        (col + row) % 2 === 0 ? 'aspect-[3/4]' : 'aspect-[4/4.2]'
                      }`}
                    />
                    <div className="p-2.5 space-y-2">
                      <div className="h-3.5 w-4/5 rounded bg-black/[0.07]" />
                      <div className="flex items-center justify-between">
                        <div className="h-3 w-16 rounded bg-black/[0.05]" />
                        <div className="h-3 w-8 rounded bg-black/[0.05]" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : feed.error && feed.posts.length === 0 ? (
          <div className="rounded-[16px] bg-white ring-1 ring-black/[0.05] py-12 px-5 text-center space-y-2.5">
            <p className="text-[13.5px] font-medium text-[#4B5563]">{feed.error}</p>
            <button
              type="button"
              onClick={() => void feed.refresh()}
              className="h-8 px-4 rounded-full bg-[#C60100] text-white text-[12.5px] font-semibold"
            >
              重新加载
            </button>
          </div>
        ) : feed.posts.length === 0 ? (
          <div className="rounded-[16px] bg-white ring-1 ring-black/[0.05] py-14 px-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[#FEF2F2] text-[#C60100] flex items-center justify-center mx-auto mb-3">
              <Clapperboard className="w-6 h-6" strokeWidth={1.8} />
            </div>
            <p className="text-[15px] font-bold text-[#141518]">园区集锦锐评虚位以待</p>
            <p className="text-[12.5px] text-[#6B7280] mt-1.5 max-w-[260px] mx-auto leading-relaxed">
              发一段神仙球集锦、五大囧动图，或者分享今晚球场的精彩锐评，永久留存！
            </p>
            <button
              type="button"
              onClick={handleOpenComposer}
              className="mt-4 h-9 px-5 rounded-full bg-[#C60100] text-white text-[13px] font-semibold inline-flex items-center gap-1 shadow-sm active:scale-95 transition-transform"
            >
              <Plus className="w-4 h-4" />
              <span>发第一条集锦</span>
            </button>
          </div>
        ) : (
          <>
            <div
              data-testid="highlights-waterfall-grid"
              className="grid grid-cols-2 gap-2 items-start"
            >
              <div className="space-y-2 min-w-0">
                {leftColumn.map((post) => (
                  <HighlightPostCard
                    key={post.id}
                    post={post}
                    liking={likingPostIds.has(post.id)}
                    onToggleLike={(p) => void handleToggleLike(p)}
                    onOpenNote={handleOpenNote}
                    onViewActivity={onViewActivity}
                  />
                ))}
              </div>
              <div className="space-y-2 min-w-0">
                {rightColumn.map((post) => (
                  <HighlightPostCard
                    key={post.id}
                    post={post}
                    liking={likingPostIds.has(post.id)}
                    onToggleLike={(p) => void handleToggleLike(p)}
                    onOpenNote={handleOpenNote}
                    onViewActivity={onViewActivity}
                  />
                ))}
              </div>
            </div>

            {feed.hasMore ? (
              <div className="pt-4 flex justify-center">
                <button
                  type="button"
                  disabled={feed.loadingMore}
                  onClick={() => void feed.loadMore()}
                  className="h-8 px-4 rounded-full bg-white ring-1 ring-black/[0.06] text-[12px] font-medium text-[#6B7280] inline-flex items-center gap-1.5 active:scale-95 disabled:opacity-50"
                >
                  {feed.loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{feed.loadingMore ? '加载中…' : '加载更多'}</span>
                </button>
              </div>
            ) : (
              <p className="pt-4 text-center text-[11px] text-[#AEAEB2]">
                — 到底了 · 共 {feed.posts.length} 条集锦 —
              </p>
            )}
          </>
        )}
      </div>

      {/* Floating Post FAB when scrolled past top bar */}
      {showFab && !overlayOpen && (
        <button
          type="button"
          aria-label="发布集锦锐评"
          onClick={handleOpenComposer}
          className="fixed right-4 bottom-[calc(env(safe-area-inset-bottom,0px)+84px)] z-30 w-11 h-11 rounded-full bg-[#C60100] text-white shadow-[0_6px_18px_rgba(198,1,0,0.36)] flex items-center justify-center active:scale-90 transition-transform"
        >
          <Plus className="w-5 h-5" strokeWidth={2.6} />
        </button>
      )}

      {/* Composer / Editor Sheet (z-[80]) */}
      <HighlightComposerSheet
        open={composerOpen}
        players={players}
        editingPost={editingPost}
        onClose={() => {
          setComposerOpen(false);
          setEditingPost(null);
        }}
        onCreated={(post) => feed.prependPost(post)}
        onUpdated={(updated) => {
          feed.patchPost(updated.id, () => updated);
          setDetailTarget((prev) =>
            prev && prev.postId === updated.id ? { ...prev, initialPost: updated } : prev,
          );
          setVideoTarget((prev) =>
            prev && prev.postId === updated.id ? { ...prev, initialPost: updated } : prev,
          );
        }}
        onToast={onToast}
      />

      {/* White-Background Note Detail (z-[60], swipes ONLY across non-video note posts) */}
      {(() => {
        const currentIdx = detailTarget
          ? notePosts.findIndex((p) => p.id === detailTarget.postId)
          : -1;
        const prevPost = currentIdx > 0 ? notePosts[currentIdx - 1] : null;
        const nextPost =
          currentIdx >= 0 && currentIdx < notePosts.length - 1
            ? notePosts[currentIdx + 1]
            : null;
        return (
          <HighlightDetailSheet
            open={Boolean(detailTarget)}
            postId={detailTarget?.postId ?? null}
            initialPost={detailTarget?.initialPost ?? null}
            prevPost={prevPost}
            nextPost={nextPost}
            focusCommentId={detailTarget?.focusCommentId}
            focusReplyId={detailTarget?.focusReplyId}
            autoFocusComposer={detailTarget?.autoFocusComposer}
            currentUser={currentUser}
            mentionCandidates={players}
            onClose={() => setDetailTarget(null)}
            onNavigatePost={(target) => {
              setDetailTarget({ postId: target.id, initialPost: target });
              const nextIdx = notePosts.findIndex((p) => p.id === target.id);
              if (nextIdx >= notePosts.length - 2 && feed.hasMore && !feed.loadingMore) {
                void feed.loadMore();
              }
            }}
            onRequireAuth={onRequireAuth}
            onPostUpdated={(updated) => feed.patchPost(updated.id, () => updated)}
            onPostDeleted={(deletedId) => {
              feed.removePost(deletedId);
              if (lightboxTarget?.post.id === deletedId) setLightboxTarget(null);
            }}
            onRequestEdit={handleOpenEditor}
            onOpenMedia={(p, mediaIndex) => setLightboxTarget({ post: p, mediaIndex })}
            onOpenShare={(p) => setSharePost(p)}
            onOpenMentionedUser={handleOpenMentioned}
            onToast={onToast}
          />
        );
      })()}

      {/* 图 3 小红书黑底沉浸视频流 (z-[65], swipes ONLY across video posts) */}
      <HighlightVideoFeedSheet
        open={Boolean(videoTarget)}
        posts={videoPosts}
        initialPostId={videoTarget?.postId ?? ''}
        initialPost={videoTarget?.initialPost ?? null}
        focusCommentId={videoTarget?.focusCommentId}
        focusReplyId={videoTarget?.focusReplyId}
        currentUser={currentUser}
        mentionCandidates={players}
        onClose={() => setVideoTarget(null)}
        onRequireAuth={onRequireAuth}
        onPostUpdated={(updated) => {
          feed.patchPost(updated.id, () => updated);
          setVideoTarget((prev) =>
            prev && prev.postId === updated.id ? { ...prev, initialPost: updated } : prev,
          );
        }}
        onPostDeleted={(deletedId) => feed.removePost(deletedId)}
        onRequestEdit={handleOpenEditor}
        onOpenShare={(p) => setSharePost(p)}
        onOpenMentionedUser={handleOpenMentioned}
        onNearEnd={() => {
          if (feed.hasMore && !feed.loadingMore) {
            void feed.loadMore();
          }
        }}
        onToast={onToast}
      />

      {/* Lightweight Fullscreen Image Lightbox for Note Detail (z-[80]) */}
      <HighlightImageLightbox
        open={Boolean(lightboxTarget)}
        media={lightboxTarget?.post.media ?? []}
        initialIndex={lightboxTarget?.mediaIndex ?? 0}
        onClose={() => setLightboxTarget(null)}
      />

      {/* Share & Poster Modal (z-[80]) */}
      <HighlightPosterModal
        open={Boolean(sharePost)}
        post={sharePost}
        onClose={() => setSharePost(null)}
        onShareCountUpdated={(postId, shareCount) => {
          feed.patchPost(postId, (p) => ({ ...p, shareCount }));
          setDetailTarget((prev) =>
            prev && prev.postId === postId && prev.initialPost
              ? { ...prev, initialPost: { ...prev.initialPost, shareCount } }
              : prev,
          );
        }}
        onToast={onToast}
      />
    </div>
  );
};
