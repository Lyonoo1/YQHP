import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useHighlightPostComments } from '../../hooks/useHighlightPostComments';
import { getHighlightsBasePath, highlightsApi } from '../../lib/highlightsApi';
import { usePageView } from '../../lib/track';
import { useOverlayBackGuard } from '../../lib/useOverlayBackGuard';
import { COMMENT_IMAGE_MAX_COUNT } from '../../shared/commentImageRules';
import { buildHighlightMediaUrl, HIGHLIGHT_COMMENT_MAX_LEN } from '../../shared/highlightsRules';
import type { MentionCandidate } from '../../shared/mentionRules';
import type { HighlightPostRecord, PublicPlayer } from '../../shared/types';
import { UnifiedCommentComposerSheet } from '../composer/UnifiedCommentComposerSheet';
import { HighlightDeleteConfirmSheet } from './HighlightDeleteConfirmSheet';
import { HighlightVideoCommentsSheet } from './HighlightVideoCommentsSheet';
import {
  HighlightVideoActionsSheet,
  HighlightVideoBottomBar,
  HighlightVideoBottomOverlay,
  HighlightVideoTopBar,
} from './HighlightVideoFeedChrome';
import { XiaohongshuVideoPlayer } from './XiaohongshuVideoPlayer';

interface HighlightVideoFeedSheetProps {
  open: boolean;
  posts: HighlightPostRecord[];
  initialPostId: string;
  initialPost?: HighlightPostRecord | null;
  focusCommentId?: string;
  focusReplyId?: string;
  currentUser: PublicPlayer | null;
  mentionCandidates: ReadonlyArray<MentionCandidate>;
  onClose: () => void;
  onRequireAuth: () => void;
  onPostUpdated: (post: HighlightPostRecord) => void;
  onPostDeleted: (postId: string) => void;
  onRequestEdit?: (post: HighlightPostRecord) => void;
  onOpenShare: (post: HighlightPostRecord) => void;
  onOpenMentionedUser: (userId: string) => void;
  onNearEnd?: () => void;
  onToast: (msg: string) => void;
}

/**
 * 图 3 小红书沉浸黑底视频贴主视图（z-[65]）：
 * - 上下滑动仅在全站视频贴流内切换，非当前项不拉流仅预加载相邻封面；
 * - 极细拖拽进度条、长按 2.0x 倍速、半屏白底评论抽屉与统一评论输入抽屉。
 */
