import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Flame, ShieldCheck, Star, Swords, User } from 'lucide-react';
import { api, sendPresenceLeave, setAuthToken } from './lib/api';
import {
  DEFAULT_AI_PREFERENCES,
  loadAiPreferences,
  saveAiPreferences,
  type AiUserPreferences,
} from './lib/aiDock';
import {
  isAdminRole,
  isValidBootstrapResponse,
  parseDiningInviteSearch,
  parseRoomInviteSearch,
  type ParsedRoomInviteLink,
} from './shared/scoring';
import type { AiPublicStatus, BootstrapResponse, PublicPlayer } from './shared/types';
import { AiChatSheet } from './components/AiChatSheet';
import { AiFloatingBall } from './components/AiFloatingBall';
import { AuthModal } from './components/AuthModal';
import { DiningInviteDialog } from './components/DiningInviteDialog';
import { InviteLinkDialog } from './components/InviteLinkDialog';
import { LeaderboardView } from './components/LeaderboardView';
import { PlayerDetailSheet } from './components/PlayerDetailSheet';
import { ProfileView } from './components/ProfileView';
import { RatingFeedView } from './components/RatingFeedView';
import { RoomsView } from './components/RoomsView';
import { UserActivityModal } from './components/UserActivityModal';

type TabKey = 'ratings' | 'leaderboard' | 'rooms' | 'profile';

const DEFAULT_AI_STATUS: AiPublicStatus = {
  configured: false,
  bubbleEnabled: false,
  userDisabled: false,
  model: 'qwen3.7-flash',
};

const EMBLEM_URL = `${import.meta.env.BASE_URL}src/assets/images/hupu_basketball_emblem_1795745583644.jpg`;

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
  const toastTimerRef = useRef<number | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const skipNextScrollTopRef = useRef(false);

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
    try {
      if (!silent) setError(null);
      const payload = await api.bootstrap();
      if (!isValidBootstrapResponse(payload)) {
        throw new Error('园区数据格式异常，请稍后重试');
      }
      setData(payload);
      setMsLeft(payload.msUntilReset);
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
      fetchBootstrap(true);
    }, 8000);
    const handlePageHide = () => sendPresenceLeave();
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [fetchBootstrap]);

  // Live 00:00 countdown ticker
  useEffect(() => {
    const tick = window.setInterval(() => {
      setMsLeft((prev) => {
        if (prev <= 1000) {
          fetchBootstrap(true);
          return 0;
        }
        return prev - 1000;
      });
    }, 1000);
    return () => window.clearInterval(tick);
  }, [fetchBootstrap]);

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
      setData(next);
      setMsLeft(next.msUntilReset);
    },
    [fetchBootstrap],
  );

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
        <div className="h-[52px] px-4 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setActiveTab('ratings')}
            className="flex items-center gap-2 min-h-[44px] -ml-1 whitespace-nowrap shrink-0"
          >
            {!emblemFailed ? (
              <img
                src={EMBLEM_URL}
                alt=""
                referrerPolicy="no-referrer"
                onError={() => setEmblemFailed(true)}
                className="w-7 h-7 rounded-lg object-cover border border-white/20"
              />
            ) : (
              <span className="w-7 h-7 rounded-lg bg-[#141518] font-score text-sm font-extrabold flex items-center justify-center">
                HP
              </span>
            )}
            <span className="text-[17px] font-bold tracking-tight">园区虎扑</span>
          </button>

          <div className="flex items-center gap-2.5 shrink-0">
            {data && (
              <span
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-white/95 tabular-nums whitespace-nowrap"
                aria-label={`当前 ${data.onlineCount} 人在线`}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full bg-[#4ADE80] shrink-0"
                  aria-hidden="true"
                />
                <span>{data.onlineCount}人在线</span>
              </span>
            )}
            {data?.currentUser ? (
              <button
                key="header-user-btn"
                type="button"
                onClick={() => setActiveTab('profile')}
                className="h-8 px-2.5 max-w-[120px] rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold whitespace-nowrap transition-colors inline-flex items-center gap-1"
              >
                {isAdminRole(data.currentUser.role) && (
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-[#FDE68A]" aria-hidden="true" />
                )}
                <span className="truncate">{data.currentUser.nickname}</span>
              </button>
            ) : (
              <button
                key="header-auth-btn"
                type="button"
                onClick={() => openAuth('login')}
                className="h-8 px-3 rounded-lg bg-white text-[#C60100] text-xs font-bold whitespace-nowrap active:scale-95 transition-transform"
              >
                登录 / 注册
              </button>
            )}
          </div>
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
                  currentDate={data.currentDate}
                  countdownText={countdownText}
                  onSelectPlayer={(id) => setSelectedPlayerId(id)}
                  onViewActivity={(id) => setActivityPlayerId(id)}
                />
              )}

              {activeTab === 'leaderboard' && (
                <LeaderboardView
                  players={data.players}
                  currentDate={data.currentDate}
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
                  onRequireAuth={() => openAuth('login')}
                  onDataUpdate={handleDataUpdate}
                  onToast={showToast}
                  onViewActivity={(id) => setActivityPlayerId(id)}
                />
              )}

              {activeTab === 'profile' && (
                <ProfileView
                  currentUser={data.currentUser}
                  players={data.players}
                  rooms={data.rooms}
                  aiStatus={aiStatus}
                  aiFloatingVisible={aiPrefs.visible}
                  countdownText={countdownText}
                  onOpenAuth={(m) => openAuth(m)}
                  onLogout={handleLogout}
                  onSelectPlayer={(id) => setSelectedPlayerId(id)}
                  onSelectRoom={handleJumpToRoom}
                  onViewActivity={(id) => setActivityPlayerId(id)}
                  onToggleAiFloatingVisible={(next) => {
                    updateAiPrefs((prev) => ({
                      ...prev,
                      visible: next,
                      collapsed: next ? false : prev.collapsed,
                    }));
                    showToast(next ? '已显示 AI 悬浮球' : '已隐藏 AI 悬浮球');
                  }}
                  onOpenAiChat={() => setAiChatOpen(true)}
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
              className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
                activeTab === 'profile' ? 'text-[#C60100]' : 'text-[#6B7280]'
              }`}
            >
              <User className="w-5 h-5" aria-hidden="true" />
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
            onClose={() => setSelectedPlayerId(null)}
            onRequireAuth={() => openAuth('login')}
            onDataUpdate={handleDataUpdate}
            onToast={showToast}
            onViewActivity={(id) => setActivityPlayerId(id)}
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

        {/* Auth Modal */}
        <AuthModal
          open={authModalOpen}
          initialMode={authInitialMode}
          onClose={() => setAuthModalOpen(false)}
          onSuccess={handleAuthSuccess}
        />

        {/* Compact Edge-Dockable AI Floating Ball (Controlled by Super Admin global & per-user switches + Player Preference) */}
        {aiAvailableForCurrentUser && (isSuperAdminUser || aiPrefs.visible) && (
          <AiFloatingBall
            prefs={aiPrefs}
            containerRef={shellRef}
            onUpdatePrefs={updateAiPrefs}
            onOpenChat={() => setAiChatOpen(true)}
          />
        )}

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
