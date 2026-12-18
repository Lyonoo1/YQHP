import React from 'react';
import {
  Award,
  ChevronRight,
  Flame,
  Lightbulb,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Sunrise,
  TrendingDown,
  Trophy,
  Users,
  Zap,
} from 'lucide-react';
import type {
  SummaryDigestRecord,
  SummaryDigestSpotlightItem,
} from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
import { RichCommentContent } from './common/RichCommentContent';
import { PlayerAvatar } from './PlayerAvatar';

interface SummaryDigestSheetProps {
  digest: SummaryDigestRecord | null;
  onClose: () => void;
  onSelectPlayer?: (playerId: string) => void;
  onOpenArchive?: (weekKey: string) => void;
}

const RANK_BADGE_STYLES: Record<number, string> = {
  0: 'bg-[#FEF3C7] text-[#B45309] ring-1 ring-[#F59E0B]/25',
  1: 'bg-[#F3F4F6] text-[#4B5563] ring-1 ring-black/[0.06]',
  2: 'bg-[#FFEDD5] text-[#C2410C] ring-1 ring-[#EA580C]/20',
};

const SPOTLIGHT_STYLE: Record<
  SummaryDigestSpotlightItem['kind'],
  { accentText: string; icon: React.ReactNode }
> = {
  most_rated: {
    accentText: 'text-[#C60100]',
    icon: <Flame className="w-3.5 h-3.5 text-[#C60100] shrink-0" aria-hidden="true" />,
  },
  active_rater: {
    accentText: 'text-[#D97706]',
    icon: <Award className="w-3.5 h-3.5 text-[#D97706] shrink-0" aria-hidden="true" />,
  },
  most_controversial: {
    accentText: 'text-[#5856D6]',
    icon: <Zap className="w-3.5 h-3.5 text-[#5856D6] shrink-0" aria-hidden="true" />,
  },
  most_consistent: {
    accentText: 'text-[#0F766E]',
    icon: <ShieldCheck className="w-3.5 h-3.5 text-[#0F766E] shrink-0" aria-hidden="true" />,
  },
  needs_warmup: {
    accentText: 'text-[#6E6E73]',
    icon: <TrendingDown className="w-3.5 h-3.5 text-[#6E6E73] shrink-0" aria-hidden="true" />,
  },
};

const STAR_BAR_COLORS: Record<number, string> = {
  5: 'bg-[#C60100]',
  4: 'bg-[#E34D4C]',
  3: 'bg-[#F59E0B]',
  2: 'bg-[#9CA3AF]',
  1: 'bg-[#D1D5DB]',
};

