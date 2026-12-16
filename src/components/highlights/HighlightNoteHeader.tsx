import React from 'react';
import { ArrowLeft, Pencil, Pin, Share2, Trash2 } from 'lucide-react';
import type { HighlightPostRecord, PublicPlayer } from '../../shared/types';
import { DefaultCommentAvatar, PlayerAvatar } from '../PlayerAvatar';

interface HighlightNoteHeaderProps {
  post: HighlightPostRecord | null;
  currentUser: PublicPlayer | null;
  onClose: () => void;
  onViewActivity: (userId: string) => void;
  onRequestEdit?: (post: HighlightPostRecord) => void;
  onTogglePin: () => void;
  onRequestDelete: () => void;
  onOpenShare: (post: HighlightPostRecord) => void;
}

export const HighlightNoteHeader: React.FC<HighlightNoteHeaderProps> = ({
  post,
  currentUser,
  onClose,
  onViewActivity,
  onRequestEdit,
  onTogglePin,
  onRequestDelete,
  onOpenShare,
}) => {
  const canClickAuthor = Boolean(post && !post.anonymous && post.authorId !== 'anonymous');
  const canEdit = Boolean(
    post &&
      (post.canEdit || (currentUser && !post.anonymous && post.authorId === currentUser.id)),
  );
  const canDelete = Boolean(
    post &&
      (post.canDelete ||
        canEdit ||
        (currentUser && (currentUser.role === 'admin' || currentUser.role === 'super_admin'))),
  );
  const canPin = Boolean(
    post &&
      (post.canPin ||
        (currentUser && (currentUser.role === 'admin' || currentUser.role === 'super_admin'))),
  );

  return (
    <header className="shrink-0 bg-white border-b border-black/[0.05] pt-[env(safe-area-inset-top,0px)]">
      <div className="h-[50px] px-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            data-testid="highlight-note-back-btn"
            onClick={onClose}
            aria-label="返回集锦列表"
            className="w-9 h-9 rounded-full text-[#141518] hover:bg-black/[0.04] flex items-center justify-center shrink-0 active:scale-90 transition-transform"
          >
            <ArrowLeft className="w-5 h-5" strokeWidth={2.1} />
          </button>

          {post && (
            <button
              type="button"
              disabled={!canClickAuthor}
              onClick={() => canClickAuthor && onViewActivity(post.authorId)}
              className="flex items-center gap-2 min-w-0 text-left"
            >
              {post.anonymous ? (
                <DefaultCommentAvatar className="w-7 h-7 shrink-0" />
              ) : (
                <PlayerAvatar
                  nickname={post.authorNickname}
                  jerseyNumber={post.authorJerseyNumber ?? ''}
                  avatarBg={post.authorAvatarBg}
                  avatarPreset={post.authorAvatarPreset}
                  role={post.authorRole}
                  size="xs"
                  shape="circle"
                />
              )}
              <span className="text-[14px] font-semibold text-[#141518] truncate">
                {post.authorNickname}
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {post && canEdit && onRequestEdit && (
            <button
              type="button"
              data-testid="highlight-detail-edit-btn"
              onClick={() => onRequestEdit(post)}
              aria-label="编辑帖子"
              className="h-7 px-2.5 rounded-full bg-[#F3F4F6] text-[#374151] hover:text-[#141518] text-[11.5px] font-medium inline-flex items-center gap-1"
            >
              <Pencil className="w-3 h-3" />
              <span>编辑</span>
            </button>
          )}
          {post && canPin && (
            <button
              type="button"
              onClick={onTogglePin}
              aria-label={post.pinned ? '取消置顶' : '置顶'}
              className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                post.pinned
                  ? 'bg-[#FEF0F0] text-[#C60100]'
                  : 'text-[#6B7280] hover:bg-black/[0.04]'
              }`}
            >
              <Pin className="w-4 h-4" strokeWidth={2} />
            </button>
          )}
          {post && canDelete && (
            <button
              type="button"
              onClick={onRequestDelete}
              aria-label="删除帖子"
              className="w-8 h-8 rounded-full text-[#6B7280] hover:text-[#C60100] hover:bg-[#FEF0F0] flex items-center justify-center transition-colors"
            >
              <Trash2 className="w-4 h-4" strokeWidth={2} />
            </button>
          )}
          {post && (
            <button
              type="button"
              data-testid="highlight-detail-share-btn"
              onClick={() => onOpenShare(post)}
              aria-label="分享集锦"
              className="w-8 h-8 rounded-full text-[#141518] hover:bg-black/[0.04] flex items-center justify-center active:scale-90 transition-transform"
            >
              <Share2 className="w-[18px] h-[18px]" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
