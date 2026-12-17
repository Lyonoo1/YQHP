import React from 'react';
import { Lightbulb, MessageCircle } from 'lucide-react';

interface HighlightCommentBarProps {
  draftPreview?: string;
  likeCount: number;
  likedByMe: boolean;
  commentCount: number;
  onOpenComposer: () => void;
  onToggleLike: () => void;
}

/**
 * 图文贴底部精简固定栏：
 * 点击左侧「说点什么…」或右下角「💬 评论图标」均直接唤起 UnifiedCommentComposerSheet 聚焦输入。
 */
export const HighlightCommentBar: React.FC<HighlightCommentBarProps> = ({
  draftPreview = '',
  likeCount,
  likedByMe,
  commentCount,
  onOpenComposer,
  onToggleLike,
}) => {
  return (
    <div className="shrink-0 bg-white border-t border-black/[0.06] px-3 pt-2 pb-[max(0.65rem,env(safe-area-inset-bottom,0px))]">
      <div className="flex items-center gap-3">
        <button
          type="button"
          data-testid="highlight-comment-trigger"
          onClick={onOpenComposer}
          className="flex-1 min-w-0 h-9 px-3.5 rounded-full bg-[#F3F4F6] text-left text-[13px] hover:bg-[#EBEDF0] transition-colors truncate"
        >
          {draftPreview ? (
            <span className="text-[#141518]">{draftPreview}</span>
          ) : (
            <span className="text-[#8E8E93]">说点什么…</span>
          )}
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
            data-testid="highlight-detail-comment-icon-btn"
            onClick={onOpenComposer}
            aria-label="发表锐评"
            className="h-8 inline-flex items-center gap-1 text-[12.5px] font-medium text-[#262626] hover:text-[#141518] tabular-nums transition-colors active:scale-90"
          >
            <MessageCircle className="w-[19px] h-[19px] shrink-0" strokeWidth={1.75} />
            {commentCount > 0 && <span>{commentCount}</span>}
          </button>
        </div>
      </div>
    </div>
  );
};
