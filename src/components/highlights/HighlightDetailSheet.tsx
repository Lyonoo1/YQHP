import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { uploadCommentImageFiles } from '../../lib/commentImageUpload';
import { highlightsApi } from '../../lib/highlightsApi';
import { formatNotificationTime } from '../../lib/notificationsGrouping';
import { usePageView } from '../../lib/track';
import { useOverlayBackGuard } from '../../lib/useOverlayBackGuard';
import { COMMENT_IMAGE_MAX_COUNT } from '../../shared/commentImageRules';
import { HIGHLIGHT_COMMENT_MAX_LEN } from '../../shared/highlightsRules';
import type { MentionCandidate } from '../../shared/mentionRules';
import type {
  CommentImageRecord,
  HighlightCommentRecord,
  HighlightPostRecord,
  PublicPlayer,
} from '../../shared/types';
import { RichCommentContent } from '../common/RichCommentContent';
import { UnifiedCommentComposerSheet } from '../composer/UnifiedCommentComposerSheet';
import { HighlightCommentBar } from './HighlightCommentBar';
import {
  HighlightCommentsList,
  type HighlightReplyTarget,
} from './HighlightCommentsList';
import { HighlightDeleteConfirmSheet } from './HighlightDeleteConfirmSheet';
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
  mentionCandidates: ReadonlyArray<MentionCandidate>;
  onClose: () => void;
  onNavigatePost?: (post: HighlightPostRecord) => void;
  onRequireAuth: () => void;
  onPostUpdated: (post: HighlightPostRecord) => void;
  onPostDeleted: (postId: string) => void;
  onRequestEdit?: (post: HighlightPostRecord) => void;
  onOpenMedia: (post: HighlightPostRecord, mediaIndex: number) => void;
  onOpenShare: (post: HighlightPostRecord) => void;
  onOpenMentionedUser: (userId: string) => void;
  onToast: (msg: string) => void;
}