export const SummaryDigestSheet: React.FC<SummaryDigestSheetProps> = ({
  digest,
  onClose,
  onSelectPlayer,
  onOpenArchive,
}) => {
  if (!digest) return null;

  const isWeekly = digest.kind === 'weekly';
  const periodWord = isWeekly ? '上周' : '昨日';
  const titleText = isWeekly ? '上周评分周报' : '昨日评分早报';
  const hasWeeklyVoteWinners = Boolean(
    isWeekly && (digest.weeklyMvpWinner || digest.weeklyDarkestWinner),
  );

  const visibleComments =
    digest.hotComments && digest.hotComments.length > 0
      ? digest.hotComments.slice(0, 3)
      : digest.brightestComment
        ? [digest.brightestComment]
        : [];

  const starBuckets = (digest.starDistribution ?? []).filter((b) => b.count > 0);
  const spotlights = (digest.spotlights ?? []).slice(0, 4);
  const hasMyStats = Boolean(
    digest.myStats &&
      (digest.myStats.ratingCount > 0 || (digest.myStats.givenRatingCount ?? 0) > 0),
  );
  const hasRoomsActivity = Boolean(
    digest.roomsSummary &&
      (digest.roomsSummary.basketballCount > 0 || digest.roomsSummary.diningCount > 0),
  );

  const displayParkAvg =
    typeof digest.parkAverageScore === 'number'
      ? digest.parkAverageScore.toFixed(1)
      : digest.topPlayers.length > 0
        ? (
            digest.topPlayers.reduce((sum, p) => sum + p.averageScore, 0) /
            digest.topPlayers.length
          ).toFixed(1)
        : '--';

  const topPlayerFirst = digest.topPlayers[0] ?? null;

  return (
    <BottomSheetModal
      ariaLabel={titleText}
      onClose={onClose}
      zIndexClass="z-[70]"
      panelClassName="w-full max-w-[460px] max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] shadow-2xl flex flex-col overflow-hidden"
    >
      {/* Header (No X close button per PROJECT_GUIDELINES.md) */}
      <div className="shrink-0 flex items-center justify-between gap-2 pb-3 border-b border-[#EFEFF2]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
              isWeekly
                ? 'bg-[#FEF3C7] text-[#D97706] ring-1 ring-[#F59E0B]/20'
                : 'bg-[#FFF3E8] text-[#C85A17] ring-1 ring-[#EA580C]/15'
            }`}
          >
            {isWeekly ? (
              <Trophy className="w-4 h-4" strokeWidth={2.1} aria-hidden="true" />
            ) : (
              <Sunrise className="w-4 h-4" strokeWidth={2.1} aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-[16px] font-bold text-[#141518] tracking-[-0.015em] leading-snug">
                {titleText}
              </h2>
              {digest.aiSource === 'ai' && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#FEF0F0] text-[#C60100] text-[10px] font-semibold leading-none shrink-0">
                  <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />
                  AI导语
                </span>
              )}
            </div>
            <p className="text-[12px] text-[#86868B] tabular-nums leading-tight mt-0.5">
              {isWeekly ? `统计周期 ${digest.rangeLabel}` : `统计日期 ${digest.rangeLabel}`}
              {typeof digest.ratedPlayerCount === 'number' && digest.ratedPlayerCount > 0
                ? ` · ${digest.ratedPlayerCount} 位球手上榜`
                : ''}
            </p>
          </div>
        </div>
      </div>

      {/* Scrollable Body (no-scrollbar eliminates the intrusive right-edge scrollbar) */}
      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar overscroll-contain py-3.5 space-y-4">
        {/* 1. Editorial Lead-In */}
        <div className="rounded-2xl bg-[#F5F5F7] px-3.5 py-3 border border-black/[0.04]">
          <div className="flex items-center gap-1.5 mb-1.5">
            <span className="w-[3px] h-3 rounded-full bg-[#C60100] shrink-0" aria-hidden="true" />
            <span className="text-[11px] font-semibold text-[#6E6E73]">
              {isWeekly ? '本周开篇锐评' : '今日场边早报'}
            </span>
          </div>
          <p className="text-[14px] text-[#141518] leading-[1.6] font-medium break-words">
            {digest.aiLeadIn}
          </p>
        </div>

        {/* 2. Court Telemetry Overview: 4-Col KPI + Star Atmosphere Distribution Bar */}
        <section
          aria-label={`${periodWord}数据总览`}
          className="rounded-2xl bg-[#F9F9FB] border border-[#EFEFF2] p-3 space-y-3"
        >
          <div className="grid grid-cols-4 gap-1.5">
            <div className="rounded-xl bg-white border border-black/[0.04] px-2 py-2 text-center">
              <div className="text-[17px] font-medium text-[#141518] tabular-nums leading-tight">
                {digest.raterCount}
              </div>
              <div className="text-[10.5px] text-[#86868B] mt-0.5">参与球友</div>
            </div>
            <div className="rounded-xl bg-white border border-black/[0.04] px-2 py-2 text-center">
              <div className="text-[17px] font-medium text-[#C60100] tabular-nums leading-tight">
                {digest.totalRatings}
              </div>
              <div className="text-[10.5px] text-[#86868B] mt-0.5">总评分数</div>
            </div>
            <div className="rounded-xl bg-white border border-black/[0.04] px-2 py-2 text-center">
              <div className="text-[17px] font-medium text-[#C60100] tabular-nums leading-tight">
                {displayParkAvg}
              </div>
              <div className="text-[10.5px] text-[#86868B] mt-0.5">全园均分</div>
            </div>
            <div className="rounded-xl bg-white border border-black/[0.04] px-2 py-2 text-center">
              <div className="text-[17px] font-medium text-[#141518] tabular-nums leading-tight">
                {digest.totalComments}
              </div>
              <div className="text-[10.5px] text-[#86868B] mt-0.5">场边热评</div>
            </div>
          </div>

          {/* Star Atmosphere Bar */}
          {starBuckets.length > 0 && (
            <div className="space-y-1.5 pt-0.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-[#6E6E73]">{periodWord}打分氛围</span>
                <span className="text-[#86868B] tabular-nums">
                  {typeof digest.fullScoreCount === 'number' && digest.fullScoreCount > 0
                    ? `共给出 ${digest.fullScoreCount} 个 10 分满分`
                    : `最高档 ${starBuckets[0].stars} 星占比 ${starBuckets[0].percent}%`}
                </span>
              </div>
              <div
                className="h-2 w-full rounded-full bg-[#E5E7EB] overflow-hidden flex gap-[1.5px]"
                aria-hidden="true"
              >
                {starBuckets.map((bucket) => (
                  <div
                    key={bucket.stars}
                    style={{ width: `${Math.max(bucket.percent, 4)}%` }}
                    className={`h-full first:rounded-l-full last:rounded-r-full ${
                      STAR_BAR_COLORS[bucket.stars] ?? 'bg-[#9CA3AF]'
                    }`}
                  />
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-[#6E6E73] tabular-nums">
                {starBuckets.map((bucket) => (
                  <span key={bucket.stars} className="inline-flex items-center gap-1">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        STAR_BAR_COLORS[bucket.stars] ?? 'bg-[#9CA3AF]'
                      }`}
                    />
                    <span>
                      {bucket.stars}星 {bucket.percent}%
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* 3. Personal Recap (Received ratings AND/OR Given ratings) */}
        {hasMyStats && digest.myStats && (
          <div className="rounded-2xl bg-[#FEF7F7] border border-[#C60100]/15 px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="text-[12px] font-semibold text-[#C60100]">
                我的{periodWord}战报
              </div>
              {digest.myStats.ratingCount > 0 ? (
                <p className="text-[12.5px] text-[#4B5563] tabular-nums">
                  收到 {digest.myStats.ratingCount} 次评分
                  {typeof digest.myStats.commentCount === 'number' && digest.myStats.commentCount > 0
                    ? ` · ${digest.myStats.commentCount} 条热评`
                    : ''}
                  {typeof digest.myStats.rank === 'number' ? ` · 榜单第 ${digest.myStats.rank} 名` : ''}
                </p>
              ) : null}
              {(digest.myStats.givenRatingCount ?? 0) > 0 && (
                <p className="text-[12px] text-[#6E6E73] tabular-nums">
                  出手打分 {digest.myStats.givenRatingCount} 次
                  {typeof digest.myStats.givenAverageScore === 'number'
                    ? ` · 均打 ${digest.myStats.givenAverageScore.toFixed(1)} 分`
                    : ''}
                </p>
              )}
            </div>
            {digest.myStats.averageScore !== null ? (
              <div className="shrink-0 text-right">
                <div className="text-[22px] font-medium text-[#C60100] tabular-nums leading-none">
                  {digest.myStats.averageScore.toFixed(1)}
                </div>
                <div className="text-[10.5px] text-[#86868B] mt-0.5">收获均分</div>
              </div>
            ) : typeof digest.myStats.givenAverageScore === 'number' ? (
              <div className="shrink-0 text-right">
                <div className="text-[20px] font-medium text-[#141518] tabular-nums leading-none">
                  {digest.myStats.givenAverageScore.toFixed(1)}
                </div>
                <div className="text-[10.5px] text-[#86868B] mt-0.5">出手均分</div>
              </div>
            ) : null}
          </div>
        )}

        {/* 4. Weekly Vote Winners (Optional, shown when weekly votes exist) */}
        {hasWeeklyVoteWinners && (
          <div className="grid grid-cols-2 gap-2">
            {digest.weeklyMvpWinner && (
              <button
                type="button"
                onClick={() => onSelectPlayer?.(digest.weeklyMvpWinner!.playerId)}
                className="text-left rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/20 px-3 py-2.5 flex items-center gap-2.5 hover:bg-[#FEF3C7]/60 active:scale-[0.99] transition-all"
              >
                <PlayerAvatar
                  nickname={digest.weeklyMvpWinner.nickname}
                  jerseyNumber={digest.weeklyMvpWinner.jerseyNumber}
                  avatarBg={digest.weeklyMvpWinner.avatarBg}
                  avatarPreset={digest.weeklyMvpWinner.avatarPreset}
                  size="sm"
                  shape="circle"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[10.5px] font-semibold text-[#B45309]">票选周最佳</div>
                  <div className="text-[13.5px] font-bold text-[#141518] truncate">
                    {digest.weeklyMvpWinner.nickname}
                  </div>
                  <div className="text-[11px] text-[#86868B] tabular-nums">
                    {digest.weeklyMvpWinner.voteCount} 票 ({digest.weeklyMvpWinner.percent}%)
                  </div>
                </div>
              </button>
            )}
            {digest.weeklyDarkestWinner && (
              <button
                type="button"
                onClick={() => onSelectPlayer?.(digest.weeklyDarkestWinner!.playerId)}
                className="text-left rounded-xl bg-[#F4F4F6] border border-black/[0.06] px-3 py-2.5 flex items-center gap-2.5 hover:bg-[#EBEBEF] active:scale-[0.99] transition-all"
              >
                <PlayerAvatar
                  nickname={digest.weeklyDarkestWinner.nickname}
                  jerseyNumber={digest.weeklyDarkestWinner.jerseyNumber}
                  avatarBg={digest.weeklyDarkestWinner.avatarBg}
                  avatarPreset={digest.weeklyDarkestWinner.avatarPreset}
                  size="sm"
                  shape="circle"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[10.5px] font-semibold text-[#4B5563]">票选周最黑</div>
                  <div className="text-[13.5px] font-bold text-[#141518] truncate">
                    {digest.weeklyDarkestWinner.nickname}
                  </div>
                  <div className="text-[11px] text-[#86868B] tabular-nums">
                    {digest.weeklyDarkestWinner.voteCount} 票 ({digest.weeklyDarkestWinner.percent}%)
                  </div>
                </div>
              </button>
            )}
          </div>
        )}

        {/* 5. Top Rated Players (Up to 5 with proportional score bar) */}
        {digest.topPlayers.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-[12.5px] font-semibold text-[#6E6E73] flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 text-[#C60100]" aria-hidden="true" />
                {isWeekly
                  ? `上周高分榜前${Math.min(digest.topPlayers.length, 5)}`
                  : `昨日高分榜前${Math.min(digest.topPlayers.length, 5)}`}
              </h3>
              <span className="text-[11px] text-[#8E8E93]">点击查看详情</span>
            </div>
            <div className="rounded-2xl border border-[#EFEFF2] bg-white divide-y divide-[#F2F2F5] overflow-hidden">
              {digest.topPlayers.slice(0, 5).map((player, index) => {
                const barWidth = Math.min(100, Math.max(12, Math.round((player.averageScore / 10) * 100)));
                return (
                  <button
                    key={player.playerId}
                    type="button"
                    onClick={() => onSelectPlayer?.(player.playerId)}
                    className="w-full min-h-[56px] px-3 py-2.5 flex items-center gap-2.5 text-left hover:bg-black/[0.02] active:bg-black/[0.04] transition-colors"
                  >
                    <span
                      className={`w-5 h-5 rounded-md text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
                        RANK_BADGE_STYLES[index] ?? 'bg-[#F3F4F6] text-[#6B7280]'
                      }`}
                    >
                      {index + 1}
                    </span>
                    <PlayerAvatar
                      nickname={player.nickname}
                      jerseyNumber={player.jerseyNumber}
                      avatarBg={player.avatarBg}
                      avatarPreset={player.avatarPreset}
                      size="sm"
                      shape="circle"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-1.5 min-w-0">
                        <span className="text-[14px] font-semibold text-[#141518] truncate">
                          {player.nickname}
                        </span>
                        <span className="text-[11px] text-[#8E8E93] tabular-nums shrink-0">
                          #{player.jerseyNumber}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <div className="w-16 h-1 rounded-full bg-[#F1F2F6] overflow-hidden shrink-0">
                          <div
                            className="h-full rounded-full bg-[#C60100]"
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                        <span className="text-[11px] text-[#86868B] tabular-nums truncate">
                          {player.ratingCount} 人打分
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[18px] font-medium tracking-[-0.02em] text-[#C60100] tabular-nums">
                        {player.averageScore.toFixed(1)}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-[#C7C7CC]" aria-hidden="true" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 6. Court Spotlights Grid (人气焦点 / 最勤快裁判 / 争议焦点或口碑最稳 / 待找回手感) */}
        {spotlights.length > 0 && (
          <div>
            <h3 className="text-[12.5px] font-semibold text-[#6E6E73] flex items-center gap-1 mb-2">
              <Sparkles className="w-3.5 h-3.5 text-[#C60100]" aria-hidden="true" />
              {periodWord}场边看点
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {spotlights.map((item, idx) => {
                const style = SPOTLIGHT_STYLE[item.kind];
                const spanFull = spotlights.length === 1 || (spotlights.length === 3 && idx === 0);
                return (
                  <button
                    key={`${item.kind}-${item.playerId}`}
                    type="button"
                    onClick={() => onSelectPlayer?.(item.playerId)}
                    className={`rounded-2xl bg-[#F5F5F7]/90 hover:bg-[#EFEFF2] active:scale-[0.985] px-3 py-2.5 text-left transition-all cursor-pointer ${
                      spanFull ? 'col-span-2' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5 mb-2">
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold ${style.accentText}`}
                      >
                        {style.icon}
                        <span>{item.badge}</span>
                      </span>
                      <ChevronRight className="w-3 h-3 text-[#C7C7CC] shrink-0" aria-hidden="true" />
                    </div>
                    <div className="flex items-center gap-2 min-w-0">
                      <PlayerAvatar
                        nickname={item.nickname}
                        jerseyNumber={item.jerseyNumber}
                        avatarBg={item.avatarBg}
                        avatarPreset={item.avatarPreset}
                        size="xs"
                        shape="circle"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-semibold text-[#141518] truncate leading-snug">
                          {item.nickname}
                        </div>
                        <div className="text-[11px] text-[#6E6E73] truncate tabular-nums">
                          {item.metricText}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 7. Rooms / Match Activity Summary (when any match or dining room occurred) */}
        {hasRoomsActivity && digest.roomsSummary && (
          <div className="rounded-2xl bg-[#F9F9FB] border border-[#EFEFF2] px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-lg bg-white border border-black/[0.05] text-[#141518] flex items-center justify-center shrink-0">
                <Users className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-[#141518]">
                  {periodWord}约球动态
                </div>
                <div className="text-[11.5px] text-[#6E6E73] tabular-nums truncate">
                  {[
                    digest.roomsSummary.basketballCount > 0
                      ? `篮球局 ${digest.roomsSummary.basketballCount} 场`
                      : null,
                    digest.roomsSummary.diningCount > 0
                      ? `聚餐局 ${digest.roomsSummary.diningCount} 场`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
            </div>
            <span className="text-[11.5px] font-semibold text-[#141518] tabular-nums shrink-0">
              共 {digest.roomsSummary.participantCount} 人次
            </span>
          </div>
        )}

        {/* 8. Hot Comments Wall (up to 3 comments, or lively CTA when 0 comments) */}
        <div>
          <h3 className="text-[12.5px] font-semibold text-[#6E6E73] flex items-center gap-1 mb-2">
            <Lightbulb className="w-3.5 h-3.5 text-[#D97706]" aria-hidden="true" />
            {isWeekly ? '上周神评精选' : '昨日场边热评'}
          </h3>

          {visibleComments.length > 0 ? (
            <div className="space-y-2">
              {visibleComments.map((comment, idx) => (
                <button
                  key={`${comment.playerId}-${idx}`}
                  type="button"
                  onClick={() => onSelectPlayer?.(comment.playerId)}
                  className="w-full text-left rounded-2xl border border-[#EFEFF2] bg-[#FAFAFC] hover:bg-[#F3F4F6] active:scale-[0.995] transition-all px-3.5 py-3"
                >
                  <div className="flex items-center justify-between gap-2 text-[12px] text-[#6E6E73]">
                    <span className="truncate">
                      <strong className="font-semibold text-[#141518]">
                        {comment.authorNickname}
                      </strong>{' '}
                      评 {comment.playerNickname}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-[#D97706] font-semibold tabular-nums shrink-0">
                      <Lightbulb className="w-3 h-3" aria-hidden="true" />
                      {comment.likeCount}亮
                    </span>
                  </div>
                  <p className="mt-1.5 text-[13.5px] text-[#141518] leading-[1.5] line-clamp-3 break-words">
                    {comment.content ? (
                      <RichCommentContent text={comment.content} emojiSize={17} />
                    ) : comment.imageCount ? (
                      `[分享了 ${comment.imageCount} 张图片]`
                    ) : (
                      '[图片评论]'
                    )}
                  </p>
                </button>
              ))}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (topPlayerFirst && onSelectPlayer) {
                  onSelectPlayer(topPlayerFirst.playerId);
                } else {
                  onClose();
                }
              }}
              className="w-full text-left rounded-2xl border border-dashed border-[#E2E4EA] bg-[#FAFAFC] hover:bg-[#F3F4F6] active:scale-[0.995] transition-all px-3.5 py-3 flex items-center justify-between gap-2.5"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-7 h-7 rounded-full bg-white border border-black/[0.06] text-[#86868B] flex items-center justify-center shrink-0">
                  <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-[12.5px] font-medium text-[#141518] truncate">
                    {periodWord}大家都在默默打分，还没人开麦
                  </p>
                  <p className="text-[11px] text-[#86868B] truncate mt-0.5">
                    {topPlayerFirst
                      ? `去给榜首「${topPlayerFirst.nickname}」补一条赛后锐评`
                      : '今天打完记得顺手留句神评'}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#C7C7CC] shrink-0" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Bottom Action Bar */}
      <div className="shrink-0 pt-3 border-t border-[#EFEFF2] flex items-center gap-2.5">
        {isWeekly && onOpenArchive && (
          <button
            type="button"
            onClick={() => onOpenArchive(digest.periodKey)}
            className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#C60100] hover:bg-[#AE0000] active:scale-[0.99] text-white text-[14px] font-semibold transition-all cursor-pointer"
          >
            查看上周完整归档榜
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className={`${
            isWeekly && onOpenArchive
              ? 'px-5 bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#141518]'
              : 'w-full bg-[#141518] hover:bg-[#2C2C2E] text-white'
          } min-h-[44px] rounded-xl text-[14px] font-semibold active:scale-[0.99] transition-all cursor-pointer`}
        >
          知道了
        </button>
      </div>
    </BottomSheetModal>
  );
};
