import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowUp,
  Bell,
  BellPlus,
  ChevronRight,
  CornerDownRight,
  Lightbulb,
  ListFilter,
  Star,
  Sunrise,
  Trophy,
} from 'lucide-react';
import { api } from '../lib/api';
import { usePageView } from '../lib/track';
import {
  countUnreadByFilter,
  filterNotifications,
  formatNotificationTime,
  groupNotificationsByTime,
  type NotificationFilter,
} from '../lib/notificationsGrouping';
import { starsToHupuScore } from '../shared/scoring';
import type {
  BootstrapResponse,
  PlayerPatchResponse,
  PublicPlayer,
  UserNotification,
} from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
import { RichCommentContent } from './common/RichCommentContent';
import { DefaultCommentAvatar, PlayerAvatar } from './PlayerAvatar';
import { StarDisplay } from './StarRating';

interface NotificationsSheetProps {
  open: boolean;
  notifications: UserNotification[];
  unreadCount: number;
  currentUser: PublicPlayer | null;
  onClose: () => void;
  onSelectNotificationDetail: (item: UserNotification) => void;
  onNotificationsMarkedRead: (ids: string[], serverUnreadCount?: number) => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onPlayerPatch?: (patch: PlayerPatchResponse) => void;
  onToast: (msg: string) => void;
  dismissDisabled?: boolean;
}

const VIEWPORT_DWELL_READ_MS = 700;
const BATCH_SYNC_DEBOUNCE_MS = 350;

function getActionLabel(item: UserNotification): string {
  switch (item.kind) {
    case 'rating':
      return '给你打分';
    case 'comment':
      return item.playerId && item.playerId !== item.recipientId
        ? `在 ${item.playerNickname || '球手'} 的评论中提到了你`
        : '评论了你';
    case 'reply':
      return '回复了你';
    case 'like':
      return item.targetType === 'reply' ? '亮了你的回复' : '亮了你的评论';
    case 'room_invite':
      return item.roomKind === 'dining' ? '邀请你约饭' : '邀请你打球';
    case 'dining_application':
      if (item.applicationStatus === 'approved') return '通过了你的申请';
      if (item.applicationStatus === 'rejected') return '婉拒了你的申请';
      return '申请加入约饭局';
    case 'post_match_rate':
      return '赛后互评';
    case 'weekly_settlement':
      return '上周结算';
    case 'daily_summary':
      return '昨日早报';
    case 'weekly_summary':
      return '上周周报';
    case 'highlight_like':
      if (item.targetType === 'reply') return '亮了你的集锦回复';
      if (item.targetType === 'comment') return '亮了你的集锦评论';
      return '亮了你的集锦';
    case 'highlight_comment':
      return '评论了你的集锦';
    case 'highlight_reply':
      return '回复了你的集锦评论';
    case 'highlight_mention':
      return item.commentId ? '在集锦评论中提到了你' : '在集锦中提到了你';
  }
}

function getActorDisplayName(item: UserNotification): string {
  if ((item.kind === 'like' || item.kind === 'highlight_like') && (item.likeCount ?? 1) > 1) {
    return `${item.actorNickname} 等 ${item.likeCount} 人`;
  }
  return item.actorNickname;
}

