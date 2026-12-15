import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Eye, EyeOff, ImagePlus, RefreshCw, Sparkles, X } from 'lucide-react';
import { useAutoResizeTextarea } from '../hooks/useAutoResizeTextarea';
import { COMMENT_IMAGE_MAX_COUNT } from '../shared/commentImageRules';
import type {
  AiCommentAssistOption,
  AiCommentAssistResponse,
  CommentImageRecord,
} from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
import { CommentComposerImageStrip } from './CommentImageGrid';
import { SingleLineQuickTagsBar } from './SingleLineQuickTagsBar';

const ASSIST_STYLE_BADGE_CLASSES: Record<AiCommentAssistOption['style'], string> = {
  夸夸: 'bg-[#FEF0F0] text-[#C60100]',
  整活: 'bg-[#FFF4E5] text-[#C25E00]',
  锐评: 'bg-[#EEF2FF] text-[#3730A3]',
};

export interface DetailReplyTarget {
  commentId: string;
  replyToUserId?: string;
  replyToNickname: string;
}

interface DetailCommentComposerModalProps {
  playerNickname: string;
  placeholder: string;
  autoFocus: boolean;
  text: string;
  images: CommentImageRecord[];
  uploadingImageCount: number;
  anonymous: boolean;
  submitting: boolean;
  dismissDisabled: boolean;
  replyTarget: DetailReplyTarget | null;
  quickTags: string[];
  shuffleSpin: boolean;
  quickTagsAiAssist: {
    label: string;
    active: boolean;
    loading: boolean;
    onClick: () => void;
  } | null;
  showAiCommentAssist: boolean;
  aiAssistOpen: boolean;
  aiAssistLoading: boolean;
  aiAssistError: string | null;
  aiAssistResult: AiCommentAssistResponse | null;
  inputRef: React.MutableRefObject<HTMLTextAreaElement | null>;
  viewportSyncRef: React.MutableRefObject<(() => void) | null>;
  onChangeText: (next: string) => void;
  onClearText: () => void;
  onToggleAnonymous: () => void;
  onCancelReply: () => void;
  onShuffleQuickTags: () => void;
  onPickQuickTag: (tag: string) => void;
  onRefreshAiAssist: () => void;
  onCloseAiAssist: () => void;
  onPickAiAssistOption: (option: AiCommentAssistOption) => void;
  onTriggerImagePick: () => void;
  onRemoveImage: (filename: string) => void;
  onSubmit: (e: React.FormEvent) => void | Promise<void>;
  onClose: () => void;
}

/**
 * 球员详情页居中悬浮评论/回复输入卡片：
 * 复用全项目统一 `BottomSheetModal` (`floatingCard`)，将输入与操作行完整置于键盘上方可视区正中，
 * 从结构上彻底规避 iOS 26 底部 `^ v ✓` Liquid Glass 悬浮胶囊遮挡及微信/Safari 不同输入法下的贴底白墙。
 */
