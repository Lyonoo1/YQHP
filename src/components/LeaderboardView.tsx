import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Calendar,
  ChevronDown,
  ChevronRight,
  Clock,
  Flame,
  Lightbulb,
  MessageSquare,
  Share2,
  Sparkles,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api';
import { track } from '../lib/track';
import { computeWeeklyAwards, type WeeklyAwardCard, type WeeklyAwardKind } from '../shared/leaderboardAwards';
import { getShanghaiWeekKeyFromDateKey, isRosterUser, sortLeaderboard } from '../shared/scoring';
import type {
  AiLeaderboardDigestHighlight,
  AiLeaderboardDigestResponse,
  BootstrapResponse,
  CommentRecord,
  CommentSnapshot,
  LeaderboardSort,
  MatchRoom,
  PlayerSummary,
  PublicPlayer,
  WeeklyArchive,
  WeeklyArchiveIndexItem,
  WeeklyVoteSummary,
} from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
import { DefaultCommentAvatar, PlayerAvatar } from './PlayerAvatar';
import { PlayerPosterModal } from './PlayerPosterModal';
import { PlumpStarSvg, StarDisplay } from './StarRating';
import { WeeklyVotePanel } from './WeeklyVotePanel';

export interface ArchiveFocusRequest {
  weekKey: string;
  highlightPlayerId?: string;
  seq: number;
}

export interface DigestAiLaunchPayload {
  prompt: string;
  presetTag?: string;
  focusPlayerId?: string;
}

interface LeaderboardViewProps {
  players: PlayerSummary[];
  commentsByPlayer?: Record<string, CommentRecord[]>;
  rooms?: MatchRoom[];
  roomHistory?: MatchRoom[];
  currentUser?: PublicPlayer | null;
  currentDate: string;
  resetAt?: string;
  msUntilReset?: number;
  weeklyArchives?: WeeklyArchiveIndexItem[];
  weeklyVotes?: WeeklyVoteSummary | null;
  sortMode: LeaderboardSort;
  onSwitchSortMode?: (mode: LeaderboardSort) => void;
  focusArchiveRequest?: ArchiveFocusRequest | null;
  onFocusArchiveHandled?: () => void;
  onToast?: (msg: string) => void;
  onSelectPlayer: (playerId: string, options?: { commentId?: string }) => void;
  onViewActivity: (playerId: string) => void;
  onRequireAuth?: () => void;
  onDataUpdate?: (next: BootstrapResponse) => void;
  onOpenAiFromDigest?: (payload: DigestAiLaunchPayload) => void;
  showAiDigest?: boolean;
  showWeeklyAwards?: boolean;
}

const SORT_DESC: Record<LeaderboardSort, string> = {
  heat: '综合评分、热评与点赞实时排行',
  highest: '按本周实时均分从高到低排行',
  vote: '投票选出本周「周最佳 MVP」与「周最黑」',
  lowest: '按本周实时均分从低到高排行',
};

const AWARD_META: Record<
  WeeklyAwardKind,
  {
    shortTitle: string;
    iconColor: string;
  }
> = {
  most_discussed: { shortTitle: '本周热议', iconColor: 'text-[#C60100]' },
  brightest_comment: { shortTitle: '最亮神评', iconColor: 'text-[#D97706]' },
  most_controversial: { shortTitle: '最大争议', iconColor: 'text-[#5856D6]' },
  park_ironman: { shortTitle: '园区劳模', iconColor: 'text-[#10B981]' },
};

function renderAwardIcon(kind: WeeklyAwardKind): React.ReactNode {
  const cls = `w-3.5 h-3.5 shrink-0 ${AWARD_META[kind].iconColor}`;
  switch (kind) {
    case 'most_discussed':
      return <MessageSquare className={cls} strokeWidth={2.1} aria-hidden="true" />;
    case 'brightest_comment':
      return <Lightbulb className={cls} strokeWidth={2.1} aria-hidden="true" />;
    case 'most_controversial':
      return <Zap className={cls} strokeWidth={2.1} aria-hidden="true" />;
    case 'park_ironman':
      return <Award className={cls} strokeWidth={2.1} aria-hidden="true" />;
  }
}

const SETTLEMENT_COUNTDOWN_WINDOW_MS = 28 * 60 * 60 * 1000;

let cachedLeaderboardArchives: WeeklyArchiveIndexItem[] | null = null;
let cachedLeaderboardDigest: AiLeaderboardDigestResponse | null = null;