/**
 * 白底图文集锦详情页（z-[60]）：
 * - 上下边缘滑动仅在图文贴间切换；
 * - 删除确认改用统一 BottomSheetModal（HighlightDeleteConfirmSheet）；
 * - 点击正文/评论/顶部作者中的 `@球友` 或作者名不关闭当前帖，直接叠层打开个人页，返回时直回原帖位置；
 * - 底栏点击「说点什么…」或右下角评论图标均直接唤起 UnifiedCommentComposerSheet。
 */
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
  mentionCandidates,
  onClose,
  onNavigatePost,
  onRequireAuth,
  onPostUpdated,
  onPostDeleted,
  onRequestEdit,
  onOpenMedia,
  onOpenShare,
  onOpenMentionedUser,
  onToast,
}) => {
  const [post, setPost] = useState<HighlightPostRecord | null>(initialPost);
  const [comments, setComments] = useState<HighlightCommentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [composerOpen, setComposerOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [draftImages, setDraftImages] = useState<CommentImageRecord[]>([]);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [anonymous, setAnonymous] = useState(false);
  const [replyTarget, setReplyTarget] = useState<HighlightReplyTarget | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmDeletePost, setConfirmDeletePost] = useState(false);
  const [deletingPost, setDeletingPost] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bodyScrollerRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; atTop: boolean; atBottom: boolean } | null>(
    null,
  );
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onPostUpdatedRef = useRef(onPostUpdated);
  onPostUpdatedRef.current = onPostUpdated;

  useOverlayBackGuard(open && Boolean(postId), () => onCloseRef.current());

  const loadDetail = useCallback(async () => {
    if (!postId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await highlightsApi.getPostDetail(postId);
      setPost(res.post);
      setComments(res.comments);
      onPostUpdatedRef.current(res.post);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '帖子加载失败或已被删除');
    } finally {
      setLoading(false);
    }
  }, [postId]);

  useEffect(() => {
    if (!open || !postId) return;
    setPost(initialPost ?? null);
    setComments([]);
    setReplyTarget(null);
    setDraft('');
    setDraftImages([]);
    setConfirmDeletePost(false);
    setComposerOpen(false);
    if (bodyScrollerRef.current) bodyScrollerRef.current.scrollTop = 0;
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
    if (open && autoFocusComposer && !loading && currentUser) {
      setComposerOpen(true);
    }
  }, [open, autoFocusComposer, loading, currentUser]);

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

  const openComposer = (target: HighlightReplyTarget | null = null) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setReplyTarget(target);
    setComposerOpen(true);
  };

  const handleTogglePostLike = async () => {
    if (!post) return;
    if (!currentUser) return onRequireAuth();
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
    setDeletingPost(true);
    try {
      await highlightsApi.deletePost(post.id);
      setConfirmDeletePost(false);
      onPostDeleted(post.id);
      onClose();
      onToast('集锦已删除');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeletingPost(false);
    }
  };

  const handlePickCommentImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    if (!currentUser) return onRequireAuth();
    const batch = Math.min(files.length, COMMENT_IMAGE_MAX_COUNT - draftImages.length);
    if (batch <= 0) return;
    setUploadingCount((c) => c + batch);
    try {
      const { uploaded, errors } = await uploadCommentImageFiles(files, draftImages.length);
      if (uploaded.length > 0) {
        setDraftImages((prev) => [...prev, ...uploaded].slice(0, COMMENT_IMAGE_MAX_COUNT));
      }
      if (errors.length > 0) onToast(errors[0]);
    } finally {
      setUploadingCount((c) => Math.max(0, c - batch));
    }
  };

  const handleSend = async () => {
    if (!post || submitting) return;
    if (!currentUser) return onRequireAuth();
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
      setComposerOpen(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '发送失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleCommentLike = async (commentId: string) => {
    if (!currentUser) return onRequireAuth();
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
    if (!currentUser) return onRequireAuth();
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
      aria-label="集锦图文详情"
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
        if (!start || !t || composerOpen) return;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (start.x <= 24 && dx > 72 && dx > absY * 1.6) {
          onClose();
          return;
        }
        if (absY > 72 && absY > absX * 1.5 && onNavigatePost) {
          if (dy < -72 && start.atBottom && nextPost) onNavigatePost(nextPost);
          else if (dy > 72 && start.atTop && prevPost) onNavigatePost(prevPost);
        }
      }}
      className="fixed inset-0 z-[60] bg-white sm:bg-black/45 flex justify-center"
    >
      <div className="w-full max-w-[480px] h-full bg-white flex flex-col overflow-hidden sm:shadow-2xl">
        <HighlightNoteHeader
          post={post}
          currentUser={currentUser}
          onClose={onClose}
          onViewActivity={onOpenMentionedUser}
          onRequestEdit={onRequestEdit}
          onTogglePin={() => void handleTogglePin()}
          onRequestDelete={() => setConfirmDeletePost(true)}
          onOpenShare={onOpenShare}
        />

        {/* 主体滚动区 */}
        <div ref={bodyScrollerRef} className="flex-1 min-h-0 overflow-y-auto no-scrollbar bg-white">
          {loadError && !post ? (
            <div className="py-16 text-center text-[13.5px] text-[#6B7280]">{loadError}</div>
          ) : post ? (
            <>
              {post.media.length > 0 && (
                <HighlightNoteCarousel
                  media={post.media}
                  onOpenFullscreen={(idx) => onOpenMedia(post, idx)}
                />
              )}

              <div className="px-4 pt-3.5 pb-4">
                {post.title && (
                  <h1 className="text-[17.5px] font-bold text-[#141518] leading-snug tracking-[-0.015em] break-words">
                    <RichCommentContent
                      text={post.title}
                      candidates={mentionCandidates}
                      onMentionClick={(uid) => onOpenMentionedUser(uid)}
                    />
                  </h1>
                )}
                {post.content && (
                  <p
                    className={`${
                      post.title ? 'mt-2' : ''
                    } text-[14.5px] text-[#2C2C2E] leading-[1.68] whitespace-pre-wrap break-words`}
                  >
                    <RichCommentContent
                      text={post.content}
                      candidates={mentionCandidates}
                      onMentionClick={(uid) => onOpenMentionedUser(uid)}
                    />
                  </p>
                )}

                {/* 兼容历史存量已关联球手标签：点击不关闭当前帖，叠层进入个人页 */}
                {post.linkedPlayers.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {post.linkedPlayers.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onOpenMentionedUser(p.id)}
                        className="px-2.5 py-0.5 rounded-full bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#1D4ED8] text-[12px] font-medium transition-colors"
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

              <div className="px-4 pt-3.5 pb-6 bg-white">
                <HighlightCommentsList
                  comments={comments}
                  totalCount={post.commentCount}
                  loading={loading}
                  highlightedId={highlightedId}
                  mentionCandidates={mentionCandidates}
                  onMentionClick={(uid) => onOpenMentionedUser(uid)}
                  onToggleCommentLike={(cid) => void handleToggleCommentLike(cid)}
                  onDeleteComment={(cid) => void handleDeleteComment(cid)}
                  onToggleReplyLike={(cid, rid) => void handleToggleReplyLike(cid, rid)}
                  onDeleteReply={(cid, rid) => void handleDeleteReply(cid, rid)}
                  onSelectReplyTarget={(target) => openComposer(target)}
                />
              </div>
            </>
          ) : (
            <div className="py-16 text-center text-[13px] text-[#8E8E93]">加载中…</div>
          )}
        </div>

        {/* 底栏：点输入框或右下角评论图标均直接唤起统一评论抽屉 */}
        {post && (
          <HighlightCommentBar
            draftPreview={draft}
            likeCount={post.likeCount}
            likedByMe={post.likedByMe}
            commentCount={post.commentCount}
            onOpenComposer={() => openComposer(replyTarget)}
            onToggleLike={() => void handleTogglePostLike()}
          />
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        className="hidden"
        onChange={(e) => {
          void handlePickCommentImages(e.target.files);
          e.target.value = '';
        }}
      />

      {composerOpen && (
        <UnifiedCommentComposerSheet
          ariaLabel={replyTarget ? `回复 ${replyTarget.replyToNickname}` : '发表集锦锐评'}
          placeholder={
            replyTarget ? `回复 @${replyTarget.replyToNickname}…` : '来一句园区神锐评，支持 @球友…'
          }
          maxLength={HIGHLIGHT_COMMENT_MAX_LEN}
          text={draft}
          images={draftImages}
          uploadingImageCount={uploadingCount}
          anonymous={anonymous}
          submitting={submitting}
          isAuthenticated={Boolean(currentUser)}
          zIndexClass="z-[75]"
          replyInfo={
            replyTarget
              ? { nickname: replyTarget.replyToNickname, excerpt: replyTarget.quoteContent }
              : null
          }
          mentionCandidates={mentionCandidates}
          onChangeText={setDraft}
          onClearText={() => setDraft('')}
          onToggleAnonymous={() => setAnonymous((v) => !v)}
          onCancelReply={() => setReplyTarget(null)}
          onTriggerImagePick={() => fileInputRef.current?.click()}
          onSelectSticker={(img) =>
            setDraftImages((prev) => [...prev, img].slice(0, COMMENT_IMAGE_MAX_COUNT))
          }
          onRemoveImage={(fn) => setDraftImages((prev) => prev.filter((i) => i.filename !== fn))}
          onRequireAuth={onRequireAuth}
          onToast={onToast}
          onSubmit={handleSend}
          onClose={() => setComposerOpen(false)}
        />
      )}

      <HighlightDeleteConfirmSheet
        open={confirmDeletePost}
        deleting={deletingPost}
        postTitle={post?.title || post?.content}
        onCancel={() => setConfirmDeletePost(false)}
        onConfirm={() => void handleConfirmDeletePost()}
      />
    </div>
  );

  return createPortal(notePage, document.body);
};
