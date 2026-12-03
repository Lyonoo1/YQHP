import React, { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Bell,
  CheckCheck,
  ChevronRight,
  CornerDownRight,
  MessageSquare,
  Send,
  Star,
  Trophy,
  UserRound,
} from 'lucide-react';
import { api } from '../lib/api';
import { starsToHupuScore } from '../shared/scoring';
import type {
  BootstrapResponse,
  NotificationKind,
  PlayerPatchResponse,
  PublicPlayer,
  UserNotification,
} from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
import { PlayerAvatar } from './PlayerAvatar';
import { StarDisplay } from './StarRating';

interface NotificationsSheetProps {
  open: boolean;
  notifications: UserNotification[];
  unreadCount: number;
  currentUser: PublicPlayer | null;
  onClose: () => void;
  onSelectPlayer: (playerId: string) => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onPlayerPatch?: (patch: PlayerPatchResponse) => void;
  onToast: (msg: string) => void;
  dismissDisabled?: boolean;
}

type NotificationFilter = 'all' | 'interaction' | 'rating';

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getKindMeta(kind: NotificationKind): { label: string; colorClass: string } {
  if (kind === 'rating') {
    return { label: '打分', colorClass: 'text-[#C60100]' };
  }
  if (kind === 'reply') {
    return { label: '回复', colorClass: 'text-[#2563EB]' };
  }
  if (kind === 'weekly_settlement') {
    return { label: '周榜结算', colorClass: 'text-[#D97706]' };
  }
  return { label: '评论', colorClass: 'text-[#D97706]' };
}