function mapArchiveTopCommentToRecords(
  player: PlayerSummary,
  archive: WeeklyArchive,
): CommentRecord[] {
  const tc = player.topComment;
  if (!tc) return [];
  const likesCount = Math.max(0, Math.floor(tc.likeCount ?? 0));
  return [
    {
      id: tc.id,
      playerId: player.id,
      authorId: tc.anonymous ? 'anonymous' : 'archive_author',
      authorNickname: tc.anonymous ? '匿名球友' : tc.authorNickname,
      anonymous: Boolean(tc.anonymous),
      authorStars: null,
      content: tc.content,
      likedBy: Array.from({ length: likesCount }, (_, idx) => `archive_like_${idx}`),
      replies: [],
      createdAt: archive.range.end,
    },
  ];
}

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  players,
  commentsByPlayer,
  rooms,
  roomHistory,
  currentUser = null,
  currentDate,
  resetAt,
  msUntilReset,
  weeklyArchives,
  weeklyVotes = null,
  sortMode,
  onSwitchSortMode,
  focusArchiveRequest,
  onFocusArchiveHandled,
  onToast,
  onSelectPlayer,
  onViewActivity,
  onRequireAuth,
  onDataUpdate,
  onOpenAiFromDigest,
  showAiDigest = true,
  showWeeklyAwards = true,
}) => {
  const [fetchedArchives, setFetchedArchives] = useState<WeeklyArchiveIndexItem[]>(
    () => cachedLeaderboardArchives ?? [],
  );
  const archives = weeklyArchives ?? fetchedArchives;
  const [selectedWeekKey, setSelectedWeekKey] = useState<string>('current');
  const [archiveCache, setArchiveCache] = useState<Record<string, WeeklyArchive>>({});
  const [loadingArchive, setLoadingArchive] = useState(false);
  const currentWeekKey = useMemo(
    () => (currentDate ? getShanghaiWeekKeyFromDateKey(currentDate) : ''),
    [currentDate],
  );
  const [digest, setDigest] = useState<AiLeaderboardDigestResponse | null>(() => {
    if (!cachedLeaderboardDigest) return null;
    if (currentDate && cachedLeaderboardDigest.weekKey !== getShanghaiWeekKeyFromDateKey(currentDate)) {
      return null;
    }
    return cachedLeaderboardDigest;
  });
  const [digestExpanded, setDigestExpanded] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [highlightedArchivePlayerId, setHighlightedArchivePlayerId] = useState<string | null>(null);
  const [snapshotTarget, setSnapshotTarget] = useState<{
    player: PlayerSummary;
    rank: number;
  } | null>(null);
  const [posterTarget, setPosterTarget] = useState<{
    player: PlayerSummary;
    archive: WeeklyArchive;
  } | null>(null);

  const lastHandledFocusSeqRef = useRef<number>(0);
  const pendingHighlightRef = useRef<{ weekKey: string; playerId: string } | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (Array.isArray(weeklyArchives)) {
      cachedLeaderboardArchives = weeklyArchives;
      return;
    }
    let active = true;
    api
      .listArchives()
      .then((res) => {
        if (active && Array.isArray(res.archives)) {
          cachedLeaderboardArchives = res.archives;
          setFetchedArchives(res.archives);
        }
      })
      .catch(() => {
        // Non-blocking archive index fetch
      });
    return () => {
      active = false;
    };
  }, [weeklyArchives]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Handle deep-link from weekly_settlement notification
  useEffect(() => {
    if (!focusArchiveRequest || focusArchiveRequest.seq <= 0) return;
    if (lastHandledFocusSeqRef.current === focusArchiveRequest.seq) return;
    lastHandledFocusSeqRef.current = focusArchiveRequest.seq;

    const targetWeekKey = focusArchiveRequest.weekKey.trim();
    const targetPlayerId = focusArchiveRequest.highlightPlayerId?.trim();
    if (!targetWeekKey) {
      onToast?.('暂无该周期的归档榜单');
      onFocusArchiveHandled?.();
      return;
    }

    if (targetPlayerId) {
      pendingHighlightRef.current = { weekKey: targetWeekKey, playerId: targetPlayerId };
    } else {
      pendingHighlightRef.current = null;
    }

    if (archiveCache[targetWeekKey]) {
      setSelectedWeekKey(targetWeekKey);
      onFocusArchiveHandled?.();
      return;
    }

    let active = true;
    setLoadingArchive(true);
    api
      .getArchive(targetWeekKey)
      .then((archive) => {
        if (!active) return;
        setArchiveCache((prev) => ({ ...prev, [targetWeekKey]: archive }));
        setSelectedWeekKey(targetWeekKey);
        track('archive_view', { week_key: targetWeekKey });
      })
      .catch(() => {
        if (!active) return;
        pendingHighlightRef.current = null;
        onToast?.('暂无该周期的归档榜单');
      })
      .finally(() => {
        if (!active) return;
        setLoadingArchive(false);
        onFocusArchiveHandled?.();
      });

    return () => {
      active = false;
    };
  }, [focusArchiveRequest, archiveCache, onFocusArchiveHandled, onToast]);

  useEffect(() => {
    if (selectedWeekKey === 'current' || archiveCache[selectedWeekKey]) return;
    let active = true;
    setLoadingArchive(true);
    api
      .getArchive(selectedWeekKey)
      .then((archive) => {
        if (active) {
          setArchiveCache((prev) => ({ ...prev, [selectedWeekKey]: archive }));
        }
      })
      .catch(() => {
        if (active) {
          setSelectedWeekKey('current');
          onToast?.('暂无该周期的归档榜单');
        }
      })
      .finally(() => {
        if (active) {
          setLoadingArchive(false);
        }
      });
    return () => {
      active = false;
    };
  }, [selectedWeekKey, archiveCache, onToast]);

  const isArchiveMode = selectedWeekKey !== 'current';
  const activeArchive = isArchiveMode ? archiveCache[selectedWeekKey] ?? null : null;

  // Non-blocking fetch of server-cached AI weekly leaderboard digest (0-noise silent fallback)
  useEffect(() => {
    if (isArchiveMode || !showAiDigest) return;
    if (currentWeekKey) {
      if (cachedLeaderboardDigest && cachedLeaderboardDigest.weekKey !== currentWeekKey) {
        cachedLeaderboardDigest = null;
      }
      setDigest((prev) => (prev && prev.weekKey !== currentWeekKey ? null : prev));
    }
    let active = true;
    api
      .getLeaderboardDigest()
      .then((res) => {
        if (!active) return;
        if (!res || res.hidden) {
          cachedLeaderboardDigest = null;
          setDigest(null);
          return;
        }
        if (
          (!currentWeekKey || res.weekKey === currentWeekKey) &&
          (res.headline?.trim() || (Array.isArray(res.highlights) && res.highlights.length > 0))
        ) {
          cachedLeaderboardDigest = res;
          setDigest(res);
        }
      })
      .catch(() => {
        // Silent 0-noise fallback: keep cached digest if any, never show error noise
      });
    return () => {
      active = false;
    };
  }, [isArchiveMode, showAiDigest, currentDate, currentWeekKey]);

  const weeklyAwards = useMemo<WeeklyAwardCard[]>(() => {
    if (isArchiveMode || !showWeeklyAwards) return [];
    return computeWeeklyAwards({
      players,
      commentsByPlayer,
      rooms,
      roomHistory,
      currentDate,
    });
  }, [isArchiveMode, showWeeklyAwards, players, commentsByPlayer, rooms, roomHistory, currentDate]);

  const handleDigestChatClick = () => {
    if (!digest) return;
    track('ai_leaderboard_digest_click', {
      action: 'chat_cta',
      source: digest.source,
      source_page: 'leaderboard_digest',
    });
    const prompt = digest.headline
      ? `结合本周园区锐评「${digest.headline}」，帮我展开聊聊这周热度榜亮点球手和下场约球看点`
      : '帮我锐评一下本周园区热度榜格局和最值得关注的几位球手';
    onOpenAiFromDigest?.({
      prompt,
      presetTag: '榜单锐评',
    });
  };

  const handleDigestHighlightClick = (item: AiLeaderboardDigestHighlight) => {
    if (!onOpenAiFromDigest) return;
    track('ai_leaderboard_digest_click', {
      action: 'highlight',
      badge: item.label ? `${item.badge} ${item.label}` : item.badge,
      ...(item.playerId ? { player_id: item.playerId } : {}),
      source_page: 'leaderboard_digest',
    });
    const targetName = item.playerNickname?.trim();
    const badgeTag = item.label ? `${item.badge} ${item.label}` : item.badge;
    const prompt = targetName
      ? `结合本周榜单锐评里的「${badgeTag}」：${item.text}，帮我点评一下 ${targetName} 本周的打球表现和评论区热评`
      : `结合本周榜单锐评里的「${badgeTag}」：${item.text}，帮我接着聊聊这波园区看点`;
    onOpenAiFromDigest({
      prompt,
      presetTag: '榜单锐评',
      focusPlayerId: item.playerId,
    });
  };

  const handleAwardCardClick = (award: WeeklyAwardCard) => {
    track('leaderboard_award_click', {
      award: award.kind,
      player_id: award.playerId,
      has_comment: Boolean(award.commentId),
    });
    onSelectPlayer(award.playerId, award.commentId ? { commentId: award.commentId } : undefined);
  };

  // Scroll to highlighted player and flash red border for 2.4s once archive renders
  useEffect(() => {
    if (!isArchiveMode || !activeArchive) return;
    const pending = pendingHighlightRef.current;
    if (!pending || pending.weekKey !== activeArchive.weekKey) return;
    pendingHighlightRef.current = null;

    const targetId = pending.playerId;
    const scrollTimer = window.setTimeout(() => {
      const selector = `[data-archive-player-id="${CSS.escape(targetId)}"]`;
      const el = document.querySelector<HTMLElement>(selector);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedArchivePlayerId(targetId);
        if (highlightTimerRef.current !== null) {
          window.clearTimeout(highlightTimerRef.current);
        }
        highlightTimerRef.current = window.setTimeout(() => {
          setHighlightedArchivePlayerId((curr) => (curr === targetId ? null : curr));
          highlightTimerRef.current = null;
        }, 2400);
      }
    }, 120);

    return () => {
      window.clearTimeout(scrollTimer);
    };
  }, [isArchiveMode, activeArchive]);

  const sourcePlayers = useMemo(() => {
    if (isArchiveMode) {
      return activeArchive ? activeArchive.players : [];
    }
    return players.filter(isRosterUser);
  }, [isArchiveMode, activeArchive, players]);

  const ranked = useMemo(
    () => sortLeaderboard(sourcePlayers, sortMode),
    [sourcePlayers, sortMode],
  );

  const archiveRankByPlayerId = useMemo(() => {
    const map = new Map<string, { player: PlayerSummary; rank: number }>();
    if (!isArchiveMode) return map;
    ranked.forEach((p, idx) => {
      map.set(p.id, { player: p, rank: idx + 1 });
    });
    return map;
  }, [isArchiveMode, ranked]);

  const playerLookupByNickname = useMemo(() => {
    const map = new Map<string, PlayerSummary>();
    for (const p of players) {
      map.set(p.nickname, p);
    }
    if (activeArchive) {
      for (const p of activeArchive.players) {
        if (!map.has(p.nickname)) map.set(p.nickname, p);
      }
    }
    return map;
  }, [players, activeArchive]);

  const podiumCandidates = useMemo(
    () => ranked.filter((p) => !p.belowThreshold).slice(0, 3),
    [ranked],
  );
  const podiumIds = useMemo(
    () => new Set(podiumCandidates.map((p) => p.id)),
    [podiumCandidates],
  );
  const rest = useMemo(
    () => ranked.filter((p) => !podiumIds.has(p.id)),
    [ranked, podiumIds],
  );

  // Arrange podium order: #2 left, #1 center, #3 right; empty slots stay open when < 3 qualify
  const podiumSlots = [
    {
      rank: 2,
      player: podiumCandidates[1] ?? null,
      tone: 'text-[#64748B]',
      ring: 'ring-1 ring-black/[0.05] shadow-[0_2px_10px_rgba(0,0,0,0.025)]',
    },
    {
      rank: 1,
      player: podiumCandidates[0] ?? null,
      tone: 'text-[#D97706]',
      ring: 'ring-1 ring-[#F59E0B]/40 shadow-[0_4px_18px_rgba(245,158,11,0.09)]',
    },
    {
      rank: 3,
      player: podiumCandidates[2] ?? null,
      tone: 'text-[#B45309]',
      ring: 'ring-1 ring-black/[0.05] shadow-[0_2px_10px_rgba(0,0,0,0.025)]',
    },
  ];

  // Sunday 20:00+ (resetAt - now <= 28h) subtle settlement countdown
  const settlementCountdownText = useMemo(() => {
    if (isArchiveMode) return null;
    const parsedReset = resetAt ? Date.parse(resetAt) : Number.NaN;
    const remainingMs = Number.isFinite(parsedReset)
      ? parsedReset - nowMs
      : (msUntilReset ?? 0);
    if (remainingMs <= 0 || remainingMs > SETTLEMENT_COUNTDOWN_WINDOW_MS) {
      return null;
    }
    const totalMinutes = Math.max(1, Math.floor(remainingMs / 60_000));
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return `距离本周结算还剩 ${hours} 小时 ${mins} 分`;
  }, [isArchiveMode, resetAt, msUntilReset, nowMs]);

  const selectedWeekLabel = useMemo(() => {
    if (selectedWeekKey === 'current') return '本周实时';
    const matched = archives.find((item) => item.weekKey === selectedWeekKey);
    if (matched) return `${matched.range.start.slice(5)} ~ ${matched.range.end.slice(5)}`;
    if (activeArchive) {
      return `${activeArchive.range.start.slice(5)} ~ ${activeArchive.range.end.slice(5)}`;
    }
    return '往期榜单';
  }, [selectedWeekKey, archives, activeArchive]);

  const archivePeriodCompact = activeArchive
    ? `${activeArchive.range.start.slice(5)} ~ ${activeArchive.range.end.slice(5)}`
    : '';
  const archivePosterDate = activeArchive
    ? `${activeArchive.range.start.slice(5)}~${activeArchive.range.end.slice(5)}`
    : '';

  const openArchiveSnapshotByPlayerId = (playerId: string) => {
    const matched = archiveRankByPlayerId.get(playerId);
    if (matched) {
      setSnapshotTarget(matched);
      return;
    }
    if (activeArchive) {
      const idx = activeArchive.players.findIndex((p) => p.id === playerId);
      if (idx >= 0) {
        setSnapshotTarget({ player: activeArchive.players[idx], rank: idx + 1 });
      }
    }
  };

  const renderArchiveTopCommentAvatar = (comment: CommentSnapshot) => {
    if (comment.anonymous) {
      return <DefaultCommentAvatar className="w-7 h-7" />;
    }
    const matchedAuthor = playerLookupByNickname.get(comment.authorNickname);
    if (matchedAuthor) {
      return (
        <PlayerAvatar
          nickname={matchedAuthor.nickname}
          jerseyNumber={matchedAuthor.jerseyNumber}
          avatarBg={matchedAuthor.avatarBg}
          avatarPreset={matchedAuthor.avatarPreset}
          role={matchedAuthor.role}
          size="xs"
          shape="circle"
        />
      );
    }
    return <DefaultCommentAvatar className="w-7 h-7" />;
  };

  // Only show AI Digest & Weekly Awards on 热度榜 so 高分榜 stays pure & uncluttered
  const isHeatTab = sortMode === 'heat';
  const isVoteTab = sortMode === 'vote';
  const hasVisibleDigest = isHeatTab && !isArchiveMode && showAiDigest && Boolean(digest);
  const hasVisibleAwards = isHeatTab && !isArchiveMode && showWeeklyAwards && weeklyAwards.length > 0;
  const totalWeeklyVoteParticipants = Math.max(
    weeklyVotes?.mvp.voterCount ?? 0,
    weeklyVotes?.darkest.voterCount ?? 0,
  );
  const liveMvpLeader =
    weeklyVotes?.mvp.candidates[0] && weeklyVotes.mvp.candidates[0].voteCount > 0
      ? weeklyVotes.mvp.candidates[0]
      : null;
  const liveDarkestLeader =
    weeklyVotes?.darkest.candidates[0] && weeklyVotes.darkest.candidates[0].voteCount > 0
      ? weeklyVotes.darkest.candidates[0]
      : null;
  const digestHighlights = useMemo(
    () => (Array.isArray(digest?.highlights) ? digest.highlights.slice(0, 3) : []),
    [digest],
  );
  const digestCanExpand = Boolean(
    digest && (digestHighlights.length > 0 || (digest.summary?.trim().length ?? 0) > 46),
  );

  return (
    <div className="px-3 pt-2.5 pb-6 space-y-3">
      {/* Compact Unboxed Meta Caption + Past Week Selector */}
      <div className="px-1 flex items-center justify-between gap-2 text-[11px] text-[#6B7280]">
        <h1 className="sr-only">园区实时热度榜</h1>
        <span className="inline-flex items-center gap-1 font-medium text-[#4B5563] min-w-0">
          <Flame className="w-3.5 h-3.5 text-[#C60100] shrink-0" aria-hidden="true" />
          <span className="truncate tabular-nums">
            {isArchiveMode && activeArchive
              ? `往期榜单 · 共 ${activeArchive.ratingCount} 评 · ${activeArchive.raterCount} 人参与`
              : isArchiveMode
                ? '往期榜单'
                : SORT_DESC[sortMode]}
          </span>
        </span>

        <div className="flex items-center gap-2 shrink-0">
          {isArchiveMode && activeArchive && (
            <button
              type="button"
              onClick={() => {
                setSelectedWeekKey('current');
                setSnapshotTarget(null);
              }}
              className="text-[#C60100] font-semibold shrink-0 hover:underline"
            >
              回本周
            </button>
          )}
          {archives.length > 0 ? (
            <label className="relative inline-flex items-center gap-1 shrink-0 text-[11px] font-semibold text-[#141518] tabular-nums cursor-pointer select-none">
              <Calendar className="w-3 h-3 text-[#6B7280] shrink-0" aria-hidden="true" />
              <span className="sr-only">选择榜单周期</span>
              <span>{selectedWeekLabel}</span>
              <ChevronDown className="w-3 h-3 text-[#6B7280] shrink-0" aria-hidden="true" />
              <select
                aria-label="选择榜单周期"
                data-testid="leaderboard-week-select"
                value={selectedWeekKey}
                onChange={(e) => {
                  const nextKey = e.target.value;
                  setSelectedWeekKey(nextKey);
                  setSnapshotTarget(null);
                  if (nextKey !== 'current') {
                    track('archive_view', { week_key: nextKey });
                  }
                  e.currentTarget.blur();
                }}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer appearance-none text-[16px] border-0 outline-none focus:outline-none focus-visible:outline-none"
              >
                <option value="current">本周实时</option>
                {archives.map((item) => (
                  <option key={item.weekKey} value={item.weekKey}>
                    {item.range.start.slice(5)} ~ {item.range.end.slice(5)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="inline-flex items-center gap-1 shrink-0 text-[11px] font-semibold text-[#141518] tabular-nums">
              <Calendar className="w-3 h-3 text-[#6B7280] shrink-0" aria-hidden="true" />
              <span>{selectedWeekLabel}</span>
            </span>
          )}
        </div>
      </div>

      {/* Sunday 20:00+ Settlement Countdown */}
      {settlementCountdownText && (
        <div
          data-testid="leaderboard-settlement-countdown"
          className="px-1 flex items-center gap-1 text-[11px] text-[#B45309] font-medium tabular-nums"
        >
          <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>{settlementCountdownText}</span>
        </div>
      )}

      {loadingArchive ? (
        <div className="space-y-3">
          <div className="h-40 rounded-[20px] bg-[#E5E7EB] animate-pulse" />
          <div className="h-32 rounded-[20px] bg-[#E5E7EB] animate-pulse" />
          <div className="h-24 rounded-[20px] bg-[#E5E7EB] animate-pulse" />
        </div>
      ) : isVoteTab ? (
        <WeeklyVotePanel
          weeklyVotes={weeklyVotes}
          archiveVotes={activeArchive?.weeklyVotes ?? null}
          isArchiveMode={isArchiveMode}
          archivePeriodLabel={archivePeriodCompact}
          currentUser={currentUser}
          onRequireAuth={() => onRequireAuth?.()}
          onDataUpdate={onDataUpdate}
          onSelectPlayer={(playerId) => onSelectPlayer(playerId)}
          onViewActivity={onViewActivity}
          onToast={onToast}
        />
      ) : (
        <>
          {/* Lightweight Weekly Vote Banner on 热度榜 (Live or Archived Winner Teaser) */}
          {isHeatTab && !isArchiveMode && weeklyVotes && onSwitchSortMode && (
            <button
              type="button"
              data-testid="leaderboard-vote-banner"
              onClick={() => onSwitchSortMode('vote')}
              className="w-full rounded-[16px] bg-white ring-1 ring-black/[0.05] shadow-[0_2px_8px_rgba(0,0,0,0.025)] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#FAFBFD] active:scale-[0.99] transition-all cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-7 h-7 rounded-lg bg-[#FEF0F0] text-[#C60100] flex items-center justify-center shrink-0">
                  <Award className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-[#1D1D1F] truncate leading-snug">
                    本周「周最佳 MVP / 周最黑」票选
                  </p>
                  <p className="text-[11px] text-[#86868B] tabular-nums truncate">
                    {!weeklyVotes.isOpen
                      ? '仅周末开放 · 本周六 00:00 开启投票'
                      : liveMvpLeader
                        ? `最佳领跑 ${liveMvpLeader.nickname}(${liveMvpLeader.voteCount}票)${
                            liveDarkestLeader ? ` · 最黑 ${liveDarkestLeader.nickname}` : ''
                          }`
                        : totalWeeklyVoteParticipants > 0
                          ? `已有 ${totalWeeklyVoteParticipants} 人参与投票 · 去投一票`
                          : '票选开放中 · 快来投出你的第一票'}
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-0.5 text-[12px] font-semibold text-[#C60100] shrink-0">
                <span>{weeklyVotes.isOpen ? '去投票' : '看榜单'}</span>
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            </button>
          )}

          {isHeatTab &&
            isArchiveMode &&
            activeArchive?.weeklyVotes &&
            (activeArchive.weeklyVotes.mvpWinner || activeArchive.weeklyVotes.darkestWinner) &&
            onSwitchSortMode && (
              <button
                type="button"
                data-testid="leaderboard-archive-vote-banner"
                onClick={() => onSwitchSortMode('vote')}
                className="w-full rounded-[16px] bg-white ring-1 ring-black/[0.05] shadow-[0_2px_8px_rgba(0,0,0,0.025)] px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#FAFBFD] active:scale-[0.99] transition-all cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-lg bg-[#FEF0F0] text-[#C60100] flex items-center justify-center shrink-0">
                    <Award className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-[#1D1D1F] truncate leading-snug">
                      当周票选定榜结果
                    </p>
                    <p className="text-[11px] text-[#86868B] tabular-nums truncate">
                      {[
                        activeArchive.weeklyVotes.mvpWinner
                          ? `MVP ${activeArchive.weeklyVotes.mvpWinner.nickname}(${activeArchive.weeklyVotes.mvpWinner.voteCount}票)`
                          : null,
                        activeArchive.weeklyVotes.darkestWinner
                          ? `最黑 ${activeArchive.weeklyVotes.darkestWinner.nickname}(${activeArchive.weeklyVotes.darkestWinner.voteCount}票)`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-0.5 text-[12px] font-semibold text-[#C60100] shrink-0">
                  <span>看详情</span>
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
              </button>
            )}

          {/* 1. Hero Top 3 Podium (Content First — visible immediately above the fold) */}
          {ranked.length > 0 && (
            <section
              aria-label="前三名球手"
              className="grid grid-cols-3 gap-2 items-end"
            >
              {podiumSlots.map(({ rank, player, tone, ring }) =>
                player ? (
                  <article
                    key={player.id}
                    data-archive-player-id={isArchiveMode ? player.id : undefined}
                    className={`bg-white rounded-[20px] px-2.5 flex flex-col items-center text-center transition-all duration-300 ${
                      isArchiveMode && highlightedArchivePlayerId === player.id
                        ? 'ring-2 ring-[#C60100]/80 bg-[#FFF5F5]'
                        : ring
                    } ${rank === 1 ? 'py-4' : 'py-3'}`}
                  >
                    {isArchiveMode ? (
                      <button
                        type="button"
                        data-testid={`archive-player-card-${player.id}`}
                        onClick={() => setSnapshotTarget({ player, rank })}
                        aria-label={`查看第${rank}名 ${player.nickname} 当周归档快照`}
                        className="w-full flex flex-col items-center text-center active:opacity-80"
                      >
                        <span className={`font-score text-lg font-extrabold leading-none mb-2 ${tone}`}>
                          NO.{rank}
                        </span>
                        <PlayerAvatar
                          nickname={player.nickname}
                          jerseyNumber={player.jerseyNumber}
                          avatarBg={player.avatarBg}
                          avatarPreset={player.avatarPreset}
                          role={player.role}
                          size={rank === 1 ? 'lg' : 'md'}
                        />
                        <div className="w-full flex flex-col items-center mt-2">
                          <span className="text-xs font-semibold text-[#1D1D1F] truncate w-full">
                            {player.nickname}
                          </span>
                          <span className="text-[22px] font-medium tracking-[-0.02em] tabular-nums text-[#C60100] leading-[1.08] mt-1">
                            {player.averageScore !== null ? player.averageScore.toFixed(1) : '--'}
                          </span>
                          <span className="text-[11px] text-[#86868B] mt-1 tabular-nums">
                            热度 {player.heatScore}
                          </span>
                        </div>
                      </button>
                    ) : (
                      <>
                        <span className={`font-score text-lg font-extrabold leading-none mb-2 ${tone}`}>
                          NO.{rank}
                        </span>
                        <button
                          type="button"
                          onClick={() => onViewActivity(player.id)}
                          aria-label={`查看 ${player.nickname} 的个人活动记录`}
                          className="rounded-xl hover:ring-2 hover:ring-[#C60100]/35 active:scale-95 transition-all"
                        >
                          <PlayerAvatar
                            nickname={player.nickname}
                            jerseyNumber={player.jerseyNumber}
                            avatarBg={player.avatarBg}
                            avatarPreset={player.avatarPreset}
                            role={player.role}
                            size={rank === 1 ? 'lg' : 'md'}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectPlayer(player.id)}
                          aria-label={`第${rank}名 ${player.nickname}，评分 ${
                            player.averageScore !== null ? player.averageScore.toFixed(1) : '暂无'
                          }`}
                          className="w-full flex flex-col items-center mt-2 active:opacity-80"
                        >
                          <span className="text-xs font-semibold text-[#1D1D1F] truncate w-full">
                            {player.nickname}
                          </span>
                          <span className="text-[22px] font-medium tracking-[-0.02em] tabular-nums text-[#C60100] leading-[1.08] mt-1">
                            {player.averageScore !== null ? player.averageScore.toFixed(1) : '--'}
                          </span>
                          <span className="text-[11px] text-[#86868B] mt-1 tabular-nums">
                            热度 {player.heatScore}
                          </span>
                        </button>
                      </>
                    )}
                  </article>
                ) : (
                  <div
                    key={`empty-podium-${rank}`}
                    aria-label={`第${rank}名虚位以待`}
                    className={`bg-white/65 rounded-[20px] border border-dashed border-[#D2D2D7] px-2.5 flex flex-col items-center justify-center text-center ${
                      rank === 1 ? 'py-4 min-h-[158px]' : 'py-3 min-h-[138px]'
                    }`}
                  >
                    <span className={`font-score text-lg font-extrabold leading-none mb-2 opacity-40 ${tone}`}>
                      NO.{rank}
                    </span>
                    <span className="text-[11px] text-[#86868B]">虚位以待</span>
                  </div>
                ),
              )}
            </section>
          )}

          {/* 2. Unified Apple Sports Pure-White Card: AI Digest + Weekly Awards */}
          {(hasVisibleDigest || hasVisibleAwards) && (
            <section
              aria-label="本周看点"
              data-testid="leaderboard-weekly-spotlight"
              className="rounded-[20px] bg-white ring-1 ring-black/[0.05] shadow-[0_2px_12px_rgba(0,0,0,0.03)] overflow-hidden"
            >
              {/* Upper Block: Apple Intelligence Style Compact AI Weekly Digest */}
              {hasVisibleDigest && digest && (
                <div data-testid="leaderboard-ai-digest" className="px-4 pt-3.5 pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Sparkles
                        className="w-3.5 h-3.5 text-[#C60100] shrink-0"
                        strokeWidth={2.1}
                        aria-hidden="true"
                      />
                      <span className="text-[11.5px] font-semibold tracking-[-0.01em] text-[#C60100] shrink-0">
                        AI 园区锐评
                      </span>
                      <span className="text-[11px] text-[#AEAEB2] shrink-0" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-[11px] font-medium text-[#86868B] truncate">
                        {digest.source === 'ai' ? '本周毒舌周报' : '本周实时速览'}
                      </span>
                    </div>

                    {digestCanExpand && (
                      <button
                        type="button"
                        data-testid="leaderboard-digest-toggle"
                        aria-expanded={digestExpanded}
                        onClick={() => setDigestExpanded((v) => !v)}
                        className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[#86868B] hover:text-[#1D1D1F] active:opacity-60 px-1 py-0.5 -mr-1 rounded-md shrink-0 transition-colors cursor-pointer"
                      >
                        <span>{digestExpanded ? '收起' : '展开'}</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                            digestExpanded ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                    )}
                  </div>

                  {/* Clickable Headline & Compact 2-Line Summary */}
                  <div
                    role={digestCanExpand ? 'button' : undefined}
                    tabIndex={digestCanExpand ? 0 : undefined}
                    aria-expanded={digestCanExpand ? digestExpanded : undefined}
                    onClick={digestCanExpand ? () => setDigestExpanded((v) => !v) : undefined}
                    onKeyDown={
                      digestCanExpand
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setDigestExpanded((v) => !v);
                            }
                          }
                        : undefined
                    }
                    className={`mt-2 space-y-1 ${
                      digestCanExpand ? 'cursor-pointer select-none active:opacity-80 transition-opacity' : ''
                    }`}
                  >
                    <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-[#1D1D1F] leading-[1.35]">
                      {digest.headline}
                    </h2>
                    {digest.summary && (
                      <p
                        className={`text-[13px] leading-[1.55] text-[#6E6E73] ${
                          digestExpanded ? '' : 'line-clamp-2'
                        }`}
                      >
                        {digest.summary}
                      </p>
                    )}
                  </div>

                  {/* Spring-Animated Expanded Highlights (Full Unclipped Text, Hairline Divided) */}
                  {digestHighlights.length > 0 && (
                    <div
                      className={`grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                        digestExpanded
                          ? 'grid-rows-[1fr] opacity-100 mt-3'
                          : 'grid-rows-[0fr] opacity-0 mt-0 pointer-events-none'
                      }`}
                    >
                      <div className="overflow-hidden">
                        <div className="border-t border-black/[0.06] divide-y divide-black/[0.05]">
                          {digestHighlights.map((item, idx) => {
                            const labelText = item.label?.trim() || item.badge?.trim() || '看点';
                            const trimmedNick = item.playerNickname?.trim() ?? '';
                            const trimmedText = item.text?.trim() ?? '';
                            const shouldPrependNick = Boolean(
                              trimmedNick && !trimmedText.startsWith(trimmedNick),
                            );
                            const rowKey = `${item.badge}-${item.playerId ?? 'p'}-${idx}`;

                            const inner = (
                              <div className="flex items-start justify-between gap-2.5 w-full">
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] font-semibold text-[#86868B] leading-none">
                                      {labelText}
                                    </span>
                                  </div>
                                  <p className="text-[13px] text-[#1D1D1F] leading-[1.48] break-words">
                                    {shouldPrependNick && (
                                      <strong className="font-semibold mr-1">{trimmedNick}</strong>
                                    )}
                                    {trimmedText}
                                  </p>
                                </div>
                                {onOpenAiFromDigest && (
                                  <ChevronRight
                                    className="w-3.5 h-3.5 text-[#C7C7CC] group-hover:text-[#C60100] shrink-0 mt-1 transition-colors"
                                    aria-hidden="true"
                                  />
                                )}
                              </div>
                            );

                            if (!onOpenAiFromDigest) {
                              return (
                                <div
                                  key={rowKey}
                                  data-testid={`leaderboard-digest-highlight-${idx}`}
                                  className="py-2.5 first:pt-2.5 last:pb-1 text-left"
                                >
                                  {inner}
                                </div>
                              );
                            }

                            return (
                              <button
                                key={rowKey}
                                type="button"
                                data-testid={`leaderboard-digest-highlight-${idx}`}
                                onClick={() => handleDigestHighlightClick(item)}
                                className="w-full py-2.5 first:pt-2.5 last:pb-1 text-left active:opacity-65 transition-opacity group cursor-pointer"
                              >
                                {inner}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Footer Action Row: Subtle Disclosure Hint + Apple Text Link */}
                  {(onOpenAiFromDigest || (!digestExpanded && digestHighlights.length > 0)) && (
                    <div className="mt-2.5 pt-2 border-t border-black/[0.04] flex items-center justify-between gap-2">
                      {!digestExpanded && digestHighlights.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setDigestExpanded(true)}
                          className="text-[11.5px] text-[#86868B] hover:text-[#1D1D1F] active:opacity-60 transition-colors cursor-pointer"
                        >
                          查看 {digestHighlights.length} 条球手锐评
                        </button>
                      ) : (
                        <span className="text-[11px] text-[#AEAEB2]">实时汇总本周园区动态</span>
                      )}

                      {onOpenAiFromDigest && (
                        <button
                          type="button"
                          data-testid="leaderboard-digest-chat-btn"
                          onClick={handleDigestChatClick}
                          className="text-[12.5px] font-medium text-[#C60100] hover:opacity-75 active:opacity-55 inline-flex items-center gap-0.5 shrink-0 transition-opacity cursor-pointer"
                        >
                          <span>继续问 AI</span>
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Lower Block: Apple Fitness 2-Column Inset Weekly Awards Grid */}
              {hasVisibleAwards && (
                <div
                  data-testid="leaderboard-weekly-awards"
                  className={`px-3.5 pb-3.5 ${
                    hasVisibleDigest ? 'pt-3 border-t border-black/[0.06]' : 'pt-3.5'
                  }`}
                >
                  <div className="px-0.5 pb-2 flex items-center justify-between gap-2">
                    <h2 className="text-[12px] font-semibold tracking-[-0.01em] text-[#86868B] leading-none">
                      本周荣誉
                    </h2>
                    <span className="text-[11px] text-[#AEAEB2] leading-none">
                      轻点直达详情
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {weeklyAwards.map((award, idx) => {
                      const spanFull =
                        weeklyAwards.length === 1 || (weeklyAwards.length === 3 && idx === 0);
                      const meta = AWARD_META[award.kind];
                      return (
                        <button
                          key={award.kind}
                          type="button"
                          data-testid={`leaderboard-award-${award.kind}`}
                          onClick={() => handleAwardCardClick(award)}
                          className={`rounded-[14px] bg-[#F5F5F7]/90 hover:bg-[#EFEFF2] active:scale-[0.98] px-3 py-2.5 flex flex-col justify-between gap-2 text-left transition-all cursor-pointer ${
                            spanFull ? 'col-span-2' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#6E6E73] leading-none min-w-0 truncate">
                              {renderAwardIcon(award.kind)}
                              <span className="truncate">{meta.shortTitle}</span>
                            </span>
                            <ChevronRight
                              className="w-3.5 h-3.5 text-[#C7C7CC] shrink-0"
                              aria-hidden="true"
                            />
                          </div>

                          <div className="flex items-center gap-1.5 min-w-0">
                            <PlayerAvatar
                              nickname={award.playerNickname}
                              jerseyNumber={award.playerJerseyNumber}
                              avatarBg={award.playerAvatarBg}
                              avatarPreset={award.playerAvatarPreset}
                              role={award.playerRole}
                              size="xs"
                              shape="circle"
                            />
                            <span className="text-[13px] font-semibold tracking-[-0.01em] text-[#1D1D1F] truncate">
                              {award.playerNickname}
                            </span>
                            <span className="text-[10.5px] text-[#AEAEB2] font-score shrink-0">
                              #{award.playerJerseyNumber}
                            </span>
                          </div>

                          <div className="space-y-0.5 min-w-0">
                            <p
                              className={`text-[12.5px] font-medium text-[#1D1D1F] leading-[1.35] ${
                                award.kind === 'brightest_comment' || spanFull
                                  ? 'line-clamp-2'
                                  : 'truncate'
                              }`}
                            >
                              {award.headline}
                            </p>
                            <p className="text-[11px] text-[#86868B] truncate tabular-nums">
                              {award.subtitle}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* 3. Ranked List (#4+) */}
          <section
            aria-label="完整排行榜"
            className="bg-white rounded-[20px] ring-1 ring-black/[0.05] shadow-[0_2px_10px_rgba(0,0,0,0.025)] divide-y divide-black/[0.05] overflow-hidden"
          >
            {rest.map((player, idx) => {
              const rank = podiumCandidates.length + idx + 1;
              const dimmedClass = player.belowThreshold ? 'opacity-50' : '';
              const isHighlighted =
                isArchiveMode && highlightedArchivePlayerId === player.id;
              return (
                <div
                  key={player.id}
                  data-archive-player-id={isArchiveMode ? player.id : undefined}
                  className={`w-full min-h-[64px] px-3.5 py-2.5 flex items-center justify-between gap-3 transition-all duration-300 ${
                    isHighlighted
                      ? 'bg-[#FFF5F5] ring-2 ring-inset ring-[#C60100]'
                      : 'hover:bg-[#FAFBFD]'
                  } ${dimmedClass}`}
                >
                  {isArchiveMode ? (
                    <button
                      type="button"
                      data-testid={`archive-player-card-${player.id}`}
                      onClick={() => setSnapshotTarget({ player, rank })}
                      aria-label={`查看第${rank}名 ${player.nickname} 当周归档快照`}
                      className="w-full flex items-center justify-between gap-3 min-w-0 text-left active:opacity-80"
                    >
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="w-6 text-center font-score text-lg font-bold text-[#6B7280] shrink-0">
                          {rank}
                        </span>
                        <PlayerAvatar
                          nickname={player.nickname}
                          jerseyNumber={player.jerseyNumber}
                          avatarBg={player.avatarBg}
                          avatarPreset={player.avatarPreset}
                          role={player.role}
                          size="sm"
                        />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[14px] font-semibold tracking-[-0.01em] text-[#1D1D1F] truncate">
                            {player.nickname}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#86868B] tabular-nums mt-0.5 truncate whitespace-nowrap">
                          热度 {player.heatScore} · {player.ratingCount}次评分 · {player.commentCount}互动
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right">
                          <span
                            className={`text-[21px] font-medium tracking-[-0.02em] tabular-nums leading-[1.08] ${
                              player.averageScore !== null ? 'text-[#C60100]' : 'text-[#C7C7CC]'
                            }`}
                          >
                            {player.averageScore !== null ? player.averageScore.toFixed(1) : '--'}
                          </span>
                          <div className="mt-0.5 flex justify-end">
                            <StarDisplay score={player.averageScore} size="xs" />
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#C4C9D2]" aria-hidden="true" />
                      </div>
                    </button>
                  ) : (
                    <>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="w-6 text-center font-score text-lg font-bold text-[#6B7280] shrink-0">
                          {rank}
                        </span>
                        <button
                          type="button"
                          onClick={() => onViewActivity(player.id)}
                          aria-label={`查看 ${player.nickname} 的个人活动记录`}
                          className="rounded-lg hover:ring-2 hover:ring-[#C60100]/35 active:scale-95 transition-all shrink-0"
                        >
                          <PlayerAvatar
                            nickname={player.nickname}
                            jerseyNumber={player.jerseyNumber}
                            avatarBg={player.avatarBg}
                            avatarPreset={player.avatarPreset}
                            role={player.role}
                            size="sm"
                          />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => onSelectPlayer(player.id)}
                        aria-label={`第${rank}名 ${player.nickname}，热度 ${player.heatScore}`}
                        className="flex items-center justify-between gap-3 min-w-0 flex-1 text-left active:opacity-80"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[14px] font-semibold tracking-[-0.01em] text-[#1D1D1F] truncate">
                              {player.nickname}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#86868B] tabular-nums mt-0.5 truncate whitespace-nowrap">
                            热度 {player.heatScore} · {player.ratingCount}次评分 · {player.commentCount}互动
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <span
                              className={`text-[21px] font-medium tracking-[-0.02em] tabular-nums leading-[1.08] ${
                                player.averageScore !== null ? 'text-[#C60100]' : 'text-[#C7C7CC]'
                              }`}
                            >
                              {player.averageScore !== null ? player.averageScore.toFixed(1) : '--'}
                            </span>
                            <div className="mt-0.5 flex justify-end">
                              <StarDisplay score={player.averageScore} size="xs" />
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-[#C4C9D2]" aria-hidden="true" />
                        </div>
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </section>

          {/* Archive Mode: 当周十大神评 */}
          {isArchiveMode && activeArchive && activeArchive.topComments.length > 0 && (
            <section
              aria-label="当周十大神评"
              data-testid="archive-top-comments"
              className="bg-white rounded-2xl border border-[#E6E8EC] overflow-hidden"
            >
              <div className="px-3.5 py-3 border-b border-[#F0F2F5] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-[3px] h-3.5 rounded-full bg-[#C60100] shrink-0" aria-hidden="true" />
                  <h2 className="text-[14.5px] font-bold text-[#141518] leading-none">
                    当周十大神评
                  </h2>
                  <span className="text-[12px] font-semibold text-[#8E95A2] tabular-nums leading-none">
                    /{activeArchive.topComments.length}
                  </span>
                </div>
                <span className="text-[11px] text-[#8E95A2] tabular-nums shrink-0">
                  {archivePeriodCompact}
                </span>
              </div>

              <div className="divide-y divide-[#F4F5F7]">
                {activeArchive.topComments.slice(0, 10).map((comment, idx) => {
                  const rankNum = idx + 1;
                  const topBadgeTone =
                    rankNum === 1
                      ? 'bg-[#C60100] text-white'
                      : rankNum <= 3
                        ? 'bg-[#FEF0F0] text-[#C60100]'
                        : 'bg-[#F3F4F6] text-[#6B7280]';
                  const displayAuthor = comment.anonymous
                    ? '匿名球友'
                    : comment.authorNickname;

                  return (
                    <article key={comment.id} className="px-3.5 py-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`px-1.5 py-0.5 rounded-[5px] text-[10.5px] font-bold tabular-nums leading-none shrink-0 ${topBadgeTone}`}
                          >
                            TOP {rankNum}
                          </span>
                          <button
                            type="button"
                            data-testid={`archive-top-comment-target-${comment.id}`}
                            onClick={() => openArchiveSnapshotByPlayerId(comment.playerId)}
                            className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[#FAF5F5] border border-[#F2E2E2] text-[11.5px] font-medium text-[#C60100] hover:bg-[#FDF0F0] active:scale-[0.98] transition-all truncate max-w-[180px]"
                          >
                            <span className="truncate">评 @{comment.playerNickname}</span>
                          </button>
                        </div>

                        <span
                          aria-label={`亮了 ${comment.likeCount} 次`}
                          className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#8E95A2] tabular-nums shrink-0"
                        >
                          <Lightbulb className="w-3.5 h-3.5 text-[#D97706]" aria-hidden="true" />
                          <span>{comment.likeCount}</span>
                        </span>
                      </div>

                      <p className="text-[14px] leading-[1.48] text-[#141518] break-words">
                        {comment.content}
                      </p>

                      <div className="flex items-center gap-2">
                        {renderArchiveTopCommentAvatar(comment)}
                        <span className="text-[12px] font-medium text-[#6B7280] truncate">
                          {displayAuthor}
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}

      {/* Archive Player Snapshot Drawer (Strictly uses BottomSheetModal, NO X close button) */}
      {snapshotTarget && activeArchive && (
        <BottomSheetModal
          ariaLabel={`${snapshotTarget.player.nickname} 往期归档快照`}
          zIndexClass="z-[60]"
          onClose={() => setSnapshotTarget(null)}
          panelClassName="w-full max-w-[480px] max-h-[86dvh] bg-white rounded-t-[26px] sm:rounded-[24px] px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom,0px))] shadow-2xl overflow-y-auto app-scroll"
        >
          <div data-testid="archive-snapshot-modal" className="space-y-4">
            {/* Header Block: Period + Rank + Avatar */}
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-3 min-w-0">
                <PlayerAvatar
                  nickname={snapshotTarget.player.nickname}
                  jerseyNumber={snapshotTarget.player.jerseyNumber}
                  avatarBg={snapshotTarget.player.avatarBg}
                  avatarPreset={snapshotTarget.player.avatarPreset}
                  role={snapshotTarget.player.role}
                  size="lg"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h3 className="text-[17px] font-bold text-[#141518] truncate">
                      {snapshotTarget.player.nickname}
                    </h3>
                    <span className="text-xs font-score text-[#8E95A2] shrink-0">
                      #{snapshotTarget.player.jerseyNumber}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#6B7280] tabular-nums mt-0.5">
                    归档周期 {archivePeriodCompact}
                  </p>
                </div>
              </div>

              <span className="px-2.5 py-1 rounded-full bg-[#FEF0F0] text-[#C60100] text-[12px] font-semibold tabular-nums shrink-0">
                {snapshotTarget.player.belowThreshold
                  ? '未达上榜门槛'
                  : `当周第 ${snapshotTarget.rank} 名`}
              </span>
            </div>

            {/* Score & 5-1 Star Distribution Card */}
            <div className="rounded-2xl bg-[#FAF8F8] border border-[#F2ECEC] p-3.5 space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-[82px] shrink-0 flex flex-col justify-center">
                  <span className="text-[11px] font-extrabold tracking-tight text-[#141518] italic leading-none">
                    当周均分
                  </span>
                  <div
                    className={`text-[30px] font-medium leading-[1.08] tracking-[-0.02em] tabular-nums mt-1 ${
                      snapshotTarget.player.averageScore !== null
                        ? 'text-[#C60100]'
                        : 'text-[#C7C7CC]'
                    }`}
                  >
                    {snapshotTarget.player.averageScore !== null
                      ? snapshotTarget.player.averageScore.toFixed(1)
                      : '--'}
                  </div>
                  <div className="mt-1">
                    <StarDisplay score={snapshotTarget.player.averageScore} size="xs" />
                  </div>
                </div>

                <div className="flex-1 min-w-0 space-y-1">
                  {snapshotTarget.player.starDistribution.map((row) => (
                    <div key={row.stars} className="flex items-center gap-1.5">
                      <div
                        className="w-[44px] flex items-center justify-end gap-[1px] shrink-0"
                        aria-hidden="true"
                      >
                        {Array.from({ length: row.stars }).map((_, idx) => (
                          <PlumpStarSvg
                            key={idx}
                            className="w-[8px] h-[8px] text-[#E68A8A]"
                          />
                        ))}
                      </div>
                      <div className="flex-1 h-[4.5px] bg-[#FCE8E8] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#C60100] rounded-full"
                          style={{
                            width: `${row.percent}%`,
                            minWidth: row.percent > 0 ? '4px' : undefined,
                          }}
                        />
                      </div>
                      <span className="w-[36px] text-right text-[10.5px] text-[#6B7280] tabular-nums shrink-0">
                        {row.percent.toFixed(1)}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-[#F0E6E6] text-center">
                <div>
                  <p className="text-[15px] font-medium text-[#141518] tabular-nums">
                    {snapshotTarget.player.ratingCount}
                  </p>
                  <p className="text-[11px] text-[#8E95A2]">评分次数</p>
                </div>
                <div>
                  <p className="text-[15px] font-medium text-[#141518] tabular-nums">
                    {snapshotTarget.player.heatScore}
                  </p>
                  <p className="text-[11px] text-[#8E95A2]">当周热度</p>
                </div>
                <div>
                  <p className="text-[15px] font-medium text-[#141518] tabular-nums">
                    {snapshotTarget.player.commentCount}
                  </p>
                  <p className="text-[11px] text-[#8E95A2]">互动热评</p>
                </div>
              </div>
            </div>

            {/* Top Comment Snapshot */}
            {snapshotTarget.player.topComment ? (
              <div className="rounded-xl bg-[#FDF7F1] border border-[#F5E6DA] px-3.5 py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="font-semibold text-[#AB6A4D]">当周头号神评</span>
                  <span className="inline-flex items-center gap-1 text-[#AB6A4D] tabular-nums">
                    <Lightbulb className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{snapshotTarget.player.topComment.likeCount}</span>
                  </span>
                </div>
                <p className="text-[13.5px] leading-[1.45] text-[#141518] break-words">
                  “{snapshotTarget.player.topComment.content}”
                </p>
                <p className="text-[11.5px] text-[#8E95A2]">
                  ——{' '}
                  {snapshotTarget.player.topComment.anonymous
                    ? '匿名球友'
                    : snapshotTarget.player.topComment.authorNickname}
                </p>
              </div>
            ) : (
              <p className="text-center text-[12px] text-[#9CA3AF] py-1">
                当周暂未产生置顶神评
              </p>
            )}

            {/* Primary CTA: Generate Commemorative Poster */}
            <button
              type="button"
              data-testid="archive-generate-poster-btn"
              onClick={() => {
                setPosterTarget({
                  player: snapshotTarget.player,
                  archive: activeArchive,
                });
                setSnapshotTarget(null);
              }}
              className="w-full min-h-[46px] rounded-xl bg-[#C60100] hover:bg-[#A00100] active:scale-[0.99] text-white text-[14.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition-all"
            >
              <Share2 className="w-4 h-4" aria-hidden="true" />
              <span>生成当周纪念海报</span>
            </button>
          </div>
        </BottomSheetModal>
      )}

      {/* Reused PlayerPosterModal for Archive Commemorative Poster */}
      {posterTarget && (
        <PlayerPosterModal
          open={Boolean(posterTarget)}
          player={posterTarget.player}
          players={posterTarget.archive.players}
          comments={mapArchiveTopCommentToRecords(posterTarget.player, posterTarget.archive)}
          currentDate={archivePosterDate}
          onClose={() => setPosterTarget(null)}
          onToast={(msg) => onToast?.(msg)}
        />
      )}
    </div>
  );
};
