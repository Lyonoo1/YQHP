import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronRight,
  Clock,
  Crown,
  MapPin,
  MessageSquare,
  RefreshCw,
  Search,
  Star,
  Swords,
  ThumbsUp,
} from 'lucide-react';
import { api } from '../lib/api';
import { usePageView } from '../lib/track';
import { ROOM_MODE_CONFIGS } from '../shared/scoring';
import type {
  AdminUserAccount,
  AdminUserActivityResponse,
  PublicActivityUser,
  PublicUserActivityResponse,
  UserRole,
} from '../shared/types';
import { PlayerAvatar, SuperAdminAvatar } from './PlayerAvatar';
import { BottomSheetModal } from './BottomSheetModal';
import { RichCommentContent } from './common/RichCommentContent';

export interface ActivityFallbackUser {
  id: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  account?: string;
  role?: UserRole;
  hiddenFromRoster?: boolean;
}

export interface UserActivityModalProps {
  userId: string | null;
  mode: 'public' | 'admin';
  fallbackUser?: ActivityFallbackUser | null;
  zIndexClass?: string;
  onClose: () => void;
  onSelectPlayer?: (playerId: string) => void;
  onSelectRoom?: (roomId: string) => void;
}

export interface UserActivityContentProps {
  userId: string | null;
  mode: 'public' | 'admin';
  fallbackUser?: ActivityFallbackUser | null;
  onClose?: () => void;
  onSelectPlayer?: (playerId: string) => void;
  onSelectRoom?: (roomId: string) => void;
  embedded?: boolean;
  onResolvedNickname?: (nickname: string) => void;
}

type ActivityTab = 'all' | 'ratings' | 'comments' | 'rooms';
type RatingDirectionFilter = 'all' | 'given' | 'received';
type CommentDirectionFilter = 'all' | 'authored' | 'received';

const PREVIEW_ROOMS = 4;
const PREVIEW_RATINGS = 6;
const PREVIEW_COMMENTS = 5;
const PAGE_SIZE = 15;

function formatActivityTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '--';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ts));
}

function getRoleBadge(role: UserRole): { label: string; className: string } {
  if (role === 'super_admin') {
    return { label: '系统超管', className: 'bg-[#141518] text-white' };
  }
  if (role === 'admin') {
    return { label: '管理员', className: 'bg-[#FEF2F2] text-[#C60100] border border-[#FECACA]' };
  }
  if (role === 'spectator') {
    return { label: '游客', className: 'bg-[#EEF2FF] text-[#3730A3] border border-[#C7D2FE]' };
  }
  return { label: '球手', className: 'bg-[#F3F4F6] text-[#4B5563]' };
}

function isAdminActivity(
  data: AdminUserActivityResponse | PublicUserActivityResponse | null,
  mode: 'public' | 'admin',
): data is AdminUserActivityResponse {
  return mode === 'admin' && data !== null;
}

