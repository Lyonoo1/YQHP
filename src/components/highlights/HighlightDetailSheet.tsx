import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { uploadCommentImageFiles } from '../../lib/commentImageUpload';
import { highlightsApi } from '../../lib/highlightsApi';
import { formatNotificationTime } from '../../lib/notificationsGrouping';
import { usePageView } from '../../lib/track';
import { useOverlayBackGuard } from '../../lib/useOverlayBackGuard';
import { COMMENT_IMAGE_MAX_COUNT } from '../../shared/commentImageRules';
import type {
  CommentImageRecord,
  HighlightCommentRecord,
  HighlightPostRecord,
  PublicPlayer,
} from '../../shared/types';
import { HighlightCommentBar } from './HighlightCommentBar';
import {
  HighlightCommentsList,
  type HighlightReplyTarget,
} from './HighlightCommentsList';
import { HighlightNoteCarousel } from './HighlightNoteCarousel';
import { HighlightNoteHeader } from './HighlightNoteHeader';

interface HighlightDetailSheetProps {
  open: boolean;
  postId: string | null;
  initialPost?: HighlightPostRecord | null;
  prevPost?: HighlightPostRecord | null;
  nextPost?: HighlightPostRecord | null;
  focusCommentId?: string;
  focusReplyId?: string;
  autoFocusComposer?: boolean;
  currentUser: PublicPlayer | null;
  onClose: () => void;
  onNavigatePost?: (post: HighlightPostRecord) => void;
  onRequireAuth: () => void;
  onPostUpdated: (post: HighlightPostRecord) => void;
  onPostDeleted: (postId: string) => void;
  onRequestEdit?: (post: HighlightPostRecord) => void;
  onOpenMedia: (post: HighlightPostRecord, mediaIndex: number) => void;
  onOpenShare: (post: HighlightPostRecord) => void;
  onSelectPlayer: (playerId: string) => void;
  onViewActivity: (userId: string) => void;
  onToast: (msg: string) => void;
}

