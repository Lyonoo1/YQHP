import React from 'react';
import { BottomSheetModal } from '../BottomSheetModal';
import type { MentionCandidate } from '../../shared/mentionRules';
import type { HighlightCommentRecord } from '../../shared/types';
import {
  HighlightCommentsList,
  type HighlightReplyTarget,
} from './HighlightCommentsList';

interface HighlightVideoCommentsSheetProps {
  open: boolean;
  comments: HighlightCommentRecord[];
  totalCount: number;
  loading: boolean;
  highlightedId: string | null;
  mentionCandidates: ReadonlyArray<MentionCandidate>;
  onClose: () => void;
  onOpenComposer: (replyTarget?: HighlightReplyTarget | null) => void;
  onToggleCommentLike: (commentId: string) => void;
  onDeleteComment: (commentId: string) => void;
  onToggleReplyLike: (commentId: string, replyId: string) => void;
  onDeleteReply: (commentId: string, replyId: string) => void;
  onMentionClick: (userId: string) => void;
}

/**
 * 图 3 视频贴专属小红书式半屏白底评论区抽屉（BottomSheetModal）：
 * - 遵循规范不放右上角 X 按钮（下滑/遮罩/返回键关闭）；
 * - 底部固定评论触发栏，点击直接唤起 UnifiedCommentComposerSheet。
 */
export const HighlightVideoCommentsSheet: React.FC<HighlightVideoCommentsSheetProps> = ({
  open,
  comments,
  totalCount,
  loading,
  highlightedId,
  mentionCandidates,
  onClose,
  onOpenComposer,
  onToggleCommentLike,
  onDeleteComment,
  onToggleReplyLike,
  onDeleteReply,
  onMentionClick,
}) => {
  if (!open) return null;

  return (
    <BottomSheetModal
      ariaLabel={`视频评论区（共 ${totalCount} 条）`}
      onClose={onClose}
      zIndexClass="z-[72]"
      panelClassName="w-full max-w-[480px] h-[66dvh] max-h-[620px] bg-white rounded-t-[22px] sm:rounded-2xl pt-2 shadow-2xl flex flex-col overflow-hidden"
    >
      {/* 极简居中标题（无 X 按钮） */}
      <div
        data-sheet-drag-zone="true"
        className="shrink-0 px-4 pb-2.5 border-b border-black/[0.06] text-center"
      >
        <h3 className="text-[14px] font-bold text-[#141518] tabular-nums">
          共 {totalCount} 条评论
        </h3>
      </div>

      {/* 可滚动评论列表 */}
      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-4 pt-1 pb-4">
        <HighlightCommentsList
          comments={comments}
          totalCount={totalCount}
          loading={loading}
          highlightedId={highlightedId}
          hideHeaderCount
          mentionCandidates={mentionCandidates}
          onMentionClick={onMentionClick}
          onToggleCommentLike={onToggleCommentLike}
          onDeleteComment={onDeleteComment}
          onToggleReplyLike={onToggleReplyLike}
          onDeleteReply={onDeleteReply}
          onSelectReplyTarget={(target) => onOpenComposer(target)}
        />
      </div>

      {/* 底部固定输入框触发条 */}
      <div
        className="shrink-0 bg-white border-t border-black/[0.06] px-3.5 pt-2"
        style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom, 0px))' }}
      >
        <button
          type="button"
          data-testid="video-comments-sheet-trigger"
          onClick={() => onOpenComposer(null)}
          className="w-full h-9 px-3.5 rounded-full bg-[#F3F4F6] hover:bg-[#EAECEF] text-left text-[13px] text-[#8E8E93] transition-colors"
        >
          说点什么…
        </button>
      </div>
    </BottomSheetModal>
  );
};