export const DetailCommentComposerModal: React.FC<DetailCommentComposerModalProps> = ({
  playerNickname,
  placeholder,
  autoFocus,
  text,
  images,
  uploadingImageCount,
  anonymous,
  submitting,
  dismissDisabled,
  replyTarget,
  quickTags,
  shuffleSpin,
  quickTagsAiAssist,
  showAiCommentAssist,
  aiAssistOpen,
  aiAssistLoading,
  aiAssistError,
  aiAssistResult,
  inputRef,
  viewportSyncRef,
  onChangeText,
  onClearText,
  onToggleAnonymous,
  onCancelReply,
  onShuffleQuickTags,
  onPickQuickTag,
  onRefreshAiAssist,
  onCloseAiAssist,
  onPickAiAssistOption,
  onTriggerImagePick,
  onRemoveImage,
  onSubmit,
  onClose,
}) => {
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [isComposing, setIsComposing] = useState(false);
  const autoFocusAppliedRef = useRef(false);

  const focusInputAtEnd = () => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    const end = input.value.length;
    try {
      input.setSelectionRange(end, end);
    } catch {
      // Ignore non-selectable input edge cases
    }
  };

  useLayoutEffect(() => {
    if (!autoFocus || autoFocusAppliedRef.current) return;
    autoFocusAppliedRef.current = true;
    focusInputAtEnd();
  }, [autoFocus]);

  useEffect(() => {
    if (!autoFocus) return;
    const timer = window.setTimeout(() => {
      if (document.activeElement !== inputRef.current) {
        focusInputAtEnd();
      }
    }, 140);
    return () => window.clearTimeout(timer);
  }, [autoFocus]);

  useAutoResizeTextarea({
    textareaRef: inputRef,
    value: text,
    minHeight: 52,
    maxHeight: isKeyboardOpen ? 88 : 120,
  });

  const canSubmit =
    !submitting && uploadingImageCount === 0 && (text.trim().length > 0 || images.length > 0);

  return (
    <BottomSheetModal
      ariaLabel={replyTarget ? `回复 ${replyTarget.replyToNickname}` : `评论 ${playerNickname}`}
      onClose={onClose}
      showHandle={false}
      dragDisabled
      floatingCard
      viewportSyncRef={viewportSyncRef}
      dismissDisabled={dismissDisabled}
      onKeyboardChange={setIsKeyboardOpen}
      zIndexClass="z-[60]"
      panelClassName="relative w-full max-w-[460px] bg-white rounded-[18px] shadow-[0_14px_40px_rgba(15,23,42,0.22)] flex flex-col overflow-hidden"
    >
      <form
        onSubmit={onSubmit}
        data-testid="detail-floating-composer"
        className="px-3.5 pt-3 pb-3 space-y-2.5 overflow-y-auto no-scrollbar overscroll-y-contain"
      >
        {replyTarget && (
          <div className="px-2.5 py-1.5 rounded-xl bg-[#F5F5F7] flex items-center justify-between gap-2 text-xs">
            <span className="text-[#4B5563] truncate">
              正在回复 <strong className="text-[#141518]">@{replyTarget.replyToNickname}</strong>
            </span>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onCancelReply}
              aria-label="取消回复"
              className="p-0.5 text-[#6B7280] hover:text-[#141518] shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Inline 3-Option AI Comment Assist Bar */}
        {showAiCommentAssist && aiAssistOpen && !replyTarget && (
          <div
            data-testid="detail-ai-assist-panel"
            className="rounded-xl border border-[#F3DADA] bg-[#FFFBFB] px-2.5 py-2 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C60100]">
                <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>AI 帮写熟人短评</span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={aiAssistLoading}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onRefreshAiAssist}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium text-[#6B7280] hover:text-[#C60100] hover:bg-[#FEF0F0] transition-colors disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${aiAssistLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>换一批</span>
                </button>
                <button
                  type="button"
                  aria-label="收起 AI 帮写"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={onCloseAiAssist}
                  className="p-0.5 text-[#9CA3AF] hover:text-[#141518]"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {aiAssistLoading ? (
              <div className="space-y-1.5" aria-busy="true" aria-label="AI 正在生成短评建议">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="h-7 rounded-lg bg-[#F5EAEA]/80 animate-pulse" />
                ))}
              </div>
            ) : aiAssistError ? (
              <div className="flex items-center justify-between gap-2 py-1 text-[11.5px] text-[#6B7280]">
                <span className="truncate">{aiAssistError}</span>
                <button
                  type="button"
                  onClick={onRefreshAiAssist}
                  className="text-[#C60100] font-semibold shrink-0 hover:underline"
                >
                  重试
                </button>
              </div>
            ) : (
              <div className="space-y-1">
                {(aiAssistResult?.options ?? []).slice(0, 3).map((opt, idx) => (
                  <button
                    key={`${opt.style}-${idx}-${opt.text}`}
                    type="button"
                    data-testid={`ai-assist-option-${idx}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onPickAiAssistOption(opt)}
                    className="w-full px-2 py-1.5 rounded-lg bg-white hover:bg-[#FEF5F5] border border-[#F2E6E6] flex items-center gap-2 text-left active:scale-[0.99] transition-colors"
                  >
                    <span
                      className={`px-1.5 py-[2px] rounded text-[10px] font-bold leading-none shrink-0 ${
                        ASSIST_STYLE_BADGE_CLASSES[opt.style] ?? 'bg-[#F3F4F6] text-[#4B5563]'
                      }`}
                    >
                      {opt.style}
                    </span>
                    <span className="text-[12.5px] font-medium text-[#1F2937] truncate min-w-0 flex-1">
                      {opt.text}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Single-Line Quick Tags + AI Assist Chip */}
        {!replyTarget && (
          <SingleLineQuickTagsBar
            tags={quickTags}
            shuffleSpin={shuffleSpin}
            onShuffle={onShuffleQuickTags}
            aiAssist={quickTagsAiAssist}
            onPickTag={onPickQuickTag}
            chipRadiusClass="rounded-lg"
            chipBgClass="bg-[#F5F5F7]"
          />
        )}

        {/* Native-Style Comment Textarea */}
        <div className="relative rounded-[12px] bg-[#F5F6F8] border border-transparent focus-within:border-[#C60100]/45 focus-within:bg-white transition-colors px-3 py-2">
          <label htmlFor="hupu-comment-composer" className="sr-only">
            {replyTarget ? `回复 ${replyTarget.replyToNickname}` : `评论 ${playerNickname}`}
          </label>
          <textarea
            ref={inputRef}
            id="hupu-comment-composer"
            autoFocus={autoFocus}
            rows={2}
            value={text}
            aria-placeholder={placeholder}
            placeholder=""
            onBlur={() => setIsComposing(false)}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
            onChange={(e) => onChangeText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void onSubmit(e);
              }
            }}
            maxLength={240}
            className={`w-full bg-transparent text-[14.5px] leading-[1.45] text-[#141518] resize-none focus:outline-none ${
              text.length > 0 ? 'pr-6' : ''
            }`}
          />
          {text.length === 0 && !isComposing && (
            <span
              aria-hidden="true"
              className="pointer-events-none select-none absolute left-3 right-3 top-2 text-[14.5px] leading-[1.45] text-[#9CA3AF] truncate whitespace-nowrap"
            >
              {placeholder}
            </span>
          )}
          {text.length > 0 && (
            <button
              type="button"
              data-testid="detail-composer-clear-btn"
              aria-label="清空输入内容"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onClearText();
                inputRef.current?.focus();
              }}
              className="absolute right-2.5 top-2.5 w-5 h-5 rounded-full bg-[#D1D5DB]/85 hover:bg-[#9CA3AF] active:scale-90 text-white flex items-center justify-center transition-colors"
            >
              <X className="w-3 h-3 stroke-[2.5]" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Selected Comment/Reply Image Strip */}
        <CommentComposerImageStrip
          images={images}
          uploadingCount={uploadingImageCount}
          disabled={submitting}
          compact={isKeyboardOpen}
          onRemove={onRemoveImage}
          onTriggerAdd={onTriggerImagePick}
        />

        {/* Compact Action Row */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onTriggerImagePick}
              disabled={submitting || images.length + uploadingImageCount >= COMMENT_IMAGE_MAX_COUNT}
              aria-label={replyTarget ? '添加回复配图' : '添加评论配图'}
              className={`h-8 px-2.5 rounded-full border text-xs font-medium inline-flex items-center justify-center gap-1 shrink-0 transition-colors disabled:opacity-40 ${
                images.length > 0
                  ? 'border-[#C60100]/30 bg-[#FEF0F0] text-[#C60100]'
                  : 'border-[#E2E5EB] bg-[#F8F9FB] text-[#5B6270] hover:text-[#141518]'
              }`}
            >
              <ImagePlus className="w-3.5 h-3.5 shrink-0" />
              <span className="tabular-nums">
                {images.length > 0 ? `配图 ${images.length}/${COMMENT_IMAGE_MAX_COUNT}` : '配图'}
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={anonymous}
              aria-label={anonymous ? '已开启匿名评论' : '开启匿名评论'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onToggleAnonymous}
              className={`h-8 px-2.5 rounded-full border text-xs font-medium inline-flex items-center gap-1 shrink-0 transition-colors ${
                anonymous
                  ? 'border-[#141518] bg-[#141518] text-white'
                  : 'border-[#E2E5EB] bg-[#F8F9FB] text-[#5B6270] hover:text-[#141518]'
              }`}
            >
              {anonymous ? (
                <EyeOff className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Eye className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>匿名</span>
            </button>

            <span className="text-[11px] text-[#9CA3AF] tabular-nums pl-0.5">
              {text.length}/240
            </span>
          </div>

          <button
            type="submit"
            onMouseDown={(e) => e.preventDefault()}
            disabled={!canSubmit}
            className="h-8 px-4 rounded-full bg-[#C60100] hover:bg-[#A00100] active:scale-95 disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF] text-white text-[13px] font-semibold shrink-0 transition-colors"
          >
            {submitting ? '发送中...' : uploadingImageCount > 0 ? '传图中...' : '发送'}
          </button>
        </div>
      </form>
    </BottomSheetModal>
  );
};
