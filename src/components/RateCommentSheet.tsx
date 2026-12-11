import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, ImagePlus, X } from 'lucide-react';
import { api } from '../lib/api';
import { uploadCommentImageFiles } from '../lib/commentImageUpload';
import { track, usePageView } from '../lib/track';
import {
  getComposerKeyboardPaddingBottom,
  isIOSDevice,
  isStandalonePWA,
} from '../lib/visualViewport';
import { COMMENT_IMAGE_MAX_COUNT } from '../shared/commentImageRules';
import {
  applyQuickCommentSentence,
  expandHotCommentTagToSentence,
  getCommentInputPlaceholder,
  sampleHotCommentTags,
} from '../shared/hotCommentTags';
import type {
  CommentImageRecord,
  PlayerPatchResponse,
  PlayerSummary,
  PublicPlayer,
} from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
import { CommentComposerImageStrip } from './CommentImageGrid';
import { SingleLineQuickTagsBar } from './SingleLineQuickTagsBar';

interface RateCommentSheetProps {
  player: PlayerSummary;
  currentUser: PublicPlayer | null;
  currentDate?: string;
  autoFocusComment?: boolean;
  onClose: () => void;
  onRequireAuth: () => void;
  onPatchUpdate: (patch: PlayerPatchResponse) => void;
  onToast: (msg: string) => void;
}

/**
 * 轻量级原生评论输入弹窗：贴合底部弹出评论输入框，与详情页评论体验一致，
 * 点击卡片空白评论栏即直接唤起输入 + 快捷热词 + 匿名开关 + 一键发送。
 */
