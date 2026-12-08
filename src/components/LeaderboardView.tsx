import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, ChevronDown, ChevronRight, Clock, Flame } from 'lucide-react';
import { api } from '../lib/api';
import { track } from '../lib/track';
import { isRosterUser, sortLeaderboard } from '../shared/scoring';
import type {
  LeaderboardSort,
  PlayerSummary,
  WeeklyArchive,
  WeeklyArchiveIndexItem,
} from '../shared/types';
import { PlayerAvatar } from './PlayerAvatar';
import { StarDisplay } from './StarRating';

interface LeaderboardViewProps {
  players: PlayerSummary[];
  currentDate: string;
  resetAt?: string;
  msUntilReset?: number;
  weeklyArchives?: WeeklyArchiveIndexItem[];
  sortMode: LeaderboardSort;
  onSelectPlayer: (playerId: string) => void;
  onViewActivity: (playerId: string) => void;
}

const SORT_DESC: Record<LeaderboardSort, string> = {
  heat: '综合评分、热评与点赞实时排行',
  highest: '按本周实时均分从高到低排行',
  lowest: '按本周实时均分从低到高排行',
};

const SETTLEMENT_COUNTDOWN_WINDOW_MS = 28 * 60 * 60 * 1000;

let cachedLeaderboardArchives: WeeklyArchiveIndexItem[] | null = null;

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  players,
  currentDate: _currentDate,
  resetAt,
  msUntilReset,
  weeklyArchives,
  sortMode,
  onSelectPlayer,
  onViewActivity,
}) => {
  const [fetchedArchives, setFetchedArchives] = useState<WeeklyArchiveIndexItem[]>(
    () => cachedLeaderboardArchives ?? [],
  );
  const archives = weeklyArchives ?? fetchedArchives;
  const [selectedWeekKey, setSelectedWeekKey] = useState<string>('current');
  const [archiveCache, setArchiveCache] = useState<Record<string, WeeklyArchive>>({});
  const [loadingArchive, setLoadingArchive] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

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
  }, [selectedWeekKey, archiveCache]);

  const isArchiveMode = selectedWeekKey !== 'current';
  const activeArchive = isArchiveMode ? archiveCache[selectedWeekKey] ?? null : null;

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
      ring: 'border-[#CBD5E1]',
    },
    {
      rank: 1,
      player: podiumCandidates[0] ?? null,
      tone: 'text-[#D97706]',
      ring: 'border-[#F59E0B]',
    },
    {
      rank: 3,
      player: podiumCandidates[2] ?? null,
      tone: 'text-[#B45309]',
      ring: 'border-[#D97706]/50',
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
    return matched ? `${matched.range.start.slice(5)} ~ ${matched.range.end.slice(5)}` : '往期榜单';
  }, [selectedWeekKey, archives]);

  return (
    <div className="px-3 pt-2.5 pb-6 space-y-2.5">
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
              onClick={() => setSelectedWeekKey('current')}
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
              <span>本周实时</span>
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
        <div className="space-y-2.5">
          <div className="h-36 rounded-2xl bg-[#E5E7EB] animate-pulse" />
          <div className="h-24 rounded-2xl bg-[#E5E7EB] animate-pulse" />
        </div>
      ) : (
        <>
          {/* Top 3 Podium */}
          {ranked.length > 0 && (
            <section
              aria-label="前三名球手"
              className="grid grid-cols-3 gap-2 items-end"
            >
              {podiumSlots.map(({ rank, player, tone, ring }) =>
                player ? (
                  <article
                    key={player.id}
                    className={`bg-white rounded-2xl border ${ring} px-2.5 flex flex-col items-center text-center ${
                      rank === 1 ? 'py-4 shadow-sm' : 'py-3'
                    }`}
                  >
                    <span className={`font-score text-lg font-extrabold leading-none mb-2 ${tone}`}>
                      NO.{rank}
                    </span>
                    {isArchiveMode ? (
                      <PlayerAvatar
                        nickname={player.nickname}
                        jerseyNumber={player.jerseyNumber}
                        avatarBg={player.avatarBg}
                        avatarPreset={player.avatarPreset}
                        role={player.role}
                        size={rank === 1 ? 'lg' : 'md'}
                      />
                    ) : (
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
                    )}
                    {isArchiveMode ? (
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
                    ) : (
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
                    )}
                  </article>
                ) : (
                  <div
                    key={`empty-podium-${rank}`}
                    aria-label={`第${rank}名虚位以待`}
                    className={`bg-white/60 rounded-2xl border border-dashed border-[#D1D5DB] px-2.5 flex flex-col items-center justify-center text-center ${
                      rank === 1 ? 'py-4 min-h-[158px]' : 'py-3 min-h-[138px]'
                    }`}
                  >
                    <span className={`font-score text-lg font-extrabold leading-none mb-2 opacity-40 ${tone}`}>
                      NO.{rank}
                    </span>
                    <span className="text-[11px] text-[#9CA3AF]">虚位以待</span>
                  </div>
                ),
              )}
            </section>
          )}

          {/* Ranked List */}
          <section
            aria-label="完整排行榜"
            className="bg-white rounded-2xl border border-[#E6E8EC] divide-y divide-[#F0F2F5] overflow-hidden"
          >
            {rest.map((player, idx) => {
              const rank = podiumCandidates.length + idx + 1;
              const dimmedClass = player.belowThreshold ? 'opacity-50' : '';
              return (
                <div
                  key={player.id}
                  className={`w-full min-h-[64px] px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#FAFBFD] transition-colors ${dimmedClass}`}
                >
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="w-6 text-center font-score text-lg font-bold text-[#6B7280] shrink-0">
                      {rank}
                    </span>
                    {isArchiveMode ? (
                      <PlayerAvatar
                        nickname={player.nickname}
                        jerseyNumber={player.jerseyNumber}
                        avatarBg={player.avatarBg}
                        avatarPreset={player.avatarPreset}
                        role={player.role}
                        size="sm"
                      />
                    ) : (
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
                    )}
                  </div>

                  {isArchiveMode ? (
                    <div className="flex items-center justify-between gap-3 min-w-0 flex-1 text-left">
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
                      </div>
                    </div>
                  ) : (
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
                  )}
                </div>
              );
            })}
          </section>
        </>
      )}
    </div>
  );
};

