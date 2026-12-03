import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Flame, History, Plus, Search, Sparkles, Star, Swords, User, X } from 'lucide-react';
import { api, sendPresenceLeave, setAuthToken } from './lib/api';
import {
  DEFAULT_AI_PREFERENCES,
  loadAiPreferences,
  saveAiPreferences,
  type AiUserPreferences,
} from './lib/aiDock';
import {
  getMsUntilResetFromBootstrap,
  isValidBootstrapResponse,
  parseDiningInviteSearch,
  parseRoomInviteSearch,
  starsToHupuScore,
  type ParsedRoomInviteLink,
} from './shared/scoring';
import type {
  AiPublicStatus,
  BootstrapResponse,
  LeaderboardSort,
  PlayerPatchResponse,
  PublicPlayer,
} from './shared/types';
import { AiChatSheet } from './components/AiChatSheet';
import { AuthModal } from './components/AuthModal';
import { DiningInviteDialog } from './components/DiningInviteDialog';
import { InviteLinkDialog } from './components/InviteLinkDialog';
import { LeaderboardView } from './components/LeaderboardView';
import { NotificationsSheet } from './components/NotificationsSheet';
import { PlayerDetailSheet } from './components/PlayerDetailSheet';
import { ProfileView } from './components/ProfileView';
import { RatingFeedView } from './components/RatingFeedView';
import { RoomsView } from './components/RoomsView';
import { UserActivityModal } from './components/UserActivityModal';
import ybaLeagueEmblem from './assets/images/yba_league_emblem_clean.png';

type TabKey = 'ratings' | 'leaderboard' | 'rooms' | 'profile';

const LEADERBOARD_HEADER_TABS: { key: LeaderboardSort; label: string }[] = [
  { key: 'heat', label: '综合热度' },
  { key: 'highest', label: '高分榜' },
  { key: 'lowest', label: '呼吸权' },
];

const DEFAULT_AI_STATUS: AiPublicStatus = {
  configured: false,
  bubbleEnabled: false,
  userDisabled: false,
  model: 'qwen3.7-flash',
};

const EMBLEM_URL = ybaLeagueEmblem;

function formatCountdown(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(clamped / 86400);
  const remAfterDays = clamped % 86400;
  const hours = String(Math.floor(remAfterDays / 3600)).padStart(2, '0');
  const mins = String(Math.floor((remAfterDays % 3600) / 60)).padStart(2, '0');
  const secs = String(remAfterDays % 60).padStart(2, '0');
  return days > 0 ? `${days}天 ${hours}:${mins}:${secs}` : `${hours}:${mins}:${secs}`;
}

