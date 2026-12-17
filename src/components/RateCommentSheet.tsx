import React, { useCallback, useRef, useState } from 'react';
import { useImagePickerGuard } from '../hooks/useImagePickerGuard';
import { api } from '../lib/api';
import { uploadCommentImageFiles } from '../lib/commentImageUpload';
import { shouldBlockOverlayDismiss } from '../lib/composerState';
import { track, usePageView } from '../lib/track';
import { COMMENT_IMAGE_MAX_COUNT } from '../shared/commentImageRules';
import {
  applyQuickCommentSentence,
  expandHotCommentTagToSentence,
  getCommentInputPlaceholder,
  sampleHotCommentTags,
} from '../shared/hotCommentTags';
import type { MentionCandidate } from '../shared/mentionRules';
import type {
  CommentImageRecord,
  PlayerPatchResponse,
  PlayerSummary,
  PublicPlayer,
} from '../shared/types';
import { UnifiedCommentComposerSheet } from './composer/UnifiedCommentComposerSheet';
import { SingleLineQuickTagsBar } from './SingleLineQuickTagsBar';

interface RateCommentSheetProps {
  player: PlayerSummary;
  players?: PlayerSummary[];
  currentUser: PublicPlayer | null;
  currentDate?: string;
  autoFocusComment?: boolean;
  onClose: () => void;
  onRequireAuth: () => void;
  onPatchUpdate: (patch: PlayerPatchResponse) => void;
  onToast: (msg: string) => void;
}

/**
 * 评分卡片快捷评论底部抽屉：统一复用 UnifiedCommentComposerSheet，支持表情包、GIF 动图与 `@球友`。
 */
