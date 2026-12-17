import React from 'react';
import { Lightbulb, Trash2 } from 'lucide-react';
import { formatNotificationTime } from '../../lib/notificationsGrouping';
import type { MentionCandidate } from '../../shared/mentionRules';
import type { HighlightCommentRecord } from '../../shared/types';
import { CommentImageGrid } from '../CommentImageGrid';
import { RichCommentContent } from '../common/RichCommentContent';
import { DefaultCommentAvatar, PlayerAvatar } from '../PlayerAvatar';

export interface HighlightReplyTarget {
  commentId: string;
  replyToUserId?: string;
  replyToNickname: string;
  quoteContent?: string;
}

interface HighlightCommentsListProps {
  comments: HighlightCommentRecord[];
  totalCount: number;
  loading: boolean;
  highlightedId: string | null;
  hideHeaderCount?: boolean;
  mentionCandidates?: ReadonlyArray<MentionCandidate>;
  onMentionClick?: (userId: string) => void;
  onToggleCommentLike: (commentId: string) => void;
  onDeleteComment: (commentId: string) => void;
  onToggleReplyLike: (commentId: string, replyId: string) => void;
  onDeleteReply: (commentId: string, replyId: string) => void;
  onSelectReplyTarget: (target: HighlightReplyTarget) => void;
}