export default function App() {
  const [pendingDiningInviteToken, setPendingDiningInviteToken] = useState<string | null>(() =>
    typeof window !== 'undefined' ? parseDiningInviteSearch(window.location.search) : null,
  );
  const [pendingLinkInvite, setPendingLinkInvite] = useState<ParsedRoomInviteLink | null>(() =>
    typeof window !== 'undefined' && !parseDiningInviteSearch(window.location.search)
      ? parseRoomInviteSearch(window.location.search)
      : null,
  );
  const [activeTab, setActiveTab] = useState<TabKey>(() =>
    typeof window !== 'undefined' &&
    (parseDiningInviteSearch(window.location.search) ||
      parseRoomInviteSearch(window.location.search))
      ? 'rooms'
      : 'ratings',
  );
  const [data, setData] = useState<BootstrapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [activityPlayerId, setActivityPlayerId] = useState<string | null>(null);
  const [focusRoomRequest, setFocusRoomRequest] = useState<{ roomId: string; seq: number } | null>(
    null,
  );
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register'>('login');
  const [toast, setToast] = useState<string | null>(null);
  const [msLeft, setMsLeft] = useState<number>(0);
  const [emblemFailed, setEmblemFailed] = useState(false);
  const [aiPrefs, setAiPrefs] = useState<AiUserPreferences>(() => ({ ...DEFAULT_AI_PREFERENCES }));
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [ratingSearchQuery, setRatingSearchQuery] = useState('');
  const [leaderboardSort, setLeaderboardSort] = useState<LeaderboardSort>('heat');
  const [roomsRecordsSeq, setRoomsRecordsSeq] = useState(0);
  const [roomsCreateSeq, setRoomsCreateSeq] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const toastTimerRef = useRef<number | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const skipNextScrollTopRef = useRef(false);
  const mutationSeqRef = useRef(0);

  useEffect(() => {
    if (skipNextScrollTopRef.current) {
      skipNextScrollTopRef.current = false;
      return;
    }
    mainRef.current?.scrollTo({ top: 0 });
  }, [activeTab]);

  const handleJumpToRoom = useCallback((roomId: string) => {
    setActivityPlayerId(null);
    setSelectedPlayerId(null);
    setNotificationsOpen(false);
    skipNextScrollTopRef.current = true;
    setActiveTab('rooms');
    setFocusRoomRequest((prev) => ({ roomId, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const dismissInviteLink = useCallback(() => {
    setPendingLinkInvite(null);
    setPendingDiningInviteToken(null);
    if (typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 2600);
  }, []);

  const fetchBootstrap = useCallback(async (silent = false) => {
    const startMutationSeq = mutationSeqRef.current;
    try {
      if (!silent) setError(null);
      const payload = await api.bootstrap();
      if (!isValidBootstrapResponse(payload)) {
        throw new Error('园区数据格式异常，请稍后重试');
      }
      if (silent && startMutationSeq !== mutationSeqRef.current) {
        return;
      }
      setData(payload);
      setMsLeft(getMsUntilResetFromBootstrap(payload));
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : '加载园区数据失败');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBootstrap(false);
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      fetchBootstrap(true);
    }, 8000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchBootstrap(true);
      }
    };
    const handlePageHide = () => sendPresenceLeave();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [fetchBootstrap]);

  // Live 00:00 countdown ticker (paused while detail/notifications overlays are open to avoid 1s full-tree re-renders)
  const resetAtIso = data?.resetAt;
  useEffect(() => {
    if (selectedPlayerId || notificationsOpen) return;
    const syncRemaining = () => {
      if (resetAtIso) {
        const parsed = Date.parse(resetAtIso);
        if (Number.isFinite(parsed)) {
          const remaining = parsed - Date.now();
          if (remaining <= 0) {
            fetchBootstrap(true);
            setMsLeft(0);
          } else {
            setMsLeft(remaining);
          }
          return;
        }
      }
      setMsLeft((prev) => {
        if (prev <= 1000) {
          fetchBootstrap(true);
          return 0;
        }
        return prev - 1000;
      });
    };
    const tick = window.setInterval(syncRemaining, 1000);
    return () => window.clearInterval(tick);
  }, [fetchBootstrap, resetAtIso, selectedPlayerId, notificationsOpen]);

  const openAuth = useCallback((mode: 'login' | 'register' = 'login') => {
    setAuthInitialMode(mode);
    setAuthModalOpen(true);
  }, []);

  const handleAuthSuccess = useCallback(
    async (_user: PublicPlayer, message: string) => {
      setAuthModalOpen(false);
      await fetchBootstrap(true);
      showToast(message);
    },
    [fetchBootstrap, showToast],
  );

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Ignore network error on logout
    }
    setAuthToken(null);
    await fetchBootstrap(true);
    showToast('已退出登录');
  }, [fetchBootstrap, showToast]);

  const handleDataUpdate = useCallback(
    (next: BootstrapResponse) => {
      if (!isValidBootstrapResponse(next)) {
        void fetchBootstrap(true);
        return;
      }
      mutationSeqRef.current += 1;
      setData(next);
      setMsLeft(getMsUntilResetFromBootstrap(next));
    },
    [fetchBootstrap],
  );

  const handlePlayerPatch = useCallback((patch: PlayerPatchResponse) => {
    mutationSeqRef.current += 1;
    setData((prev) => {
      if (!prev) return prev;
      const nextPlayers = prev.players.map((p) => (p.id === patch.player.id ? patch.player : p));
      let nextNotifications = prev.notifications;
      let nextUnread = prev.unreadNotificationCount;
      if (patch.readNotificationId && Array.isArray(prev.notifications)) {
        let changedUnread = false;
        nextNotifications = prev.notifications.map((n) => {
          if (n.id === patch.readNotificationId && !n.read) {
            changedUnread = true;
            return { ...n, read: true };
          }
          return n;
        });
        if (changedUnread && typeof prev.unreadNotificationCount === 'number') {
          nextUnread = Math.max(0, prev.unreadNotificationCount - 1);
        }
      }
      return {
        ...prev,
        players: nextPlayers,
        commentsByPlayer: {
          ...prev.commentsByPlayer,
          [patch.player.id]: patch.comments,
        },
        notifications: nextNotifications,
        unreadNotificationCount: nextUnread,
      };
    });
  }, []);

  const handleCloseSelectedPlayer = useCallback(() => setSelectedPlayerId(null), []);
  const handleRequireLogin = useCallback(() => openAuth('login'), [openAuth]);
  const handleViewActivity = useCallback((id: string) => setActivityPlayerId(id), []);

  const selectedPlayer = useMemo(() => {
    if (!selectedPlayerId || !data) return null;
    return data.players.find((p) => p.id === selectedPlayerId) ?? null;
  }, [selectedPlayerId, data]);

  const activityFallbackUser = useMemo(() => {
    if (!activityPlayerId || !data) return null;
    const found = data.players.find((p) => p.id === activityPlayerId);
    if (!found) return null;
    return {
      id: found.id,
      nickname: found.nickname,
      jerseyNumber: found.jerseyNumber,
      avatarBg: found.avatarBg,
    };
  }, [activityPlayerId, data]);

  useEffect(() => {
    if (selectedPlayerId && data && !data.players.some((p) => p.id === selectedPlayerId)) {
      setSelectedPlayerId(null);
    }
  }, [selectedPlayerId, data]);

  const incomingInviteCount = useMemo(() => {
    if (!data?.currentUser) return 0;
    const myId = data.currentUser.id;
    let count = 0;
    for (const room of data.rooms) {
      for (const inv of room.invites ?? []) {
        if (inv.inviteeId === myId) count += 1;
      }
    }
    return count;
  }, [data]);

  const notifications = data?.notifications ?? [];
  const unreadNotificationCount = data?.unreadNotificationCount ?? 0;

  const latestNotificationText = useMemo(() => {
    const first = notifications[0];
    if (!first) return undefined;
    if (first.kind === 'weekly_settlement') {
      return first.content ?? '上周周榜已结算';
    }
    if (first.kind === 'rating') {
      const score = typeof first.stars === 'number' ? starsToHupuScore(first.stars) : null;
      return `${first.actorNickname} 给你打了 ${score !== null ? `${score}分` : '分'}`;
    }
    if (first.kind === 'reply') {
      return `${first.actorNickname} 回复了你：${first.content ?? ''}`;
    }
    return `${first.actorNickname} 评论了你：${first.content ?? ''}`;
  }, [notifications]);

  const handleOpenNotifications = useCallback(() => {
    if (!data?.currentUser) {
      showToast('登录后查看消息提醒与回复');
      openAuth('login');
      return;
    }
    setNotificationsOpen(true);
  }, [data?.currentUser, openAuth, showToast]);

  const countdownText = formatCountdown(msLeft);

  const aiStatus = data?.aiStatus ?? DEFAULT_AI_STATUS;
  const currentUserId = data?.currentUser?.id ?? null;
  const isSuperAdminUser = Boolean(
    data?.currentUser &&
      (data.currentUser.role === 'super_admin' || data.currentUser.hiddenFromRoster),
  );
  const aiAvailableForCurrentUser = Boolean(
    data?.currentUser && aiStatus.bubbleEnabled && (isSuperAdminUser || !aiStatus.userDisabled),
  );

  useEffect(() => {
    if (!currentUserId) {
      setAiChatOpen(false);
      setAiPrefs({ ...DEFAULT_AI_PREFERENCES });
      return;
    }
    setAiPrefs(loadAiPreferences(currentUserId));
  }, [currentUserId]);

  useEffect(() => {
    if (!aiAvailableForCurrentUser && aiChatOpen) {
      setAiChatOpen(false);
    }
  }, [aiAvailableForCurrentUser, aiChatOpen]);

  const updateAiPrefs = useCallback(
    (updater: (prev: AiUserPreferences) => AiUserPreferences) => {
      setAiPrefs((prev) => {
        const next = updater(prev);
        if (currentUserId) {
          saveAiPreferences(currentUserId, next);
        }
        return next;
      });
    },
    [currentUserId],
  );

  // Sync status bar / top-edge color when toggling white detail sheet vs red main shell
  useEffect(() => {
    const color = selectedPlayer ? '#FFFFFF' : '#C60100';
    document.documentElement.style.setProperty('--ios-top-edge-bg', color);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = color;
  }, [selectedPlayer]);

  return (
    <div className="fixed inset-0 z-10 w-full bg-white sm:bg-[#E9ECEF] flex justify-center">
      {/* Fixed Top Bar anchored at top:0 (triggers WebKit fixedContainerEdges to suppress iOS 26/27 standalone top progressive blur) */}
      <header className="fixed top-0 inset-x-0 mx-auto w-full max-w-[480px] z-30 bg-[#C60100] text-white pt-safe">
        <div className="h-[52px] px-3 flex items-center justify-between gap-2">
          {/* Left Brand Emblem */}
          <button
            type="button"
            onClick={() => setActiveTab('ratings')}
            aria-label="园区虎扑首页"
            className="flex items-center gap-2 min-h-[44px] whitespace-nowrap shrink-0"
          >
            {!emblemFailed ? (
              <span className="w-[24px] h-[36px] rounded-[6px] bg-white p-[1.5px] inline-flex shrink-0 shadow-xs">
                <span className="w-full h-full rounded-[4.5px] overflow-hidden block">
                  <img
                    src={EMBLEM_URL}
                    alt=""
                    referrerPolicy="no-referrer"
                    onError={() => setEmblemFailed(true)}
                    className="w-full h-full object-cover block"
                  />
                </span>
              </span>
            ) : (
              <span className="w-[24px] h-[36px] rounded-[6px] bg-white p-[1.5px] inline-flex shrink-0">
                <span className="w-full h-full rounded-[4.5px] bg-[#1C3F7F] font-score text-[10px] font-extrabold flex items-center justify-center">
                  YBA
                </span>
              </span>
            )}
            {(activeTab === 'rooms' || activeTab === 'profile') && (
              <span className="text-[16px] font-bold tracking-tight">
                {activeTab === 'rooms' ? '约球房' : '园区虎扑'}
              </span>
            )}
          </button>

          {/* Contextual Center Controls per Tab */}
          {activeTab === 'ratings' && (
            <div className="relative flex-1 min-w-0 flex items-center">
              <Search
                className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <label htmlFor="header-player-search" className="sr-only">
                搜索球员昵称或球号
              </label>
              <input
                id="header-player-search"
                data-testid="header-player-search"
                type="search"
                value={ratingSearchQuery}
                onChange={(e) => setRatingSearchQuery(e.target.value)}
                placeholder="搜索球手昵称或球号"
                className="w-full h-9 pl-8 pr-8 rounded-full bg-white/95 text-[13px] text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:bg-white shadow-xs"
              />
              {ratingSearchQuery && (
                <button
                  type="button"
                  onClick={() => setRatingSearchQuery('')}
                  aria-label="清空搜索"
                  className="absolute right-0.5 w-8 h-8 flex items-center justify-center text-[#9CA3AF] hover:text-[#141518]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {activeTab === 'leaderboard' && (
            <div
              role="tablist"
              aria-label="排行榜排序方式"
              className="flex-1 min-w-0 grid grid-cols-3 gap-0.5 p-0.5 rounded-xl bg-black/20"
            >
              {LEADERBOARD_HEADER_TABS.map((tab) => {
                const active = leaderboardSort === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    data-testid={`leaderboard-tab-${tab.key}`}
                    aria-selected={active}
                    onClick={() => setLeaderboardSort(tab.key)}
                    className={`h-8 rounded-[10px] text-xs font-bold transition-colors whitespace-nowrap px-1 ${
                      active
                        ? 'bg-white text-[#C60100] shadow-xs'
                        : 'text-white/90 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}

          {activeTab === 'rooms' && (
            <div className="flex items-center gap-1.5 ml-auto shrink-0">
              <button
                type="button"
                data-testid="rooms-records-btn"
                onClick={() => setRoomsRecordsSeq((s) => s + 1)}
                aria-label="查看记录"
                className="h-8 px-2.5 rounded-lg bg-white/15 hover:bg-white/25 active:scale-95 text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-all"
              >
                <History className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>记录</span>
              </button>
              <button
                type="button"
                data-testid="rooms-create-btn"
                onClick={() => setRoomsCreateSeq((s) => s + 1)}
                className="h-8 px-2.5 rounded-lg bg-white hover:bg-white/95 active:scale-95 text-[#C60100] text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap transition-all shadow-xs"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>创建房间</span>
              </button>
            </div>
          )}

          {/* Right Utility Icons (AI Scout + Notification Bell — only on 评分 & 我的) */}
          {(activeTab === 'ratings' || activeTab === 'profile') && (
            <div className="flex items-center gap-0.5 shrink-0">
              {aiAvailableForCurrentUser && (
                <button
                  type="button"
                  data-testid="header-ai-btn"
                  onClick={() => setAiChatOpen(true)}
                  aria-label="打开 AI 球探对话"
                  className="w-9 h-9 rounded-lg hover:bg-white/15 active:scale-95 flex items-center justify-center shrink-0 transition-all"
                >
                  <Sparkles className="w-[18px] h-[18px] text-white" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                data-testid="header-notifications-btn"
                onClick={handleOpenNotifications}
                aria-label={
                  unreadNotificationCount > 0
                    ? `消息提醒，${unreadNotificationCount}条未读`
                    : '消息提醒'
                }
                className="relative w-9 h-9 rounded-lg hover:bg-white/15 active:scale-95 flex items-center justify-center shrink-0 transition-all"
              >
                <Bell className="w-[19px] h-[19px] text-white" aria-hidden="true" />
                {unreadNotificationCount > 0 && (
                  <span
                    data-testid="header-notifications-badge"
                    className="absolute top-0.5 right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-white text-[#C60100] text-[10px] font-extrabold leading-4 text-center tabular-nums shadow-xs"
                  >
                    {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Mobile-First App Shell (Edge-to-Edge on all phones, clean centered phone viewport on desktop) */}
      <div
        ref={shellRef}
        className="w-full max-w-[480px] h-full bg-[#F4F5F7] flex flex-col relative shadow-xl overflow-hidden"
      >
        {/* In-flow spacer matching fixed header height so scroll container & scrollbar stay cleanly below header */}
        <div className="header-spacer-main shrink-0" aria-hidden="true" />

        {/* Main Scrollable Viewport (scrollbar strictly contained between header & bottom nav) */}
        <main
          ref={mainRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain app-scroll scroll-pt-2 scroll-pb-4 pb-4"
        >
          {loading ? (
            <div className="px-4 py-12 space-y-3">
              <div className="h-32 rounded-2xl bg-[#E5E7EB] animate-pulse" />
              <div className="h-20 rounded-2xl bg-[#E5E7EB] animate-pulse" />
              <div className="h-20 rounded-2xl bg-[#E5E7EB] animate-pulse" />
            </div>
          ) : error || !data ? (
            <div className="px-4 py-16 text-center">
              <p className="text-sm font-semibold text-[#141518]">
                {error ?? '数据加载异常'}
              </p>
              <button
                type="button"
                onClick={() => fetchBootstrap(false)}
                className="mt-4 min-h-[44px] px-5 rounded-xl bg-[#C60100] text-white text-sm font-semibold"
              >
                重新加载
              </button>
            </div>
          ) : (
            <>
              {activeTab === 'ratings' && (
                <RatingFeedView
                  players={data.players}
                  currentUserId={currentUserId}
                  currentDate={data.currentDate}
                  countdownText={countdownText}
                  query={ratingSearchQuery}
                  onClearQuery={() => setRatingSearchQuery('')}
                  onSelectPlayer={(id) => setSelectedPlayerId(id)}
                  onViewActivity={(id) => setActivityPlayerId(id)}
                />
              )}

              {activeTab === 'leaderboard' && (
                <LeaderboardView
                  players={data.players}
                  currentDate={data.currentDate}
                  resetAt={data.resetAt}
                  msUntilReset={data.msUntilReset}
                  sortMode={leaderboardSort}
                  onSelectPlayer={(id) => setSelectedPlayerId(id)}
                  onViewActivity={(id) => setActivityPlayerId(id)}
                />
              )}

              {activeTab === 'rooms' && (
                <RoomsView
                  rooms={data.rooms}
                  roomHistory={data.roomHistory ?? []}
                  players={data.players}
                  currentUser={data.currentUser}
                  focusRoomRequest={focusRoomRequest}
                  onFocusRoomHandled={() => setFocusRoomRequest(null)}
                  openRecordsSeq={roomsRecordsSeq}
                  openCreateSeq={roomsCreateSeq}
                  onRequireAuth={() => openAuth('login')}
                  onDataUpdate={handleDataUpdate}
                  onToast={showToast}
                  onSelectPlayer={(id) => setSelectedPlayerId(id)}
                  onViewActivity={(id) => setActivityPlayerId(id)}
                  hasDetailOverlay={Boolean(selectedPlayer || activityPlayerId)}
                />
              )}

              {activeTab === 'profile' && (
                <ProfileView
                  currentUser={data.currentUser}
                  players={data.players}
                  rooms={data.rooms}
                  aiStatus={aiStatus}
                  countdownText={countdownText}
                  unreadNotificationCount={unreadNotificationCount}
                  latestNotificationText={latestNotificationText}
                  onOpenNotifications={handleOpenNotifications}
                  onOpenAuth={(m) => openAuth(m)}
                  onLogout={handleLogout}
                  onSelectPlayer={(id) => setSelectedPlayerId(id)}
                  onSelectRoom={handleJumpToRoom}
                  onViewActivity={(id) => setActivityPlayerId(id)}
                  onDataUpdate={handleDataUpdate}
                  onToast={showToast}
                />
              )}
            </>
          )}
        </main>

        {/* Bottom Mobile Tab Bar (56px + safe-area, outside scroll container) */}
        <nav
          aria-label="主导航"
          className="shrink-0 w-full z-30 bg-white/95 backdrop-blur-md border-t border-[#E6E8EC] pb-safe"
        >
          <div className="grid grid-cols-4 h-14">
            <button
              type="button"
              onClick={() => setActiveTab('ratings')}
              aria-current={activeTab === 'ratings' ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
                activeTab === 'ratings' ? 'text-[#C60100]' : 'text-[#6B7280]'
              }`}
            >
              <Star
                className={`w-5 h-5 ${activeTab === 'ratings' ? 'fill-[#C60100]' : ''}`}
                aria-hidden="true"
              />
              <span className="text-[11px] font-semibold leading-none">评分</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('leaderboard')}
              aria-current={activeTab === 'leaderboard' ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
                activeTab === 'leaderboard' ? 'text-[#C60100]' : 'text-[#6B7280]'
              }`}
            >
              <Flame
                className={`w-5 h-5 ${activeTab === 'leaderboard' ? 'fill-[#C60100]' : ''}`}
                aria-hidden="true"
              />
              <span className="text-[11px] font-semibold leading-none">热度榜</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('rooms')}
              aria-current={activeTab === 'rooms' ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors ${
                activeTab === 'rooms' ? 'text-[#C60100]' : 'text-[#6B7280]'
              }`}
            >
              <span className="relative inline-flex">
                <Swords className="w-5 h-5" aria-hidden="true" />
                {incomingInviteCount > 0 && (
                  <span
                    aria-label={`${incomingInviteCount}条约球邀请`}
                    className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#C60100] text-white text-[10px] font-bold leading-4 text-center tabular-nums"
                  >
                    {incomingInviteCount}
                  </span>
                )}
              </span>
              <span className="text-[11px] font-semibold leading-none">约球房</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              aria-current={activeTab === 'profile' ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors ${
                activeTab === 'profile' ? 'text-[#C60100]' : 'text-[#6B7280]'
              }`}
            >
              <span className="relative inline-flex">
                <User className="w-5 h-5" aria-hidden="true" />
                {unreadNotificationCount > 0 && (
                  <span
                    aria-label={`${unreadNotificationCount}条未读消息`}
                    className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[#C60100]"
                  />
                )}
              </span>
              <span className="text-[11px] font-semibold leading-none">我的</span>
            </button>
          </div>
        </nav>

        {/* Player Detail Rating & Comments Sheet */}
        {selectedPlayer && data && (
          <PlayerDetailSheet
            player={selectedPlayer}
            players={data.players}
            comments={data.commentsByPlayer[selectedPlayer.id] ?? []}
            currentUser={data.currentUser}
            onClose={handleCloseSelectedPlayer}
            onRequireAuth={handleRequireLogin}
            onDataUpdate={handleDataUpdate}
            onPlayerPatch={handlePlayerPatch}
            onToast={showToast}
            onViewActivity={handleViewActivity}
          />
        )}

        {/* Public Player Personal Activity Record Modal (Redacted Privacy View) */}
        <UserActivityModal
          userId={activityPlayerId}
          mode="public"
          fallbackUser={activityFallbackUser}
          onClose={() => setActivityPlayerId(null)}
          onSelectPlayer={(id) => setSelectedPlayerId(id)}
          onSelectRoom={handleJumpToRoom}
        />

        {/* Message Notifications & Quick Reply Sheet */}
        {data && (
          <NotificationsSheet
            open={notificationsOpen}
            notifications={notifications}
            unreadCount={unreadNotificationCount}
            currentUser={data.currentUser}
            dismissDisabled={Boolean(selectedPlayer || activityPlayerId)}
            onClose={() => setNotificationsOpen(false)}
            onSelectPlayer={(id) => setSelectedPlayerId(id)}
            onDataUpdate={handleDataUpdate}
            onPlayerPatch={handlePlayerPatch}
            onToast={showToast}
          />
        )}

        {/* Auth Modal */}
        <AuthModal
          open={authModalOpen}
          initialMode={authInitialMode}
          onClose={() => setAuthModalOpen(false)}
          onSuccess={handleAuthSuccess}
        />

        {/* AI Basketball Scout Chat Drawer */}
        {aiAvailableForCurrentUser && data?.currentUser && (
          <AiChatSheet
            open={aiChatOpen}
            currentUser={data.currentUser}
            players={data.players}
            rooms={data.rooms}
            aiStatus={aiStatus}
            enableThinking={aiPrefs.enableThinking}
            onToggleThinking={(next) =>
              updateAiPrefs((prev) => ({ ...prev, enableThinking: next }))
            }
            onClose={() => setAiChatOpen(false)}
            onToast={showToast}
          />
        )}

        {/* Shared Invite Link Landing Dialog (Basketball) */}
        {pendingLinkInvite && data && (
          <InviteLinkDialog
            inviteLink={pendingLinkInvite}
            rooms={data.rooms}
            players={data.players}
            currentUser={data.currentUser}
            onClose={dismissInviteLink}
            onDataUpdate={handleDataUpdate}
            onRequireRegister={() => openAuth('register')}
            onToast={showToast}
          />
        )}

        {/* Anti-Tamper Single-Recipient Dining Invite Verification Dialog */}
        {pendingDiningInviteToken && data && (
          <DiningInviteDialog
            token={pendingDiningInviteToken}
            currentUser={data.currentUser}
            onClose={dismissInviteLink}
            onDataUpdate={handleDataUpdate}
            onRequireRegister={() => openAuth('register')}
            onToast={showToast}
            onJumpToRoom={handleJumpToRoom}
          />
        )}

        {/* Floating Toast Feedback */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[80] max-w-[340px] px-4 py-2.5 rounded-xl bg-[#141518]/92 text-white text-xs font-medium shadow-lg text-center"
          >
            {toast}
          </div>
        )}
      </div>
    </div>
  );
}
