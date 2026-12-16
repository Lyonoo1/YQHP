import React, { useEffect, useRef, useState } from 'react';
import {
  ImagePlus,
  Lightbulb,
  Loader2,
  MessageCircle,
  Send,
} from 'lucide-react';
import { COMMENT_IMAGE_MAX_COUNT } from '../../shared/commentImageRules';
import { HIGHLIGHT_COMMENT_MAX_LEN } from '../../shared/highlightsRules';
import type { CommentImageRecord } from '../../shared/types';
import { CommentComposerImageStrip } from '../CommentImageGrid';
import type { HighlightReplyTarget } from './HighlightCommentsList';

interface HighlightCommentBarProps {
  inputRef: React.RefObject<HTMLInputElement | null>;
  draft: string;
  draftImages: CommentImageRecord[];
  uploadingImages: boolean;
  anonymous: boolean;
  submitting: boolean;
  replyTarget: HighlightReplyTarget | null;
  likeCount: number;
  likedByMe: boolean;
  commentCount: number;
  onDraftChange: (value: string) => void;
  onToggleAnonymous: () => void;
  onCancelReply: () => void;
  onPickImages: (files: FileList | null) => void;
  onRemoveImage: (filename: string) => void;
  onSend: () => void;
  onToggleLike: () => void;
  onScrollToComments: () => void;
}

export const HighlightCommentBar: React.FC<HighlightCommentBarProps> = ({
  inputRef,
  draft,
  draftImages,
  uploadingImages,
  anonymous,
  submitting,
  replyTarget,
  likeCount,
  likedByMe,
  commentCount,
  onDraftChange,
  onToggleAnonymous,
  onCancelReply,
  onPickImages,
  onRemoveImage,
  onSend,
  onToggleLike,
  onScrollToComments,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [expanded, setExpanded] = useState(false);

  const isComposerActive =
    expanded ||
    Boolean(replyTarget) ||
    draft.length > 0 ||
    draftImages.length > 0 ||
    uploadingImages;

  useEffect(() => {
    if (replyTarget) {
      setExpanded(true);
    }
  }, [replyTarget]);

  const openComposer = () => {
    setExpanded(true);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  };

  return (
    <div className="shrink-0 bg-white border-t border-black/[0.06] px-3 pt-2 pb-[max(0.65rem,env(safe-area-inset-bottom,0px))] space-y-2">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          onPickImages(e.target.files);
          e.target.value = '';
        }}
      />

      {replyTarget && (
        <div className="flex items-center justify-between text-[11.5px] text-[#6B7280] px-1">
          <span>正在回复 @{replyTarget.replyToNickname}</span>
          <button
            type="button"
            onClick={onCancelReply}
            className="text-[#C60100] font-medium"
          >
            取消回复
          </button>
        </div>
      )}

      {(draftImages.length > 0 || uploadingImages) && (
        <CommentComposerImageStrip
          images={draftImages}
          uploadingCount={uploadingImages ? 1 : 0}
          compact
          onRemove={onRemoveImage}
          onTriggerAdd={() => fileInputRef.current?.click()}
        />
      )}

      {!isComposerActive ? (
        /* Xiaohongshu Default Compact Bar: Pill Prompt + Evenly Spaced Mini Icons (Comment on far right) */
        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="highlight-comment-trigger"
            onClick={openComposer}
            className="flex-1 min-w-0 h-9 px-3.5 rounded-full bg-[#F3F4F6] text-left text-[13px] text-[#8E8E93] hover:bg-[#EBEDF0] transition-colors truncate"
          >
            说点什么…
          </button>

          <div className="flex items-center gap-4 pr-0.5 shrink-0">
            <button
              type="button"
              data-testid="highlight-detail-like-btn"
              onClick={onToggleLike}
              aria-label="亮了"
              className={`h-8 inline-flex items-center gap-1 text-[12.5px] font-medium tabular-nums transition-colors active:scale-90 ${
                likedByMe ? 'text-[#C60100]' : 'text-[#262626] hover:text-[#141518]'
              }`}
            >
              <Lightbulb
                className={`w-[20px] h-[20px] shrink-0 ${
                  likedByMe ? 'fill-[#C60100]/20 text-[#C60100]' : ''
                }`}
                strokeWidth={1.75}
              />
              {likeCount > 0 && <span>{likeCount}</span>}
            </button>

            <button
              type="button"
              onClick={onScrollToComments}
              aria-label="定位到评论区"
              className="h-8 inline-flex items-center gap-1 text-[12.5px] font-medium text-[#262626] hover:text-[#141518] tabular-nums transition-colors active:scale-90"
            >
              <MessageCircle className="w-[19px] h-[19px] shrink-0" strokeWidth={1.75} />
              {commentCount > 0 && <span>{commentCount}</span>}
            </button>
          </div>
        </div>
      ) : (
        /* Expanded Input State */
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={uploadingImages || draftImages.length >= COMMENT_IMAGE_MAX_COUNT}
            onClick={() => fileInputRef.current?.click()}
            aria-label="添加评论配图"
            className="w-8 h-8 rounded-full bg-[#F3F4F6] text-[#4B5563] flex items-center justify-center shrink-0 disabled:opacity-40"
          >
            {uploadingImages ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ImagePlus className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleAnonymous}
            className={`h-8 px-2.5 rounded-full text-[11px] font-medium shrink-0 transition-colors ${
              anonymous ? 'bg-[#141518] text-white' : 'bg-[#F3F4F6] text-[#6B7280]'
            }`}
          >
            匿名
          </button>

          <input
            ref={inputRef}
            type="text"
            value={draft}
            maxLength={HIGHLIGHT_COMMENT_MAX_LEN}
            onChange={(e) => onDraftChange(e.target.value)}
            onBlur={() => {
              if (!draft.trim() && draftImages.length === 0 && !replyTarget) {
                setExpanded(false);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                onSend();
              }
            }}
            placeholder={replyTarget ? `回复 @${replyTarget.replyToNickname}…` : '来一句园区神锐评…'}
            className="flex-1 min-w-0 h-9 px-3.5 rounded-full bg-[#F3F4F6] text-[13.5px] text-[#141518] placeholder:text-[#9CA3AF] outline-none"
          />

          <button
            type="button"
            data-testid="highlight-comment-send-btn"
            disabled={submitting || (!draft.trim() && draftImages.length === 0)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onSend}
            aria-label="发送锐评"
            className="w-8 h-8 rounded-full bg-[#C60100] text-white flex items-center justify-center shrink-0 disabled:opacity-40 active:scale-95 transition-transform"
          >
            {submitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      )}
    </div>
  );
};
