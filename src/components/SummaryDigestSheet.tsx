import React from 'react';
import {
  ChevronRight,
  Flame,
  Lightbulb,
  Sparkles,
  Sunrise,
  Trophy,
} from 'lucide-react';
import type { SummaryDigestRecord } from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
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

export const SummaryDigestSheet: React.FC<SummaryDigestSheetProps> = ({
  digest,
  onClose,
  onSelectPlayer,
  onOpenArchive,
}) => {
  if (!digest) return null;

  const isWeekly = digest.kind === 'weekly';
  const titleText = isWeekly ? '上周评分周报' : '昨日评分早报';
  const hasWeeklyVoteWinners = Boolean(
    isWeekly && (digest.weeklyMvpWinner || digest.weeklyDarkestWinner),
  );

  return (
    <BottomSheetModal
      ariaLabel={titleText}
      onClose={onClose}
      zIndexClass="z-[70]"
      panelClassName="w-full max-w-[460px] max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2.5 pb-6 shadow-2xl flex flex-col overflow-hidden"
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
            </p>
          </div>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-3.5 space-y-3.5">
        {/* Editorial Lead-In */}
        <div className="rounded-xl bg-[#F5F5F7] px-3.5 py-3 border border-black/[0.04]">
          <p className="text-[14px] text-[#141518] leading-[1.55] font-medium break-words">
            {digest.aiLeadIn}
          </p>
        </div>

        {/* 3-Column KPI Strip */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl bg-[#F9F9FB] border border-[#EFEFF2] px-3 py-2.5 text-center">
            <div className="text-[18px] font-bold text-[#141518] tabular-nums leading-tight">
              {digest.raterCount}
            </div>
            <div className="text-[11px] text-[#86868B] mt-0.5">参与球友</div>
          </div>
          <div className="rounded-xl bg-[#F9F9FB] border border-[#EFEFF2] px-3 py-2.5 text-center">
            <div className="text-[18px] font-bold text-[#C60100] tabular-nums leading-tight">
              {digest.totalRatings}
            </div>
            <div className="text-[11px] text-[#86868B] mt-0.5">总评分数</div>
          </div>
          <div className="rounded-xl bg-[#F9F9FB] border border-[#EFEFF2] px-3 py-2.5 text-center">
            <div className="text-[18px] font-bold text-[#141518] tabular-nums leading-tight">
              {digest.totalComments}
            </div>
            <div className="text-[11px] text-[#86868B] mt-0.5">场边热评</div>
          </div>
        </div>

        {/* Personal Summary (If user received ratings in this period) */}
        {digest.myStats && digest.myStats.ratingCount > 0 && (
          <div className="rounded-xl bg-[#FEF7F7] border border-[#C60100]/15 px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12px] font-semibold text-[#C60100]">
                {isWeekly ? '我的上周表现' : '我的昨日表现'}
              </div>
              <p className="text-[12.5px] text-[#4B5563] mt-0.5 tabular-nums">
                收到 {digest.myStats.ratingCount} 次评分
                {typeof digest.myStats.commentCount === 'number' && digest.myStats.commentCount > 0
                  ? ` · ${digest.myStats.commentCount} 条热评`
                  : ''}
                {typeof digest.myStats.rank === 'number' ? ` · 榜单第 ${digest.myStats.rank} 名` : ''}
              </p>
            </div>
            {digest.myStats.averageScore !== null && (
              <div className="shrink-0 text-right">
                <div className="text-[20px] font-bold text-[#C60100] tabular-nums leading-none">
                  {digest.myStats.averageScore.toFixed(1)}
                </div>
                <div className="text-[10.5px] text-[#86868B] mt-0.5">综合均分</div>
              </div>
            )}
          </div>
        )}

        {/* Weekly Vote Winners (Optional, shown when weekly votes exist) */}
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

        {/* Top 3 Players */}
        {digest.topPlayers.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-[12.5px] font-semibold text-[#6E6E73] flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 text-[#C60100]" aria-hidden="true" />
                {isWeekly ? '上周高分榜前三' : '昨日高分前三'}
              </h3>
              <span className="text-[11px] text-[#8E8E93]">点击查看详情</span>
            </div>
            <div className="rounded-xl border border-[#EFEFF2] bg-white divide-y divide-[#F2F2F5] overflow-hidden">
              {digest.topPlayers.slice(0, 3).map((player, index) => (
                <button
                  key={player.playerId}
                  type="button"
                  onClick={() => onSelectPlayer?.(player.playerId)}
                  className="w-full min-h-[54px] px-3 py-2 flex items-center gap-2.5 text-left hover:bg-black/[0.02] active:bg-black/[0.04] transition-colors"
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
                    <div className="text-[11.5px] text-[#86868B] tabular-nums">
                      {player.ratingCount} 人打分
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[16px] font-bold text-[#C60100] tabular-nums">
                      {player.averageScore.toFixed(1)}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#C7C7CC]" aria-hidden="true" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Brightest Comment */}
        {digest.brightestComment && (
          <div>
            <h3 className="text-[12.5px] font-semibold text-[#6E6E73] flex items-center gap-1 mb-2">
              <Lightbulb className="w-3.5 h-3.5 text-[#D97706]" aria-hidden="true" />
              {isWeekly ? '上周最亮神评' : '昨日最亮神评'}
            </h3>
            <button
              type="button"
              onClick={() => onSelectPlayer?.(digest.brightestComment!.playerId)}
              className="w-full text-left rounded-xl border border-[#EFEFF2] bg-[#FAFAFC] hover:bg-[#F3F4F6] active:scale-[0.995] transition-all px-3.5 py-3"
            >
              <div className="flex items-center justify-between gap-2 text-[12px] text-[#6E6E73]">
                <span className="truncate">
                  <strong className="font-semibold text-[#141518]">
                    {digest.brightestComment.authorNickname}
                  </strong>{' '}
                  评 {digest.brightestComment.playerNickname}
                </span>
                <span className="inline-flex items-center gap-0.5 text-[#D97706] font-semibold tabular-nums shrink-0">
                  <Lightbulb className="w-3 h-3" aria-hidden="true" />
                  {digest.brightestComment.likeCount}亮
                </span>
              </div>
              <p className="mt-1.5 text-[13.5px] text-[#141518] leading-[1.5] line-clamp-3 break-words">
                {digest.brightestComment.content ||
                  (digest.brightestComment.imageCount
                    ? `[分享了 ${digest.brightestComment.imageCount} 张图片]`
                    : '[图片评论]')}
              </p>
            </button>
          </div>
        )}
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