export const HighlightDetailSheet: React.FC<HighlightDetailSheetProps> = ({
  open,
  postId,
  initialPost = null,
  prevPost = null,
  nextPost = null,
  focusCommentId,
  focusReplyId,
  autoFocusComposer = false,
  currentUser,
  onClose,
  onNavigatePost,
  onRequireAuth,
  onPostUpdated,
  onPostDeleted,
  onRequestEdit,
  onOpenMedia,
  onOpenShare,
  onSelectPlayer,
  onViewActivity,
  onToast,
}) => {
  const [post, setPost] = useState<HighlightPostRecord | null>(initialPost);
  const [comments, setComments] = useState<HighlightCommentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [draftImages, setDraftImages] = useState<CommentImageRecord[]>([]);
  const [uploadingImages, setUploadingImages] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [replyTarget, setReplyTarget] = useState<HighlightReplyTarget | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmDeletePost, setConfirmDeletePost] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const bodyScrollerRef = useRef<HTMLDivElement | null>(null);
  const commentsSectionRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; atTop: boolean; atBottom: boolean } | null>(
    null,
  );
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useOverlayBackGuard(open && Boolean(postId), () => onCloseRef.current());

  const loadDetail = useCallback(async () => {
    if (!postId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await highlightsApi.getPostDetail(postId);
      setPost(res.post);
      setComments(res.comments);
      onPostUpdated(res.post);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '帖子加载失败或已被删除');
    } finally {
      setLoading(false);
    }
  }, [postId, onPostUpdated]);

  useEffect(() => {
    if (!open || !postId) return;
    setPost(initialPost ?? null);
    setComments([]);
    setReplyTarget(null);
    setDraft('');
    setDraftImages([]);
    setConfirmDeletePost(false);
    if (bodyScrollerRef.current) {
      bodyScrollerRef.current.scrollTop = 0;
    }
    void loadDetail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, postId, currentUser?.id]);

  useEffect(() => {
    if (
      open &&
      initialPost &&
      post &&
      initialPost.id === post.id &&
      (initialPost.updatedAt !== post.updatedAt || initialPost.shareCount !== post.shareCount)
    ) {
      setPost(initialPost);
    }
  }, [open, initialPost, post]);

  useEffect(() => {
    if (!open || !postId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, postId]);

  useEffect(() => {
    if (open && autoFocusComposer && !loading) {
      const t = window.setTimeout(() => inputRef.current?.focus(), 180);
      return () => window.clearTimeout(t);
    }
  }, [open, autoFocusComposer, loading]);

  useEffect(() => {
    if (!open || loading || (!focusCommentId && !focusReplyId)) return;
    const targetId = focusReplyId || focusCommentId || null;
    if (!targetId) return;
    const t = window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>(
        `[data-hl-comment-id="${CSS.escape(targetId)}"]`,
      );
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedId(targetId);
        window.setTimeout(() => setHighlightedId((cur) => (cur === targetId ? null : cur)), 2400);
      }
    }, 150);
    return () => window.clearTimeout(t);
  }, [open, loading, focusCommentId, focusReplyId, comments.length]);

  usePageView('sheet_highlight_detail', {
    pageType: 'sheet',
    active: open && Boolean(postId),
  });

  if (!open || !postId) return null;

  const handleTogglePostLike = async () => {
    if (!post) return;
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    try {
      const res = await highlightsApi.togglePostLike(post.id);
      const next = { ...post, likedByMe: res.liked, likeCount: res.likeCount };
      setPost(next);
      onPostUpdated(next);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleTogglePin = async () => {
    if (!post) return;
    try {
      const res = await highlightsApi.togglePinPost(post.id);
      const next = { ...post, pinned: res.pinned, pinnedAt: res.pinnedAt };
      setPost(next);
      onPostUpdated(next);
      onToast(res.pinned ? '已置顶该集锦' : '已取消置顶');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleConfirmDeletePost = async () => {
    if (!post) return;
    try {
      await highlightsApi.deletePost(post.id);
      onPostDeleted(post.id);
      onClose();
      onToast('集锦已删除');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    }
  };

  const handlePickCommentImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setUploadingImages(true);
    try {
      const { uploaded, errors } = await uploadCommentImageFiles(files, draftImages.length);
      if (uploaded.length > 0) {
        setDraftImages((prev) => [...prev, ...uploaded].slice(0, COMMENT_IMAGE_MAX_COUNT));
      }
      if (errors.length > 0) onToast(errors[0]);
    } finally {
      setUploadingImages(false);
    }
  };

  const handleSend = async () => {
    if (!post || submitting) return;
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const text = draft.trim();
    if (!text && draftImages.length === 0) {
      onToast('请输入锐评内容或附带图片');
      return;
    }
    setSubmitting(true);
    try {
      if (replyTarget) {
        const res = await highlightsApi.addReply(replyTarget.commentId, {
          content: text,
          anonymous,
          replyToUserId: replyTarget.replyToUserId,
          replyToNickname: replyTarget.replyToNickname,
          images: draftImages.length > 0 ? draftImages : undefined,
        });
        setComments((prev) =>
          prev.map((c) =>
            c.id === replyTarget.commentId ? { ...c, replies: [...c.replies, res.reply] } : c,
          ),
        );
        const nextPost = { ...post, commentCount: res.commentCount };
        setPost(nextPost);
        onPostUpdated(nextPost);
      } else {
        const res = await highlightsApi.addComment(post.id, {
          content: text,
          anonymous,
          images: draftImages.length > 0 ? draftImages : undefined,
        });
        setComments((prev) => [res.comment, ...prev]);
        const nextPost = { ...post, commentCount: res.commentCount };
        setPost(nextPost);
        onPostUpdated(nextPost);
      }
      setDraft('');
      setDraftImages([]);
      setReplyTarget(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '发送失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleCommentLike = async (commentId: string) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    try {
      const res = await highlightsApi.toggleCommentLike(commentId);
      setComments((prev) =>
        prev.map((c) =>
          c.id === commentId ? { ...c, likedByMe: res.liked, likeCount: res.likeCount } : c,
        ),
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      const res = await highlightsApi.deleteComment(commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      if (post) {
        const nextPost = { ...post, commentCount: res.commentCount };
        setPost(nextPost);
        onPostUpdated(nextPost);
      }
      onToast('评论已删除');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    }
  };

  const handleToggleReplyLike = async (commentId: string, replyId: string) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    try {
      const res = await highlightsApi.toggleReplyLike(replyId);
      setComments((prev) =>
        prev.map((c) =>
          c.id === commentId
            ? {
                ...c,
                replies: c.replies.map((r) =>
                  r.id === replyId ? { ...r, likedByMe: res.liked, likeCount: res.likeCount } : r,
                ),
              }
            : c,
        ),
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleDeleteReply = async (commentId: string, replyId: string) => {
    try {
      const res = await highlightsApi.deleteReply(replyId);
      setComments((prev) =>
        prev.map((c) =>
          c.id === commentId ? { ...c, replies: c.replies.filter((r) => r.id !== replyId) } : c,
        ),
      );
      if (post) {
        const nextPost = { ...post, commentCount: res.commentCount };
        setPost(nextPost);
        onPostUpdated(nextPost);
      }
      onToast('回复已删除');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    }
  };

  const isEdited = Boolean(post && post.updatedAt && post.updatedAt !== post.createdAt);

  const notePage = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="集锦笔记详情"
      data-overlay-page="true"
      data-testid="highlight-note-detail"
      onTouchStart={(e) => {
        const t = e.touches[0];
        if (!t) return;
        const scroller = bodyScrollerRef.current;
        const atTop = !scroller || scroller.scrollTop <= 2;
        const atBottom =
          !scroller || scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
        touchStartRef.current = { x: t.clientX, y: t.clientY, atTop, atBottom };
      }}
      onTouchEnd={(e) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        const t = e.changedTouches[0];
        if (!start || !t) return;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (start.x <= 24 && dx > 72 && dx > absY * 1.6) {
          onClose();
          return;
        }
        // Overscroll vertical swipe at top/bottom edge switches prev/next post
        if (absY > 72 && absY > absX * 1.5 && onNavigatePost) {
          if (dy < -72 && start.atBottom && nextPost) {
            onNavigatePost(nextPost);
          } else if (dy > 72 && start.atTop && prevPost) {
            onNavigatePost(prevPost);
          }
        }
      }}
      className="fixed inset-0 z-[60] bg-white sm:bg-black/45 flex justify-center"
    >
      <div className="w-full max-w-[480px] h-full bg-white flex flex-col overflow-hidden sm:shadow-2xl">
        {/* Xiaohongshu Sticky Top Header Bar */}
        <HighlightNoteHeader
          post={post}
          currentUser={currentUser}
          onClose={onClose}
          onViewActivity={onViewActivity}
          onRequestEdit={onRequestEdit}
          onTogglePin={() => void handleTogglePin()}
          onRequestDelete={() => setConfirmDeletePost(true)}
          onOpenShare={onOpenShare}
        />

        {/* Inline Delete Confirm */}
        {confirmDeletePost && (
          <div className="mx-3.5 mt-2.5 rounded-2xl bg-[#FEF2F2] ring-1 ring-[#C60100]/20 px-3.5 py-2.5 flex items-center justify-between gap-2 shrink-0">
            <span className="text-[12.5px] font-medium text-[#991B1B]">
              删除后图片、视频与评论将永久清空，确定删除？
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmDeletePost(false)}
                className="h-7 px-2.5 rounded-lg bg-white text-[12px] font-medium text-[#374151]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeletePost()}
                className="h-7 px-2.5 rounded-lg bg-[#C60100] text-[12px] font-semibold text-white"
              >
                确认删除
              </button>
            </div>
          </div>
        )}

        {/* Main Scrollable Xiaohongshu Note Body */}
        <div ref={bodyScrollerRef} className="flex-1 min-h-0 overflow-y-auto app-scroll bg-white">
          {loadError && !post ? (
            <div className="py-16 text-center text-[13.5px] text-[#6B7280]">{loadError}</div>
          ) : post ? (
            <>
              {/* Full-width Swipeable Media Carousel */}
              {post.media.length > 0 && (
                <HighlightNoteCarousel
                  media={post.media}
                  onOpenFullscreen={(idx) => onOpenMedia(post, idx)}
                />
              )}

              {/* Editorial Note Copy */}
              <div className="px-4 pt-3.5 pb-4">
                {post.title && (
                  <h1 className="text-[17.5px] font-bold text-[#141518] leading-snug tracking-[-0.015em] break-words">
                    {post.title}
                  </h1>
                )}
                {post.content && (
                  <p
                    className={`${
                      post.title ? 'mt-2' : ''
                    } text-[14.5px] text-[#2C2C2E] leading-[1.68] whitespace-pre-wrap break-words`}
                  >
                    {post.content}
                  </p>
                )}

                {post.linkedPlayers.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {post.linkedPlayers.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onSelectPlayer(p.id);
                        }}
                        className="px-2.5 py-0.5 rounded-full bg-[#F5F6F8] hover:bg-[#FEF0F0] text-[#374151] hover:text-[#C60100] text-[12px] font-medium transition-colors"
                      >
                        @{p.nickname}
                      </button>
                    ))}
                  </div>
                )}

                <p className="mt-3 text-[11.5px] text-[#9CA3AF] tabular-nums">
                  {formatNotificationTime(post.createdAt)}
                  {isEdited ? ' · 已编辑' : ''}
                </p>
              </div>

              <div className="h-px mx-4 bg-black/[0.06]" />

              {/* Flat White Xiaohongshu Comments Section (Zero Card Boxes) */}
              <div ref={commentsSectionRef} className="px-4 pt-3.5 pb-6 bg-white">
                <HighlightCommentsList
                  comments={comments}
                  totalCount={post.commentCount}
                  loading={loading}
                  highlightedId={highlightedId}
                  onToggleCommentLike={(cid) => void handleToggleCommentLike(cid)}
                  onDeleteComment={(cid) => void handleDeleteComment(cid)}
                  onToggleReplyLike={(cid, rid) => void handleToggleReplyLike(cid, rid)}
                  onDeleteReply={(cid, rid) => void handleDeleteReply(cid, rid)}
                  onSelectReplyTarget={(target) => {
                    setReplyTarget(target);
                    window.requestAnimationFrame(() => inputRef.current?.focus());
                  }}
                />

                {/* Seamless Prev / Next Post Switcher Footer */}
                {(prevPost || nextPost) && onNavigatePost && (
                  <div className="mt-6 pt-3 border-t border-black/[0.05] flex items-center justify-between gap-2 text-[12px]">
                    {prevPost ? (
                      <button
                        type="button"
                        onClick={() => onNavigatePost(prevPost)}
                        className="text-[#8E8E93] hover:text-[#141518] truncate max-w-[46%] text-left"
                      >
                        ↑ 上一条：{prevPost.title || prevPost.content || prevPost.authorNickname}
                      </button>
                    ) : (
                      <span />
                    )}
                    {nextPost ? (
                      <button
                        type="button"
                        onClick={() => onNavigatePost(nextPost)}
                        className="text-[#C60100] font-medium hover:underline truncate max-w-[48%] text-right"
                      >
                        继续上滑 / 下一条：{nextPost.title || nextPost.content || nextPost.authorNickname} ↓
                      </button>
                    ) : (
                      <span className="text-[#AEAEB2]">已是最后一条</span>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="py-16 text-center text-[13px] text-[#8E8E93]">加载中…</div>
          )}
        </div>

        {/* Sticky Xiaohongshu Bottom Bar: Input Pill + Mini Like / Comment Icons */}
        {post && (
          <HighlightCommentBar
            inputRef={inputRef}
            draft={draft}
            draftImages={draftImages}
            uploadingImages={uploadingImages}
            anonymous={anonymous}
            submitting={submitting}
            replyTarget={replyTarget}
            likeCount={post.likeCount}
            likedByMe={post.likedByMe}
            commentCount={post.commentCount}
            onDraftChange={setDraft}
            onToggleAnonymous={() => setAnonymous((v) => !v)}
            onCancelReply={() => setReplyTarget(null)}
            onPickImages={(files) => void handlePickCommentImages(files)}
            onRemoveImage={(filename) =>
              setDraftImages((prev) => prev.filter((img) => img.filename !== filename))
            }
            onSend={() => void handleSend()}
            onToggleLike={() => void handleTogglePostLike()}
            onScrollToComments={() =>
              commentsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
          />
        )}
      </div>
    </div>
  );

  return createPortal(notePage, document.body);
};