export const NotificationsSheet: React.FC<NotificationsSheetProps> = ({
  open,
  notifications,
  unreadCount,
  currentUser,
  onClose,
  onSelectPlayer,
  onDataUpdate,
  onPlayerPatch,
  onToast,
  dismissDisabled = false,
}) => {
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [markingAll, setMarkingAll] = useState(false);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyAnonymous, setReplyAnonymous] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const quickReplyInputRef = useRef<HTMLInputElement | null>(null);

  const counts = useMemo(() => {
    let interactionUnread = 0;
    let ratingUnread = 0;
    for (const item of notifications) {
      if (item.read) continue;
      if (item.kind === 'rating') ratingUnread += 1;
      else if (item.kind === 'comment' || item.kind === 'reply') interactionUnread += 1;
    }
    return {
      allUnread: unreadCount,
      interactionUnread,
      ratingUnread,
    };
  }, [notifications, unreadCount]);

  const filtered = useMemo(() => {
    if (filter === 'all') return notifications;
    if (filter === 'rating') return notifications.filter((n) => n.kind === 'rating');
    return notifications.filter((n) => n.kind === 'comment' || n.kind === 'reply');
  }, [notifications, filter]);

  if (!open || !currentUser) return null;

  const handleMarkAllRead = async () => {
    if (markingAll || unreadCount <= 0) return;
    setMarkingAll(true);
    try {
      const next = await api.markNotificationsRead({ all: true });
      onDataUpdate(next);
      onToast('已全部标记为已读');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败，请稍后重试');
    } finally {
      setMarkingAll(false);
    }
  };

  const handleOpenDetail = (item: UserNotification) => {
    onSelectPlayer(item.playerId);
    if (!item.read) {
      void api
        .markNotificationsRead({ notificationId: item.id })
        .then((next) => onDataUpdate(next))
        .catch(() => {
          // Non-blocking read sync
        });
    }
  };

  const handleToggleReply = (item: UserNotification) => {
    if (replyingId === item.id) {
      setReplyingId(null);
      setReplyText('');
      setReplyAnonymous(false);
      return;
    }
    flushSync(() => {
      setReplyingId(item.id);
      setReplyText('');
      setReplyAnonymous(false);
    });
    // Focus synchronously inside the click gesture so iOS Safari / WeChat opens the soft keyboard.
    quickReplyInputRef.current?.focus();
  };

  const handleSubmitQuickReply = async (e: React.FormEvent, item: UserNotification) => {
    e.preventDefault();
    const content = replyText.trim();
    if (!content || !item.commentId) {
      onToast('请输入回复内容');
      return;
    }
    if (sendingReply) return;
    setSendingReply(true);
    try {
      if (onPlayerPatch) {
        const patch = await api.addReplyCompact(
          item.commentId,
          content,
          item.anonymous ? undefined : item.actorId,
          item.anonymous ? undefined : item.actorNickname,
          replyAnonymous,
          item.read ? undefined : item.id,
        );
        onPlayerPatch(patch);
      } else {
        let next = await api.addReply(
          item.commentId,
          content,
          item.anonymous ? undefined : item.actorId,
          item.anonymous ? undefined : item.actorNickname,
          replyAnonymous,
        );
        if (!item.read) {
          try {
            next = await api.markNotificationsRead({ notificationId: item.id });
          } catch {
            // Keep reply success even if mark-read fails
          }
        }
        onDataUpdate(next);
      }
      setReplyingId(null);
      setReplyText('');
      setReplyAnonymous(false);
      onToast('回复已发送');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '发送回复失败');
    } finally {
      setSendingReply(false);
    }
  };

  const filterTabs: { key: NotificationFilter; label: string; unread: number }[] = [
    { key: 'all', label: '全部', unread: counts.allUnread },
    { key: 'interaction', label: '评论与回复', unread: counts.interactionUnread },
    { key: 'rating', label: '收到打分', unread: counts.ratingUnread },
  ];

  return (
    <BottomSheetModal
      ariaLabel="消息提醒中心"
      onClose={onClose}
      dismissDisabled={dismissDisabled}
      zIndexClass="z-50"
      panelClassName="w-full max-w-[480px] max-h-[86dvh] bg-[#F4F5F7] rounded-t-3xl sm:rounded-2xl pt-2.5 pb-4 shadow-2xl flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 pb-2.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Bell className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
          <h2 className="text-base font-bold text-[#141518] truncate">消息提醒</h2>
          {unreadCount > 0 && (
            <span className="text-xs font-semibold text-[#C60100] tabular-nums shrink-0">
              {unreadCount} 条未读
            </span>
          )}
        </div>

        {unreadCount > 0 && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="notifications-mark-all-btn"
              disabled={markingAll}
              onClick={handleMarkAllRead}
              className="h-8 px-2.5 rounded-lg bg-white border border-[#E6E8EC] hover:border-[#C60100]/40 text-xs font-semibold text-[#374151] hover:text-[#C60100] inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
            >
              <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>全部已读</span>
            </button>
          </div>
        )}
      </div>

      {/* Filter Tabs */}
      <div className="px-4 pb-3 shrink-0">
        <div
          role="tablist"
          aria-label="消息分类"
          className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-white border border-[#E6E8EC]"
        >
          {filterTabs.map((tab) => {
            const active = filter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab.key)}
                className={`min-h-[34px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1 ${
                  active
                    ? 'bg-[#C60100] text-white'
                    : 'text-[#6B7280] hover:text-[#141518]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.unread > 0 && (
                  <span
                    className={`min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold leading-4 tabular-nums ${
                      active
                        ? 'bg-white/25 text-white'
                        : 'bg-[#FEF2F2] text-[#C60100]'
                    }`}
                  >
                    {tab.unread > 99 ? '99+' : tab.unread}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Notification List */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 space-y-2.5 pb-2 app-scroll">
        {filtered.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#E6E8EC] py-12 px-4 text-center">
            <Bell className="w-8 h-8 text-[#D1D5DB] mx-auto mb-2" aria-hidden="true" />
            <p className="text-sm font-semibold text-[#4B5563]">暂无相关消息提醒</p>
            <p className="text-xs text-[#9CA3AF] mt-1">
              当有人给你打分、评论你的主场或回复你的留言时，会第一时间在这里提醒你
            </p>
          </div>
        ) : (
          filtered.map((item) => {
            const kindMeta = getKindMeta(item.kind);
            const canQuickReply =
              (item.kind === 'comment' || item.kind === 'reply') && Boolean(item.commentId);
            const isReplying = replyingId === item.id;
            const hupuScore =
              typeof item.stars === 'number' ? starsToHupuScore(item.stars) : null;

            return (
              <article
                key={item.id}
                data-testid={`notification-item-${item.kind}`}
                className={`rounded-2xl border p-3.5 transition-colors ${
                  item.read
                    ? 'bg-white border-[#E6E8EC]'
                    : 'bg-[#FFFDFD] border-[#FECACA] shadow-[0_1px_4px_rgba(198,1,0,0.06)]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {/* Actor Avatar */}
                  <div className="relative shrink-0 mt-0.5">
                    {item.kind === 'weekly_settlement' ? (
                      <div className="w-9 h-9 rounded-xl bg-[#FEF3C7] text-[#D97706] flex items-center justify-center">
                        <Trophy className="w-4 h-4" aria-hidden="true" />
                      </div>
                    ) : item.anonymous ? (
                      <div className="w-9 h-9 rounded-xl bg-[#374151] text-white flex items-center justify-center">
                        <UserRound className="w-4 h-4" aria-hidden="true" />
                      </div>
                    ) : (
                      <PlayerAvatar
                        nickname={item.actorNickname}
                        jerseyNumber={
                          item.actorJerseyNumber ?? (item.actorRole === 'spectator' ? '--' : '')
                        }
                        avatarBg={item.actorAvatarBg}
                        avatarPreset={item.actorAvatarPreset}
                        role={item.actorRole}
                        isSystemAdmin={Boolean(
                          item.actorHiddenFromRoster && item.actorRole === 'super_admin',
                        )}
                        size="sm"
                      />
                    )}
                    {!item.read && (
                      <span
                        aria-label="未读"
                        className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#C60100] ring-2 ring-white"
                      />
                    )}
                  </div>

                  {/* Body */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-bold text-[#141518] truncate">
                          {item.actorNickname}
                        </span>
                        <span className={`text-[11px] font-semibold shrink-0 ${kindMeta.colorClass}`}>
                          {item.kind === 'rating'
                            ? '给你打了分'
                            : item.kind === 'comment'
                              ? '评论了你'
                              : item.kind === 'weekly_settlement'
                                ? '上周结算'
                                : '回复了你'}
                        </span>
                      </div>
                      <span className="text-[11px] text-[#9CA3AF] tabular-nums shrink-0">
                        {formatRelativeTime(item.createdAt)}
                      </span>
                    </div>

                    {/* Rating Score Block */}
                    {item.kind === 'rating' && hupuScore !== null && (
                      <div className="mt-2 px-3 py-2 rounded-xl bg-[#FEF2F2]/70 border border-[#FECACA]/60 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Star className="w-4 h-4 text-[#C60100] fill-[#C60100] shrink-0" aria-hidden="true" />
                          <span className="font-score text-lg font-extrabold text-[#C60100] leading-none tabular-nums">
                            {hupuScore.toFixed(1)} 分
                          </span>
                        </div>
                        <StarDisplay score={hupuScore} size="xs" />
                      </div>
                    )}

                    {/* Weekly Settlement Summary */}
                    {item.kind === 'weekly_settlement' && item.content && (
                      <div className="mt-2 px-3 py-2 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[13px] font-semibold text-[#92400E] leading-relaxed">
                        {item.content}
                      </div>
                    )}

                    {/* Comment / Reply Text */}
                    {(item.kind === 'comment' || item.kind === 'reply') && item.content && (
                      <p className="mt-1.5 text-[13px] text-[#1F2937] leading-relaxed break-words">
                        {item.content}
                      </p>
                    )}

                    {/* Quote Snippet for Replies */}
                    {item.kind === 'reply' && item.quoteContent && (
                      <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-[#F4F5F7] border-l-2 border-[#D1D5DB] text-[11px] text-[#6B7280] line-clamp-2">
                        <span className="font-medium text-[#4B5563]">
                          {item.playerNickname}主页 ·{' '}
                        </span>
                        {item.quoteContent}
                      </div>
                    )}

                    {/* Actions Row */}
                    <div className="mt-2.5 flex items-center justify-between gap-2 pt-2 border-t border-[#F3F4F6]">
                      <div className="flex items-center gap-2">
                        {canQuickReply && (
                          <button
                            type="button"
                            data-testid="notification-quick-reply-toggle"
                            onClick={() => handleToggleReply(item)}
                            className={`h-7 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                              isReplying
                                ? 'bg-[#C60100] text-white'
                                : 'bg-[#FEF2F2] text-[#C60100] hover:bg-[#FEE2E2]'
                            }`}
                          >
                            <CornerDownRight className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isReplying ? '收起回复' : '快捷回复'}</span>
                          </button>
                        )}
                        {item.kind === 'rating' && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#6B7280]">
                            <MessageSquare className="w-3 h-3 text-[#9CA3AF]" aria-hidden="true" />
                            <span>{item.playerNickname} 的赛后主页</span>
                          </span>
                        )}
                        {item.kind === 'weekly_settlement' && (
                          <span className="text-[11px] text-[#6B7280] tabular-nums">
                            {item.weekKey ? `周期 ${item.weekKey}` : '上周榜单结算'}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleOpenDetail(item)}
                        className="h-7 px-2 rounded-lg text-xs font-medium text-[#4B5563] hover:text-[#C60100] hover:bg-[#F7F8FA] inline-flex items-center gap-0.5 transition-colors shrink-0"
                      >
                        <span>查看详情</span>
                        <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    {/* Inline Quick Reply Composer */}
                    {isReplying && canQuickReply && (
                      <form
                        onSubmit={(e) => handleSubmitQuickReply(e, item)}
                        className="mt-2.5 pt-2.5 border-t border-[#F0F2F5] space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            ref={quickReplyInputRef}
                            type="text"
                            data-testid="notification-quick-reply-input"
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                            maxLength={200}
                            autoFocus
                            placeholder={`回复 ${item.actorNickname}...`}
                            className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-[#F7F8FA] border border-[#DCE0E6] text-xs text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#C60100] focus:bg-white"
                          />
                          <button
                            type="submit"
                            data-testid="notification-quick-reply-submit"
                            disabled={sendingReply || !replyText.trim()}
                            className="h-9 px-3 rounded-xl bg-[#C60100] hover:bg-[#A00100] disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                          >
                            <Send className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>发送</span>
                          </button>
                        </div>
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-[#6B7280] select-none cursor-pointer">
                          <input
                            type="checkbox"
                            checked={replyAnonymous}
                            onChange={(e) => setReplyAnonymous(e.target.checked)}
                            className="rounded border-[#D1D5DB] text-[#C60100] focus:ring-[#C60100]"
                          />
                          <span>匿名回复</span>
                        </label>
                      </form>
                    )}
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
    </BottomSheetModal>
  );
};
