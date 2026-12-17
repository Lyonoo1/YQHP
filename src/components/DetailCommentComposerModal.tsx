import React from 'react';
import { RefreshCw, Sparkles, X } from 'lucide-react';
import type { MentionCandidate } from '../shared/mentionRules';
import type {
  AiCommentAssistOption,
  AiCommentAssistResponse,
  CommentImageRecord,
} from '../shared/types';
import { UnifiedCommentComposerSheet } from './composer/UnifiedCommentComposerSheet';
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
  quoteContent?: string;
}

interface DetailCommentComposerModalProps {
  playerNickname: string;
  placeholder: string;
  autoFocus: boolean;
  initialEmojiOpen?: boolean;
  zIndexClass?: string;
  isAuthenticated: boolean;
  mentionCandidates?: ReadonlyArray<MentionCandidate>;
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
  onSelectSticker: (img: CommentImageRecord) => void;
  onRemoveImage: (filename: string) => void;
  onRequireAuth?: () => void;
  onToast?: (msg: string) => void;
  onSubmit: (e?: React.FormEvent) => void | Promise<void>;
  onClose: () => void;
}

/**
 * 球员详情页评论/回复输入抽屉：轻量包装 UnifiedCommentComposerSheet，保留 AI 帮写与快捷热词。
 */
export const DetailCommentComposerModal: React.FC<DetailCommentComposerModalProps> = ({
  playerNickname,
  placeholder,
  autoFocus,
  initialEmojiOpen = false,
  zIndexClass = 'z-[75]',
  isAuthenticated,
  mentionCandidates = [],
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
  onSelectSticker,
  onRemoveImage,
  onRequireAuth,
  onToast,
  onSubmit,
  onClose,
}) => {
  const topSlot = (
    <>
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
    </>
  );

  return (
    <UnifiedCommentComposerSheet
      ariaLabel={replyTarget ? `回复 ${replyTarget.replyToNickname}` : `评论 ${playerNickname}`}
      placeholder={placeholder}
      maxLength={240}
      text={text}
      images={images}
      uploadingImageCount={uploadingImageCount}
      anonymous={anonymous}
      submitting={submitting}
      dismissDisabled={dismissDisabled}
      isAuthenticated={isAuthenticated}
      autoFocus={autoFocus}
      initialEmojiOpen={initialEmojiOpen}
      zIndexClass={zIndexClass}
      replyInfo={
        replyTarget
          ? { nickname: replyTarget.replyToNickname, excerpt: replyTarget.quoteContent }
          : null
      }
      mentionCandidates={mentionCandidates}
      topSlot={topSlot}
      inputRef={inputRef}
      viewportSyncRef={viewportSyncRef}
      onChangeText={onChangeText}
      onClearText={onClearText}
      onToggleAnonymous={onToggleAnonymous}
      onCancelReply={onCancelReply}
      onTriggerImagePick={onTriggerImagePick}
      onSelectSticker={onSelectSticker}
      onRemoveImage={onRemoveImage}
      onRequireAuth={onRequireAuth}
      onToast={onToast}
      onSubmit={onSubmit}
      onClose={onClose}
    />
  );
};
