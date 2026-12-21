import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Flame, History, Plus, Search, Sparkles, Star, Swords, User, X } from 'lucide-react';
import { api, sendPresenceLeave, setAuthToken } from './lib/api';
import type { ToastOptions } from './lib/toast';
import { getDefaultLeaderboardSort } from './lib/leaderboardDefaultTab';
import {
  clearTopPlayerNavFocus,
  popPlayerNav,
  prunePlayerNav,
  pushPlayerNav,
  type PlayerNavEntry,
} from './lib/playerNavStack';
import {
  DEFAULT_AI_PREFERENCES,
  loadAiPreferences,
  saveAiPreferences,
  type AiUserPreferences,
} from './lib/aiDock';
import {
  derivePlayerStyleTitleMap,
  setDynamicCommentPromptPack,
} from './shared/hotCommentTags';
import {
  getMsUntilResetFromBootstrap,
  isValidBootstrapResponse,
  parseDiningInviteSearch,
  parseRoomInviteSearch,
  starsToHupuScore,
  type ParsedRoomInviteLink,
} from './shared/scoring';
import {
  DEFAULT_SITE_FEATURE_FLAGS,
  type AiPublicStatus,
  type BootstrapResponse,
  type CommentRecord,
  type DailyCommentPromptPack,
  type LeaderboardTabKey,
  type PlayerPatchResponse,
  type PlayerSummary,
  type PublicPlayer,
  type SiteFeatureFlags,
  type SummaryDigestRecord,
  type UserNotification,
} from './shared/types';
import { parseHighlightPostSearch } from './shared/highlightsRules';
import type { HighlightOpenPostRequest } from './components/highlights/HighlightsView';
import { AiChatSheet, type AiChatLaunchIntent } from './components/AiChatSheet';
import { AuthModal } from './components/AuthModal';
import { CommentPosterModal } from './components/CommentPosterModal';
import { DiningInviteDialog } from './components/DiningInviteDialog';
import { InstallGuideModal } from './components/InstallGuideModal';
import { InstallLightBanner } from './components/InstallLightBanner';
import { InviteLinkDialog } from './components/InviteLinkDialog';
import { LeaderboardHeaderTabs } from './components/LeaderboardHeaderTabs';
import {
  LeaderboardView,
  type ArchiveFocusRequest,
  type DigestAiLaunchPayload,
} from './components/LeaderboardView';
import { NotificationsSheet } from './components/NotificationsSheet';
import { PlayerDetailStack } from './components/PlayerDetailStack';
import { ProfileView } from './components/ProfileView';
import { RateCommentSheet } from './components/RateCommentSheet';
import { RatingFeedView } from './components/RatingFeedView';
import { RoomsView } from './components/RoomsView';
import { SummaryDigestSheet } from './components/SummaryDigestSheet';
import { getStarTierBadge } from './components/StarRating';
import {
  RATING_QUICK_FILTER_OPTIONS,
  type RatingQuickFilter,
} from './lib/ratingFeedFilter';
import { UserActivityModal } from './components/UserActivityModal';
import { useHighlightsUnread } from './hooks/useHighlightsUnread';
import { useWeChatKeyboardScrollReset } from './hooks/useWeChatKeyboardScrollReset';
import { usePWAInstall } from './lib/usePWAInstall';
import { setTrackingEnabled, track, usePageView } from './lib/track';
import ybaLeagueEmblem from './assets/images/yba_league_emblem_clean.png';

type TabKey = 'ratings' | 'leaderboard' | 'rooms' | 'profile';

const DEFAULT_AI_STATUS: AiPublicStatus = {
  configured: false,
  bubbleEnabled: false,
  userDisabled: false,
  model: 'qwen3.8-flash',
};

const EMBLEM_URL = ybaLeagueEmblem;

const COMMENT_PROMPT_PACK_STORAGE_KEY = 'yqhp_daily_comment_pack_v2';

function loadCachedCommentPromptPack(): DailyCommentPromptPack | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COMMENT_PROMPT_PACK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DailyCommentPromptPack>;
    if (!parsed || parsed.source !== 'ai' || typeof parsed.dateKey !== 'string') return null;
    const rawTitles =
      parsed.styleTitles && typeof parsed.styleTitles === 'object' ? parsed.styleTitles : null;
    const rawTagSentences =
      parsed.tagSentences &&
      typeof parsed.tagSentences === 'object' &&
      !Array.isArray(parsed.tagSentences)
        ? (parsed.tagSentences as Record<string, string>)
        : undefined;
    return {
      dateKey: parsed.dateKey,
      praise: Array.isArray(parsed.praise) ? parsed.praise : [],
      roast: Array.isArray(parsed.roast) ? parsed.roast : [],
      neutral: Array.isArray(parsed.neutral) ? parsed.neutral : [],
      unratedPrompts: Array.isArray(parsed.unratedPrompts) ? parsed.unratedPrompts : [],
      styleTitles: {
        elite: Array.isArray(rawTitles?.elite) ? rawTitles.elite : [],
        roast: Array.isArray(rawTitles?.roast) ? rawTitles.roast : [],
        hype: Array.isArray(rawTitles?.hype) ? rawTitles.hype : [],
      },
      tagSentences: rawTagSentences,
      webSearchUsed: Boolean(parsed.webSearchUsed),
      generatedAt: typeof parsed.generatedAt === 'string' ? parsed.generatedAt : null,
      source: 'ai',
    };
  } catch {
    return null;
  }
}