export const RateCommentSheet: React.FC<RateCommentSheetProps> = ({
  player,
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
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isComposing, setIsComposing] = useState(false);
  const isIOS = useMemo(() => isIOSDevice(), []);
  const isStandalone = useMemo(() => isStandalonePWA(), []);
  const isComposerKeyboardActive =
    isKeyboardOpen || (isFocused && isIOS && !isStandalone);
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
  const seenTagsRef = useRef<Set<string>>(new Set(quickTags));
  const recentSentencesRef = useRef<Set<string>>(new Set());

  useLayoutEffect(() => {
    if (!autoFocusComment) return;
    inputRef.current?.focus();
  }, [autoFocusComment]);

  useEffect(() => {
    if (!autoFocusComment) return;
    const timer = window.setTimeout(() => {
      if (document.activeElement !== inputRef.current) {
        inputRef.current?.focus();
      }
    }, 140);
    return () => window.clearTimeout(timer);
  }, [autoFocusComment]);

  const trimmedComment = commentText.trim();
  const canSubmit =
    !submitting &&
    uploadingImageCount === 0 &&
    (trimmedComment.length > 0 || uploadedImages.length > 0);

  const handleTriggerImagePick = () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (uploadedImages.length + uploadingImageCount >= COMMENT_IMAGE_MAX_COUNT) {
      onToast(`每条评论最多上传 ${COMMENT_IMAGE_MAX_COUNT} 张图片`);
      return;
    }
    inputRef.current?.blur();
    fileInputRef.current?.click();
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const remaining = Math.max(
      0,
      COMMENT_IMAGE_MAX_COUNT - uploadedImages.length - uploadingImageCount,
    );
    const batchCount = Math.min(files.length, remaining);
    if (batchCount <= 0) {
      e.target.value = '';
      return;
    }
    setUploadingImageCount((c) => c + batchCount);
    try {
      const { uploaded, errors } = await uploadCommentImageFiles(
        files,
        uploadedImages.length,
      );
      if (uploaded.length > 0) {
        setUploadedImages((prev) =>
          [...prev, ...uploaded].slice(0, COMMENT_IMAGE_MAX_COUNT),
        );
      }
      if (errors.length > 0) {
        onToast(errors[0]);
      }
    } finally {
      setUploadingImageCount((c) => Math.max(0, c - batchCount));
      e.target.value = '';
    }
  };

  const handleShuffleTags = () => {
    const next = sampleHotCommentTags({
      count: 6,
      stars: player.myStars ?? null,
      exclude: seenTagsRef.current,
    });
    for (const tag of next) {
      seenTagsRef.current.add(tag);
    }
    if (seenTagsRef.current.size > 260) {
      seenTagsRef.current = new Set(next);
    }
    setQuickTags(next);
    setShuffleSpin(true);
    window.setTimeout(() => setShuffleSpin(false), 320);
  };

  const handlePickTag = (tag: string) => {
    track('rating_quicktag_use', { surface: 'composer', tag });
    const sentence = expandHotCommentTagToSentence(tag, {
      stars: player.myStars ?? null,
      previousSentence: autoQuickPick?.tag === tag ? autoQuickPick.sentence : null,
      excludeSentences: recentSentencesRef.current,
      rng: Math.random,
    });
    recentSentencesRef.current.add(sentence);
    if (recentSentencesRef.current.size > 40) {
      recentSentencesRef.current = new Set([sentence]);
    }
    const lastAuto =
      autoQuickPick && commentText.trim() === autoQuickPick.sentence
        ? autoQuickPick.sentence
        : null;
    const nextText = applyQuickCommentSentence(commentText, sentence, lastAuto, 200);
    setCommentText(nextText);
    setAutoQuickPick(nextText.trim() === sentence.trim() ? { tag, sentence } : null);
    inputRef.current?.focus();
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (!canSubmit) return;

    setSubmitting(true);
    try {
      const patch = await api.addCommentCompact(
        player.id,
        trimmedComment,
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

  return (
    <BottomSheetModal
      ariaLabel={`评论 ${player.nickname}`}
      onClose={onClose}
      showHandle={false}
      dragDisabled
      dismissDisabled={submitting}
      onKeyboardChange={setIsKeyboardOpen}
      zIndexClass="z-[55]"
      panelClassName="relative w-full max-w-[480px] bg-white rounded-t-[16px] sm:rounded-[16px] shadow-[0_-10px_36px_rgba(15,23,42,0.16)] flex flex-col overflow-hidden"
    >
      <form
        onSubmit={handleSubmit}
        className="px-3.5 pt-3 pb-2.5 space-y-2.5 overflow-y-auto"
        style={{
          paddingBottom: getComposerKeyboardPaddingBottom(
            isComposerKeyboardActive,
            isIOS,
            10,
            isStandalone,
          ),
        }}
      >
        {/* Strict Single-Line Hot Comment Tags (zero wrap, zero horizontal scroll) */}
        <SingleLineQuickTagsBar
          tags={quickTags}
          activeTag={
            autoQuickPick && commentText.trim() === autoQuickPick.sentence
              ? autoQuickPick.tag
              : null
          }
          shuffleSpin={shuffleSpin}
          onShuffle={handleShuffleTags}
          onPickTag={handlePickTag}
        />

        {/* Native-Style Comment Input Box */}
        <div className="relative rounded-[12px] bg-[#F5F6F8] border border-transparent focus-within:border-[#C60100]/45 focus-within:bg-white transition-colors px-3 py-2">
          <label htmlFor="quick-card-comment-input" className="sr-only">
            评论 {player.nickname}
          </label>
          <textarea
            ref={inputRef}
            id="quick-card-comment-input"
            autoFocus={autoFocusComment}
            value={commentText}
            aria-placeholder={placeholderText}
            placeholder=""
            onFocus={() => setIsFocused(true)}
            onBlur={() => {
              setIsFocused(false);
              setIsComposing(false);
            }}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
            onChange={(e) => {
              setCommentText(e.target.value);
              if (autoQuickPick && e.target.value.trim() !== autoQuickPick.sentence) {
                setAutoQuickPick(null);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            maxLength={200}
            rows={2}
            className={`w-full bg-transparent text-[14.5px] leading-[1.45] text-[#141518] resize-none focus:outline-none ${
              commentText.length > 0 ? 'pr-6' : ''
            }`}
          />
          {commentText.length === 0 && !isComposing && (
            <span
              aria-hidden="true"
              className="pointer-events-none select-none absolute left-3 right-3 top-2 text-[14.5px] leading-[1.45] text-[#9CA3AF] truncate whitespace-nowrap"
            >
              {placeholderText}
            </span>
          )}
          {commentText.length > 0 && (
            <button
              type="button"
              data-testid="quick-comment-clear-btn"
              aria-label="清空输入内容"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setCommentText('');
                setAutoQuickPick(null);
                inputRef.current?.focus();
              }}
              className="absolute right-2.5 top-2.5 w-5 h-5 rounded-full bg-[#D1D5DB]/85 hover:bg-[#9CA3AF] active:scale-90 text-white flex items-center justify-center transition-all"
            >
              <X className="w-3 h-3 stroke-[2.5]" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Image Attachment Preview Strip */}
        <CommentComposerImageStrip
          images={uploadedImages}
          uploadingCount={uploadingImageCount}
          disabled={submitting}
          compact={isComposerKeyboardActive}
          onRemove={(filename) =>
            setUploadedImages((prev) => prev.filter((img) => img.filename !== filename))
          }
          onTriggerAdd={handleTriggerImagePick}
        />

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="hidden"
          onChange={handleImageFileChange}
        />

        {/* Compact Bottom Action Row (Image + Anonymous + Counter + Send) */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleTriggerImagePick}
              disabled={submitting || uploadedImages.length + uploadingImageCount >= COMMENT_IMAGE_MAX_COUNT}
              aria-label="添加评论图片"
              className="h-8 px-2.5 rounded-full text-xs font-medium inline-flex items-center gap-1 border border-[#E2E5EB] bg-[#F8F9FB] text-[#5B6270] hover:text-[#141518] disabled:opacity-45 transition-colors"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span className="tabular-nums">
                {uploadedImages.length > 0
                  ? `配图 ${uploadedImages.length}/${COMMENT_IMAGE_MAX_COUNT}`
                  : '配图'}
              </span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={anonymous}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setAnonymous((prev) => !prev)}
              className={`h-8 px-2.5 rounded-full text-xs font-medium inline-flex items-center gap-1 border transition-colors ${
                anonymous
                  ? 'border-[#141518] bg-[#141518] text-white'
                  : 'border-[#E2E5EB] bg-[#F8F9FB] text-[#5B6270] hover:text-[#141518]'
              }`}
            >
              {anonymous ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>匿名</span>
            </button>
            <span className="text-[11px] text-[#9CA3AF] tabular-nums">
              {commentText.length}/200
            </span>
          </div>

          <button
            type="submit"
            disabled={!canSubmit}
            className="h-8 px-4 rounded-full bg-[#C60100] hover:bg-[#A60100] active:scale-95 disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF] text-white text-[13px] font-semibold transition-all shrink-0"
          >
            {submitting
              ? '发送中...'
              : uploadingImageCount > 0
                ? '传图中...'
                : !currentUser
                  ? '登录并发送'
                  : '发送'}
          </button>
        </div>
      </form>
    </BottomSheetModal>
  );
};
