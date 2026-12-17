import React from 'react';
import {
  ChevronLeft,
  Lightbulb,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Pin,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { MentionCandidate } from '../../shared/mentionRules';
import type { HighlightPostRecord } from '../../shared/types';
import { BottomSheetModal } from '../BottomSheetModal';
import { RichCommentContent } from '../common/RichCommentContent';
import { DefaultCommentAvatar, PlayerAvatar } from '../PlayerAvatar';

interface HighlightVideoTopBarProps {
  muted: boolean;
  hasActions: boolean;
  onClose: () => void;
  onToggleMute: () => void;
  onOpenShare: () => void;
  onOpenActions: () => void;
}

export const HighlightVideoTopBar: React.FC<HighlightVideoTopBarProps> = ({
  muted,
  hasActions,
  onClose,
  onToggleMute,
  onOpenShare,
  onOpenActions,
}) => (
  <header className="absolute top-0 inset-x-0 z-30 pt-[max(10px,env(safe-area-inset-top,0px))] px-3 pb-2 bg-gradient-to-b from-black/65 via-black/25 to-transparent flex items-center justify-between">
    <button
      type="button"
      data-testid="video-feed-back-btn"
      onClick={onClose}
      aria-label="返回集锦列表"
      className="w-9 h-9 rounded-full bg-black/30 backdrop-blur-sm text-white flex items-center justify-center active:scale-90 transition-transform"
    >
      <ChevronLeft className="w-6 h-6" strokeWidth={2.1} />
    </button>

    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={onToggleMute}
        aria-label={muted ? '开启声音' : '静音'}
        className="w-9 h-9 rounded-full bg-black/30 backdrop-blur-sm text-white flex items-center justify-center active:scale-90 transition-transform"
      >
        {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
      </button>
      <button
        type="button"
        onClick={onOpenShare}
        aria-label="分享视频"
        className="w-9 h-9 rounded-full bg-black/30 backdrop-blur-sm text-white flex items-center justify-center active:scale-90 transition-transform"
      >
        <Share2 className="w-4 h-4" />
      </button>
      {hasActions && (
        <button
          type="button"
          data-testid="video-feed-more-btn"
          onClick={onOpenActions}
          aria-label="更多操作"
          className="w-9 h-9 rounded-full bg-black/30 backdrop-blur-sm text-white flex items-center justify-center active:scale-90 transition-transform"
        >
          <MoreHorizontal className="w-5 h-5" />
        </button>
      )}
    </div>
  </header>
);

interface HighlightVideoBottomOverlayProps {
  post: HighlightPostRecord;
  expandedText: boolean;
  mentionCandidates: ReadonlyArray<MentionCandidate>;
  onToggleExpand: () => void;
  onOpenAuthor: (userId: string) => void;
  onOpenMentionedUser: (userId: string) => void;
}

export const HighlightVideoBottomOverlay: React.FC<HighlightVideoBottomOverlayProps> = ({
  post,
  expandedText,
  mentionCandidates,
  onToggleExpand,
  onOpenAuthor,
  onOpenMentionedUser,
}) => {
  const canClickAuthor = !post.anonymous && post.authorId !== 'anonymous';
  const fullCopy = [post.title, post.content].filter(Boolean).join('\n');
  const isLongCopy = fullCopy.length > 56 || fullCopy.includes('\n');

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 px-4 pt-12 pb-2 bg-gradient-to-t from-black/80 via-black/35 to-transparent space-y-2">
      <div className="pointer-events-auto inline-flex items-center gap-2 max-w-[85%]">
        <button
          type="button"
          disabled={!canClickAuthor}
          onClick={(e) => {
            e.stopPropagation();
            if (canClickAuthor) onOpenAuthor(post.authorId);
          }}
          className="inline-flex items-center gap-2 min-w-0 text-left active:opacity-80"
        >
          {post.anonymous ? (
            <DefaultCommentAvatar className="w-8 h-8 shrink-0 ring-1 ring-white/25" />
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
          <span className="text-[14.5px] font-bold text-white truncate drop-shadow">
            @{post.authorNickname}
          </span>
        </button>
      </div>

      {fullCopy && (
        <div className="pointer-events-auto text-[13.5px] leading-[1.52] text-white/95 drop-shadow-sm">
          <p className={expandedText ? 'whitespace-pre-wrap break-words' : 'line-clamp-2 break-words'}>
            <RichCommentContent
              text={fullCopy}
              candidates={mentionCandidates}
              dark
              emojiSize={17}
              onMentionClick={onOpenMentionedUser}
            />
          </p>
          {isLongCopy && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand();
              }}
              className="mt-0.5 text-[12px] font-semibold text-white/70 hover:text-white"
            >
              {expandedText ? '收起' : '展开'}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

interface HighlightVideoBottomBarProps {
  likedByMe: boolean;
  likeCount: number;
  commentCount: number;
  onOpenComposer: () => void;
  onToggleLike: () => void;
  onOpenComments: () => void;
}

export const HighlightVideoBottomBar: React.FC<HighlightVideoBottomBarProps> = ({
  likedByMe,
  likeCount,
  commentCount,
  onOpenComposer,
  onToggleLike,
  onOpenComments,
}) => (
  <footer
    className="shrink-0 bg-black px-3.5 pt-2 flex items-center gap-3"
    style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom, 0px))' }}
  >
    <button
      type="button"
      data-testid="video-feed-comment-pill"
      onClick={onOpenComposer}
      className="flex-1 min-w-0 h-9 px-3.5 rounded-full bg-white/14 hover:bg-white/20 text-left text-[13px] text-white/70 flex items-center gap-1.5 transition-colors"
    >
      <Pencil className="w-3.5 h-3.5 text-white/55 shrink-0" />
      <span className="truncate">说点什么...</span>
    </button>

    <button
      type="button"
      data-testid="video-feed-like-btn"
      onClick={onToggleLike}
      aria-label="亮了"
      className={`h-9 px-1 inline-flex items-center gap-1 text-[13px] font-semibold tabular-nums active:scale-90 transition-transform ${
        likedByMe ? 'text-[#FF4D4F]' : 'text-white/90'
      }`}
    >
      <Lightbulb
        className={`w-[21px] h-[21px] ${likedByMe ? 'fill-[#FF4D4F]/25 text-[#FF4D4F]' : ''}`}
        strokeWidth={1.85}
      />
      <span>{likeCount > 0 ? likeCount : '亮了'}</span>
    </button>

    <button
      type="button"
      data-testid="video-feed-comments-btn"
      onClick={onOpenComments}
      aria-label="打开评论区"
      className="h-9 px-1 inline-flex items-center gap-1 text-[13px] font-semibold text-white/90 tabular-nums active:scale-90 transition-transform"
    >
      <MessageCircle className="w-[21px] h-[21px]" strokeWidth={1.85} />
      <span>{commentCount > 0 ? commentCount : ''}</span>
    </button>
  </footer>
);

interface HighlightVideoActionsSheetProps {
  open: boolean;
  pinned: boolean;
  canEdit: boolean;
  canPin: boolean;
  canDelete: boolean;
  onClose: () => void;
  onEdit: () => void;
  onTogglePin: () => void;
  onDelete: () => void;
}

export const HighlightVideoActionsSheet: React.FC<HighlightVideoActionsSheetProps> = ({
  open,
  pinned,
  canEdit,
  canPin,
  canDelete,
  onClose,
  onEdit,
  onTogglePin,
  onDelete,
}) => {
  if (!open) return null;
  return (
    <BottomSheetModal
      ariaLabel="视频帖子操作"
      onClose={onClose}
      zIndexClass="z-[82]"
      panelClassName="w-full max-w-[460px] bg-white rounded-t-3xl sm:rounded-2xl px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom,0px))] shadow-2xl"
    >
      <div className="space-y-1.5">
        {canEdit && (
          <button
            type="button"
            onClick={onEdit}
            className="w-full h-12 px-3 rounded-xl hover:bg-[#F5F6F8] text-[#141518] text-[14.5px] font-medium flex items-center gap-2.5"
          >
            <Pencil className="w-4 h-4 text-[#4B5563]" />
            <span>编辑帖子</span>
          </button>
        )}
        {canPin && (
          <button
            type="button"
            onClick={onTogglePin}
            className="w-full h-12 px-3 rounded-xl hover:bg-[#F5F6F8] text-[#141518] text-[14.5px] font-medium flex items-center gap-2.5"
          >
            <Pin className="w-4 h-4 text-[#4B5563]" />
            <span>{pinned ? '取消置顶' : '置顶该视频'}</span>
          </button>
        )}
        {canDelete && (
          <button
            type="button"
            onClick={onDelete}
            className="w-full h-12 px-3 rounded-xl hover:bg-[#FEF2F2] text-[#C60100] text-[14.5px] font-semibold flex items-center gap-2.5"
          >
            <Trash2 className="w-4 h-4" />
            <span>删除帖子</span>
          </button>
        )}
      </div>
    </BottomSheetModal>
  );
};
