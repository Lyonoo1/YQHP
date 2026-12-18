import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Lightbulb,
  MessageCircle,
  Share2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getHighlightsBasePath } from '../../lib/highlightsApi';
import { track, usePageView } from '../../lib/track';
import { useOverlayBackGuard } from '../../lib/useOverlayBackGuard';
import { buildHighlightMediaUrl } from '../../shared/highlightsRules';
import type { HighlightPostRecord } from '../../shared/types';
import { RichCommentContent } from '../common/RichCommentContent';
import { HighlightVideoStage } from './HighlightVideoStage';

interface HighlightFullscreenViewerProps {
  open: boolean;
  posts: HighlightPostRecord[];
  initialPostId: string;
  initialMediaIndex: number;
  onClose: () => void;
  onToggleLike: (post: HighlightPostRecord) => void;
  onOpenComments: (post: HighlightPostRecord) => void;
  onOpenShare: (post: HighlightPostRecord) => void;
  onSelectPlayer: (playerId: string) => void;
  onNearEnd?: () => void;
}

export const HighlightFullscreenViewer: React.FC<HighlightFullscreenViewerProps> = ({
  open,
  posts,
  initialPostId,
  initialMediaIndex,
  onClose,
  onToggleLike,
  onOpenComments,
  onOpenShare,
  onSelectPlayer,
  onNearEnd,
}) => {
  // Only posts with media participate in vertical media feed swiping
  const mediaPosts = useMemo(() => posts.filter((p) => p.media.length > 0), [posts]);

  const [postIndex, setPostIndex] = useState(0);
  const [mediaIndex, setMediaIndex] = useState(0);
  const [muted, setMuted] = useState(false);

  const mediaScrollerRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastWheelSwitchRef = useRef<number>(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useOverlayBackGuard(open, () => onCloseRef.current());

  const scrollMediaToIndex = useCallback((nextIdx: number, smooth = true) => {
    const el = mediaScrollerRef.current;
    if (!el || el.clientWidth <= 0) return;
    el.scrollTo({ left: nextIdx * el.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  useEffect(() => {
    if (!open) return;
    const idx = mediaPosts.findIndex((p) => p.id === initialPostId);
    const resolvedPostIdx = idx >= 0 ? idx : 0;
    const targetPost = mediaPosts[resolvedPostIdx];
    const maxMediaIdx = Math.max(0, (targetPost?.media.length ?? 1) - 1);
    const clampedMediaIdx = Math.min(Math.max(0, initialMediaIndex), maxMediaIdx);
    setPostIndex(resolvedPostIdx);
    setMediaIndex(clampedMediaIdx);
    window.requestAnimationFrame(() => {
      scrollMediaToIndex(clampedMediaIdx, false);
    });
    track('highlight_viewer_open', {
      post_id: initialPostId,
      media_index: initialMediaIndex,
    });
  }, [open, initialPostId, initialMediaIndex, scrollMediaToIndex]);

  // Reset horizontal scroller to slide 0 when switching posts vertically
  useEffect(() => {
    if (!open) return;
    window.requestAnimationFrame(() => {
      scrollMediaToIndex(mediaIndex, false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postIndex]);

  // Clamp postIndex if feed mutates (e.g. deletion)
  useEffect(() => {
    if (open && mediaPosts.length > 0 && postIndex >= mediaPosts.length) {
      setPostIndex(mediaPosts.length - 1);
      setMediaIndex(0);
    }
  }, [open, mediaPosts.length, postIndex]);

  // Trigger infinite load-more when approaching the end
  useEffect(() => {
    if (open && mediaPosts.length > 0 && postIndex >= mediaPosts.length - 2) {
      onNearEnd?.();
    }
  }, [open, postIndex, mediaPosts.length, onNearEnd]);

  const activePost = mediaPosts[postIndex] ?? null;
  const activeMediaCount = activePost?.media.length ?? 0;

  const goPrevMedia = useCallback(() => {
    setMediaIndex((i) => {
      const next = Math.max(0, i - 1);
      scrollMediaToIndex(next, true);
      return next;
    });
  }, [scrollMediaToIndex]);

  const goNextMedia = useCallback(() => {
    setMediaIndex((i) => {
      const next = Math.min(Math.max(0, activeMediaCount - 1), i + 1);
      scrollMediaToIndex(next, true);
      return next;
    });
  }, [activeMediaCount, scrollMediaToIndex]);

  const goPrevPost = useCallback(() => {
    setPostIndex((p) => {
      if (p <= 0) return p;
      setMediaIndex(0);
      return p - 1;
    });
  }, []);

  const goNextPost = useCallback(() => {
    setPostIndex((p) => {
      if (p >= mediaPosts.length - 1) return p;
      setMediaIndex(0);
      return p + 1;
    });
  }, [mediaPosts.length]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      } else if (e.key === 'ArrowLeft') {
        goPrevMedia();
      } else if (e.key === 'ArrowRight') {
        goNextMedia();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        goPrevPost();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        goNextPost();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, goPrevMedia, goNextMedia, goPrevPost, goNextPost]);

  usePageView('sheet_highlight_viewer', {
    pageType: 'sheet',
    active: open && Boolean(activePost),
  });

  if (!open || !activePost) return null;

  const basePath = getHighlightsBasePath();
  const safeMediaIndex = Math.min(mediaIndex, Math.max(0, activePost.media.length - 1));
  const activeMedia = activePost.media[safeMediaIndex];

  // Virtual 3-slot window: only mount current +/- 1 posts
  const visiblePostIndices = [postIndex - 1, postIndex, postIndex + 1].filter(
    (idx) => idx >= 0 && idx < mediaPosts.length,
  );

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const t = e.changedTouches[0];
    if (!start || !t) return;

    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (absX < 36 && absY < 36) return;

    if (absX > absY) {
      // Left-edge right-swipe to dismiss when on first media item
      if (start.x <= 28 && dx > 60 && safeMediaIndex === 0) {
        onClose();
      }
      // Horizontal media switching is handled natively by snap-x scroller
      return;
    } else {
      if (dy < -56) goNextPost();
      else if (dy > 56) goPrevPost();
    }
  };

  const content = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="集锦全屏媒体浏览"
      data-overlay-page="true"
      data-testid="highlight-fullscreen-viewer"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onWheel={(e) => {
        if (mediaPosts.length <= 1) return;
        const absY = Math.abs(e.deltaY);
        const absX = Math.abs(e.deltaX);
        if (absY < 36 || absY <= absX * 1.2) return;
        const now = Date.now();
        if (now - lastWheelSwitchRef.current < 480) return;
        lastWheelSwitchRef.current = now;
        if (e.deltaY > 0) goNextPost();
        else goPrevPost();
      }}
      className="fixed inset-0 z-[70] bg-black text-white flex flex-col select-none overflow-hidden"
    >
      {/* Top Minimalist Bar (No X close icon — uses ← 返回 capsule per PROJECT_GUIDELINES.md) */}
      <div className="absolute top-0 left-0 right-0 z-30 pt-[max(12px,env(safe-area-inset-top,0px))] px-3.5 pb-3 bg-gradient-to-b from-black/70 via-black/30 to-transparent flex items-center justify-between gap-2 pointer-events-none">
        <button
          type="button"
          data-testid="highlight-viewer-back-btn"
          onClick={onClose}
          className="pointer-events-auto h-9 px-3 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-md ring-1 ring-white/20 text-white text-[13px] font-medium inline-flex items-center gap-1 active:scale-95 transition-all"
        >
          <ArrowLeft className="w-4 h-4" strokeWidth={2.2} />
          <span>返回</span>
        </button>

        {activeMediaCount > 1 ? (
          <div className="flex flex-col items-center gap-1">
            <span className="px-2.5 py-0.5 rounded-full bg-black/45 backdrop-blur-md text-[11.5px] font-semibold tabular-nums">
              {safeMediaIndex + 1} / {activeMediaCount}
            </span>
            <div className="flex items-center gap-1">
              {activePost.media.map((m, idx) => (
                <span
                  key={m.id}
                  className={`h-1 rounded-full transition-all ${
                    idx === safeMediaIndex ? 'w-4 bg-white' : 'w-1.5 bg-white/40'
                  }`}
                />
              ))}
            </div>
          </div>
        ) : (
          <span className="text-[11.5px] font-medium text-white/75 tabular-nums">
            {postIndex + 1} / {mediaPosts.length}
          </span>
        )}

        <div className="w-16 flex justify-end">
          {activeMedia?.kind === 'video' && (
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? '开启声音' : '静音'}
              className="pointer-events-auto w-9 h-9 rounded-full bg-black/45 backdrop-blur-md ring-1 ring-white/20 text-white flex items-center justify-center"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          )}
        </div>
      </div>

      {/* Main Media Stage: Native 1:1 Horizontal Snap-Scroll Carousel for Active Post + 3-slot Post Preload */}
      <div className="relative flex-1 w-full h-full flex items-center justify-center overflow-hidden">
        <div
          ref={mediaScrollerRef}
          onScroll={() => {
            const el = mediaScrollerRef.current;
            if (!el || el.clientWidth <= 0) return;
            const nextIdx = Math.round(el.scrollLeft / el.clientWidth);
            if (nextIdx !== mediaIndex && nextIdx >= 0 && nextIdx < activePost.media.length) {
              setMediaIndex(nextIdx);
            }
          }}
          className="w-full h-full flex overflow-x-auto snap-x snap-mandatory no-scrollbar"
        >
          {activePost.media.map((item, idx) => {
            const isSlideActive = idx === safeMediaIndex;
            const mediaUrl = buildHighlightMediaUrl(item.filename, basePath);
            const posterUrl = item.posterFilename
              ? buildHighlightMediaUrl(item.posterFilename, basePath)
              : '';
            return (
              <div
                key={item.id}
                className="w-full h-full shrink-0 snap-center flex items-center justify-center"
              >
                {item.kind === 'video' ? (
                  isSlideActive ? (
                    <HighlightVideoStage
                      media={item}
                      isActive={isSlideActive}
                      muted={muted}
                      onToggleMuted={() => setMuted((m) => !m)}
                    />
                  ) : posterUrl ? (
                    <img
                      src={posterUrl}
                      alt={activePost.title || '视频封面'}
                      referrerPolicy="no-referrer"
                      className="max-w-full max-h-full w-auto h-auto object-contain"
                    />
                  ) : null
                ) : (
                  <img
                    src={mediaUrl}
                    alt={activePost.title || `集锦图片 ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-full w-auto h-auto object-contain"
                  />
                )}
              </div>
            );
          })}
        </div>

        {/* Hidden preload for prev/next post first cover (keeps virtual 3-slot post window lightweight) */}
        {visiblePostIndices
          .filter((idx) => idx !== postIndex)
          .map((idx) => {
            const adj = mediaPosts[idx]?.media[0];
            if (!adj) return null;
            const fn = adj.kind === 'video' ? adj.posterFilename : adj.filename;
            const url = fn ? buildHighlightMediaUrl(fn, basePath) : '';
            return url ? <img key={mediaPosts[idx].id} src={url} alt="" className="hidden" /> : null;
          })}

        {/* Left/Right Media Navigation Arrows (desktop & quick tap) */}
        {activeMediaCount > 1 && safeMediaIndex > 0 && (
          <button
            type="button"
            onClick={goPrevMedia}
            aria-label="上一项媒体"
            className="hidden sm:flex absolute left-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/50 hover:bg-black/75 ring-1 ring-white/20 text-white items-center justify-center"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}
        {activeMediaCount > 1 && safeMediaIndex < activeMediaCount - 1 && (
          <button
            type="button"
            onClick={goNextMedia}
            aria-label="下一项媒体"
            className="hidden sm:flex absolute right-16 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/50 hover:bg-black/75 ring-1 ring-white/20 text-white items-center justify-center"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Right-side Floating Action Stack (Douyin/XHS style + Up/Down Post Switchers) */}
      <div
        className={`absolute right-3 z-30 flex flex-col items-center gap-3.5 ${
          activeMedia?.kind === 'video'
            ? 'bottom-[calc(env(safe-area-inset-bottom,0px)+66px)]'
            : 'bottom-[calc(env(safe-area-inset-bottom,0px)+28px)]'
        }`}
      >
        {mediaPosts.length > 1 && (
          <div className="flex flex-col gap-1.5 mb-1">
            <button
              type="button"
              disabled={postIndex <= 0}
              onClick={goPrevPost}
              aria-label="上一条集锦"
              className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md text-white flex items-center justify-center disabled:opacity-30 active:scale-95 transition-all"
            >
              <ChevronUp className="w-5 h-5" />
            </button>
            <button
              type="button"
              disabled={postIndex >= mediaPosts.length - 1}
              onClick={goNextPost}
              aria-label="下一条集锦"
              className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md text-white flex items-center justify-center disabled:opacity-30 active:scale-95 transition-all"
            >
              <ChevronDown className="w-5 h-5" />
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => onToggleLike(activePost)}
          aria-label="亮了"
          className="flex flex-col items-center gap-0.5 active:scale-90 transition-transform"
        >
          <span
            className={`w-11 h-11 rounded-full backdrop-blur-md flex items-center justify-center ${
              activePost.likedByMe
                ? 'bg-[#C60100] text-white'
                : 'bg-white/15 text-white hover:bg-white/25'
            }`}
          >
            <Lightbulb
              className={`w-5 h-5 ${activePost.likedByMe ? 'fill-white/30' : ''}`}
              strokeWidth={2}
            />
          </span>
          <span className="text-[11px] font-semibold tabular-nums">
            {activePost.likeCount > 0 ? activePost.likeCount : '亮了'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpenComments(activePost)}
          aria-label="查看锐评"
          className="flex flex-col items-center gap-0.5 active:scale-90 transition-transform"
        >
          <span className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md text-white flex items-center justify-center">
            <MessageCircle className="w-5 h-5" strokeWidth={2} />
          </span>
          <span className="text-[11px] font-semibold tabular-nums">
            {activePost.commentCount > 0 ? activePost.commentCount : '锐评'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpenShare(activePost)}
          aria-label="分享集锦"
          className="flex flex-col items-center gap-0.5 active:scale-90 transition-transform"
        >
          <span className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-md text-white flex items-center justify-center">
            <Share2 className="w-5 h-5" strokeWidth={2} />
          </span>
          <span className="text-[11px] font-semibold tabular-nums">
            {activePost.shareCount > 0 ? activePost.shareCount : '分享'}
          </span>
        </button>
      </div>

      {/* Bottom-left Floating Author & Caption Overlay */}
      <div
        className={`pointer-events-none absolute left-0 right-16 z-20 px-4 pt-10 bg-gradient-to-t from-black/80 via-black/40 to-transparent ${
          activeMedia?.kind === 'video'
            ? 'bottom-0 pb-[calc(env(safe-area-inset-bottom,0px)+58px)]'
            : 'bottom-0 pb-[calc(env(safe-area-inset-bottom,0px)+22px)]'
        }`}
      >
        <div className="pointer-events-auto space-y-1.5 max-w-[460px]">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[14.5px] font-bold text-white drop-shadow">
              @{activePost.authorNickname}
            </span>
          </div>

          {activePost.title && (
            <p className="text-[14px] font-semibold text-white leading-snug line-clamp-1 drop-shadow">
              {activePost.title}
            </p>
          )}
          {activePost.content && (
            <p className="text-[12.5px] text-white/85 leading-snug line-clamp-2 drop-shadow">
              <RichCommentContent text={activePost.content} dark emojiSize={16} />
            </p>
          )}

          {activePost.linkedPlayers.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {activePost.linkedPlayers.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectPlayer(p.id);
                  }}
                  className="px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-[11px] font-medium"
                >
                  @{p.nickname}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
};