export const RateCommentSheet: React.FC<RateCommentSheetProps> = ({
  player,
  players = [],
  currentUser,
  currentDate = '',
  autoFocusComment = true,
  onClose,
  onRequireAuth,
  onPatchUpdate,
  onToast,
}) => {
  usePageView('sheet_rate_comment', { pageType: 'sheet', props: { player_id: player.id } });

  const isSelfCard = Boolean(currentUser && currentUser.id === player.id);

  const [commentText, setCommentText] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadedImages, setUploadedImages] = useState<CommentImageRecord[]>([]);
  const [uploadingImageCount, setUploadingImageCount] = useState(0);
  const placeholderText = isSelfCard
    ? `给 ${player.nickname} 留下一句场边回应或复盘...`
    : getCommentInputPlaceholder(player.id, currentDate);
  const [quickTags, setQuickTags] = useState<string[]>(() =>
    sampleHotCommentTags({ count: 6, stars: player.myStars ?? null }),
  );
  const [autoQuickPick, setAutoQuickPick] = useState<{ tag: string; sentence: string } | null>(
    null,
  );
  const [shuffleSpin, setShuffleSpin] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const viewportSyncRef = useRef<(() => void) | null>(null);
  const seenTagsRef = useRef<Set<string>>(new Set(quickTags));
  const recentSentencesRef = useRef<Set<string>>(new Set());
  const commentTextRef = useRef(commentText);
  commentTextRef.current = commentText;
  const autoQuickPickRef = useRef(autoQuickPick);
  autoQuickPickRef.current = autoQuickPick;
  const playerMyStarsRef = useRef(player.myStars ?? null);
  playerMyStarsRef.current = player.myStars ?? null;

  const handleViewportResync = useCallback(() => {
    viewportSyncRef.current?.();
  }, []);

  const { isPickingImage, triggerFilePick, markFileChangeHandled } = useImagePickerGuard({
    fileInputRef,
    onViewportResync: handleViewportResync,
  });

  const handleTriggerImagePick = useCallback(() => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (uploadedImages.length + uploadingImageCount >= COMMENT_IMAGE_MAX_COUNT) {
      onToast(`每条评论最多上传 ${COMMENT_IMAGE_MAX_COUNT} 张图片或表情`);
      return;
    }
    triggerFilePick();
  }, [currentUser, onRequireAuth, uploadedImages.length, uploadingImageCount, onToast, triggerFilePick]);

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    const hasFiles = Boolean(files && files.length > 0);
    markFileChangeHandled(hasFiles);
    if (!files || files.length === 0) {
      viewportSyncRef.current?.();
      return;
    }
    const remaining = Math.max(
      0,
      COMMENT_IMAGE_MAX_COUNT - uploadedImages.length - uploadingImageCount,
    );
    const batchCount = Math.min(files.length, remaining);
    if (batchCount <= 0) {
      e.target.value = '';
      viewportSyncRef.current?.();
      return;
    }
    setUploadingImageCount((c) => c + batchCount);
    try {
      const { uploaded, errors } = await uploadCommentImageFiles(files, uploadedImages.length);
      if (uploaded.length > 0) {
        setUploadedImages((prev) => [...prev, ...uploaded].slice(0, COMMENT_IMAGE_MAX_COUNT));
      }
      if (errors.length > 0) onToast(errors[0]);
    } finally {
      setUploadingImageCount((c) => Math.max(0, c - batchCount));
      e.target.value = '';
      viewportSyncRef.current?.();
    }
  };

  const handleShuffleTags = useCallback(() => {
    const next = sampleHotCommentTags({
      count: 6,
      stars: playerMyStarsRef.current,
      exclude: seenTagsRef.current,
    });
    for (const tag of next) seenTagsRef.current.add(tag);
    if (seenTagsRef.current.size > 260) seenTagsRef.current = new Set(next);
    setQuickTags(next);
    setShuffleSpin(true);
    window.setTimeout(() => setShuffleSpin(false), 320);
  }, []);

  const handlePickTag = useCallback((tag: string) => {
    track('rating_quicktag_use', { surface: 'composer', tag });
    const prevAuto = autoQuickPickRef.current;
    const prevText = commentTextRef.current;
    const sentence = expandHotCommentTagToSentence(tag, {
      stars: playerMyStarsRef.current,
      previousSentence: prevAuto?.tag === tag ? prevAuto.sentence : null,
      excludeSentences: recentSentencesRef.current,
      rng: Math.random,
    });
    recentSentencesRef.current.add(sentence);
    if (recentSentencesRef.current.size > 40) {
      recentSentencesRef.current = new Set([sentence]);
    }
    const lastAuto = prevAuto && prevText.trim() === prevAuto.sentence ? prevAuto.sentence : null;
    const nextText = applyQuickCommentSentence(prevText, sentence, lastAuto, 200);
    setCommentText(nextText);
    setAutoQuickPick(nextText.trim() === sentence.trim() ? { tag, sentence } : null);
    inputRef.current?.focus();
  }, []);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const trimmed = commentText.trim();
    if (submitting || uploadingImageCount > 0 || (!trimmed && uploadedImages.length === 0)) return;

    setSubmitting(true);
    try {
      const patch = await api.addCommentCompact(
        player.id,
        trimmed,
        anonymous,
        uploadedImages.length > 0 ? uploadedImages : undefined,
      );
      onPatchUpdate(patch);
      onToast(anonymous ? '已匿名发布评论' : '评论发布成功');
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '发布失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  const dismissBlocked = shouldBlockOverlayDismiss(
    { isPickingImage },
    { submitting, uploadingImageCount },
  );
  const activeQuickTag =
    autoQuickPick && commentText.trim() === autoQuickPick.sentence ? autoQuickPick.tag : null;
  const mentionCandidates: MentionCandidate[] = players;

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        className="hidden"
        onChange={handleImageFileChange}
      />
      <UnifiedCommentComposerSheet
        ariaLabel={`评论 ${player.nickname}`}
        placeholder={placeholderText}
        maxLength={200}
        text={commentText}
        images={uploadedImages}
        uploadingImageCount={uploadingImageCount}
        anonymous={anonymous}
        submitting={submitting}
        dismissDisabled={dismissBlocked}
        isAuthenticated={Boolean(currentUser)}
        autoFocus={autoFocusComment}
        zIndexClass="z-[55]"
        mentionCandidates={mentionCandidates}
        submitLabel={!currentUser ? '登录并发布' : '发布'}
        topSlot={
          <SingleLineQuickTagsBar
            tags={quickTags}
            activeTag={activeQuickTag}
            shuffleSpin={shuffleSpin}
            onShuffle={handleShuffleTags}
            onPickTag={handlePickTag}
          />
        }
        inputRef={inputRef}
        viewportSyncRef={viewportSyncRef}
        onChangeText={(next) => {
          setCommentText(next);
          if (autoQuickPick && next.trim() !== autoQuickPick.sentence) {
            setAutoQuickPick(null);
          }
        }}
        onClearText={() => {
          setCommentText('');
          setAutoQuickPick(null);
        }}
        onToggleAnonymous={() => setAnonymous((prev) => !prev)}
        onTriggerImagePick={handleTriggerImagePick}
        onSelectSticker={(img) =>
          setUploadedImages((prev) => [...prev, img].slice(0, COMMENT_IMAGE_MAX_COUNT))
        }
        onRemoveImage={(filename) =>
          setUploadedImages((prev) => prev.filter((img) => img.filename !== filename))
        }
        onRequireAuth={onRequireAuth}
        onToast={onToast}
        onSubmit={handleSubmit}
        onClose={onClose}
      />
    </>
  );
};
