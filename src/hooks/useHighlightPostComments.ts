import { useCallback, useEffect, useRef, useState } from 'react';
import { uploadCommentImageFiles } from '../lib/commentImageUpload';
import { highlightsApi } from '../lib/highlightsApi';
import { COMMENT_IMAGE_MAX_COUNT } from '../shared/commentImageRules';
import type {
  CommentImageRecord,
  HighlightCommentRecord,
  HighlightPostRecord,
  PublicPlayer,
} from '../shared/types';
import type { HighlightReplyTarget } from '../components/highlights/HighlightCommentsList';

interface UseHighlightPostCommentsOptions {
  post: HighlightPostRecord | null;
  enabled: boolean;
  currentUser: PublicPlayer | null;
  onRequireAuth: () => void;
  onPostUpdated: (post: HighlightPostRecord) => void;
  onToast: (msg: string) => void;
}

/**
 * 封装集锦帖子的评论加载、点赞、删除与统一评论/回复草稿发送逻辑（供视频流与图文详情复用）。
 */
export function useHighlightPostComments({
  post,
  enabled,
  currentUser,
  onRequireAuth,
  onPostUpdated,
  onToast,
}: UseHighlightPostCommentsOptions) {
  const [comments, setComments] = useState<HighlightCommentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [draftImages, setDraftImages] = useState<CommentImageRecord[]>([]);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [anonymous, setAnonymous] = useState(false);
  const [replyTarget, setReplyTarget] = useState<HighlightReplyTarget | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const postId = post?.id ?? null;
  const onPostUpdatedRef = useRef(onPostUpdated);
  onPostUpdatedRef.current = onPostUpdated;
  const reqSeqRef = useRef(0);
  const prevPostIdRef = useRef<string | null>(null);

  const reload = useCallback(async () => {
    if (!postId) return;
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const res = await highlightsApi.getPostDetail(postId);
      if (seq !== reqSeqRef.current) return;
      setComments(res.comments);
      onPostUpdatedRef.current(res.post);
    } catch {
      // ignore transient error
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [postId]);

  useEffect(() => {
    if (prevPostIdRef.current !== postId) {
      prevPostIdRef.current = postId;
      setComments([]);
    }
    if (enabled && postId) {
      void reload();
    }
  }, [enabled, postId, reload]);

  const openComposer = useCallback(
    (target: HighlightReplyTarget | null = null) => {
      if (!currentUser) {
        onRequireAuth();
        return;
      }
      setReplyTarget(target);
      setComposerOpen(true);
    },
    [currentUser, onRequireAuth],
  );

  const pickImages = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      if (!currentUser) {
        onRequireAuth();
        return;
      }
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
    },
    [currentUser, draftImages.length, onRequireAuth, onToast],
  );

  const submit = useCallback(async () => {
    if (!post) return;
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const clean = draft.trim();
    if (submitting || uploadingCount > 0 || (!clean && draftImages.length === 0)) return;
    setSubmitting(true);
    try {
      if (replyTarget) {
        const res = await highlightsApi.addReply(replyTarget.commentId, {
          content: clean,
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
        onPostUpdated({ ...post, commentCount: res.commentCount });
      } else {
        const res = await highlightsApi.addComment(post.id, {
          content: clean,
          anonymous,
          images: draftImages.length > 0 ? draftImages : undefined,
        });
        setComments((prev) => [res.comment, ...prev]);
        onPostUpdated({ ...post, commentCount: res.commentCount });
      }
      setDraft('');
      setDraftImages([]);
      setReplyTarget(null);
      setComposerOpen(false);
      onToast(anonymous ? '已匿名发布评论' : '评论发布成功');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '发送失败');
    } finally {
      setSubmitting(false);
    }
  }, [
    post,
    currentUser,
    draft,
    submitting,
    uploadingCount,
    draftImages,
    replyTarget,
    anonymous,
    onRequireAuth,
    onPostUpdated,
    onToast,
  ]);

  const toggleCommentLike = useCallback(
    async (cid: string) => {
      if (!currentUser) return onRequireAuth();
      try {
        const res = await highlightsApi.toggleCommentLike(cid);
        setComments((prev) =>
          prev.map((c) =>
            c.id === cid ? { ...c, likedByMe: res.liked, likeCount: res.likeCount } : c,
          ),
        );
      } catch (err) {
        onToast(err instanceof Error ? err.message : '操作失败');
      }
    },
    [currentUser, onRequireAuth, onToast],
  );

  const deleteComment = useCallback(
    async (cid: string) => {
      if (!post) return;
      try {
        const res = await highlightsApi.deleteComment(cid);
        setComments((prev) => prev.filter((c) => c.id !== cid));
        onPostUpdated({ ...post, commentCount: res.commentCount });
        onToast('评论已删除');
      } catch (err) {
        onToast(err instanceof Error ? err.message : '删除失败');
      }
    },
    [post, onPostUpdated, onToast],
  );

  const toggleReplyLike = useCallback(
    async (cid: string, rid: string) => {
      if (!currentUser) return onRequireAuth();
      try {
        const res = await highlightsApi.toggleReplyLike(rid);
        setComments((prev) =>
          prev.map((c) =>
            c.id === cid
              ? {
                  ...c,
                  replies: c.replies.map((r) =>
                    r.id === rid ? { ...r, likedByMe: res.liked, likeCount: res.likeCount } : r,
                  ),
                }
              : c,
          ),
        );
      } catch (err) {
        onToast(err instanceof Error ? err.message : '操作失败');
      }
    },
    [currentUser, onRequireAuth, onToast],
  );

  const deleteReply = useCallback(
    async (cid: string, rid: string) => {
      if (!post) return;
      try {
        const res = await highlightsApi.deleteReply(rid);
        setComments((prev) =>
          prev.map((c) =>
            c.id === cid ? { ...c, replies: c.replies.filter((r) => r.id !== rid) } : c,
          ),
        );
        onPostUpdated({ ...post, commentCount: res.commentCount });
        onToast('回复已删除');
      } catch (err) {
        onToast(err instanceof Error ? err.message : '删除失败');
      }
    },
    [post, onPostUpdated, onToast],
  );

  return {
    comments,
    loading,
    composerOpen,
    setComposerOpen,
    draft,
    setDraft,
    draftImages,
    setDraftImages,
    uploadingCount,
    anonymous,
    setAnonymous,
    replyTarget,
    setReplyTarget,
    submitting,
    openComposer,
    pickImages,
    submit,
    toggleCommentLike,
    deleteComment,
    toggleReplyLike,
    deleteReply,
  };
}