function saveCachedCommentPromptPack(pack: DailyCommentPromptPack | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!pack || pack.source !== 'ai') {
      window.localStorage.removeItem(COMMENT_PROMPT_PACK_STORAGE_KEY);
    } else {
      window.localStorage.setItem(COMMENT_PROMPT_PACK_STORAGE_KEY, JSON.stringify(pack));
    }
  } catch {
    // Ignore storage quota errors
  }
}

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
  useWeChatKeyboardScrollReset();
  const [pendingDiningInviteToken, setPendingDiningInviteToken] = useState<string | null>(() =>
    typeof window !== 'undefined' ? parseDiningInviteSearch(window.location.search) : null,
  );
  const [pendingLinkInvite, setPendingLinkInvite] = useState<ParsedRoomInviteLink | null>(() =>
    typeof window !== 'undefined' && !parseDiningInviteSearch(window.location.search)
      ? parseRoomInviteSearch(window.location.search)
      : null,
  );
  const [pendingHighlightPostId] = useState<string | null>(() =>
    typeof window !== 'undefined' ? parseHighlightPostSearch(window.location.search) : null,
  );
  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    if (typeof window === 'undefined') return 'ratings';
    if (
      parseDiningInviteSearch(window.location.search) ||
      parseRoomInviteSearch(window.location.search)
    ) {
      return 'rooms';
    }
    if (parseHighlightPostSearch(window.location.search)) {
      return 'leaderboard';
    }
    return 'ratings';
  });
  const [data, setData] = useState<BootstrapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [playerNavStack, setPlayerNavStack] = useState<PlayerNavEntry[]>([]);
  const focusCommentSeqRef = useRef(0);
  const currentPlayerNav =
    playerNavStack.length > 0 ? playerNavStack[playerNavStack.length - 1] : null;
  const selectedPlayerId = currentPlayerNav?.playerId ?? null;
  const [rateComposerTarget, setRateComposerTarget] = useState<{
    playerId: string;
    autoFocusComment: boolean;
  } | null>(null);
  const [shareCommentTarget, setShareCommentTarget] = useState<{
    playerId: string;
    comment: CommentRecord;
  } | null>(null);
  const [directRatingPlayerId, setDirectRatingPlayerId] = useState<string | null>(null);
  const [optimisticStarsByPlayer, setOptimisticStarsByPlayer] = useState<Record<string, number>>({});
  const [activityPlayerId, setActivityPlayerId] = useState<string | null>(null);
  const [focusRoomRequest, setFocusRoomRequest] = useState<{
    roomId: string;
    openPostMatchRate?: boolean;
    seq: number;
  } | null>(null);
  const [focusArchiveRequest, setFocusArchiveRequest] = useState<ArchiveFocusRequest | null>(null);
  const [openHighlightPostRequest, setOpenHighlightPostRequest] =
    useState<HighlightOpenPostRequest | null>(() =>
      pendingHighlightPostId ? { postId: pendingHighlightPostId, seq: 1 } : null,
    );
  const [highlightPostOpen, setHighlightPostOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register'>('login');
  const [toast, setToast] = useState<{
    message: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const [msLeft, setMsLeft] = useState<number>(0);
  const [emblemFailed, setEmblemFailed] = useState(false);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const featureFlags = useMemo<SiteFeatureFlags>(
    () => ({
      ...DEFAULT_SITE_FEATURE_FLAGS,
      ...(data?.featureFlags ?? {}),
      installBannerEnabled: data
        ? (data.featureFlags?.installBannerEnabled ?? data.installBannerEnabled) !== false
        : false,
    }),
    [data],
  );
  const installBannerEnabled = featureFlags.installBannerEnabled;
  const pwaInstall = usePWAInstall({ bannerEnabled: installBannerEnabled });
  const [aiPrefs, setAiPrefs] = useState<AiUserPreferences>(() => ({ ...DEFAULT_AI_PREFERENCES }));
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [aiChatSourcePage, setAiChatSourcePage] = useState<string>('tab_ratings');
  const [aiChatLaunchIntent, setAiChatLaunchIntent] = useState<AiChatLaunchIntent | null>(null);
  const [ratingSearchQuery, setRatingSearchQuery] = useState('');
  const [ratingQuickFilter, setRatingQuickFilter] = useState<RatingQuickFilter | null>(null);
  const [ratingSearchFocused, setRatingSearchFocused] = useState(false);
  const [pinnedFilterPlayerIds, setPinnedFilterPlayerIds] = useState<Set<string>>(() => new Set());
  const [leaderboardTab, setLeaderboardTab] = useState<LeaderboardTabKey>(() => {
    if (pendingHighlightPostId) return 'highlights';
    const def = getDefaultLeaderboardSort();
    return def === 'vote' ? 'vote' : 'heat';
  });
  const [highlightsRefreshSeq, setHighlightsRefreshSeq] = useState(0);
  const [leaderboardReselectSeq, setLeaderboardReselectSeq] = useState(0);
  const [roomsRecordsSeq, setRoomsRecordsSeq] = useState(0);
  const [roomsCreateSeq, setRoomsCreateSeq] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [activeSummaryDigest, setActiveSummaryDigest] = useState<SummaryDigestRecord | null>(null);
  const [commentPromptPackVersion, setCommentPromptPackVersion] = useState(() => {
    const cached = loadCachedCommentPromptPack();
    if (cached) {
      setDynamicCommentPromptPack(cached);
      return 1;
    }
    return 0;
  });
  const toastTimerRef = useRef<number | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const homeParallaxRefs = useMemo(() => [headerRef, shellRef], []);
  const mainRef = useRef<HTMLElement | null>(null);
  const leaderboardIndicatorRef = useRef<HTMLSpanElement | null>(null);
  const ratingSearchInputRef = useRef<HTMLInputElement | null>(null);
  const skipNextScrollTopRef = useRef(false);
  const mutationSeqRef = useRef(0);
  const dataRef = useRef<BootstrapResponse | null>(null);
  const ratingQuickFilterRef = useRef<RatingQuickFilter | null>(null);

  dataRef.current = data;
  ratingQuickFilterRef.current = ratingQuickFilter;

  const hasBootstrapData = Boolean(data);
  const trackingEnabledFlag = data?.trackingEnabled;
  useEffect(() => {
    if (!hasBootstrapData) return;
    setTrackingEnabled(trackingEnabledFlag !== false);
  }, [hasBootstrapData, trackingEnabledFlag]);

  const isSuperAdminUser = Boolean(
    data?.currentUser &&
      (data.currentUser.role === 'super_admin' || data.currentUser.hiddenFromRoster),
  );

  usePageView(`tab_${activeTab}`, {
    pageType: 'tab',
    active:
      !loading &&
      !error &&
      hasBootstrapData &&
      !(activeTab === 'profile' && isSuperAdminUser),
  });

  const trimmedSearchQuery = ratingSearchQuery.trim();
  useEffect(() => {
    if (!trimmedSearchQuery) return;
    const timer = window.setTimeout(() => {
      track('player_search', { query_len: trimmedSearchQuery.length });
    }, 600);
    return () => {
      window.clearTimeout(timer);
    };
  }, [trimmedSearchQuery]);

  useEffect(() => {
    setRatingSearchFocused(false);
    setPinnedFilterPlayerIds((prev) => (prev.size > 0 ? new Set() : prev));
    if (skipNextScrollTopRef.current) {
      skipNextScrollTopRef.current = false;
      return;
    }
    mainRef.current?.scrollTo({ top: 0 });
  }, [activeTab]);

  // 评分首页在数据就绪前阻止顶部下拉露白（就绪后由 RatingFeedView 水滴下拉刷新接管）
  useEffect(() => {
    if (activeTab !== 'ratings' || (!loading && !error && data)) return;
    const el = mainRef.current;
    if (!el) return;

    let startX = 0;
    let startY = 0;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (el.scrollTop <= 0 && dy > 0 && Math.abs(dy) >= Math.abs(dx)) {
        e.preventDefault();
      }
    };

    el.addEventListener('touchstart', handleTouchStart, { passive: true });
    el.addEventListener('touchmove', handleTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchstart', handleTouchStart);
      el.removeEventListener('touchmove', handleTouchMove);
    };
  }, [activeTab, loading, error, data]);

  const handleJumpToRoom = useCallback(
    (roomId: string, options?: { openPostMatchRate?: boolean }) => {
      setActivityPlayerId(null);
      setPlayerNavStack([]);
      setNotificationsOpen(false);
      skipNextScrollTopRef.current = true;
      setActiveTab('rooms');
      setFocusRoomRequest((prev) => ({
        roomId,
        openPostMatchRate: options?.openPostMatchRate,
        seq: (prev?.seq ?? 0) + 1,
      }));
    },
    [],
  );

  const dismissInviteLink = useCallback(() => {
    setPendingLinkInvite(null);
    setPendingDiningInviteToken(null);
    if (typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  const preFocusedInviteRoomIdRef = useRef<string | null>(null);
  useEffect(() => {
    const targetRoomId = pendingLinkInvite?.roomId ?? null;
    if (!targetRoomId || !data) return;
    if (preFocusedInviteRoomIdRef.current === targetRoomId) return;
    if (!data.rooms.some((r) => r.id === targetRoomId)) return;
    preFocusedInviteRoomIdRef.current = targetRoomId;
    handleJumpToRoom(targetRoomId);
  }, [pendingLinkInvite?.roomId, data, handleJumpToRoom]);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((message: string, options?: ToastOptions) => {
    setToast({
      message,
      actionLabel: options?.actionLabel,
      onAction: options?.onAction,
    });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    const duration = options?.durationMs ?? (options?.actionLabel ? 4200 : 2600);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, duration);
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

  const handleRefreshRatings = useCallback(async (): Promise<boolean> => {
    const startMutationSeq = mutationSeqRef.current;
    try {
      const [payload, promptPack] = await Promise.all([
        api.bootstrap(),
        api.getDailyCommentPrompts().catch(() => null),
      ]);
      if (!isValidBootstrapResponse(payload)) {
        throw new Error('园区数据格式异常，请稍后重试');
      }
      if (startMutationSeq === mutationSeqRef.current) {
        setData(payload);
        setMsLeft(getMsUntilResetFromBootstrap(payload));
      }
      if (promptPack) {
        if (promptPack.source === 'ai') {
          setDynamicCommentPromptPack(promptPack);
          saveCachedCommentPromptPack(promptPack);
        } else {
          setDynamicCommentPromptPack(null);
          saveCachedCommentPromptPack(null);
        }
        setCommentPromptPackVersion((v) => v + 1);
      }
      setPinnedFilterPlayerIds((prev) => (prev.size > 0 ? new Set() : prev));
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : '刷新失败，请稍后重试');
      return false;
    }
  }, [showToast]);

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

  // Fetch daily 00:00 AI comment tags & guidance prompts (refreshes automatically across midnight or admin manual trigger)
  const currentDateKey = data?.currentDate ?? '';
  useEffect(() => {
    let cancelled = false;
    const syncCommentPrompts = async () => {
      try {
        const pack = await api.getDailyCommentPrompts();
        if (cancelled) return;
        if (pack.source === 'ai') {
          setDynamicCommentPromptPack(pack);
          saveCachedCommentPromptPack(pack);
        } else {
          setDynamicCommentPromptPack(null);
          saveCachedCommentPromptPack(null);
        }
        setCommentPromptPackVersion((v) => v + 1);
      } catch {
        // Silently keep cached or local static bank on transient network failure
      }
    };

    void syncCommentPrompts();

    const handleManualUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<DailyCommentPromptPack | null>).detail;
      if (detail && detail.source === 'ai') {
        setDynamicCommentPromptPack(detail);
        saveCachedCommentPromptPack(detail);
        setCommentPromptPackVersion((v) => v + 1);
      } else if (detail && detail.source === 'fallback') {
        setDynamicCommentPromptPack(null);
        saveCachedCommentPromptPack(null);
        setCommentPromptPackVersion((v) => v + 1);
      } else {
        void syncCommentPrompts();
      }
    };

    window.addEventListener('yqhp:comment-prompts-updated', handleManualUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener('yqhp:comment-prompts-updated', handleManualUpdate);
    };
  }, [currentDateKey]);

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
    setNotificationsOpen(false);
    setRatingQuickFilter((prev) => (prev === 'unrated_today' ? null : prev));
    setPinnedFilterPlayerIds(new Set());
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
    const activeQuickFilter = ratingQuickFilterRef.current;
    const prevPlayer = dataRef.current?.players.find((p) => p.id === patch.player.id) ?? null;
    if (
      (activeQuickFilter === 'unrated_today' &&
        prevPlayer?.myStars === null &&
        patch.player.myStars !== null) ||
      (activeQuickFilter === 'no_comments' &&
        prevPlayer?.commentCount === 0 &&
        patch.player.commentCount > 0)
    ) {
      setPinnedFilterPlayerIds((prev) => {
        if (prev.has(patch.player.id)) return prev;
        const next = new Set(prev);
        next.add(patch.player.id);
        return next;
      });
    }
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

  const pushPlayerDetail = useCallback(
    (
      playerId: string,
      opts?: { commentId?: string; replyId?: string; returnToActivityUserId?: string | null },
    ) => {
      if (!playerId) return;
      const focusTarget =
        opts?.commentId || opts?.replyId
          ? {
              commentId: opts.commentId,
              replyId: opts.replyId,
              seq: ++focusCommentSeqRef.current,
            }
          : null;
      setPlayerNavStack((prev) =>
        pushPlayerNav(prev, {
          playerId,
          focusTarget,
          returnToActivityUserId: opts?.returnToActivityUserId,
        }),
      );
    },
    [],
  );

  const handleCloseSelectedPlayer = useCallback(() => {
    setPlayerNavStack((prev) => {
      const { nextStack, popped } = popPlayerNav(prev);
      if (popped?.returnToActivityUserId) {
        setActivityPlayerId(popped.returnToActivityUserId);
      }
      return nextStack;
    });
  }, []);

  const handleClearTopFocusTarget = useCallback(() => {
    setPlayerNavStack((prev) => clearTopPlayerNavFocus(prev));
  }, []);
  const handleRequireLogin = useCallback(() => openAuth('login'), [openAuth]);
  const handleViewActivity = useCallback((id: string) => setActivityPlayerId(id), []);

  const handleOpenCommentComposer = useCallback(
    (player: PlayerSummary) => {
      if (!data?.currentUser) {
        showToast('登录后即可发表评论');
        openAuth('login');
        return;
      }
      setRateComposerTarget({ playerId: player.id, autoFocusComment: true });
    },
    [data?.currentUser, openAuth, showToast],
  );

  const handleShareComment = useCallback((player: PlayerSummary, comment: CommentRecord) => {
    setShareCommentTarget({ playerId: player.id, comment });
  }, []);

  const handleUndoDirectCardRate = useCallback(
    async (player: PlayerSummary, prevStars: number | null) => {
      setDirectRatingPlayerId(player.id);
      if (prevStars !== null) {
        setOptimisticStarsByPlayer((prev) => ({ ...prev, [player.id]: prevStars }));
      }
      try {
        const patch =
          prevStars !== null
            ? await api.ratePlayerCompact(player.id, prevStars, undefined, false)
            : await api.deletePlayerRatingCompact(player.id);
        handlePlayerPatch(patch);
        showToast(
          prevStars !== null
            ? `已撤销，恢复对 ${player.nickname} 的 ${starsToHupuScore(prevStars)} 分`
            : `已撤销对 ${player.nickname} 的今日打分`,
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : '撤销失败，请稍后重试');
      } finally {
        setOptimisticStarsByPlayer((prev) => {
          if (!(player.id in prev)) return prev;
          const copy = { ...prev };
          delete copy[player.id];
          return copy;
        });
        setDirectRatingPlayerId((curr) => (curr === player.id ? null : curr));
      }
    },
    [handlePlayerPatch, showToast],
  );

  const handleDirectCardRate = useCallback(
    async (player: PlayerSummary, stars: number) => {
      if (!data?.currentUser) {
        openAuth('login');
        return;
      }
      const prevStars = player.myStars;
      const wasRatedToday = prevStars !== null;
      setOptimisticStarsByPlayer((prev) => ({ ...prev, [player.id]: stars }));
      setDirectRatingPlayerId(player.id);
      try {
        const patch = await api.ratePlayerCompact(player.id, stars, undefined, false);
        handlePlayerPatch(patch);
        const score = starsToHupuScore(stars);
        const tier = getStarTierBadge(stars);
        showToast(
          wasRatedToday
            ? `已更新 ${player.nickname} 为 ${score}分 · ${tier.shortTag}`
            : `已给 ${player.nickname} 打 ${score}分 · ${tier.shortTag}`,
          {
            actionLabel: '撤销',
            onAction: () => {
              void handleUndoDirectCardRate(player, prevStars);
            },
          },
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : '打分失败，请稍后重试');
      } finally {
        setOptimisticStarsByPlayer((prev) => {
          if (!(player.id in prev)) return prev;
          const copy = { ...prev };
          delete copy[player.id];
          return copy;
        });
        setDirectRatingPlayerId((curr) => (curr === player.id ? null : curr));
      }
    },
    [data?.currentUser, handlePlayerPatch, handleUndoDirectCardRate, openAuth, showToast],
  );

  const handleLikeFeedTopComment = useCallback(
    async (_player: PlayerSummary, commentId: string) => {
      if (!data?.currentUser) {
        openAuth('login');
        return;
      }
      try {
        const patch = await api.toggleCommentLikeCompact(commentId, { surface: 'feed' });
        handlePlayerPatch(patch);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '点亮失败，请稍后重试');
      }
    },
    [data?.currentUser, handlePlayerPatch, openAuth, showToast],
  );

  const handleNotificationsMarkedRead = useCallback(
    (ids: string[], serverUnreadCount?: number) => {
      mutationSeqRef.current += 1;
      setData((prev) => {
        if (!prev) return prev;
        const idSet = new Set(ids);
        let decremented = 0;
        const nextNotifications =
          idSet.size > 0 && Array.isArray(prev.notifications)
            ? prev.notifications.map((n) => {
                if (idSet.has(n.id) && !n.read) {
                  decremented += 1;
                  return { ...n, read: true };
                }
                return n;
              })
            : prev.notifications;
        const nextUnread =
          typeof serverUnreadCount === 'number'
            ? Math.max(0, serverUnreadCount)
            : Math.max(0, (prev.unreadNotificationCount ?? 0) - decremented);
        return {
          ...prev,
          notifications: nextNotifications,
          unreadNotificationCount: nextUnread,
        };
      });
    },
    [],
  );

  const handleOpenMentionedUser = useCallback(
    (userId: string) => {
      if (!userId || userId === 'anonymous' || userId === 'deleted') return;
      if (data?.players.some((p) => p.id === userId)) {
        pushPlayerDetail(userId);
      } else {
        setActivityPlayerId(userId);
      }
    },
    [data?.players, pushPlayerDetail],
  );

  const handleSelectQuickFilter = useCallback(
    (filter: RatingQuickFilter) => {
      if (filter === 'unrated_today' && !data?.currentUser) {
        ratingSearchInputRef.current?.blur();
        setRatingSearchFocused(false);
        showToast('登录后即可筛选今日未评球手');
        openAuth('login');
        return;
      }
      setRatingQuickFilter((prev) => (prev === filter ? null : filter));
      setPinnedFilterPlayerIds(new Set());
      setRatingSearchFocused(false);
      ratingSearchInputRef.current?.blur();
    },
    [data?.currentUser, openAuth, showToast],
  );

  const handleClearQuickFilter = useCallback(() => {
    setRatingQuickFilter(null);
    setPinnedFilterPlayerIds(new Set());
  }, []);

  const handleSelectNotificationDetail = useCallback(
    (item: UserNotification) => {
      if (item.kind === 'daily_summary' || item.kind === 'weekly_summary') {
        const digestId = item.digestId?.trim();
        if (digestId && data?.latestSummaryDigest?.id === digestId) {
          setActiveSummaryDigest(data.latestSummaryDigest);
          return;
        }
        if (digestId) {
          void api
            .getSummaryDigest(digestId)
            .then((res) => {
              setActiveSummaryDigest(res.digest);
            })
            .catch(() => {
              if (item.kind === 'weekly_summary' && item.weekKey) {
                setNotificationsOpen(false);
                setPlayerNavStack([]);
                setActiveTab('leaderboard');
                setFocusArchiveRequest((prev) => ({
                  weekKey: item.weekKey ?? '',
                  highlightPlayerId: item.playerId,
                  seq: (prev?.seq ?? 0) + 1,
                }));
              } else {
                showToast('该期早报内容已过期或暂不可用');
              }
            });
          return;
        }
        if (item.kind === 'weekly_summary' && item.weekKey) {
          setNotificationsOpen(false);
          setPlayerNavStack([]);
          setActiveTab('leaderboard');
          setFocusArchiveRequest((prev) => ({
            weekKey: item.weekKey ?? '',
            highlightPlayerId: item.playerId,
            seq: (prev?.seq ?? 0) + 1,
          }));
          return;
        }
        showToast('该期早报内容暂不可用');
        return;
      }
      if (
        item.kind === 'highlight_like' ||
        item.kind === 'highlight_comment' ||
        item.kind === 'highlight_reply' ||
        item.kind === 'highlight_mention'
      ) {
        if (!item.postId) {
          showToast('该集锦帖子信息已失效');
          return;
        }
        setNotificationsOpen(false);
        setPlayerNavStack([]);
        setActiveTab('leaderboard');
        setLeaderboardTab('highlights');
        setOpenHighlightPostRequest((prev) => ({
          postId: item.postId!,
          commentId: item.commentId,
          replyId: item.replyId,
          seq: (prev?.seq ?? 0) + 1,
        }));
        return;
      }
      if (item.kind === 'weekly_settlement') {
        setNotificationsOpen(false);
        setPlayerNavStack([]);
        setActiveTab('leaderboard');
        setLeaderboardTab('heat');
        setFocusArchiveRequest((prev) => ({
          weekKey: item.weekKey ?? '',
          highlightPlayerId: item.playerId,
          seq: (prev?.seq ?? 0) + 1,
        }));
        return;
      }
      if (item.kind === 'room_invite' || item.kind === 'dining_application') {
        if (!item.roomId) {
          showToast('该房间信息已失效');
          return;
        }
        handleJumpToRoom(item.roomId);
        return;
      }
      if (item.kind === 'post_match_rate') {
        if (!item.roomId) {
          showToast('该球局信息已失效');
          return;
        }
        handleJumpToRoom(item.roomId, { openPostMatchRate: true });
        return;
      }
      if (data && !data.players.some((p) => p.id === item.playerId)) {
        showToast('该球员信息已不存在');
        return;
      }
      pushPlayerDetail(item.playerId, {
        commentId: item.commentId,
        replyId: item.replyId,
      });
    },
    [data, handleJumpToRoom, pushPlayerDetail, showToast],
  );

  const handleInstallAction = useCallback(async () => {
    if (pwaInstall.isInstallable) {
      if (import.meta.env.DEV && pwaInstall.devMockMode === 'android-native') {
        setInstallGuideOpen(true);
        return;
      }
      const outcome = await pwaInstall.promptNativeInstall();
      if (outcome === 'accepted') {
        showToast('正在添加到手机桌面，请稍候查看桌面图标');
        return;
      }
      if (outcome === 'dismissed') {
        return;
      }
    }
    setInstallGuideOpen(true);
  }, [pwaInstall, showToast]);

  const selectedPlayer = useMemo(() => {
    if (!selectedPlayerId || !data) return null;
    return data.players.find((p) => p.id === selectedPlayerId) ?? null;
  }, [selectedPlayerId, data]);

  const rateComposerPlayer = useMemo(() => {
    if (!rateComposerTarget || !data) return null;
    return data.players.find((p) => p.id === rateComposerTarget.playerId) ?? null;
  }, [rateComposerTarget, data]);

  const shareCommentPlayer = useMemo(() => {
    if (!shareCommentTarget || !data) return null;
    return data.players.find((p) => p.id === shareCommentTarget.playerId) ?? null;
  }, [shareCommentTarget, data]);

  const shareCommentAuthorPlayer = useMemo(() => {
    if (!shareCommentTarget || !data || shareCommentTarget.comment.anonymous) return null;
    return (
      data.players.find((p) => p.id === shareCommentTarget.comment.authorId) ??
      null
    );
  }, [shareCommentTarget, data]);

  const styleTitleByPlayer = useMemo(
    () =>
      data
        ? derivePlayerStyleTitleMap(data.players, data.commentsByPlayer, data.currentDate)
        : {},
    // commentPromptPackVersion triggers recomputation when daily AI styleTitles load or refresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data?.players, data?.commentsByPlayer, data?.currentDate, commentPromptPackVersion],
  );

  const activityFallbackUser = useMemo(() => {
    if (!activityPlayerId || !data) return null;
    const found =
      data.players.find((p) => p.id === activityPlayerId) ??
      (data.spectators ?? []).find((s) => s.id === activityPlayerId) ??
      (data.currentUser?.id === activityPlayerId ? data.currentUser : undefined);
    if (!found) return null;
    return {
      id: found.id,
      nickname: found.nickname,
      jerseyNumber: found.jerseyNumber,
      avatarBg: found.avatarBg,
      avatarPreset: found.avatarPreset,
      role: found.role,
    };
  }, [activityPlayerId, data]);

  useEffect(() => {
    if (!data || playerNavStack.length === 0) return;
    const validIds = new Set(data.players.map((p) => p.id));
    setPlayerNavStack((prev) => {
      const next = prunePlayerNav(prev, validIds);
      return next.length === prev.length ? prev : next;
    });
  }, [data, playerNavStack.length]);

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

  const handleOpenNotifications = useCallback(() => {
    if (!data?.currentUser) {
      showToast('登录后查看消息提醒与回复');
      openAuth('login');
      return;
    }
    track('notification_open', { unread_count: unreadNotificationCount });
    setNotificationsOpen(true);
  }, [data?.currentUser, openAuth, showToast, unreadNotificationCount]);

  const countdownText = formatCountdown(msLeft);

  const aiStatus = data?.aiStatus ?? DEFAULT_AI_STATUS;
  const currentUserId = data?.currentUser?.id ?? null;
  const { unreadCount: unreadHighlightsCount, markSeenNow: markHighlightsSeen } =
    useHighlightsUnread({
      activity: data?.highlightsActivity,
      currentUserId,
      isViewingHighlights: activeTab === 'leaderboard' && leaderboardTab === 'highlights',
    });
  const aiAvailableForCurrentUser = Boolean(
    data?.currentUser && aiStatus.bubbleEnabled && (isSuperAdminUser || !aiStatus.userDisabled),
  );
  const aiSceneEntryVisible = Boolean(
    aiStatus.bubbleEnabled && (!data?.currentUser || isSuperAdminUser || !aiStatus.userDisabled),
  );

  const launchAiChatWithContext = useCallback(
    (payload: {
      prompt: string;
      presetTag?: string;
      focusPlayerId?: string;
      sourcePage: string;
      autoSend?: boolean;
    }) => {
      if (!data?.currentUser) {
        showToast('登录后即可与 AI 球探对话');
        openAuth('login');
        return;
      }
      if (!aiAvailableForCurrentUser) {
        showToast('AI 球探暂未对当前账号开放');
        return;
      }
      setAiChatSourcePage(payload.sourcePage);
      setAiChatLaunchIntent((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        prompt: payload.prompt,
        presetTag: payload.presetTag,
        focusPlayerId: payload.focusPlayerId,
        sourcePage: payload.sourcePage,
        autoSend: payload.autoSend ?? true,
      }));
      setAiChatOpen(true);
    },
    [aiAvailableForCurrentUser, data?.currentUser, openAuth, showToast],
  );

  const handleAskAiAboutPlayer = useCallback(
    (player: PlayerSummary) => {
      launchAiChatWithContext({
        prompt: `帮我结合本周数据和评论区热评，锐评一下 ${player.nickname}（#${player.jerseyNumber}）的球场表现和优缺点`,
        presetTag: '球员球探',
        focusPlayerId: player.id,
        sourcePage: 'player_detail_scout',
        autoSend: true,
      });
    },
    [launchAiChatWithContext],
  );

  const handleOpenAiFromDigest = useCallback(
    (payload: DigestAiLaunchPayload) => {
      launchAiChatWithContext({
        prompt: payload.prompt,
        presetTag: payload.presetTag ?? '榜单锐评',
        focusPlayerId: payload.focusPlayerId,
        sourcePage: 'leaderboard_digest',
        autoSend: true,
      });
    },
    [launchAiChatWithContext],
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

  const applyStatusBarColor = useCallback((color: '#FFFFFF' | '#C60100') => {
    document.documentElement.style.setProperty('--ios-top-edge-bg', color);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = color;
  }, []);
  const handlePlayerStackDismissStart = useCallback(
    () => applyStatusBarColor('#C60100'),
    [applyStatusBarColor],
  );
  const handlePlayerStackDismissCancel = useCallback(
    () => applyStatusBarColor('#FFFFFF'),
    [applyStatusBarColor],
  );
  const summaryDigestOpen = Boolean(activeSummaryDigest);
  const playerBackLabelContext = useMemo(
    () => ({ highlightPostOpen, notificationsOpen, summaryDigestOpen }),
    [highlightPostOpen, notificationsOpen, summaryDigestOpen],
  );

  // 进场滑过屏幕中线后再切白底状态栏，返回起手立即切回红底，消除红→白顶部安全区抢拍白闪
  useEffect(() => {
    if (!selectedPlayer) {
      applyStatusBarColor('#C60100');
      return;
    }
    const timer = window.setTimeout(() => {
      applyStatusBarColor('#FFFFFF');
    }, 150);
    return () => window.clearTimeout(timer);
  }, [selectedPlayer, applyStatusBarColor]);

  return (
    <div className="fixed inset-0 z-10 w-full bg-white sm:bg-[#E9ECEF] flex justify-center">
      {/* Fixed Top Bar anchored at top:0 (triggers WebKit fixedContainerEdges to suppress iOS 26/27 standalone top progressive blur) */}
      <header
        ref={headerRef}
        data-home-parallax="true"
        className="fixed top-0 inset-x-0 mx-auto w-full max-w-[480px] z-30 bg-[#C60100] text-white pt-safe"
      >
        <div className="h-[52px] px-3 sm:px-4 flex items-center justify-between gap-2 sm:gap-2.5">
          {/* Left Brand Emblem */}
          <button
            type="button"
            onClick={() => setActiveTab('ratings')}
            aria-label="园区虎扑首页"
            className="flex items-center gap-1.5 sm:gap-2 min-h-[44px] whitespace-nowrap shrink-0"
          >
            {!emblemFailed ? (
              <span className="w-[24px] h-[36px] rounded-[6px] bg-white p-[1.5px] inline-flex shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.12)]">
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
              <span className="text-[15px] sm:text-[16px] font-bold tracking-tight leading-none">
                {activeTab === 'rooms' ? '约球房' : '园区虎扑'}
              </span>
            )}
          </button>

          {/* Contextual Center Controls per Tab */}
          {activeTab === 'ratings' && (
            <div className="relative flex-1 min-w-0 flex items-center">
              <Search
                className="w-3.5 h-3.5 text-[#8E8E93] absolute left-2.5 pointer-events-none"
                strokeWidth={2}
                aria-hidden="true"
              />
              <label htmlFor="header-player-search" className="sr-only">
                搜索球员昵称或球号
              </label>
              <input
                ref={ratingSearchInputRef}
                id="header-player-search"
                data-testid="header-player-search"
                type="search"
                value={ratingSearchQuery}
                onFocus={() => setRatingSearchFocused(true)}
                onBlur={() => setRatingSearchFocused(false)}
                onChange={(e) => setRatingSearchQuery(e.target.value)}
                placeholder="搜球手昵称或球号"
                className="w-full h-8 pl-8 pr-8 rounded-full bg-white/95 text-[13px] leading-none text-[#141518] placeholder:text-[#8E8E93] focus:outline-none focus:bg-white shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition-colors [&::-webkit-search-cancel-button]:appearance-none"
              />
              {ratingSearchQuery && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setRatingSearchQuery('')}
                  aria-label="清空搜索"
                  className="absolute right-0 w-8 h-8 flex items-center justify-center group"
                >
                  <span className="w-4 h-4 rounded-full bg-[#8E8E93]/20 group-hover:bg-[#8E8E93]/35 text-[#6E6E73] flex items-center justify-center transition-colors">
                    <X className="w-2.5 h-2.5" strokeWidth={2.5} aria-hidden="true" />
                  </span>
                </button>
              )}
            </div>
          )}

          {activeTab === 'leaderboard' && (
            <div className="flex-1 min-w-0 flex items-center gap-2">
              <LeaderboardHeaderTabs
                activeTab={leaderboardTab}
                unreadHighlightsCount={unreadHighlightsCount}
                indicatorRef={leaderboardIndicatorRef}
                onSelectTab={(tab) => {
                  track('leaderboard_dimension_switch', { sort: tab, surface: 'header' });
                  setLeaderboardTab(tab);
                }}
                onReselectTab={() => {
                  setLeaderboardReselectSeq((s) => s + 1);
                }}
                onReselectHighlights={() => {
                  setHighlightsRefreshSeq((s) => s + 1);
                  markHighlightsSeen();
                }}
              />

              {aiAvailableForCurrentUser && featureFlags.aiHeaderLeaderboard && (
                <button
                  type="button"
                  data-testid="leaderboard-ai-btn"
                  data-track="click_header_ai"
                  data-track-props='{"source_page":"tab_leaderboard","entry":"leaderboard_header"}'
                  onClick={() => {
                    setAiChatSourcePage('tab_leaderboard');
                    track('ai_bubble_click', {
                      entry: 'leaderboard_header',
                      source_page: 'tab_leaderboard',
                    });
                    setAiChatOpen(true);
                  }}
                  aria-label="打开 AI 球探对话"
                  className="w-8 h-8 rounded-full bg-white/[0.16] ring-1 ring-inset ring-white/[0.14] hover:bg-white/25 active:scale-95 flex items-center justify-center shrink-0 transition-all"
                >
                  <Sparkles className="w-4 h-4 text-white" strokeWidth={2} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {activeTab === 'rooms' && (
            <div className="flex items-center gap-1.5 ml-auto shrink-0">
              {aiAvailableForCurrentUser && featureFlags.aiHeaderRooms && (
                <button
                  type="button"
                  data-testid="rooms-ai-btn"
                  data-track="click_header_ai"
                  data-track-props='{"source_page":"tab_rooms","entry":"rooms_header"}'
                  onClick={() => {
                    setAiChatSourcePage('tab_rooms');
                    track('ai_bubble_click', { entry: 'rooms_header', source_page: 'tab_rooms' });
                    setAiChatOpen(true);
                  }}
                  aria-label="打开 AI 球探对话"
                  className="w-8 h-8 rounded-full bg-white/[0.16] ring-1 ring-inset ring-white/[0.14] hover:bg-white/25 active:scale-95 flex items-center justify-center shrink-0 transition-all"
                >
                  <Sparkles className="w-4 h-4 text-white" strokeWidth={2} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                data-testid="rooms-records-btn"
                data-track="click_rooms_records_open"
                onClick={() => setRoomsRecordsSeq((s) => s + 1)}
                aria-label="查看记录"
                className="h-8 px-2.5 sm:px-3 rounded-full bg-white/[0.16] ring-1 ring-inset ring-white/[0.14] hover:bg-white/25 active:scale-95 text-white text-[12px] font-semibold leading-none inline-flex items-center gap-1 whitespace-nowrap transition-all"
              >
                <History className="w-3.5 h-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>记录</span>
              </button>
              {data?.currentUser?.role !== 'spectator' && (
                <button
                  type="button"
                  data-testid="rooms-create-btn"
                  data-track="click_rooms_create_open"
                  onClick={() => setRoomsCreateSeq((s) => s + 1)}
                  className="h-8 px-2.5 sm:px-3 rounded-full bg-white hover:bg-white/95 active:scale-95 text-[#C60100] text-[12px] font-semibold leading-none inline-flex items-center gap-1 whitespace-nowrap transition-all shadow-[0_1px_2px_rgba(0,0,0,0.1)]"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} aria-hidden="true" />
                  <span>创建房间</span>
                </button>
              )}
            </div>
          )}

          {/* Right Utility Icons (AI Scout + Notification Bell — only on 评分 & 我的) */}
          {(activeTab === 'ratings' || activeTab === 'profile') && (
            <div
              className={`flex items-center gap-0 -mr-2 shrink-0 ${
                activeTab === 'ratings' ? '-ml-2' : ''
              }`}
            >
              {aiAvailableForCurrentUser &&
                (activeTab === 'profile'
                  ? featureFlags.aiHeaderProfile
                  : featureFlags.aiHeaderRatings) && (
                <button
                  type="button"
                  data-testid="header-ai-btn"
                  data-track="click_header_ai"
                  data-track-props={
                    activeTab === 'profile'
                      ? '{"source_page":"tab_profile","entry":"profile_header"}'
                      : '{"source_page":"tab_ratings","entry":"ratings_header"}'
                  }
                  onClick={() => {
                    const sourcePage = activeTab === 'profile' ? 'tab_profile' : 'tab_ratings';
                    const entry = activeTab === 'profile' ? 'profile_header' : 'ratings_header';
                    setAiChatSourcePage(sourcePage);
                    track('ai_bubble_click', { entry, source_page: sourcePage });
                    setAiChatOpen(true);
                  }}
                  aria-label="打开 AI 球探对话"
                  className="w-9 h-9 rounded-full hover:bg-white/15 active:scale-95 flex items-center justify-center shrink-0 transition-all"
                >
                  <Sparkles className="w-5 h-5 text-white" strokeWidth={1.9} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                data-testid="header-notifications-btn"
                data-track="click_header_notifications"
                onClick={handleOpenNotifications}
                aria-label={
                  unreadNotificationCount > 0
                    ? `消息提醒，${unreadNotificationCount}条未读`
                    : '消息提醒'
                }
                className="relative w-9 h-9 rounded-full hover:bg-white/15 active:scale-95 flex items-center justify-center shrink-0 transition-all"
              >
                <Bell className="w-5 h-5 text-white" strokeWidth={1.9} aria-hidden="true" />
                {unreadNotificationCount > 0 && (
                  <span
                    data-testid="header-notifications-badge"
                    className="absolute top-1 right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-white text-[#C60100] text-[10px] font-bold leading-4 text-center tabular-nums shadow-[0_1px_2px_rgba(0,0,0,0.16)] ring-[1.5px] ring-[#C60100]"
                  >
                    {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Search-Focus Floating Quick-Filter Strip (Zero footprint when unfocused) */}
        {activeTab === 'ratings' && ratingSearchFocused && (
          <div
            data-testid="rating-quick-filter-bar"
            onMouseDown={(e) => e.preventDefault()}
            className="absolute inset-x-0 top-full z-30 bg-white/95 backdrop-blur-md border-b border-[#E6E8EC] px-4 py-2 shadow-[0_6px_18px_rgba(0,0,0,0.08)] flex items-center gap-2 overflow-x-auto no-scrollbar"
          >
            <span className="text-[11px] font-medium text-[#86868B] shrink-0">快捷筛选</span>
            {RATING_QUICK_FILTER_OPTIONS.map((opt) => {
              const active = ratingQuickFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`quick-filter-${opt.id}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleSelectQuickFilter(opt.id)}
                  className={`h-7 px-3 rounded-full text-[12px] font-medium leading-none whitespace-nowrap shrink-0 transition-all active:scale-95 ${
                    active
                      ? 'bg-[#C60100] text-white shadow-[0_1px_3px_rgba(198,1,0,0.28)]'
                      : 'bg-[#F5F5F7] text-[#3A3A3C] hover:bg-[#ECEEF2]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {/* Mobile-First App Shell (Edge-to-Edge on all phones, clean centered phone viewport on desktop) */}
      <div
        ref={shellRef}
        data-home-parallax="true"
        className="w-full max-w-[480px] h-full bg-[#F5F5F7] flex flex-col relative shadow-xl overflow-hidden"
      >
        {/* In-flow spacer matching fixed header height so scroll container & scrollbar stay cleanly below header */}
        <div
          className={`header-spacer-main shrink-0 ${
            activeTab === 'ratings' &&
            !ratingSearchQuery.trim() &&
            !ratingQuickFilter &&
            !loading &&
            !error &&
            data
              ? 'bg-[#C60100]'
              : ''
          }`}
          aria-hidden="true"
        />

        {/* Scroll viewport wrapper: top-half #C60100 / bottom-half #F5F5F7 overscroll backing ensures zero gap on pull-down while keeping bottom overscroll gray */}
        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          {activeTab === 'ratings' &&
            !ratingSearchQuery.trim() &&
            !ratingQuickFilter &&
            !loading &&
            !error &&
            data && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,#C60100_0%,#C60100_50%,#F5F5F7_50%,#F5F5F7_100%)]"
              />
            )}

          {/* Main Scrollable Viewport (omit z-index so <main> does not create a stacking context that traps BottomSheetModal beneath the z-30 header/bottom nav) */}
          <main
            ref={mainRef}
            className={`relative flex-1 min-h-0 ${
              activeTab === 'leaderboard' && !loading && !error && data
                ? 'overflow-hidden flex flex-col'
                : `overflow-y-auto app-scroll scroll-pt-2 scroll-pb-4 ${
                    activeTab === 'ratings' && !loading && !error && data
                      ? 'overscroll-y-none'
                      : 'overscroll-y-contain'
                  }`
            }`}
          >
          {loading ? (
            <div className="px-4 py-12 space-y-3">
              <div className="h-32 rounded-2xl bg-[#E5E7EB] animate-pulse" />
              <div className="h-20 rounded-2xl bg-[#E5E7EB] animate-pulse" />
              <div className="h-20 rounded-2xl bg-[#E5E7EB] animate-pulse" />
            </div>
          ) : error || !data ? (
            <div className="min-h-full flex flex-col pb-2">
              <div className="flex-1 px-4 py-16 text-center">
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
            </div>
          ) : activeTab === 'ratings' ? (
            <RatingFeedView
              players={data.players}
              commentsByPlayer={data.commentsByPlayer}
              rooms={data.rooms}
              roomHistory={data.roomHistory ?? []}
              onlineCount={data.onlineCount}
              currentUserId={currentUserId}
              currentDate={data.currentDate}
              query={ratingSearchQuery}
              quickFilter={ratingQuickFilter}
              pinnedPlayerIds={pinnedFilterPlayerIds}
              onClearQuery={() => setRatingSearchQuery('')}
              onClearQuickFilter={handleClearQuickFilter}
              onSelectPlayer={(id) => pushPlayerDetail(id)}
              onQuickRate={handleDirectCardRate}
              onOpenCommentComposer={handleOpenCommentComposer}
              onRequireAuth={handleRequireLogin}
              onViewActivity={(id) => setActivityPlayerId(id)}
              ratingPlayerId={directRatingPlayerId}
              optimisticStarsByPlayer={optimisticStarsByPlayer}
              styleTitleByPlayer={styleTitleByPlayer}
              promptPackVersion={commentPromptPackVersion}
              scrollContainerRef={mainRef}
              onRefresh={handleRefreshRatings}
              refreshDisabled={Boolean(
                selectedPlayerId ||
                  rateComposerTarget ||
                  shareCommentTarget ||
                  activityPlayerId ||
                  authModalOpen ||
                  notificationsOpen ||
                  activeSummaryDigest ||
                  aiChatOpen ||
                  installGuideOpen,
              )}
              latestSummaryDigest={data.latestSummaryDigest ?? null}
              onOpenSummaryDigest={setActiveSummaryDigest}
              installBanner={
                pwaInstall.showLightBanner ? (
                  <InstallLightBanner
                    env={pwaInstall.env}
                    isInstallable={pwaInstall.isInstallable}
                    onAction={() => void handleInstallAction()}
                    onDismiss={pwaInstall.dismissBanner}
                  />
                ) : null
              }
            />
          ) : activeTab === 'leaderboard' ? (
            <LeaderboardView
              players={data.players}
              commentsByPlayer={data.commentsByPlayer}
              rooms={data.rooms}
              roomHistory={data.roomHistory ?? []}
              currentUser={data.currentUser}
              currentDate={data.currentDate}
              resetAt={data.resetAt}
              msUntilReset={data.msUntilReset}
              weeklyArchives={data.weeklyArchives}
              weeklyVotes={data.weeklyVotes ?? null}
              activeSubTab={leaderboardTab}
              headerIndicatorRef={leaderboardIndicatorRef}
              reselectScrollSeq={leaderboardReselectSeq}
              onSwitchSubTab={(tab, source) => {
                track('leaderboard_dimension_switch', {
                  sort: tab,
                  surface: source ?? 'vote_banner',
                });
                setLeaderboardTab(tab);
              }}
              swipeDisabled={Boolean(
                selectedPlayerId ||
                  rateComposerTarget ||
                  shareCommentTarget ||
                  activityPlayerId ||
                  authModalOpen ||
                  notificationsOpen ||
                  activeSummaryDigest ||
                  aiChatOpen ||
                  installGuideOpen ||
                  highlightPostOpen,
              )}
              highlightsRefreshSeq={highlightsRefreshSeq}
              onHighlightsSeen={markHighlightsSeen}
              focusArchiveRequest={focusArchiveRequest}
              onFocusArchiveHandled={() => setFocusArchiveRequest(null)}
              scrollContainerRef={mainRef}
              openHighlightPostRequest={openHighlightPostRequest}
              onOpenHighlightPostHandled={() => {
                setOpenHighlightPostRequest(null);
                if (
                  typeof window !== 'undefined' &&
                  parseHighlightPostSearch(window.location.search)
                ) {
                  window.history.replaceState({}, '', window.location.pathname);
                }
              }}
              onToast={showToast}
              onSelectPlayer={(id, opts) =>
                pushPlayerDetail(id, { commentId: opts?.commentId })
              }
              onViewActivity={(id) => setActivityPlayerId(id)}
              onOpenMentionedUser={handleOpenMentionedUser}
              onHighlightOverlayActiveChange={setHighlightPostOpen}
              onRequireAuth={handleRequireLogin}
              onDataUpdate={handleDataUpdate}
              showAiDigest={aiStatus.bubbleEnabled && featureFlags.aiLeaderboardDigest}
              showWeeklyAwards={featureFlags.leaderboardAwards}
              onOpenAiFromDigest={
                aiSceneEntryVisible && featureFlags.aiLeaderboardDigest
                  ? handleOpenAiFromDigest
                  : undefined
              }
            />
          ) : (
            <div className="min-h-full flex flex-col pb-2">
              <div className="flex-1">
              {activeTab === 'rooms' && (
                <RoomsView
                  rooms={data.rooms}
                  roomHistory={data.roomHistory ?? []}
                  players={data.players}
                  spectators={data.spectators ?? []}
                  currentUser={data.currentUser}
                  focusRoomRequest={focusRoomRequest}
                  onFocusRoomHandled={() => setFocusRoomRequest(null)}
                  openRecordsSeq={roomsRecordsSeq}
                  openCreateSeq={roomsCreateSeq}
                  onRequireAuth={() => openAuth('login')}
                  onDataUpdate={handleDataUpdate}
                  onToast={showToast}
                  onSelectPlayer={(id) => pushPlayerDetail(id)}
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
                  installBannerEnabled={featureFlags.installBannerEnabled}
                  featureFlags={featureFlags}
                  countdownText={countdownText}
                  onOpenAuth={(m) => openAuth(m)}
                  onLogout={handleLogout}
                  onSelectPlayer={(id) => pushPlayerDetail(id)}
                  onSelectRoom={handleJumpToRoom}
                  onViewActivity={(id) => setActivityPlayerId(id)}
                  onDataUpdate={handleDataUpdate}
                  onToast={showToast}
                  devInstallMockMode={pwaInstall.devMockMode}
                  onSelectDevInstallMock={(mode) => {
                    pwaInstall.setDevMockMode(mode);
                    if (mode === 'off') {
                      showToast('已恢复真实浏览器环境判定');
                    } else {
                      setInstallGuideOpen(true);
                    }
                  }}
                />
              )}
              </div>
            </div>
          )}
          </main>
        </div>

        {/* Bottom Mobile Tab Bar (56px + safe-area, outside scroll container) */}
        <nav
          aria-label="主导航"
          className="shrink-0 w-full z-30 bg-white border-t border-[#E6E8EC] pb-safe"
        >
          <div className="grid grid-cols-4 h-14">
            <button
              type="button"
              data-track="click_tab_ratings"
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
              data-track="click_tab_leaderboard"
              onClick={() => setActiveTab('leaderboard')}
              aria-current={activeTab === 'leaderboard' ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors ${
                activeTab === 'leaderboard' ? 'text-[#C60100]' : 'text-[#6B7280]'
              }`}
            >
              <span className="relative inline-flex">
                <Flame
                  className={`w-5 h-5 ${activeTab === 'leaderboard' ? 'fill-[#C60100]' : ''}`}
                  aria-hidden="true"
                />
                {unreadHighlightsCount > 0 && (
                  <span
                    data-testid="tab-leaderboard-unread-dot"
                    aria-label={`${unreadHighlightsCount}条新集锦`}
                    className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[#C60100] ring-[1.5px] ring-white"
                  />
                )}
              </span>
              <span className="text-[11px] font-semibold leading-none">热度榜</span>
            </button>

            <button
              type="button"
              data-track="click_tab_rooms"
              onClick={() => setActiveTab('rooms')}
              aria-current={activeTab === 'rooms' ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors ${
                activeTab === 'rooms' ? 'text-[#C60100]' : 'text-[#6B7280]'
              }`}
            >
              <span className="relative inline-flex">
                {activeTab === 'rooms' ? (
                  <svg
                    viewBox="0 0 24 24"
                    className="w-5 h-5"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M14.5 17.5 3 6V3h3l11.5 11.5-3 3Z" />
                    <path d="M13 19l6-6 1.5 1.5-6 6L13 19Z" />
                    <path d="M16 16l4.5 4.5-1.5 1.5L14.5 17.5 16 16Z" />
                    <path d="M9.5 17.5 21 6V3h-3L6.5 14.5l3 3Z" />
                    <path d="M11 19l-6-6-1.5 1.5 6 6L11 19Z" />
                    <path d="M8 16l-4.5 4.5 1.5 1.5L9.5 17.5 8 16Z" />
                  </svg>
                ) : (
                  <Swords className="w-5 h-5" aria-hidden="true" />
                )}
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
              data-track="click_tab_profile"
              onClick={() => setActiveTab('profile')}
              aria-current={activeTab === 'profile' ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 transition-colors ${
                activeTab === 'profile' ? 'text-[#C60100]' : 'text-[#6B7280]'
              }`}
            >
              <span className="relative inline-flex">
                <User
                  className={`w-5 h-5 ${activeTab === 'profile' ? 'fill-[#C60100]' : ''}`}
                  aria-hidden="true"
                />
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

        {/* iOS UINavigationController True-Stack Player Detail Rating & Comments */}
        {playerNavStack.length > 0 && data && (
          <PlayerDetailStack
            stack={playerNavStack}
            players={data.players}
            commentsByPlayer={data.commentsByPlayer}
            styleTitleByPlayer={styleTitleByPlayer}
            currentUser={data.currentUser}
            currentDate={data.currentDate}
            onPop={handleCloseSelectedPlayer}
            onDismissStart={handlePlayerStackDismissStart}
            onDismissCancel={handlePlayerStackDismissCancel}
            homeParallaxRefs={homeParallaxRefs}
            enableHomeParallax={!highlightPostOpen && !notificationsOpen && !summaryDigestOpen}
            onClearTopFocusTarget={handleClearTopFocusTarget}
            onShareComment={handleShareComment}
            onRequireAuth={handleRequireLogin}
            onDataUpdate={handleDataUpdate}
            onPlayerPatch={handlePlayerPatch}
            onToast={showToast}
            onViewActivity={handleViewActivity}
            aiAvailable={aiSceneEntryVisible}
            showAiScout={aiSceneEntryVisible && featureFlags.aiPlayerDetailScout}
            showAiCommentAssist={aiSceneEntryVisible && featureFlags.aiCommentAssist}
            onAskAiAboutPlayer={handleAskAiAboutPlayer}
            onSelectMentionedUser={handleOpenMentionedUser}
            zIndexTier={highlightPostOpen || summaryDigestOpen ? 'elevated' : 'default'}
            backLabelContext={playerBackLabelContext}
          />
        )}

        {/* Hupu-Style Bright Comment Share Poster Modal */}
        {shareCommentTarget && shareCommentPlayer && data && (
          <CommentPosterModal
            open={Boolean(shareCommentTarget)}
            player={shareCommentPlayer}
            comment={shareCommentTarget.comment}
            allPlayerComments={data.commentsByPlayer[shareCommentPlayer.id] ?? []}
            authorPlayer={shareCommentAuthorPlayer}
            styleTitle={styleTitleByPlayer[shareCommentPlayer.id] ?? null}
            currentDate={data.currentDate}
            onClose={() => setShareCommentTarget(null)}
            onToast={showToast}
          />
        )}

        {/* Image 2 Floating Rate + Comment Composer Sheet */}
        {rateComposerPlayer && data && (
          <RateCommentSheet
            player={rateComposerPlayer}
            players={data.players}
            currentUser={data.currentUser}
            currentDate={data.currentDate}
            autoFocusComment={rateComposerTarget?.autoFocusComment}
            onClose={() => setRateComposerTarget(null)}
            onRequireAuth={handleRequireLogin}
            onPatchUpdate={handlePlayerPatch}
            onToast={showToast}
          />
        )}

        {/* Public Player Personal Activity Record Modal (Redacted Privacy View) */}
        <UserActivityModal
          userId={activityPlayerId}
          mode="public"
          fallbackUser={activityFallbackUser}
          zIndexClass={
            (highlightPostOpen || Boolean(activeSummaryDigest)) && selectedPlayer
              ? 'z-[95]'
              : highlightPostOpen || Boolean(activeSummaryDigest)
                ? 'z-[85]'
                : 'z-[60]'
          }
          onClose={() => setActivityPlayerId(null)}
          onSelectPlayer={(id) => {
            const originActivityId = activityPlayerId;
            setActivityPlayerId(null);
            pushPlayerDetail(id, { returnToActivityUserId: originActivityId });
          }}
          onSelectRoom={handleJumpToRoom}
        />

        {/* Message Notifications & Quick Reply Sheet */}
        {data && (
          <NotificationsSheet
            open={notificationsOpen}
            notifications={notifications}
            unreadCount={unreadNotificationCount}
            currentUser={data.currentUser}
            dismissDisabled={Boolean(
              selectedPlayer ||
                activityPlayerId ||
                rateComposerPlayer ||
                shareCommentTarget ||
                activeSummaryDigest ||
                authModalOpen,
            )}
            onClose={() => setNotificationsOpen(false)}
            onSelectNotificationDetail={handleSelectNotificationDetail}
            onNotificationsMarkedRead={handleNotificationsMarkedRead}
            onDataUpdate={handleDataUpdate}
            onPlayerPatch={handlePlayerPatch}
            onToast={showToast}
          />
        )}

        {/* 06:00 AM Daily / Weekly Summary Digest Sheet */}
        <SummaryDigestSheet
          digest={activeSummaryDigest}
          onClose={() => setActiveSummaryDigest(null)}
          onSelectPlayer={(playerId) => {
            pushPlayerDetail(playerId);
          }}
          onOpenArchive={(weekKey) => {
            setActiveSummaryDigest(null);
            setNotificationsOpen(false);
            setPlayerNavStack([]);
            setActiveTab('leaderboard');
            setLeaderboardTab('heat');
            setFocusArchiveRequest((prev) => ({
              weekKey,
              seq: (prev?.seq ?? 0) + 1,
            }));
          }}
        />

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
            sourcePage={aiChatSourcePage}
            launchIntent={aiChatLaunchIntent}
            onLaunchIntentConsumed={() => setAiChatLaunchIntent(null)}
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
            onJumpToRoom={handleJumpToRoom}
          />
        )}

        {/* Anti-Tamper Single-Recipient Dining Invite Verification Dialog */}
        {pendingDiningInviteToken && data && (
          <DiningInviteDialog
            token={pendingDiningInviteToken}
            rooms={data.rooms}
            currentUser={data.currentUser}
            onClose={dismissInviteLink}
            onDataUpdate={handleDataUpdate}
            onRequireRegister={() => openAuth('register')}
            onToast={showToast}
            onJumpToRoom={handleJumpToRoom}
          />
        )}

        {/* Lightweight Cross-Device Home Screen Install Guide Modal */}
        <InstallGuideModal
          open={installGuideOpen}
          env={pwaInstall.env}
          isInstallable={pwaInstall.isInstallable}
          onNativeInstall={async () => {
            if (import.meta.env.DEV && pwaInstall.devMockMode === 'android-native') {
              showToast('[模拟效果] 安卓 Chrome/Edge 将直接弹出系统「安装应用」确认框');
              return 'accepted';
            }
            return pwaInstall.promptNativeInstall();
          }}
          onClose={() => setInstallGuideOpen(false)}
          onToast={showToast}
        />

        {/* Floating Toast Feedback (portaled to body so it always renders above portaled modals) */}
        {toast &&
          (() => {
            const toastNode = (
              <div
                role="status"
                aria-live="polite"
                className="fixed bottom-20 inset-x-4 z-[90] flex justify-center pointer-events-none"
              >
                <div
                  className={`pointer-events-auto inline-flex items-center max-w-[400px] rounded-full bg-[#18191D]/95 backdrop-blur-md text-white text-[12.5px] font-medium shadow-[0_8px_24px_rgba(0,0,0,0.26)] ring-1 ring-white/10 ${
                    toast.actionLabel && toast.onAction
                      ? 'pl-4 pr-2 py-1.5 gap-2.5'
                      : 'px-4 py-2.5 text-center'
                  }`}
                >
                  <span className="leading-snug min-w-0">{toast.message}</span>
                  {toast.actionLabel && toast.onAction && (
                    <>
                      <span aria-hidden="true" className="h-3.5 w-px bg-white/15 shrink-0" />
                      <button
                        type="button"
                        onClick={() => {
                          const action = toast.onAction;
                          dismissToast();
                          action?.();
                        }}
                        className="shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full bg-white/12 hover:bg-white/20 active:scale-95 text-[#FF8080] text-[12px] font-semibold leading-none transition-all cursor-pointer"
                      >
                        {toast.actionLabel}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
            return typeof document !== 'undefined' && document.body
              ? createPortal(toastNode, document.body)
              : toastNode;
          })()}
      </div>
    </div>
  );
}