export const HighlightCommentsList: React.FC<HighlightCommentsListProps> = ({
  comments,
  totalCount,
  loading,
  highlightedId,
  hideHeaderCount = false,
  mentionCandidates = [],
  onMentionClick,
  onToggleCommentLike,
  onDeleteComment,
  onToggleReplyLike,
  onDeleteReply,
  onSelectReplyTarget,
}) => {
  return (
    <div className="bg-white">
      {!hideHeaderCount && (
        <div className="pb-2 text-[12.5px] font-medium text-[#8E8E93] tabular-nums">
          共 {totalCount} 条锐评
        </div>
      )}

      {loading && comments.length === 0 ? (
        <div className="py-12 text-center text-[13px] text-[#9CA3AF]">加载锐评中…</div>
      ) : comments.length === 0 ? (
        <div className="py-14 text-center text-[13px] text-[#9CA3AF]">
          还没有球友锐评，来抢沙发
        </div>
      ) : (
        <div>
          {comments.map((c, idx) => (
            <div
              key={c.id}
              data-hl-comment-id={c.id}
              className={`py-3 transition-[background-color] ${
                highlightedId === c.id ? 'bg-[#FFF5F5] -mx-4 px-4 rounded-xl' : ''
              }`}
            >
              <div className="flex items-start gap-2.5">
                {c.anonymous ? (
                  <DefaultCommentAvatar className="w-8 h-8 shrink-0 mt-0.5" />
                ) : (
                  <div className="shrink-0 mt-0.5">
                    <PlayerAvatar
                      nickname={c.authorNickname}
                      jerseyNumber={c.authorJerseyNumber ?? ''}
                      avatarBg={c.authorAvatarBg}
                      avatarPreset={c.authorAvatarPreset}
                      role={c.authorRole}
                      size="xs"
                      shape="circle"
                    />
                  </div>
                )}

                <div
                  className={`flex-1 min-w-0 ${
                    idx < comments.length - 1 ? 'pb-3 border-b border-black/[0.05]' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="text-[12.5px] font-medium text-[#8E8E93] truncate block leading-snug">
                        {c.authorNickname}
                      </span>

                      {c.content && (
                        <p className="mt-0.5 text-[14px] text-[#141518] leading-[1.52] whitespace-pre-wrap break-words">
                          <RichCommentContent
                            text={c.content}
                            candidates={mentionCandidates}
                            onMentionClick={(uid) => onMentionClick?.(uid)}
                          />
                        </p>
                      )}
                      {c.images && c.images.length > 0 && (
                        <div className="mt-1.5">
                          <CommentImageGrid images={c.images} />
                        </div>
                      )}

                      <div className="mt-1.5 flex items-center gap-3 text-[11.5px] text-[#9CA3AF]">
                        <span className="tabular-nums">{formatNotificationTime(c.createdAt)}</span>
                        <button
                          type="button"
                          onClick={() =>
                            onSelectReplyTarget({
                              commentId: c.id,
                              replyToUserId: c.anonymous ? undefined : c.authorId,
                              replyToNickname: c.authorNickname,
                              quoteContent:
                                c.content.trim() || (c.images?.length ? '[图片]' : undefined),
                            })
                          }
                          className="font-medium text-[#6B7280] hover:text-[#141518]"
                        >
                          回复
                        </button>
                        {c.canDelete && (
                          <button
                            type="button"
                            onClick={() => onDeleteComment(c.id)}
                            className="inline-flex items-center gap-0.5 text-[#9CA3AF] hover:text-[#C60100]"
                          >
                            <Trash2 className="w-3 h-3" />
                            删除
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Xiaohongshu-style Right-Aligned Mini Like Column */}
                    <button
                      type="button"
                      onClick={() => onToggleCommentLike(c.id)}
                      aria-label="亮了该评论"
                      className={`shrink-0 pt-0.5 pl-1 flex flex-col items-center gap-0.5 transition-colors active:scale-90 ${
                        c.likedByMe ? 'text-[#C60100]' : 'text-[#9CA3AF] hover:text-[#4B5563]'
                      }`}
                    >
                      <Lightbulb
                        className={`w-4 h-4 ${c.likedByMe ? 'fill-[#C60100]/20 text-[#C60100]' : ''}`}
                        strokeWidth={1.8}
                      />
                      {c.likeCount > 0 && (
                        <span className="text-[10.5px] font-medium tabular-nums leading-none">
                          {c.likeCount}
                        </span>
                      )}
                    </button>
                  </div>

                  {/* Flat Indented 2nd-level Replies (Zero Card Box, Native Xiaohongshu Style) */}
                  {c.replies.length > 0 && (
                    <div className="mt-2.5 space-y-2.5">
                      {c.replies.map((r) => (
                        <div
                          key={r.id}
                          data-hl-comment-id={r.id}
                          className={`flex items-start gap-2 rounded-lg transition-colors ${
                            highlightedId === r.id ? 'bg-[#FFF5F5] p-1.5 -mx-1.5' : ''
                          }`}
                        >
                          {r.anonymous ? (
                            <DefaultCommentAvatar className="w-5 h-5 shrink-0 mt-0.5" />
                          ) : (
                            <div className="w-5 h-5 shrink-0 mt-0.5 flex items-center justify-center">
                              <div className="scale-[0.75] origin-center">
                                <PlayerAvatar
                                  nickname={r.authorNickname}
                                  jerseyNumber={r.authorJerseyNumber ?? ''}
                                  avatarBg={r.authorAvatarBg}
                                  avatarPreset={r.authorAvatarPreset}
                                  role={r.authorRole}
                                  size="xs"
                                  shape="circle"
                                />
                              </div>
                            </div>
                          )}

                          <div className="flex-1 min-w-0">
                            <span className="text-[12px] font-medium text-[#8E8E93] leading-snug block">
                              {r.authorNickname}
                            </span>
                            {r.content && (
                              <p className="mt-0.5 text-[13.5px] text-[#141518] leading-[1.48] break-words">
                                {r.replyToNickname && (
                                  <span className="text-[#8E8E93] mr-1">
                                    回复 <span className="text-[#4B5563]">{r.replyToNickname}</span>:
                                  </span>
                                )}
                                <RichCommentContent
                                  text={r.content}
                                  candidates={mentionCandidates}
                                  onMentionClick={(uid) => onMentionClick?.(uid)}
                                />
                              </p>
                            )}
                            {r.images && r.images.length > 0 && (
                              <div className="mt-1">
                                <CommentImageGrid images={r.images} />
                              </div>
                            )}
                            <div className="mt-1 flex items-center gap-3 text-[11px] text-[#9CA3AF]">
                              <span className="tabular-nums">
                                {formatNotificationTime(r.createdAt)}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onSelectReplyTarget({
                                    commentId: c.id,
                                    replyToUserId: r.anonymous ? undefined : r.authorId,
                                    replyToNickname: r.authorNickname,
                                    quoteContent:
                                      r.content.trim() || (r.images?.length ? '[图片]' : undefined),
                                  })
                                }
                                className="font-medium text-[#6B7280] hover:text-[#141518]"
                              >
                                回复
                              </button>
                              {r.canDelete && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteReply(c.id, r.id)}
                                  className="text-[#9CA3AF] hover:text-[#C60100]"
                                >
                                  删除
                                </button>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => onToggleReplyLike(c.id, r.id)}
                            aria-label="亮了该回复"
                            className={`shrink-0 pt-0.5 pl-1 flex flex-col items-center gap-0.5 transition-colors active:scale-90 ${
                              r.likedByMe ? 'text-[#C60100]' : 'text-[#9CA3AF] hover:text-[#4B5563]'
                            }`}
                          >
                            <Lightbulb
                              className={`w-3.5 h-3.5 ${r.likedByMe ? 'fill-[#C60100]/20 text-[#C60100]' : ''}`}
                              strokeWidth={1.8}
                            />
                            {r.likeCount > 0 && (
                              <span className="text-[10px] font-medium tabular-nums leading-none">
                                {r.likeCount}
                              </span>
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