export const HighlightVideoFeedSheet: React.FC<HighlightVideoFeedSheetProps> = ({
  open,
  posts,
  initialPostId,
  initialPost = null,
  focusCommentId,
  focusReplyId,
  currentUser,
  mentionCandidates,
  onClose,
  onRequireAuth,
  onPostUpdated,
  onPostDeleted,
  onRequestEdit,
  onOpenShare,
  onOpenMentionedUser,
  onNearEnd,
  onToast,
}) => {
  const effectivePosts =
    posts.some((p) => p.id === initialPostId) || !initialPost
      ? posts
      : [initialPost, ...posts];

  const [postIndex, setPostIndex] = useState(0);
  const [muted, setMuted] = useState(false);
  const [expandedText, setExpandedText] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastWheelRef = useRef(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useOverlayBackGuard(open, () => onCloseRef.current());
  usePageView('sheet_highlight_video_feed', { pageType: 'sheet', active: open });

  const activePost = effectivePosts[postIndex] ?? initialPost ?? null;

  const commentState = useHighlightPostComments({
    post: activePost,
    enabled: open && commentsOpen,
    currentUser,
    onRequireAuth,
    onPostUpdated,
    onToast,
  });

  useEffect(() => {
    if (!open) return;
    const idx = effectivePosts.findIndex((p) => p.id === initialPostId);
    setPostIndex(idx >= 0 ? idx : 0);
    setExpandedText(false);
    setActionsOpen(false);
    setConfirmDeleteOpen(false);
    commentState.setComposerOpen(false);
    setCommentsOpen(Boolean(focusCommentId || focusReplyId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialPostId]);

  useEffect(() => {
    if (!open || effectivePosts.length === 0) return;
    if (postIndex >= effectivePosts.length) {
      setPostIndex(Math.max(0, effectivePosts.length - 1));
    }
    if (postIndex >= effectivePosts.length - 2) onNearEnd?.();
  }, [open, postIndex, effectivePosts.length, onNearEnd]);

  useEffect(() => {
    if (!open) return;
    setExpandedText(false);
    const basePath = getHighlightsBasePath();
    for (const idx of [postIndex - 1, postIndex + 1]) {
      const poster = effectivePosts[idx]?.media[0]?.posterFilename;
      if (poster) {
        const img = new Image();
        img.src = buildHighlightMediaUrl(poster, basePath);
      }
    }
  }, [open, postIndex, effectivePosts]);

  useEffect(() => {
    if (!commentsOpen || commentState.loading || (!focusCommentId && !focusReplyId)) return;
    const targetId = focusReplyId || focusCommentId || null;
    if (!targetId) return;
    const t = window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>(
        `[data-hl-comment-id="${CSS.escape(targetId)}"]`,
      );
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedId(targetId);
        window.setTimeout(() => setHighlightedId((c) => (c === targetId ? null : c)), 2400);
      }
    }, 160);
    return () => window.clearTimeout(t);
  }, [commentsOpen, commentState.loading, focusCommentId, focusReplyId, commentState.comments.length]);

  if (!open || !activePost) return null;

  const primaryVideo =
    activePost.media.find((m) => m.kind === 'video') ?? activePost.media[0] ?? null;
  const canEdit = Boolean(
    activePost.canEdit ||
      (currentUser && !activePost.anonymous && activePost.authorId === currentUser.id),
  );
  const canDelete = Boolean(
    activePost.canDelete ||
      canEdit ||
      (currentUser && (currentUser.role === 'admin' || currentUser.role === 'super_admin')),
  );
  const canPin = Boolean(
    activePost.canPin ||
      (currentUser && (currentUser.role === 'admin' || currentUser.role === 'super_admin')),
  );

  const switchPost = (delta: -1 | 1) => {
    const next = postIndex + delta;
    if (next >= 0 && next < effectivePosts.length) setPostIndex(next);
  };

  const handleToggleLike = async () => {
    if (!currentUser) return onRequireAuth();
    try {
      const res = await highlightsApi.togglePostLike(activePost.id);
      onPostUpdated({ ...activePost, likedByMe: res.liked, likeCount: res.likeCount });
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleTogglePin = async () => {
    try {
      const res = await highlightsApi.togglePinPost(activePost.id);
      onPostUpdated({ ...activePost, pinned: res.pinned, pinnedAt: res.pinnedAt });
      onToast(res.pinned ? '已置顶该视频集锦' : '已取消置顶');
      setActionsOpen(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await highlightsApi.deletePost(activePost.id);
      onPostDeleted(activePost.id);
      setConfirmDeleteOpen(false);
      onToast('集锦已删除');
      if (effectivePosts.length <= 1) onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const page = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="集锦视频流"
      data-overlay-page="true"
      data-testid="highlight-video-feed-sheet"
      onTouchStart={(e) => {
        const t = e.touches[0];
        if (t) touchStartRef.current = { x: t.clientX, y: t.clientY };
      }}
      onTouchEnd={(e) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        const t = e.changedTouches[0];
        if (!start || !t || commentsOpen || commentState.composerOpen) return;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        if (start.x <= 24 && dx > 72 && dx > Math.abs(dy) * 1.5) {
          onClose();
          return;
        }
        if (Math.abs(dy) > 68 && Math.abs(dy) > Math.abs(dx) * 1.4) {
          switchPost(dy < 0 ? 1 : -1);
        }
      }}
      onWheel={(e) => {
        if (commentsOpen || commentState.composerOpen || Math.abs(e.deltaY) < 42) return;
        const now = Date.now();
        if (now - lastWheelRef.current < 420) return;
        lastWheelRef.current = now;
        switchPost(e.deltaY > 0 ? 1 : -1);
      }}
      className="fixed inset-0 z-[65] bg-black flex justify-center overflow-hidden"
    >
      <div className="relative w-full max-w-[480px] h-full bg-black flex flex-col overflow-hidden">
        <HighlightVideoTopBar
          muted={muted}
          hasActions={canEdit || canDelete || canPin}
          onClose={onClose}
          onToggleMute={() => setMuted((m) => !m)}
          onOpenShare={() => onOpenShare(activePost)}
          onOpenActions={() => setActionsOpen(true)}
        />

        <div className="relative flex-1 min-h-0">
          {primaryVideo && (
            <XiaohongshuVideoPlayer
              key={primaryVideo.id}
              media={primaryVideo}
              isActive={open && !confirmDeleteOpen}
              muted={muted}
              onMutedFallback={() => setMuted(true)}
            />
          )}

          <HighlightVideoBottomOverlay
            post={activePost}
            expandedText={expandedText}
            mentionCandidates={mentionCandidates}
            onToggleExpand={() => setExpandedText((v) => !v)}
            onOpenAuthor={onOpenMentionedUser}
            onOpenMentionedUser={onOpenMentionedUser}
          />
        </div>

        <HighlightVideoBottomBar
          likedByMe={activePost.likedByMe}
          likeCount={activePost.likeCount}
          commentCount={activePost.commentCount}
          onOpenComposer={() => commentState.openComposer(null)}
          onToggleLike={() => void handleToggleLike()}
          onOpenComments={() => {
            if (activePost.commentCount === 0) commentState.openComposer(null);
            else setCommentsOpen(true);
          }}
        />
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        className="hidden"
        onChange={(e) => {
          void commentState.pickImages(e.target.files);
          e.target.value = '';
        }}
      />

      <HighlightVideoCommentsSheet
        open={commentsOpen}
        comments={commentState.comments}
        totalCount={activePost.commentCount}
        loading={commentState.loading}
        highlightedId={highlightedId}
        mentionCandidates={mentionCandidates}
        onClose={() => setCommentsOpen(false)}
        onOpenComposer={(target) => commentState.openComposer(target ?? null)}
        onMentionClick={onOpenMentionedUser}
        onToggleCommentLike={(cid) => void commentState.toggleCommentLike(cid)}
        onDeleteComment={(cid) => void commentState.deleteComment(cid)}
        onToggleReplyLike={(cid, rid) => void commentState.toggleReplyLike(cid, rid)}
        onDeleteReply={(cid, rid) => void commentState.deleteReply(cid, rid)}
      />

      {commentState.composerOpen && (
        <UnifiedCommentComposerSheet
          ariaLabel={
            commentState.replyTarget
              ? `回复 ${commentState.replyTarget.replyToNickname}`
              : '发表视频锐评'
          }
          placeholder={
            commentState.replyTarget
              ? `回复 @${commentState.replyTarget.replyToNickname}…`
              : '来一句园区神锐评，支持 @球友…'
          }
          maxLength={HIGHLIGHT_COMMENT_MAX_LEN}
          text={commentState.draft}
          images={commentState.draftImages}
          uploadingImageCount={commentState.uploadingCount}
          anonymous={commentState.anonymous}
          submitting={commentState.submitting}
          isAuthenticated={Boolean(currentUser)}
          zIndexClass="z-[80]"
          replyInfo={
            commentState.replyTarget
              ? {
                  nickname: commentState.replyTarget.replyToNickname,
                  excerpt: commentState.replyTarget.quoteContent,
                }
              : null
          }
          mentionCandidates={mentionCandidates}
          onChangeText={commentState.setDraft}
          onClearText={() => commentState.setDraft('')}
          onToggleAnonymous={() => commentState.setAnonymous((v) => !v)}
          onCancelReply={() => commentState.setReplyTarget(null)}
          onTriggerImagePick={() => fileInputRef.current?.click()}
          onSelectSticker={(img) =>
            commentState.setDraftImages((prev) => [...prev, img].slice(0, COMMENT_IMAGE_MAX_COUNT))
          }
          onRemoveImage={(fn) =>
            commentState.setDraftImages((prev) => prev.filter((i) => i.filename !== fn))
          }
          onRequireAuth={onRequireAuth}
          onToast={onToast}
          onSubmit={commentState.submit}
          onClose={() => commentState.setComposerOpen(false)}
        />
      )}

      <HighlightVideoActionsSheet
        open={actionsOpen}
        pinned={activePost.pinned}
        canEdit={canEdit && Boolean(onRequestEdit)}
        canPin={canPin}
        canDelete={canDelete}
        onClose={() => setActionsOpen(false)}
        onEdit={() => {
          setActionsOpen(false);
          onRequestEdit?.(activePost);
        }}
        onTogglePin={() => void handleTogglePin()}
        onDelete={() => {
          setActionsOpen(false);
          setConfirmDeleteOpen(true);
        }}
      />

      <HighlightDeleteConfirmSheet
        open={confirmDeleteOpen}
        deleting={deleting}
        postTitle={activePost.title || activePost.content}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );

  return createPortal(page, document.body);
};
