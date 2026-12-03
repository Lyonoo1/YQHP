import React, { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { isRosterUser, starsToHupuScore } from '../shared/scoring';
import type { PlayerSummary } from '../shared/types';
import { PlayerAvatar } from './PlayerAvatar';
import { StarDisplay } from './StarRating';

const COURT_BANNER_URL = `${import.meta.env.BASE_URL}src/assets/images/nba_finals_arena_banner_1795752012511.jpg`;

interface RatingFeedViewProps {
  players: PlayerSummary[];
  currentUserId?: string | null;
  currentDate: string;
  countdownText: string;
  query: string;
  onClearQuery: () => void;
  onSelectPlayer: (playerId: string) => void;
  onViewActivity: (playerId: string) => void;
}

export const RatingFeedView: React.FC<RatingFeedViewProps> = ({
  players,
  currentUserId,
  currentDate,
  countdownText,
  query,
  onClearQuery,
  onSelectPlayer,
  onViewActivity,
}) => {
  const [bannerFailed, setBannerFailed] = useState(false);

  const rosterPlayers = useMemo(() => players.filter(isRosterUser), [players]);

  const totalRatingsToday = useMemo(
    () => rosterPlayers.reduce((acc, p) => acc + p.ratingCount, 0),
    [rosterPlayers],
  );
  const totalCommentsToday = useMemo(
    () => rosterPlayers.reduce((acc, p) => acc + p.commentCount, 0),
    [rosterPlayers],
  );

  const trimmedQuery = query.trim();

  const filteredPlayers = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    const list = q
      ? rosterPlayers.filter(
          (p) =>
            p.nickname.toLowerCase().includes(q) ||
            p.account.toLowerCase().includes(q) ||
            p.jerseyNumber.includes(q),
        )
      : rosterPlayers;

    // Sort rated / hotter players near top while preserving roster feel
    return [...list].sort((a, b) => {
      if (b.heatScore !== a.heatScore) return b.heatScore - a.heatScore;
      return a.account.localeCompare(b.account);
    });
  }, [rosterPlayers, trimmedQuery]);

  return (
    <div className="pb-4">
      {/* Compact NBA Finals Arena Hero Strip (hidden during active search so results appear immediately) */}
      {!trimmedQuery ? (
        <section className="relative h-[92px] bg-[#141518] overflow-hidden mb-2.5">
          {!bannerFailed && (
            <img
              src={COURT_BANNER_URL}
              alt="NBA总决赛氛围篮球场馆"
              referrerPolicy="no-referrer"
              onError={() => setBannerFailed(true)}
              className="w-full h-full object-cover object-center opacity-85"
            />
          )}
          <div
            className="absolute inset-0 bg-gradient-to-b from-[#111317]/75 via-[#111317]/40 to-[#111317]/92"
            aria-hidden="true"
          />
          <div className="absolute inset-0 px-4 py-2.5 flex flex-col justify-between text-white">
            <div className="flex items-center justify-between text-[11px] text-white/85">
              <span className="tabular-nums font-medium">{currentDate} 赛后打分</span>
              <span className="tabular-nums">周一0点清零 {countdownText}</span>
            </div>

            <div className="flex items-baseline justify-between gap-2">
              <h1 className="text-[17px] font-bold tracking-tight leading-tight">
                今日球手赛后打分
              </h1>
              <p className="text-[11px] text-white/85 tabular-nums whitespace-nowrap shrink-0">
                {rosterPlayers.length}人 · {totalRatingsToday}评 · {totalCommentsToday}互动
              </p>
            </div>
          </div>
        </section>
      ) : (
        <div className="px-3.5 pt-2.5 pb-1.5 flex items-center justify-between text-xs text-[#6B7280]">
          <span className="tabular-nums">
            搜索「<strong className="text-[#141518]">{trimmedQuery}</strong>」共找到{' '}
            {filteredPlayers.length} 位球手
          </span>
          <button
            type="button"
            onClick={onClearQuery}
            className="text-[#C60100] font-semibold hover:underline"
          >
            清空
          </button>
        </div>
      )}

      {/* Hupu-Style Player List */}
      <section aria-label="园区球员打分列表" className="px-3 space-y-2">
        {filteredPlayers.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#E6E8EC] py-12 text-center">
            <p className="text-sm font-medium text-[#4B5563]">没有找到匹配的球手</p>
            <p className="text-xs text-[#9CA3AF] mt-1">
              可尝试搜索其他昵称或注册新账号加入名单
            </p>
          </div>
        ) : (
          filteredPlayers.map((player) => (
            <article
              key={player.id}
              className="w-full bg-white rounded-2xl border border-[#E6E8EC] px-3.5 py-3 hover:border-[#D1D5DB] transition-colors"
            >
              <div className="flex items-center justify-between gap-2.5">
                <button
                  type="button"
                  onClick={() => onViewActivity(player.id)}
                  aria-label={`查看 ${player.nickname} 的个人活动记录`}
                  className="shrink-0 rounded-xl hover:ring-2 hover:ring-[#C60100]/35 active:scale-95 transition-all focus-visible:outline-2 focus-visible:outline-[#C60100]"
                >
                  <PlayerAvatar
                    nickname={player.nickname}
                    jerseyNumber={player.jerseyNumber}
                    avatarBg={player.avatarBg}
                    size="md"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => onSelectPlayer(player.id)}
                  aria-label={`查看并评价 ${player.nickname}，当前评分 ${
                    player.averageScore !== null ? `${player.averageScore.toFixed(1)}分` : '暂无评分'
                  }`}
                  className="flex items-center justify-between gap-2 min-w-0 flex-1 text-left active:opacity-80 focus-visible:outline-2 focus-visible:outline-[#C60100] rounded-lg"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-bold text-[#141518] truncate">
                        {player.nickname}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#6B7280] mt-0.5 tabular-nums whitespace-nowrap truncate">
                      {player.ratingCount}次评分 · {player.commentCount}热评 · 热度 {player.heatScore}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right">
                      <div className="flex items-baseline justify-end gap-0.5">
                        <span
                          className={`font-score text-2xl font-extrabold leading-none ${
                            player.averageScore !== null
                              ? player.averageScore >= 8
                                ? 'text-[#C60100]'
                                : player.averageScore >= 6
                                  ? 'text-[#E8940C]'
                                  : 'text-[#4B5563]'
                              : 'text-[#9CA3AF]'
                          }`}
                        >
                          {player.averageScore !== null
                            ? player.averageScore.toFixed(1)
                            : '--'}
                        </span>
                      </div>
                      <div className="mt-1 flex justify-end">
                        <StarDisplay score={player.averageScore} size="xs" />
                      </div>
                      <p className="text-[11px] mt-0.5 font-medium text-[#C60100]">
                        {currentUserId && player.id === currentUserId
                          ? '我的主页'
                          : player.myStars !== null
                            ? `今日我打${starsToHupuScore(player.myStars)}分`
                            : '今日去打分'}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#C4C9D2]" aria-hidden="true" />
                  </div>
                </button>
              </div>

              {player.topComment && (
                <button
                  type="button"
                  onClick={() => onSelectPlayer(player.id)}
                  className="w-full text-left mt-2.5 px-3 py-2 rounded-xl bg-[#F7F8FA] hover:bg-[#F0F2F5] text-xs text-[#374151] leading-snug line-clamp-2 transition-colors"
                >
                  <span className="font-semibold text-[#C60100] mr-1.5">神评</span>
                  <span className="text-[#6B7280] mr-1">
                    {player.topComment.authorNickname}：
                  </span>
                  {player.topComment.content}
                </button>
              )}
            </article>
          ))
        )}
      </section>
    </div>
  );
};