export const UserActivityContent: React.FC<UserActivityContentProps> = ({
  userId,
  mode,
  fallbackUser,
  onClose,
  onSelectPlayer,
  onSelectRoom,
  embedded = false,
  onResolvedNickname,
}) => {
  const [activity, setActivity] = useState<
    AdminUserActivityResponse | PublicUserActivityResponse | null
  >(null);
  const [activityUserId, setActivityUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ActivityTab>('all');
  const [ratingFilter, setRatingFilter] = useState<RatingDirectionFilter>('all');
  const [commentFilter, setCommentFilter] = useState<CommentDirectionFilter>('all');
  const [keyword, setKeyword] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const commitRafRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const onResolvedNicknameRef = useRef(onResolvedNickname);
  onResolvedNicknameRef.current = onResolvedNickname;

  const loadActivity = useCallback(
    async (targetId: string) => {
      setLoading(true);
      setError(null);
      try {
        const res =
          mode === 'admin'
            ? await api.adminGetUserActivity(targetId)
            : await api.getPlayerActivity(targetId);
        if (commitRafRef.current !== null) {
          window.cancelAnimationFrame(commitRafRef.current);
        }
        commitRafRef.current = window.requestAnimationFrame(() => {
          commitRafRef.current = null;
          setActivity(res);
          setActivityUserId(targetId);
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : '加载个人活动记录失败');
      } finally {
        setLoading(false);
      }
    },
    [mode],
  );

  useEffect(() => {
    return () => {
      if (commitRafRef.current !== null) {
        window.cancelAnimationFrame(commitRafRef.current);
      }
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (commitRafRef.current !== null) {
      window.cancelAnimationFrame(commitRafRef.current);
      commitRafRef.current = null;
    }
    if (!userId) {
      setActivity(null);
      setActivityUserId(null);
      setError(null);
      setTab('all');
      setRatingFilter('all');
      setCommentFilter('all');
      setKeyword('');
      setVisibleLimit(PAGE_SIZE);
      return;
    }
    setActivity(null);
    setActivityUserId(null);
    setTab('all');
    setRatingFilter('all');
    setCommentFilter('all');
    setKeyword('');
    setVisibleLimit(PAGE_SIZE);
    void loadActivity(userId);
  }, [userId, loadActivity]);

  const switchTab = (next: ActivityTab) => {
    setTab(next);
    setKeyword('');
    setVisibleLimit(PAGE_SIZE);
    if (scrollRafRef.current !== null) {
      window.cancelAnimationFrame(scrollRafRef.current);
    }
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      scrollBodyRef.current?.scrollTo({ top: 0 });
    });
  };

  const adminUser: AdminUserAccount | null = isAdminActivity(activity, mode)
    ? activity.user
    : null;
  const publicUser: PublicActivityUser | null =
    mode === 'public' && activity ? activity.user : null;

  const displayRole: UserRole | undefined =
    mode === 'admin'
      ? (adminUser?.role ?? fallbackUser?.role)
      : publicUser?.isSpectator || fallbackUser?.role === 'spectator'
        ? 'spectator'
        : undefined;
  const isSpectatorTarget = displayRole === 'spectator';

  const givenRatings = activity?.givenRatings ?? [];
  const receivedRatings = isSpectatorTarget ? [] : (activity?.receivedRatings ?? []);
  const authoredComments = activity?.authoredComments ?? [];
  const receivedComments = isSpectatorTarget ? [] : (activity?.receivedComments ?? []);
  const joinedRooms = activity?.joinedRooms ?? [];

  const totalRatings = givenRatings.length + receivedRatings.length;
  const totalComments = authoredComments.length + receivedComments.length;
  const totalAll = totalRatings + totalComments + joinedRooms.length;

  const filteredRatings = useMemo(() => {
    const merged =
      ratingFilter === 'given'
        ? givenRatings
        : ratingFilter === 'received'
          ? receivedRatings
          : [...givenRatings, ...receivedRatings].sort((a, b) =>
              b.updatedAt.localeCompare(a.updatedAt),
            );
    const q = keyword.trim().toLowerCase();
    if (!q) return merged;
    return merged.filter(
      (item) =>
        item.counterpartyNickname.toLowerCase().includes(q) ||
        item.counterpartyJerseyNumber.includes(q),
    );
  }, [givenRatings, receivedRatings, ratingFilter, keyword]);

  const filteredComments = useMemo(() => {
    const merged =
      commentFilter === 'authored'
        ? authoredComments
        : commentFilter === 'received'
          ? receivedComments
          : [...authoredComments, ...receivedComments].sort((a, b) =>
              b.createdAt.localeCompare(a.createdAt),
            );
    const q = keyword.trim().toLowerCase();
    if (!q) return merged;
    return merged.filter(
      (item) =>
        item.content.toLowerCase().includes(q) ||
        item.targetPlayerNickname.toLowerCase().includes(q) ||
        item.authorNickname.toLowerCase().includes(q) ||
        (item.replyToNickname?.toLowerCase().includes(q) ?? false),
    );
  }, [authoredComments, receivedComments, commentFilter, keyword]);

  const filteredRooms = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return joinedRooms;
    return joinedRooms.filter(
      (room) =>
        room.title.toLowerCase().includes(q) ||
        room.courtNote.toLowerCase().includes(q) ||
        room.roleLabel.toLowerCase().includes(q),
    );
  }, [joinedRooms, keyword]);

  const displayNickname =
    adminUser?.nickname ?? publicUser?.nickname ?? fallbackUser?.nickname ?? '球手';

  useEffect(() => {
    if (userId) {
      onResolvedNicknameRef.current?.(displayNickname);
    }
  }, [displayNickname, userId]);

  if (!userId) return null;

  const displayJersey =
    adminUser?.jerseyNumber ?? publicUser?.jerseyNumber ?? fallbackUser?.jerseyNumber ?? '00';
  const displayAvatarBg =
    adminUser?.avatarBg ?? publicUser?.avatarBg ?? fallbackUser?.avatarBg;
  const displayAvatarPreset =
    adminUser?.avatarPreset ?? publicUser?.avatarPreset ?? fallbackUser?.avatarPreset;
  const isHiddenAdmin =
    mode === 'admin' && Boolean(adminUser?.hiddenFromRoster ?? fallbackUser?.hiddenFromRoster);
  const displayAccount =
    mode === 'admin' ? (adminUser?.account ?? fallbackUser?.account) : undefined;
  const roleMeta =
    displayRole && (mode === 'admin' || isSpectatorTarget)
      ? getRoleBadge(displayRole)
      : null;

  const previewRatings = [...givenRatings, ...receivedRatings]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, PREVIEW_RATINGS);
  const previewComments = [...authoredComments, ...receivedComments]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, PREVIEW_COMMENTS);
  const previewRooms = joinedRooms.slice(0, PREVIEW_ROOMS);

  const showRatingsSearch = tab === 'ratings' && totalRatings > 8;
  const showCommentsSearch = tab === 'comments' && totalComments > 8;
  const showRoomsSearch = tab === 'rooms' && joinedRooms.length > 6;

  const isInitialLoading = (loading || activityUserId !== userId) && !error;

  const headerInner = (
    <div
      {...(embedded ? {} : { 'data-sheet-drag-zone': 'true' })}
      className={
        embedded
          ? 'px-3.5 py-2.5 flex items-center justify-between gap-2'
          : 'flex items-center justify-between gap-2 pb-3 border-b border-[#F0F2F5] shrink-0 cursor-grab active:cursor-grabbing touch-none select-none'
      }
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {isHiddenAdmin ? (
          <SuperAdminAvatar size="sm" />
        ) : (
          <PlayerAvatar
            nickname={displayNickname}
            jerseyNumber={displayJersey}
            avatarBg={displayAvatarBg}
            avatarPreset={displayAvatarPreset}
            role={displayRole}
            size="sm"
          />
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <h3 className="text-base font-bold text-[#141518] truncate max-w-[155px]">
              {displayNickname}
            </h3>
            {roleMeta && (
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold leading-none ${roleMeta.className}`}
              >
                {roleMeta.label}
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#6B7280] tabular-nums mt-0.5 truncate">
            {mode === 'admin' && displayAccount ? `账号 ${displayAccount} · ` : ''}
            {!isHiddenAdmin && !isSpectatorTarget && `#${displayJersey} · `}
            个人活动记录
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {mode === 'public' && onSelectPlayer && !isSpectatorTarget && (
          <button
            type="button"
            onClick={() => {
              onClose?.();
              onSelectPlayer(userId);
            }}
            className="min-h-[34px] px-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#C60100] text-xs font-semibold hover:bg-[#FEE2E2] whitespace-nowrap"
          >
            去评分
          </button>
        )}
        <button
          type="button"
          onClick={() => void loadActivity(userId)}
          aria-label="刷新活动记录"
          className={`min-w-[38px] min-h-[38px] flex items-center justify-center rounded-full ${
            embedded
              ? 'text-[#007AFF] hover:bg-black/[0.04]'
              : 'text-[#6B7280] hover:text-[#141518]'
          }`}
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>
    </div>
  );

  const summaryKpi = (
    <p
      className={
        embedded
          ? 'px-3.5 py-2 text-[12px] text-[rgba(60,60,67,0.6)] tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5'
          : 'py-2 border-b border-[#F0F2F5] text-[11px] text-[#6B7280] tabular-nums shrink-0 flex flex-wrap items-center gap-x-1.5 gap-y-0.5'
      }
    >
      <span>发出打分 {givenRatings.length}</span>
      {!isSpectatorTarget && (
        <>
          <span aria-hidden="true">·</span>
          <span>收到打分 {receivedRatings.length}</span>
        </>
      )}
      <span aria-hidden="true">·</span>
      <span>
        {mode === 'public' ? '公开评论' : '发表评论'} {authoredComments.length}
      </span>
      <span aria-hidden="true">·</span>
      <span>
        {isSpectatorTarget ? '参与约饭' : '参与约球'} {joinedRooms.length}
      </span>
    </p>
  );

  const categoryTabs = (
    <div
      className={
        embedded
          ? 'mx-4 mt-3 grid grid-cols-4 gap-0.5 p-[3px] rounded-[9px] bg-[rgba(120,120,128,0.12)] shrink-0'
          : 'grid grid-cols-4 gap-0.5 p-0.5 mt-2 rounded-lg bg-[#F2F4F7] shrink-0'
      }
      role="tablist"
      aria-label="个人活动分类"
    >
      {(
        [
          { key: 'all', label: `全部 ${totalAll}` },
          { key: 'ratings', label: `打分 ${totalRatings}` },
          { key: 'comments', label: `评论 ${totalComments}` },
          {
            key: 'rooms',
            label: `${isSpectatorTarget ? '约饭' : '约球'} ${joinedRooms.length}`,
          },
        ] as const
      ).map((item) => (
        <button
          key={item.key}
          type="button"
          role="tab"
          aria-selected={tab === item.key}
          onClick={() => switchTab(item.key)}
          className={
            embedded
              ? `min-h-[28px] rounded-[7px] text-[12px] font-semibold transition-colors whitespace-nowrap tabular-nums ${
                  tab === item.key
                    ? 'bg-white text-[#141518] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                    : 'text-[rgba(60,60,67,0.72)] hover:text-[#141518]'
                }`
              : `min-h-[26px] rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums ${
                  tab === item.key
                    ? 'bg-white text-[#C60100] shadow-xs'
                    : 'text-[#6B7280] hover:text-[#141518]'
                }`
          }
        >
          {item.label}
        </button>
      ))}
    </div>
  );

  const innerContent = (
    <>
      {embedded ? (
        <div className="mx-4 mt-3 rounded-[12px] bg-white overflow-hidden shrink-0">
          {headerInner}
          <div className="h-px bg-[rgba(60,60,67,0.12)] ml-3.5" />
          {summaryKpi}
        </div>
      ) : (
        <>
          {headerInner}
          {summaryKpi}
        </>
      )}

      {categoryTabs}

        {/* Sub-filters & Search for High-Volume Tabs */}
        {tab === 'ratings' && totalRatings > 0 && (!isSpectatorTarget || showRatingsSearch) && (
          <div className={embedded ? 'mx-4 mt-2.5 space-y-2 shrink-0' : 'mt-2.5 space-y-2 shrink-0'}>
            {!isSpectatorTarget && (
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { key: 'all', label: `全部 (${totalRatings})` },
                    { key: 'given', label: `打出 (${givenRatings.length})` },
                    { key: 'received', label: `收到 (${receivedRatings.length})` },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      setRatingFilter(opt.key);
                      setVisibleLimit(PAGE_SIZE);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors tabular-nums ${
                      ratingFilter === opt.key
                        ? 'bg-[#141518] text-white'
                        : embedded
                          ? 'bg-white text-[rgba(60,60,67,0.75)] hover:text-[#141518]'
                          : 'bg-[#F4F5F7] text-[#4B5563] hover:text-[#141518]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
            {showRatingsSearch && (
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={keyword}
                  onChange={(e) => {
                    setKeyword(e.target.value);
                    setVisibleLimit(PAGE_SIZE);
                  }}
                  aria-label="筛选打分记录"
                  placeholder="按球手昵称或球号筛选..."
                  className={
                    embedded
                      ? 'w-full h-9 pl-8 pr-3 rounded-[10px] bg-white border border-black/[0.06] text-xs text-[#141518] focus:outline-none focus:border-[#007AFF]'
                      : 'w-full h-9 pl-8 pr-3 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] text-xs text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white'
                  }
                />
              </div>
            )}
          </div>
        )}

        {tab === 'comments' && totalComments > 0 && (!isSpectatorTarget || showCommentsSearch) && (
          <div className={embedded ? 'mx-4 mt-2.5 space-y-2 shrink-0' : 'mt-2.5 space-y-2 shrink-0'}>
            {!isSpectatorTarget && (
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { key: 'all', label: `全部 (${totalComments})` },
                    { key: 'authored', label: `发表 (${authoredComments.length})` },
                    { key: 'received', label: `收到 (${receivedComments.length})` },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      setCommentFilter(opt.key);
                      setVisibleLimit(PAGE_SIZE);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors tabular-nums ${
                      commentFilter === opt.key
                        ? 'bg-[#141518] text-white'
                        : embedded
                          ? 'bg-white text-[rgba(60,60,67,0.75)] hover:text-[#141518]'
                          : 'bg-[#F4F5F7] text-[#4B5563] hover:text-[#141518]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
            {showCommentsSearch && (
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={keyword}
                  onChange={(e) => {
                    setKeyword(e.target.value);
                    setVisibleLimit(PAGE_SIZE);
                  }}
                  aria-label="筛选评论记录"
                  placeholder="搜索评论内容或球手昵称..."
                  className={
                    embedded
                      ? 'w-full h-9 pl-8 pr-3 rounded-[10px] bg-white border border-black/[0.06] text-xs text-[#141518] focus:outline-none focus:border-[#007AFF]'
                      : 'w-full h-9 pl-8 pr-3 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] text-xs text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white'
                  }
                />
              </div>
            )}
          </div>
        )}

        {showRoomsSearch && (
          <div className={embedded ? 'mx-4 mt-2.5 shrink-0' : 'mt-2.5 shrink-0'}>
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={keyword}
                onChange={(e) => {
                  setKeyword(e.target.value);
                  setVisibleLimit(PAGE_SIZE);
                }}
                aria-label="筛选约球记录"
                placeholder="搜索房间名称、场地或队伍..."
                className={
                  embedded
                    ? 'w-full h-9 pl-8 pr-3 rounded-[10px] bg-white border border-black/[0.06] text-xs text-[#141518] focus:outline-none focus:border-[#007AFF]'
                    : 'w-full h-9 pl-8 pr-3 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] text-xs text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white'
                }
              />
            </div>
          </div>
        )}

        {/* Body Content */}
        <div
          ref={scrollBodyRef}
          className={
            embedded
              ? 'flex-1 min-h-0 overflow-y-auto app-scroll overscroll-y-contain px-4 pt-3 pb-8 space-y-3'
              : 'flex-1 min-h-0 overflow-y-auto app-scroll sheet-scroll-layer will-change-transform mt-2.5 space-y-3 pr-0.5'
          }
        >
          {isInitialLoading ? (
            <div className="space-y-2.5 py-1">
              <div className={`h-16 rounded-xl animate-pulse ${embedded ? 'bg-white' : 'bg-[#F3F4F6]'}`} />
              <div className={`h-16 rounded-xl animate-pulse ${embedded ? 'bg-white' : 'bg-[#F3F4F6]'}`} />
              <div className={`h-16 rounded-xl animate-pulse ${embedded ? 'bg-white' : 'bg-[#F3F4F6]'}`} />
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-center space-y-2">
              <div className="flex items-center justify-center gap-1.5 text-xs text-[#B91C1C] font-medium">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadActivity(userId)}
                className="min-h-[36px] px-4 rounded-xl bg-[#C60100] text-white text-xs font-semibold"
              >
                重试
              </button>
            </div>
          ) : (
            <>
              {/* ALL TAB (Compact Previews with Jump-to-Tab Links) */}
              {tab === 'all' && (
                <>
                  {totalAll === 0 && (
                    <div
                      className={
                        embedded
                          ? 'rounded-[12px] bg-white py-10 px-4 text-center'
                          : 'rounded-2xl bg-[#FAFBFD] border border-[#EEF0F4] py-10 px-4 text-center'
                      }
                    >
                      <p className="text-xs font-semibold text-[#4B5563]">
                        {isHiddenAdmin
                          ? '系统内置超管不参与球场评分与约球'
                          : isSpectatorTarget
                            ? '该游客本周暂无公开评分、评论或约饭记录'
                            : '该球手本周暂无公开评分、评论或约球记录'}
                      </p>
                    </div>
                  )}

                  {joinedRooms.length > 0 && (
                    <section className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-[#141518] flex items-center gap-1.5">
                          <Swords className="w-3.5 h-3.5 text-[#C60100]" aria-hidden="true" />
                          <span>
                            {isSpectatorTarget ? '参与约饭' : '参与约球'}（{joinedRooms.length}）
                          </span>
                        </h4>
                        {joinedRooms.length > PREVIEW_ROOMS && (
                          <button
                            type="button"
                            onClick={() => switchTab('rooms')}
                            className={`inline-flex items-center gap-0.5 text-[11px] font-semibold ${
                              embedded ? 'text-[#007AFF]' : 'text-[#C60100]'
                            }`}
                          >
                            <span>查看全部</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      {previewRooms.map((room) => (
                        <button
                          key={room.roomId}
                          type="button"
                          onClick={() => {
                            if (!onSelectRoom) return;
                            onClose?.();
                            onSelectRoom(room.roomId);
                          }}
                          disabled={!onSelectRoom}
                          aria-label={`进入约球房 ${room.title}`}
                          className={
                            embedded
                              ? 'w-full text-left rounded-[12px] bg-white hover:bg-white/90 active:scale-[0.99] transition-all p-3 space-y-1.5 group disabled:pointer-events-none'
                              : 'w-full text-left rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] hover:border-[#C60100]/40 hover:bg-white active:scale-[0.99] transition-all p-3 space-y-1.5 group disabled:pointer-events-none'
                          }
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#141518] group-hover:text-[#C60100] transition-colors truncate">
                              {room.title}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${
                                  room.status === 'playing'
                                    ? 'bg-[#DCFCE7] text-[#15803D]'
                                    : room.status === 'ended'
                                      ? 'bg-[#F3F4F6] text-[#4B5563]'
                                      : 'bg-[#FEF3C7] text-[#B45309]'
                                }`}
                              >
                                {room.status === 'playing'
                                  ? '进行中'
                                  : room.status === 'ended'
                                    ? '已结束'
                                    : '等待中'}
                              </span>
                              {onSelectRoom && (
                                <ChevronRight
                                  className="w-3.5 h-3.5 text-[#9CA3AF] group-hover:text-[#C60100] transition-colors"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                          </div>
                          <div className="flex items-center flex-wrap gap-1.5 text-[11px] text-[#6B7280]">
                            <span className="px-1.5 py-0.5 rounded bg-white border border-[#E6E8EC] text-[#141518] font-semibold text-[10px]">
                              {room.roleLabel}
                            </span>
                            {room.isHost && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#B45309] font-semibold text-[10px]">
                                <Crown className="w-2.5 h-2.5" aria-hidden="true" />
                                房主
                              </span>
                            )}
                            <span>{ROOM_MODE_CONFIGS[room.mode]?.label ?? room.mode}</span>
                            <span className="inline-flex items-center gap-0.5">
                              <MapPin className="w-3 h-3" aria-hidden="true" />
                              {room.courtNote}
                            </span>
                            <span className="inline-flex items-center gap-0.5 tabular-nums">
                              <Clock className="w-3 h-3" aria-hidden="true" />
                              {formatActivityTime(room.scheduledAt)}
                            </span>
                          </div>
                        </button>
                      ))}
                    </section>
                  )}

                  {totalRatings > 0 && (
                    <section className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-[#141518] flex items-center gap-1.5">
                          <Star className="w-3.5 h-3.5 text-[#D97706]" aria-hidden="true" />
                          <span>本周打分记录（{totalRatings}）</span>
                        </h4>
                        {totalRatings > PREVIEW_RATINGS && (
                          <button
                            type="button"
                            onClick={() => switchTab('ratings')}
                            className={`inline-flex items-center gap-0.5 text-[11px] font-semibold ${
                              embedded ? 'text-[#007AFF]' : 'text-[#C60100]'
                            }`}
                          >
                            <span>查看全部</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        {previewRatings.map((item) => (
                          <div
                            key={`${item.direction}-${item.id}`}
                            className={
                              embedded
                                ? 'rounded-[12px] bg-white px-3 py-2.5 flex items-center justify-between gap-2'
                                : `rounded-xl border border-[#E6E8EC] px-3 py-2.5 flex items-center justify-between gap-2 ${
                                    item.direction === 'given' ? 'bg-white' : 'bg-[#FAFBFD]'
                                  }`
                            }
                          >
                            <div className="min-w-0 flex items-center gap-2">
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${
                                  item.direction === 'given'
                                    ? 'bg-[#FEF2F2] text-[#C60100]'
                                    : 'bg-[#FFFBEB] text-[#B45309]'
                                }`}
                              >
                                {item.direction === 'given' ? '打出' : '收到'}
                              </span>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-[#141518] truncate">
                                  {item.direction === 'given' ? '给 ' : '来自 '}
                                  {item.counterpartyNickname}
                                  {item.counterpartyJerseyNumber &&
                                    item.counterpartyJerseyNumber !== '--' && (
                                      <span className="text-[#6B7280] font-normal ml-1 tabular-nums">
                                        #{item.counterpartyJerseyNumber}
                                      </span>
                                    )}
                                </p>
                                <p className="text-[10px] text-[#9CA3AF] tabular-nums mt-0.5">
                                  {formatActivityTime(item.updatedAt)}
                                </p>
                              </div>
                            </div>
                            <span
                              className={`font-score text-base font-extrabold tabular-nums shrink-0 ${
                                item.direction === 'given' ? 'text-[#C60100]' : 'text-[#D97706]'
                              }`}
                            >
                              {(item.stars * 2).toFixed(1)}
                              <span className="text-[10px] font-sans font-semibold ml-0.5">分</span>
                            </span>
                          </div>
                        ))}
                      </div>
                      {totalRatings > PREVIEW_RATINGS && (
                        <button
                          type="button"
                          onClick={() => switchTab('ratings')}
                          className={
                            embedded
                              ? 'w-full min-h-[38px] rounded-[12px] bg-white hover:bg-white/80 text-xs font-semibold text-[#007AFF]'
                              : 'w-full min-h-[38px] rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] hover:bg-[#F3F4F6] text-xs font-semibold text-[#4B5563]'
                          }
                        >
                          查看全部 {totalRatings} 条打分记录
                        </button>
                      )}
                    </section>
                  )}

                  {totalComments > 0 && (
                    <section className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-[#141518] flex items-center gap-1.5">
                          <MessageSquare className="w-3.5 h-3.5 text-[#141518]" aria-hidden="true" />
                          <span>本周评论与回复（{totalComments}）</span>
                        </h4>
                        {totalComments > PREVIEW_COMMENTS && (
                          <button
                            type="button"
                            onClick={() => switchTab('comments')}
                            className={`inline-flex items-center gap-0.5 text-[11px] font-semibold ${
                              embedded ? 'text-[#007AFF]' : 'text-[#C60100]'
                            }`}
                          >
                            <span>查看全部</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="space-y-2">
                        {previewComments.map((item) => (
                          <div
                            key={`${item.direction}-${item.id}`}
                            className={
                              embedded
                                ? 'rounded-[12px] bg-white p-3 space-y-1.5'
                                : `rounded-xl border border-[#E6E8EC] p-3 space-y-1.5 ${
                                    item.direction === 'authored' ? 'bg-white' : 'bg-[#FAFBFD]'
                                  }`
                            }
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                <span
                                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${
                                    item.direction === 'authored'
                                      ? 'bg-[#EEF2FF] text-[#3730A3]'
                                      : 'bg-[#F3F4F6] text-[#4B5563]'
                                  }`}
                                >
                                  {item.direction === 'received'
                                    ? '收到评论'
                                    : item.kind === 'reply'
                                      ? '发出回复'
                                      : '发表评论'}
                                </span>
                                {mode === 'admin' && item.anonymous && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-[#F3F4F6] text-[#4B5563] text-[10px] font-semibold shrink-0">
                                    匿名
                                  </span>
                                )}
                                <span className="text-[11px] font-semibold text-[#141518] truncate">
                                  {item.direction === 'received'
                                    ? `来自 ${item.authorNickname}`
                                    : `评 ${item.targetPlayerNickname}${
                                        item.replyToNickname
                                          ? ` · 回复 ${item.replyToNickname}`
                                          : ''
                                      }`}
                                </span>
                              </div>
                              <span className="text-[10px] text-[#9CA3AF] tabular-nums shrink-0">
                                {formatActivityTime(item.createdAt)}
                              </span>
                            </div>
                            <p className="text-xs text-[#374151] leading-relaxed break-words">
                              <RichCommentContent text={item.content} emojiSize={15} />
                            </p>
                            <div className="flex items-center gap-1 text-[10px] text-[#6B7280] tabular-nums">
                              <ThumbsUp className="w-3 h-3" aria-hidden="true" />
                              <span>获赞 {item.likeCount}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                      {totalComments > PREVIEW_COMMENTS && (
                        <button
                          type="button"
                          onClick={() => switchTab('comments')}
                          className={
                            embedded
                              ? 'w-full min-h-[38px] rounded-[12px] bg-white hover:bg-white/80 text-xs font-semibold text-[#007AFF]'
                              : 'w-full min-h-[38px] rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] hover:bg-[#F3F4F6] text-xs font-semibold text-[#4B5563]'
                          }
                        >
                          查看全部 {totalComments} 条评论与回复
                        </button>
                      )}
                    </section>
                  )}
                </>
              )}

              {/* RATINGS TAB (Paginated + Searchable) */}
              {tab === 'ratings' && (
                <section className="space-y-1.5">
                  {filteredRatings.length === 0 ? (
                    <div
                      className={
                        embedded
                          ? 'rounded-[12px] bg-white py-8 text-center text-xs text-[rgba(60,60,67,0.6)]'
                          : 'rounded-2xl bg-[#FAFBFD] border border-[#EEF0F4] py-8 text-center text-xs text-[#6B7280]'
                      }
                    >
                      {keyword ? '未找到匹配的打分记录' : '本周暂无发出或收到的打分记录'}
                    </div>
                  ) : (
                    <>
                      {filteredRatings.slice(0, visibleLimit).map((item) => (
                        <div
                          key={`${item.direction}-${item.id}`}
                          className={
                            embedded
                              ? 'rounded-[12px] bg-white px-3 py-2.5 flex items-center justify-between gap-2'
                              : `rounded-xl border border-[#E6E8EC] px-3 py-2.5 flex items-center justify-between gap-2 ${
                                  item.direction === 'given' ? 'bg-white' : 'bg-[#FAFBFD]'
                                }`
                          }
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${
                                item.direction === 'given'
                                  ? 'bg-[#FEF2F2] text-[#C60100]'
                                  : 'bg-[#FFFBEB] text-[#B45309]'
                              }`}
                            >
                              {item.direction === 'given' ? '打出' : '收到'}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#141518] truncate">
                                {item.direction === 'given' ? '给 ' : '来自 '}
                                {item.counterpartyNickname}
                                {item.counterpartyJerseyNumber &&
                                  item.counterpartyJerseyNumber !== '--' && (
                                    <span className="text-[#6B7280] font-normal ml-1 tabular-nums">
                                      #{item.counterpartyJerseyNumber}
                                    </span>
                                  )}
                              </p>
                              <p className="text-[10px] text-[#9CA3AF] tabular-nums mt-0.5">
                                {formatActivityTime(item.updatedAt)}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`font-score text-base font-extrabold tabular-nums shrink-0 ${
                              item.direction === 'given' ? 'text-[#C60100]' : 'text-[#D97706]'
                            }`}
                          >
                            {(item.stars * 2).toFixed(1)}
                            <span className="text-[10px] font-sans font-semibold ml-0.5">分</span>
                          </span>
                        </div>
                      ))}

                      {filteredRatings.length > visibleLimit && (
                        <button
                          type="button"
                          onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                          className={
                            embedded
                              ? 'w-full min-h-[40px] rounded-[12px] bg-white hover:bg-white/80 text-xs font-semibold text-[#007AFF]'
                              : 'w-full min-h-[40px] rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] hover:bg-[#F3F4F6] text-xs font-semibold text-[#141518]'
                          }
                        >
                          加载更多（剩余 {filteredRatings.length - visibleLimit} 条）
                        </button>
                      )}
                    </>
                  )}
                </section>
              )}

              {/* COMMENTS TAB (Paginated + Searchable) */}
              {tab === 'comments' && (
                <section className="space-y-2">
                  {filteredComments.length === 0 ? (
                    <div
                      className={
                        embedded
                          ? 'rounded-[12px] bg-white py-8 text-center text-xs text-[rgba(60,60,67,0.6)]'
                          : 'rounded-2xl bg-[#FAFBFD] border border-[#EEF0F4] py-8 text-center text-xs text-[#6B7280]'
                      }
                    >
                      {keyword ? '未找到匹配的评论记录' : '本周暂无公开评论或回复记录'}
                    </div>
                  ) : (
                    <>
                      {filteredComments.slice(0, visibleLimit).map((item) => (
                        <div
                          key={`${item.direction}-${item.id}`}
                          className={
                            embedded
                              ? 'rounded-[12px] bg-white p-3 space-y-1.5'
                              : `rounded-xl border border-[#E6E8EC] p-3 space-y-1.5 ${
                                  item.direction === 'authored' ? 'bg-white' : 'bg-[#FAFBFD]'
                                }`
                          }
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${
                                  item.direction === 'authored'
                                    ? 'bg-[#EEF2FF] text-[#3730A3]'
                                    : 'bg-[#F3F4F6] text-[#4B5563]'
                                }`}
                              >
                                {item.direction === 'received'
                                  ? '收到评论'
                                  : item.kind === 'reply'
                                    ? '发出回复'
                                    : '发表评论'}
                              </span>
                              {mode === 'admin' && item.anonymous && (
                                <span className="px-1.5 py-0.5 rounded-md bg-[#F3F4F6] text-[#4B5563] text-[10px] font-semibold shrink-0">
                                  匿名
                                </span>
                              )}
                              <span className="text-[11px] font-semibold text-[#141518] truncate">
                                {item.direction === 'received'
                                  ? `来自 ${item.authorNickname}`
                                  : `评 ${item.targetPlayerNickname}${
                                      item.replyToNickname
                                        ? ` · 回复 ${item.replyToNickname}`
                                        : ''
                                    }`}
                              </span>
                            </div>
                            <span className="text-[10px] text-[#9CA3AF] tabular-nums shrink-0">
                              {formatActivityTime(item.createdAt)}
                            </span>
                          </div>
                          <p className="text-xs text-[#374151] leading-relaxed break-words">
                            <RichCommentContent text={item.content} emojiSize={15} />
                          </p>
                          <div className="flex items-center gap-1 text-[10px] text-[#6B7280] tabular-nums">
                            <ThumbsUp className="w-3 h-3" aria-hidden="true" />
                            <span>获赞 {item.likeCount}</span>
                          </div>
                        </div>
                      ))}

                      {filteredComments.length > visibleLimit && (
                        <button
                          type="button"
                          onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                          className={
                            embedded
                              ? 'w-full min-h-[40px] rounded-[12px] bg-white hover:bg-white/80 text-xs font-semibold text-[#007AFF]'
                              : 'w-full min-h-[40px] rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] hover:bg-[#F3F4F6] text-xs font-semibold text-[#141518]'
                          }
                        >
                          加载更多（剩余 {filteredComments.length - visibleLimit} 条）
                        </button>
                      )}
                    </>
                  )}
                </section>
              )}

              {/* ROOMS TAB (Paginated + Searchable) */}
              {tab === 'rooms' && (
                <section className="space-y-2">
                  {filteredRooms.length === 0 ? (
                    <div
                      className={
                        embedded
                          ? 'rounded-[12px] bg-white py-8 text-center text-xs text-[rgba(60,60,67,0.6)]'
                          : 'rounded-2xl bg-[#FAFBFD] border border-[#EEF0F4] py-8 text-center text-xs text-[#6B7280]'
                      }
                    >
                      {keyword
                        ? isSpectatorTarget
                          ? '未找到匹配的约饭局'
                          : '未找到匹配的约球房间'
                        : isSpectatorTarget
                          ? '暂无参与的约饭局'
                          : '暂无参与的约球房间'}
                    </div>
                  ) : (
                    <>
                      {filteredRooms.slice(0, visibleLimit).map((room) => (
                        <button
                          key={room.roomId}
                          type="button"
                          onClick={() => {
                            if (!onSelectRoom) return;
                            onClose?.();
                            onSelectRoom(room.roomId);
                          }}
                          disabled={!onSelectRoom}
                          aria-label={`进入约球房 ${room.title}`}
                          className={
                            embedded
                              ? 'w-full text-left rounded-[12px] bg-white hover:bg-white/90 active:scale-[0.99] transition-all p-3 space-y-1.5 group disabled:pointer-events-none'
                              : 'w-full text-left rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] hover:border-[#C60100]/40 hover:bg-white active:scale-[0.99] transition-all p-3 space-y-1.5 group disabled:pointer-events-none'
                          }
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#141518] group-hover:text-[#C60100] transition-colors truncate">
                              {room.title}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${
                                  room.status === 'playing'
                                    ? 'bg-[#DCFCE7] text-[#15803D]'
                                    : room.status === 'ended'
                                      ? 'bg-[#F3F4F6] text-[#4B5563]'
                                      : 'bg-[#FEF3C7] text-[#B45309]'
                                }`}
                              >
                                {room.status === 'playing'
                                  ? '进行中'
                                  : room.status === 'ended'
                                    ? '已结束'
                                    : '等待中'}
                              </span>
                              {onSelectRoom && (
                                <ChevronRight
                                  className="w-3.5 h-3.5 text-[#9CA3AF] group-hover:text-[#C60100] transition-colors"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                          </div>
                          <div className="flex items-center flex-wrap gap-1.5 text-[11px] text-[#6B7280]">
                            <span className="px-1.5 py-0.5 rounded bg-white border border-[#E6E8EC] text-[#141518] font-semibold text-[10px]">
                              {room.roleLabel}
                            </span>
                            {room.isHost && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#B45309] font-semibold text-[10px]">
                                <Crown className="w-2.5 h-2.5" aria-hidden="true" />
                                房主
                              </span>
                            )}
                            <span>{ROOM_MODE_CONFIGS[room.mode]?.label ?? room.mode}</span>
                            <span className="inline-flex items-center gap-0.5">
                              <MapPin className="w-3 h-3" aria-hidden="true" />
                              {room.courtNote}
                            </span>
                            <span className="inline-flex items-center gap-0.5 tabular-nums">
                              <Clock className="w-3 h-3" aria-hidden="true" />
                              {formatActivityTime(room.scheduledAt)}
                            </span>
                          </div>
                        </button>
                      ))}

                      {filteredRooms.length > visibleLimit && (
                        <button
                          type="button"
                          onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                          className={
                            embedded
                              ? 'w-full min-h-[40px] rounded-[12px] bg-white hover:bg-white/80 text-xs font-semibold text-[#007AFF]'
                              : 'w-full min-h-[40px] rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] hover:bg-[#F3F4F6] text-xs font-semibold text-[#141518]'
                          }
                        >
                          加载更多（剩余 {filteredRooms.length - visibleLimit} 条）
                        </button>
                      )}
                    </>
                  )}
                </section>
              )}
            </>
          )}
        </div>
    </>
  );

  if (embedded) {
    return <div className="flex-1 h-full min-h-0 flex flex-col bg-[#F2F2F7]">{innerContent}</div>;
  }

  return innerContent;
};

export const UserActivityModal: React.FC<UserActivityModalProps> = ({
  userId,
  mode,
  fallbackUser,
  zIndexClass = 'z-[60]',
  onClose,
  onSelectPlayer,
  onSelectRoom,
}) => {
  const [resolvedNickname, setResolvedNickname] = useState<string | null>(null);

  useEffect(() => {
    setResolvedNickname(null);
  }, [userId]);

  usePageView('sheet_user_activity', { pageType: 'sheet', active: Boolean(userId) });

  if (!userId) return null;

  const modalTitleNickname = resolvedNickname ?? fallbackUser?.nickname ?? '球手';

  return (
    <BottomSheetModal
      ariaLabel={`${modalTitleNickname} 的个人活动记录`}
      onClose={onClose}
      zIndexClass={zIndexClass}
      panelClassName="w-full max-w-[460px] h-[82dvh] max-h-[680px] bg-white rounded-t-3xl sm:rounded-2xl px-4 pt-2 pb-6 shadow-2xl flex flex-col"
    >
      <UserActivityContent
        userId={userId}
        mode={mode}
        fallbackUser={fallbackUser}
        onClose={onClose}
        onSelectPlayer={onSelectPlayer}
        onSelectRoom={onSelectRoom}
        onResolvedNickname={setResolvedNickname}
      />
    </BottomSheetModal>
  );
};