export const NotificationsSheet: React.FC<NotificationsSheetProps> = ({
  open,
  notifications,
  unreadCount,
  currentUser,
  onClose,
  onSelectNotificationDetail,
  onNotificationsMarkedRead,
  onDataUpdate,
  onPlayerPatch,
  onToast,
  dismissDisabled = false,
}) => {
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [clearingMock, setClearingMock] = useState(false);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyAnonymous, setReplyAnonymous] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  // Keep IDs that were just auto-marked read during this open session visible even when "仅看未读" is on
  // so items don't abruptly jump/vanish while the user is reading them.
  const [sessionReadIds, setSessionReadIds] = useState<Set<string>>(() => new Set());

  const quickReplyInputRef = useRef<HTMLInputElement | null>(null);
  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const itemElementsRef = useRef<Map<string, HTMLElement>>(new Map());
  const dwellTimersRef = useRef<Map<string, number>>(new Map());
  const queuedIdsRef = useRef<Set<string>>(new Set());
  const dispatchedIdsRef = useRef<Set<string>>(new Set());
  const batchTimerRef = useRef<number | null>(null);
  const unreadLookupRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const unreadSet = new Set<string>();
    for (const item of notifications) {
      if (!item.read) unreadSet.add(item.id);
    }
    unreadLookupRef.current = unreadSet;
  }, [notifications]);

  // Reset per-open session trackers and inline composer when sheet closes
  useEffect(() => {
    if (!open) {
      setSessionReadIds(new Set());
      setReplyingId(null);
      setReplyText('');
      setReplyAnonymous(false);
      dispatchedIdsRef.current.clear();
    }
  }, [open]);

  const flushBatchRead = useCallback(() => {
    if (batchTimerRef.current !== null) {
      window.clearTimeout(batchTimerRef.current);
      batchTimerRef.current = null;
    }
    if (queuedIdsRef.current.size === 0) return;
    const ids = Array.from(queuedIdsRef.current);
    queuedIdsRef.current.clear();

    void api
      .markNotificationsReadCompact({ notificationIds: ids })
      .then((res) => {
        onNotificationsMarkedRead([], res.unreadNotificationCount);
      })
      .catch(() => {
        // Allow retry if request fails
        for (const id of ids) {
          dispatchedIdsRef.current.delete(id);
        }
      });
  }, [onNotificationsMarkedRead]);

  const scheduleMarkIdsRead = useCallback(
    (ids: string[], immediate = false) => {
      const fresh: string[] = [];
      for (const id of ids) {
        if (!unreadLookupRef.current.has(id) || dispatchedIdsRef.current.has(id)) {
          continue;
        }
        dispatchedIdsRef.current.add(id);
        queuedIdsRef.current.add(id);
        fresh.push(id);
      }
      if (fresh.length === 0) return;

      // Optimistic local decrement immediately
      setSessionReadIds((prev) => {
        const next = new Set(prev);
        for (const id of fresh) next.add(id);
        return next;
      });
      onNotificationsMarkedRead(fresh);

      if (immediate) {
        flushBatchRead();
        return;
      }

      if (batchTimerRef.current !== null) {
        window.clearTimeout(batchTimerRef.current);
      }
      batchTimerRef.current = window.setTimeout(() => {
        flushBatchRead();
      }, BATCH_SYNC_DEBOUNCE_MS);
    },
    [flushBatchRead, onNotificationsMarkedRead],
  );

  const counts = useMemo(
    () => countUnreadByFilter(notifications, unreadCount),
    [notifications, unreadCount],
  );

  const filtered = useMemo(
    () => filterNotifications(notifications, filter, onlyUnread, sessionReadIds),
    [notifications, filter, onlyUnread, sessionReadIds],
  );

  const grouped = useMemo(() => groupNotificationsByTime(filtered), [filtered]);

  const mockCount = useMemo(
    () => notifications.filter((n) => n.isMock).length,
    [notifications],
  );

  // Viewport exposure auto-read: unread item visible >= 65% for 700ms smoothly turns read
  useEffect(() => {
    if (!open || !currentUser || dismissDisabled || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const rootEl = listContainerRef.current;
    if (!rootEl) return;

    const clearTimer = (id: string) => {
      const existing = dwellTimersRef.current.get(id);
      if (existing !== undefined) {
        window.clearTimeout(existing);
        dwellTimersRef.current.delete(id);
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.notificationId;
          if (!id) continue;
          const isStillUnread =
            unreadLookupRef.current.has(id) && !dispatchedIdsRef.current.has(id);

          if (entry.isIntersecting && entry.intersectionRatio >= 0.65 && isStillUnread) {
            if (!dwellTimersRef.current.has(id)) {
              const timer = window.setTimeout(() => {
                dwellTimersRef.current.delete(id);
                scheduleMarkIdsRead([id], false);
              }, VIEWPORT_DWELL_READ_MS);
              dwellTimersRef.current.set(id, timer);
            }
          } else {
            clearTimer(id);
          }
        }
      },
      {
        root: rootEl,
        threshold: [0, 0.65, 1],
      },
    );

    for (const item of filtered) {
      if (item.read || dispatchedIdsRef.current.has(item.id)) continue;
      const el = itemElementsRef.current.get(item.id);
      if (el) observer.observe(el);
    }

    return () => {
      observer.disconnect();
      for (const timer of dwellTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      dwellTimersRef.current.clear();
    };
  }, [open, currentUser, dismissDisabled, filtered, scheduleMarkIdsRead]);

  // Flush any queued batch reads on sheet close or unmount
  useEffect(() => {
    if (!open) {
      flushBatchRead();
    }
    return () => {
      flushBatchRead();
    };
  }, [open, flushBatchRead]);

  // Keep active quick-reply row cleanly scrolled into view when keyboard opens
  const scrollActiveReplyIntoView = useCallback((targetId: string | null) => {
    if (!targetId) return;
    window.requestAnimationFrame(() => {
      const el = itemElementsRef.current.get(targetId);
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }, []);

  const handleKeyboardChange = useCallback(
    (isOpen: boolean) => {
      if (isOpen && replyingId) {
        scrollActiveReplyIntoView(replyingId);
      }
    },
    [replyingId, scrollActiveReplyIntoView],
  );

  usePageView('sheet_notifications', {
    pageType: 'sheet',
    active: open && Boolean(currentUser),
  });

  if (!open || !currentUser) return null;

  const handleCloseWithFlush = () => {
    flushBatchRead();
    onClose();
  };

  const handleMarkAllRead = async () => {
    if (markingAll || unreadCount <= 0) return;
    setMarkingAll(true);
    try {
      const unreadIds = notifications.filter((n) => !n.read).map((n) => n.id);
      for (const id of unreadIds) dispatchedIdsRef.current.add(id);
      queuedIdsRef.current.clear();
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
    if (!item.read) {
      scheduleMarkIdsRead([item.id], true);
    } else {
      flushBatchRead();
    }
    onSelectNotificationDetail(item);
  };

  const handleToggleReply = (item: UserNotification) => {
    if (!item.read) {
      scheduleMarkIdsRead([item.id], false);
    }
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
    quickReplyInputRef.current?.focus();
    scrollActiveReplyIntoView(item.id);
  };

  const handleSimulateNotifications = async () => {
    if (!import.meta.env.DEV || simulating) return;
    setSimulating(true);
    try {
      const next = await api.simulateNotifications();
      onDataUpdate(next);
      setFilter('all');
      listContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      onToast('已模拟生成 5 条消息提醒');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '模拟消息失败，请稍后重试');
    } finally {
      setSimulating(false);
    }
  };

  const handleClearSimulatedNotifications = async () => {
    if (!import.meta.env.DEV || clearingMock || mockCount <= 0) return;
    setClearingMock(true);
    try {
      const next = await api.clearSimulatedNotifications();
      onDataUpdate(next);
      setReplyingId(null);
      setReplyText('');
      onToast('已清空模拟消息');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '清空模拟消息失败');
    } finally {
      setClearingMock(false);
    }
  };

  const handleSubmitQuickReply = async (e: React.FormEvent, item: UserNotification) => {
    e.preventDefault();
    const content = replyText.trim();
    if (!content || (!item.commentId && !item.isMock)) {
      onToast('请输入回复内容');
      return;
    }
    if (sendingReply) return;
    if (item.isMock && !item.commentId) {
      if (!item.read) {
        scheduleMarkIdsRead([item.id], true);
      }
      setReplyingId(null);
      setReplyText('');
      setReplyAnonymous(false);
      onToast('模拟回复已发送');
      return;
    }
    const targetCommentId = item.commentId!;
    setSendingReply(true);
    try {
      if (onPlayerPatch) {
        const patch = await api.addReplyCompact(
          targetCommentId,
          content,
          item.anonymous ? undefined : item.actorId,
          item.anonymous ? undefined : item.actorNickname,
          replyAnonymous,
          item.read ? undefined : item.id,
        );
        onPlayerPatch(patch);
      } else {
        let next = await api.addReply(
          targetCommentId,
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
      dispatchedIdsRef.current.add(item.id);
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
    { key: 'interaction', label: '互动', unread: counts.interactionUnread },
    { key: 'rating', label: '打分', unread: counts.ratingUnread },
    { key: 'room', label: '球局', unread: counts.roomUnread },
  ];

  const activeTabIndex = Math.max(
    0,
    filterTabs.findIndex((t) => t.key === filter),
  );

  return (
    <BottomSheetModal
      ariaLabel="消息提醒中心"
      onClose={handleCloseWithFlush}
      dismissDisabled={dismissDisabled}
      onKeyboardChange={handleKeyboardChange}
      zIndexClass="z-50"
      panelClassName="w-full max-w-[480px] max-h-[86dvh] bg-[#F5F5F7] rounded-t-[28px] sm:rounded-[24px] pt-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] shadow-2xl flex flex-col overflow-hidden"
    >
      {/* iOS Sheet Navigation Bar */}
      <div
        data-sheet-drag-zone="true"
        className="px-4 pb-2 grid grid-cols-[1fr_auto_1fr] items-center min-h-[44px] shrink-0"
      >
        {/* Left: iOS Mail-style Lightweight Unread Filter Toggle */}
        <div className="flex items-center justify-start">
          <button
            type="button"
            role="switch"
            aria-checked={onlyUnread}
            data-testid="notifications-only-unread-toggle"
            onClick={() => {
              setSessionReadIds(new Set());
              setOnlyUnread((prev) => !prev);
            }}
            className={`min-h-[40px] px-2 -ml-2 rounded-xl text-[13.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors active:opacity-55 ${
              onlyUnread ? 'text-[#C60100]' : 'text-[#6E6E73] hover:text-[#141518]'
            }`}
          >
            <span
              aria-hidden="true"
              className={`w-[22px] h-[22px] rounded-full inline-flex items-center justify-center transition-colors ${
                onlyUnread
                  ? 'bg-[#C60100] text-white'
                  : 'bg-black/[0.06] text-[#6E6E73]'
              }`}
            >
              <ListFilter className="w-3 h-3" strokeWidth={2.2} />
            </span>
            <span>仅未读</span>
          </button>
        </div>

        {/* Center: Clean iOS Sheet Title + Subtle Unread Subtitle */}
        <div className="text-center min-w-0 px-2">
          <h2 className="text-[16px] font-semibold text-[#141518] tracking-[-0.015em] leading-tight">
            消息提醒
          </h2>
          {unreadCount > 0 && (
            <p
              data-testid="notifications-unread-counter"
              className="text-[11px] font-medium text-[#8E8E93] tabular-nums leading-tight mt-0.5"
            >
              {unreadCount} 条未读
            </p>
          )}
        </div>

        {/* Right: Borderless iOS Text Action */}
        <div className="flex items-center justify-end">
          {unreadCount > 0 && (
            <button
              type="button"
              data-testid="notifications-mark-all-btn"
              disabled={markingAll}
              onClick={handleMarkAllRead}
              className="min-h-[40px] px-2 -mr-2 rounded-xl text-[13.5px] font-medium text-[#C60100] hover:text-[#A00100] active:opacity-50 transition-opacity whitespace-nowrap disabled:opacity-40"
            >
              {markingAll ? '处理中…' : '全部已读'}
            </button>
          )}
        </div>
      </div>

      {/* Native iOS 4-Segment Control */}
      <div className="px-4 pb-3 shrink-0">
        <div
          role="tablist"
          aria-label="消息分类"
          className="relative grid grid-cols-4 p-[2px] rounded-[10px] bg-black/[0.06]"
        >
          {/* Sliding white thumb */}
          <span
            aria-hidden="true"
            style={{ transform: `translate3d(${activeTabIndex * 100}%, 0, 0)` }}
            className="pointer-events-none absolute top-[2px] left-[2px] w-[calc((100%-4px)/4)] h-[calc(100%-4px)] rounded-[8px] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.08),0_0.5px_1px_rgba(0,0,0,0.04)] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          />
          {filterTabs.map((tab) => {
            const active = filter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`notifications-tab-${tab.key}`}
                onClick={() => setFilter(tab.key)}
                className={`relative z-10 min-h-[32px] rounded-[8px] text-[12.5px] transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1 ${
                  active ? 'font-semibold text-[#141518]' : 'font-medium text-[#6E6E73] hover:text-[#141518]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.unread > 0 && (
                  <span
                    className={`text-[11px] font-medium tabular-nums leading-none ${
                      active ? 'text-[#C60100]' : 'text-[#8E8E93]'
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

      {/* Scrollable iOS Inset Grouped Notification List */}
      <div
        ref={listContainerRef}
        className="flex-1 min-h-0 overflow-y-auto px-4 pb-2 space-y-4 app-scroll"
      >
        {grouped.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <div className="w-12 h-12 rounded-full bg-black/[0.04] text-[#8E8E93] flex items-center justify-center mx-auto mb-3">
              <Bell className="w-5 h-5" strokeWidth={1.8} aria-hidden="true" />
            </div>
            <p className="text-[15px] font-semibold text-[#141518]">
              {onlyUnread ? '当前没有未读消息' : '暂时没有消息提醒'}
            </p>
            <p className="text-[13px] text-[#8E8E93] mt-1.5 leading-relaxed max-w-[260px] mx-auto">
              {onlyUnread
                ? '你已看完当前分类下的所有新提醒'
                : '有人给你打分、评论、点亮或发出球局提醒时，会在这里第一时间提醒你'}
            </p>
            {onlyUnread && (
              <button
                type="button"
                onClick={() => {
                  setSessionReadIds(new Set());
                  setOnlyUnread(false);
                }}
                className="mt-4 min-h-[40px] px-4 rounded-full text-[14px] font-medium text-[#C60100] active:opacity-50 transition-opacity"
              >
                查看全部消息
              </button>
            )}
          </div>
        ) : (
          grouped.map((group) => (
            <section key={group.bucket} aria-label={group.label}>
              <h3 className="px-3.5 pb-1.5 text-[12px] font-medium text-[#6E6E73] tracking-[0.01em]">
                {group.label}
              </h3>

              <div className="bg-white rounded-[16px] overflow-hidden ring-1 ring-black/[0.04]">
                {group.items.map((item, idx) => {
                  const canQuickReply =
                    (item.kind === 'comment' || item.kind === 'reply') &&
                    (Boolean(item.commentId) || Boolean(item.isMock));
                  const isReplying = replyingId === item.id;
                  const hupuScore =
                    typeof item.stars === 'number' ? starsToHupuScore(item.stars) : null;
                  const actionLabel = getActionLabel(item);
                  const actorDisplayName = getActorDisplayName(item);
                  const timeLabel = formatNotificationTime(item.createdAt);

                  return (
                    <React.Fragment key={item.id}>
                      {idx > 0 && (
                        <div className="ml-[70px] h-px bg-black/[0.06]" aria-hidden="true" />
                      )}

                      <article
                        ref={(el) => {
                          if (el) itemElementsRef.current.set(item.id, el);
                          else itemElementsRef.current.delete(item.id);
                        }}
                        data-notification-id={item.id}
                        data-testid={`notification-item-${item.kind}`}
                        className="relative"
                      >
                        {/* Tap-anywhere row -> navigate straight to detail */}
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => handleOpenDetail(item)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              handleOpenDetail(item);
                            }
                          }}
                          className="w-full text-left flex items-start gap-2.5 pl-2.5 pr-3.5 py-3 transition-colors duration-150 hover:bg-black/[0.018] active:bg-black/[0.04] cursor-pointer focus-visible:outline-none focus-visible:bg-black/[0.03]"
                        >
                          {/* Leading Column: Quiet iOS Unread Dot Slot + Circular Avatar */}
                          <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                            <span
                              aria-label={item.read ? undefined : '未读'}
                              className="w-2 h-9 flex items-center justify-center shrink-0"
                            >
                              <span
                                className={`w-[7px] h-[7px] rounded-full bg-[#C60100] transition-opacity duration-300 ${
                                  item.read ? 'opacity-0' : 'opacity-100'
                                }`}
                              />
                            </span>

                            {item.kind === 'weekly_settlement' || item.kind === 'weekly_summary' ? (
                              <div className="w-9 h-9 rounded-full bg-[#FEF3C7] text-[#D97706] flex items-center justify-center ring-1 ring-[#F59E0B]/15 shrink-0">
                                <Trophy className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                              </div>
                            ) : item.kind === 'daily_summary' ? (
                              <div className="w-9 h-9 rounded-full bg-[#FFF3E8] text-[#C85A17] flex items-center justify-center ring-1 ring-[#EA580C]/15 shrink-0">
                                <Sunrise className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                              </div>
                            ) : item.kind === 'post_match_rate' ? (
                              <div className="w-9 h-9 rounded-full bg-[#FEF0F0] text-[#C60100] flex items-center justify-center ring-1 ring-[#C60100]/15 shrink-0">
                                <Star className="w-4 h-4 fill-[#C60100]/15" strokeWidth={2} aria-hidden="true" />
                              </div>
                            ) : item.anonymous ? (
                              <DefaultCommentAvatar className="w-9 h-9" />
                            ) : (
                              <PlayerAvatar
                                nickname={item.actorNickname}
                                jerseyNumber={
                                  item.actorJerseyNumber ??
                                  (item.actorRole === 'spectator' ? '--' : '')
                                }
                                avatarBg={item.actorAvatarBg}
                                avatarPreset={item.actorAvatarPreset}
                                role={item.actorRole}
                                isSystemAdmin={Boolean(
                                  item.actorHiddenFromRoster && item.actorRole === 'super_admin',
                                )}
                                size="sm"
                                shape="circle"
                              />
                            )}
                          </div>

                          {/* Main Content Column */}
                          <div className="min-w-0 flex-1">
                            {/* Line 1: Actor + Action + Relative Time + Disclosure Chevron */}
                            <div className="flex items-baseline justify-between gap-2">
                              <div className="flex items-baseline gap-1.5 min-w-0">
                                <span className="text-[14px] font-semibold text-[#141518] truncate leading-snug">
                                  {actorDisplayName}
                                </span>
                                <span className="text-[13px] font-normal text-[#6E6E73] shrink-0 leading-snug">
                                  {actionLabel}
                                </span>
                              </div>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <span className="text-[12px] text-[#8E8E93] tabular-nums leading-none">
                                  {timeLabel}
                                </span>
                                <ChevronRight
                                  className="w-3.5 h-3.5 text-[#C7C7CC] -mr-0.5"
                                  strokeWidth={2}
                                  aria-hidden="true"
                                />
                              </div>
                            </div>

                            {/* Line 2A: Rating Score (Normal-width Sans + Medium 500 + Tabular Nums) */}
                            {item.kind === 'rating' && hupuScore !== null && (
                              <div className="mt-1 flex items-center flex-wrap gap-x-2 gap-y-0.5">
                                <span className="text-[16px] font-medium text-[#C60100] tabular-nums leading-tight">
                                  {hupuScore.toFixed(1)} 分
                                </span>
                                <StarDisplay score={hupuScore} size="xs" blurUnlit />
                              </div>
                            )}

                            {/* Line 2B: Comment / Reply Text */}
                            {(item.kind === 'comment' ||
                              item.kind === 'reply' ||
                              item.kind === 'highlight_comment' ||
                              item.kind === 'highlight_reply' ||
                              item.kind === 'highlight_mention') &&
                              item.content && (
                                <p className="mt-1 text-[14px] text-[#141518] leading-[1.45] line-clamp-2 break-words">
                                  <RichCommentContent text={item.content} emojiSize={17} />
                                </p>
                              )}

                            {/* Quiet Reply Context Quote (No thick left accent border) */}
                            {(item.kind === 'reply' || item.kind === 'highlight_reply') &&
                              item.quoteContent && (
                                <p className="mt-1 text-[12px] text-[#8E8E93] leading-snug line-clamp-1">
                                  回复「<RichCommentContent text={item.quoteContent} emojiSize={15} />」
                                </p>
                              )}

                            {(item.kind === 'highlight_comment' ||
                              item.kind === 'highlight_mention') &&
                              item.postTitle && (
                                <p className="mt-1 text-[12px] text-[#8E8E93] leading-snug line-clamp-1">
                                  集锦「{item.postTitle}」
                                </p>
                              )}

                            {/* Line 2C: Like Notification Quote */}
                            {(item.kind === 'like' || item.kind === 'highlight_like') && (
                              <div className="mt-1 flex items-center gap-1.5 text-[12.5px] text-[#6E6E73] min-w-0">
                                <Lightbulb
                                  className="w-3.5 h-3.5 text-[#D97706] shrink-0"
                                  aria-hidden="true"
                                />
                                <p className="line-clamp-1 break-words min-w-0">
                                  {item.quoteContent ? (
                                    <>
                                      「<RichCommentContent text={item.quoteContent} emojiSize={15} />」
                                    </>
                                  ) : item.postTitle ? (
                                    `集锦「${item.postTitle}」`
                                  ) : (
                                    `评 ${item.playerNickname}`
                                  )}
                                </p>
                              </div>
                            )}

                            {/* Line 2D: Room Invite / Dining Application / Post-Match Rate */}
                            {(item.kind === 'room_invite' ||
                              item.kind === 'dining_application' ||
                              item.kind === 'post_match_rate') && (
                              <div className="mt-1">
                                {item.content && (
                                  <p className="text-[13.5px] text-[#141518] leading-[1.45] line-clamp-2 break-words">
                                    {item.content}
                                  </p>
                                )}
                                <p className="mt-0.5 text-[12px] text-[#8E8E93] truncate">
                                  {item.kind === 'post_match_rate'
                                    ? '点击直接进入赛后互评'
                                    : item.roomTitle
                                      ? `${item.roomKind === 'dining' ? '约饭局' : '球局'} · ${item.roomTitle}`
                                      : '前往约球房查看'}
                                </p>
                              </div>
                            )}

                            {/* Line 2E: Weekly Settlement & 06:00 AM Summary Digests */}
                            {(item.kind === 'weekly_settlement' ||
                              item.kind === 'daily_summary' ||
                              item.kind === 'weekly_summary') && (
                              <div className="mt-1">
                                {item.content && (
                                  <p className="text-[13.5px] text-[#141518] leading-[1.45] line-clamp-2 break-words">
                                    {item.content}
                                  </p>
                                )}
                                <p className="mt-0.5 text-[12px] text-[#8E8E93] tabular-nums">
                                  {item.kind === 'weekly_summary'
                                    ? item.digestPeriodKey
                                      ? `周期 ${item.digestPeriodKey} · 点击查看上周周报`
                                      : '点击查看上周评分周报'
                                    : item.kind === 'daily_summary'
                                      ? item.digestPeriodKey
                                        ? `${item.digestPeriodKey} · 点击查看昨日早报`
                                        : '点击查看昨日评分早报'
                                      : item.weekKey
                                        ? `周期 ${item.weekKey} · 点击查看归档榜`
                                        : '上周榜单结算'}
                                </p>
                              </div>
                            )}

                            {/* Lightweight Inline Reply Trigger (Comments & Replies Only) */}
                            {canQuickReply && (
                              <div className="mt-1.5 flex items-center">
                                <button
                                  type="button"
                                  data-testid="notification-quick-reply-toggle"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleToggleReply(item);
                                  }}
                                  className={`min-h-[30px] px-2 -ml-2 rounded-lg text-[12.5px] font-medium inline-flex items-center gap-1 transition-colors active:bg-black/[0.05] ${
                                    isReplying
                                      ? 'text-[#C60100]'
                                      : 'text-[#6E6E73] hover:text-[#C60100]'
                                  }`}
                                >
                                  <CornerDownRight className="w-3.5 h-3.5" strokeWidth={1.9} aria-hidden="true" />
                                  <span>{isReplying ? '收起回复' : '回复'}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* iOS Capsule Inline Quick Reply Composer */}
                        {isReplying && canQuickReply && (
                          <form
                            onClick={(e) => e.stopPropagation()}
                            onSubmit={(e) => handleSubmitQuickReply(e, item)}
                            className="pl-[70px] pr-3.5 pb-3 pt-0.5 space-y-2"
                          >
                            <div className="flex items-center gap-1.5 rounded-full bg-[#F2F2F7] pl-3.5 pr-1.5 py-1 ring-1 ring-black/[0.06] focus-within:bg-white focus-within:ring-[#C60100]/40 transition-colors">
                              <input
                                ref={quickReplyInputRef}
                                type="text"
                                data-testid="notification-quick-reply-input"
                                value={replyText}
                                onChange={(e) => setReplyText(e.target.value)}
                                maxLength={200}
                                autoFocus
                                placeholder={`回复 ${item.actorNickname}...`}
                                className="flex-1 min-w-0 h-8 bg-transparent text-[13.5px] text-[#141518] placeholder:text-[#8E8E93] focus:outline-none"
                              />
                              <button
                                type="submit"
                                data-testid="notification-quick-reply-submit"
                                aria-label="发送回复"
                                disabled={sendingReply || !replyText.trim()}
                                className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-all ${
                                  replyText.trim() && !sendingReply
                                    ? 'bg-[#C60100] hover:bg-[#A00100] text-white active:scale-95'
                                    : 'bg-[#D1D1D6] text-white cursor-not-allowed'
                                }`}
                              >
                                <ArrowUp className="w-4 h-4" strokeWidth={2.5} aria-hidden="true" />
                              </button>
                            </div>

                            <div className="flex items-center justify-between px-1">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={replyAnonymous}
                                onClick={() => setReplyAnonymous((prev) => !prev)}
                                className="min-h-[28px] inline-flex items-center gap-2 text-[12px] text-[#6E6E73] select-none active:opacity-70"
                              >
                                <span
                                  aria-hidden="true"
                                  className={`relative w-[28px] h-[17px] rounded-full transition-colors duration-200 ${
                                    replyAnonymous ? 'bg-[#C60100]' : 'bg-[#E5E5EA]'
                                  }`}
                                >
                                  <span
                                    className={`absolute top-[1.5px] left-[1.5px] w-[14px] h-[14px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-transform duration-200 ${
                                      replyAnonymous ? 'translate-x-[11px]' : 'translate-x-0'
                                    }`}
                                  />
                                </span>
                                <span>匿名回复</span>
                              </button>

                              {replyText.length > 0 && (
                                <span className="text-[11px] text-[#8E8E93] tabular-nums">
                                  {replyText.length}/200
                                </span>
                              )}
                            </div>
                          </form>
                        )}
                      </article>
                    </React.Fragment>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </div>

      {/* Dev-only iOS Bottom Utility Toolbar: One-Click Simulate & Clear Mock */}
      {import.meta.env.DEV && (
        <div
          className={`shrink-0 px-4 pt-2.5 pb-1 border-t border-black/[0.05] flex items-center gap-2 ${
            mockCount > 0 ? 'justify-between' : 'justify-center'
          }`}
        >
          <button
            type="button"
            data-testid="notifications-simulate-btn"
            disabled={simulating}
            onClick={handleSimulateNotifications}
            className="min-h-[38px] px-4 rounded-full bg-white ring-1 ring-black/[0.06] text-[13px] font-medium text-[#141518] inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:bg-black/[0.04] transition-colors disabled:opacity-50"
          >
            <BellPlus className="w-3.5 h-3.5 text-[#C60100] shrink-0" strokeWidth={2.1} aria-hidden="true" />
            <span>{simulating ? '正在模拟…' : '一键模拟消息'}</span>
          </button>

          {mockCount > 0 && (
            <button
              type="button"
              data-testid="notifications-clear-mock-btn"
              disabled={clearingMock}
              onClick={handleClearSimulatedNotifications}
              className="min-h-[38px] px-2.5 rounded-xl text-[13px] font-medium text-[#6E6E73] hover:text-[#C60100] active:opacity-50 transition-opacity whitespace-nowrap disabled:opacity-40"
            >
              {clearingMock ? '清空中…' : `清空模拟 (${mockCount})`}
            </button>
          )}
        </div>
      )}
    </BottomSheetModal>
  );
};
