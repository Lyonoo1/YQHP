import React, { useMemo, useState } from 'react';
import { Check, Clock, Eye, EyeOff, Moon, Trophy, Users } from 'lucide-react';
import { api } from '../lib/api';
import type {
  BootstrapResponse,
  PublicPlayer,
  WeeklyArchive,
  WeeklyVoteCandidateSummary,
  WeeklyVoteCategory,
  WeeklyVoteSummary,
} from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
import { PlayerAvatar } from './PlayerAvatar';

interface WeeklyVotePanelProps {
  weeklyVotes?: WeeklyVoteSummary | null;
  archiveVotes?: WeeklyArchive['weeklyVotes'] | null;
  isArchiveMode: boolean;
  archivePeriodLabel?: string;
  currentUser: PublicPlayer | null;
  onRequireAuth: () => void;
  onDataUpdate?: (next: BootstrapResponse) => void;
  onSelectPlayer: (playerId: string) => void;
  onViewActivity: (playerId: string) => void;
  onToast?: (msg: string) => void;
}

export const WeeklyVotePanel: React.FC<WeeklyVotePanelProps> = ({
  weeklyVotes,
  archiveVotes,
  isArchiveMode,
  archivePeriodLabel,
  currentUser,
  onRequireAuth,
  onDataUpdate,
  onSelectPlayer,
  onViewActivity,
  onToast,
}) => {
  const [category, setCategory] = useState<WeeklyVoteCategory>('mvp');
  const [submittingPlayerId, setSubmittingPlayerId] = useState<string | null>(null);
  const [votersModalTarget, setVotersModalTarget] = useState<{
    candidate: WeeklyVoteCandidateSummary;
    category: WeeklyVoteCategory;
  } | null>(null);

  const isMvp = category === 'mvp';

  const activeBoard = useMemo(() => {
    if (isArchiveMode) {
      if (!archiveVotes) return null;
      return isMvp ? (archiveVotes.mvpBoard ?? null) : (archiveVotes.darkestBoard ?? null);
    }
    if (!weeklyVotes) return null;
    return isMvp ? weeklyVotes.mvp : weeklyVotes.darkest;
  }, [isArchiveMode, archiveVotes, weeklyVotes, isMvp]);

  const myVotedPlayerId = useMemo(() => {
    if (isArchiveMode || !weeklyVotes) return null;
    return isMvp ? weeklyVotes.myVotes.mvp : weeklyVotes.myVotes.darkest;
  }, [isArchiveMode, weeklyVotes, isMvp]);

  const myOppositePlayerId = useMemo(() => {
    if (isArchiveMode || !weeklyVotes) return null;
    return isMvp ? weeklyVotes.myVotes.darkest : weeklyVotes.myVotes.mvp;
  }, [isArchiveMode, weeklyVotes, isMvp]);

  const isPublic = isArchiveMode
    ? Boolean(activeBoard?.candidates.some((c) => (c.voters?.length ?? 0) > 0))
    : Boolean(weeklyVotes?.isPublic);

  const isWeekendOnly = !isArchiveMode && Boolean(weeklyVotes?.weekendOnly);
  const isOpen = !isArchiveMode && Boolean(weeklyVotes?.isOpen);

  const candidates = activeBoard?.candidates ?? [];
  const totalVotes = activeBoard?.totalVotes ?? 0;
  const maxVotes = candidates.reduce((m, c) => Math.max(m, c.voteCount), 0);
  const topLeaders = candidates.filter((c) => c.voteCount > 0).slice(0, 3);

  const myMvpName = useMemo(() => {
    if (isArchiveMode || !weeklyVotes?.myVotes.mvp) return null;
    return (
      weeklyVotes.mvp.candidates.find((c) => c.playerId === weeklyVotes.myVotes.mvp)?.nickname ??
      null
    );
  }, [isArchiveMode, weeklyVotes]);

  const myDarkestName = useMemo(() => {
    if (isArchiveMode || !weeklyVotes?.myVotes.darkest) return null;
    return (
      weeklyVotes.darkest.candidates.find((c) => c.playerId === weeklyVotes.myVotes.darkest)
        ?.nickname ?? null
    );
  }, [isArchiveMode, weeklyVotes]);

  // Match LeaderboardView Olympic podium order: #2 left, #1 center elevated, #3 right
  const podiumSlots = useMemo(
    () => [
      { rank: 2, item: topLeaders[1] ?? null },
      { rank: 1, item: topLeaders[0] ?? null },
      { rank: 3, item: topLeaders[2] ?? null },
    ],
    [topLeaders],
  );

  const handleVote = async (candidate: WeeklyVoteCandidateSummary) => {
    if (isArchiveMode) return;
    if (!isOpen) {
      onToast?.('当前为仅周末投票模式，将于本周六 00:00 开启');
      return;
    }
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (myOppositePlayerId === candidate.playerId) {
      onToast?.(
        isMvp
          ? '你已将该球手投为「周最黑」，请先取消后再改投「周最佳」'
          : '你已将该球手投为「周最佳」，请先取消后再改投「周最黑」',
      );
      return;
    }
    if (submittingPlayerId) return;

    const isClearing = myVotedPlayerId === candidate.playerId;
    setSubmittingPlayerId(candidate.playerId);
    try {
      const res = await api.castWeeklyVote(
        category,
        isClearing ? null : candidate.playerId,
      );
      onDataUpdate?.(res.bootstrap);
      const label = isMvp ? '周最佳 MVP' : '周最黑';
      onToast?.(
        res.action === 'cleared'
          ? `已取消「${label}」投票`
          : `已将「${label}」投给 ${candidate.nickname}`,
      );
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : '投票失败，请稍后重试');
    } finally {
      setSubmittingPlayerId(null);
    }
  };

  // Archive mode with no vote data recorded (legacy weeks before feature launch)
  if (isArchiveMode && !archiveVotes) {
    return (
      <div className="bg-white rounded-[20px] ring-1 ring-black/[0.05] px-5 py-10 text-center space-y-1.5">
        <p className="text-[14px] font-semibold text-[#1D1D1F]">当周暂无票选记录</p>
        <p className="text-[12px] text-[#86868B]">
          该历史周期早于周最佳 / 周最黑票选功能上线
        </p>
      </div>
    );
  }

  return (
    <div data-testid="weekly-vote-panel" className="space-y-3">
      {/* Category Segmented Switch: 周最佳 MVP vs 周最黑 */}
      <div className="bg-white rounded-[20px] ring-1 ring-black/[0.05] shadow-[0_2px_10px_rgba(0,0,0,0.025)] p-3 space-y-2.5">
        <div
          role="tablist"
          aria-label="选择票选维度"
          className="grid grid-cols-2 gap-1.5 p-1 rounded-[14px] bg-[#F5F5F7]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={isMvp}
            data-testid="weekly-vote-tab-mvp"
            onClick={() => setCategory('mvp')}
            className={`min-h-[40px] rounded-[11px] text-[13.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              isMvp
                ? 'bg-white text-[#C60100] shadow-[0_2px_8px_rgba(198,1,0,0.12)] ring-1 ring-[#C60100]/15'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            <Trophy className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>周最佳 MVP</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={!isMvp}
            data-testid="weekly-vote-tab-darkest"
            onClick={() => setCategory('darkest')}
            className={`min-h-[40px] rounded-[11px] text-[13.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              !isMvp
                ? 'bg-[#1D2432] text-white shadow-[0_2px_8px_rgba(15,23,42,0.22)]'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            <Moon className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>周最黑</span>
          </button>
        </div>

        {/* Rule Metadata Strip (unboxed, scannable) */}
        <div className="px-1 flex items-center justify-between gap-2 text-[11.5px] text-[#6E6E73]">
          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
            {isPublic ? (
              <Eye className="w-3.5 h-3.5 text-[#0F766E] shrink-0" aria-hidden="true" />
            ) : (
              <EyeOff className="w-3.5 h-3.5 text-[#6E6E73] shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">
              {isArchiveMode
                ? `${archivePeriodLabel ? `${archivePeriodLabel} ` : ''}已定榜 · ${isPublic ? '公开计票' : '匿名计票'}`
                : `${isWeekendOnly ? '仅周末开放' : '全周可投'} · ${isPublic ? '公开投票' : '匿名投票'} · 每项限投 1 人`}
            </span>
          </span>

          <span className="inline-flex items-center gap-1 font-medium text-[#1D1D1F] tabular-nums shrink-0">
            <Users className="w-3.5 h-3.5 text-[#86868B]" aria-hidden="true" />
            <span>{totalVotes} 票</span>
          </span>
        </div>

        {/* Weekend-only closed notice */}
        {!isArchiveMode && isWeekendOnly && !isOpen && (
          <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 flex items-center gap-2 text-[12px] text-[#92400E]">
            <Clock className="w-4 h-4 text-[#D97706] shrink-0" aria-hidden="true" />
            <span>
              当前已开启「仅周末投票」，将于本周六 00:00 至周日 24:00 开放投票。
            </span>
          </div>
        )}

        {/* My Ballot Compact Summary Strip */}
        {!isArchiveMode && currentUser && weeklyVotes && (
          <div className="pt-2 border-t border-black/[0.05] grid grid-cols-2 gap-2 text-[11.5px]">
            <button
              type="button"
              onClick={() => setCategory('mvp')}
              className={`px-2.5 py-1.5 rounded-xl text-left flex items-center justify-between gap-1.5 transition-colors cursor-pointer ${
                isMvp ? 'bg-[#FEF2F2] text-[#C60100]' : 'bg-[#F5F5F7] text-[#6E6E73] hover:text-[#1D1D1F]'
              }`}
            >
              <span className="shrink-0 font-medium">我投周最佳</span>
              <span className="font-semibold truncate">
                {myMvpName ?? '未投票'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setCategory('darkest')}
              className={`px-2.5 py-1.5 rounded-xl text-left flex items-center justify-between gap-1.5 transition-colors cursor-pointer ${
                !isMvp ? 'bg-[#1D2432]/10 text-[#1D2432]' : 'bg-[#F5F5F7] text-[#6E6E73] hover:text-[#1D1D1F]'
              }`}
            >
              <span className="shrink-0 font-medium">我投周最黑</span>
              <span className="font-semibold truncate">
                {myDarkestName ?? '未投票'}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Archive Winner Highlight Banner (when viewing a past archived week) */}
      {isArchiveMode && archiveVotes && (archiveVotes.mvpWinner || archiveVotes.darkestWinner) && (
        <section
          aria-label="当周票选得主"
          className="grid grid-cols-2 gap-2"
        >
          <div className="bg-white rounded-[18px] ring-1 ring-[#C60100]/20 px-3 py-3 flex items-center gap-2.5">
            {archiveVotes.mvpWinner ? (
              <>
                <PlayerAvatar
                  nickname={archiveVotes.mvpWinner.nickname}
                  jerseyNumber={archiveVotes.mvpWinner.jerseyNumber}
                  avatarBg={archiveVotes.mvpWinner.avatarBg}
                  avatarPreset={archiveVotes.mvpWinner.avatarPreset}
                  size="sm"
                  shape="circle"
                />
                <div className="min-w-0">
                  <span className="text-[10.5px] font-semibold text-[#C60100] block leading-none">
                    当周 MVP
                  </span>
                  <p className="text-[13.5px] font-semibold text-[#1D1D1F] truncate mt-1">
                    {archiveVotes.mvpWinner.nickname}
                  </p>
                  <p className="text-[11px] text-[#86868B] tabular-nums">
                    {archiveVotes.mvpWinner.voteCount} 票
                  </p>
                </div>
              </>
            ) : (
              <span className="text-xs text-[#86868B]">当周 MVP 暂无得票</span>
            )}
          </div>

          <div className="bg-[#1D2432] text-white rounded-[18px] px-3 py-3 flex items-center gap-2.5">
            {archiveVotes.darkestWinner ? (
              <>
                <PlayerAvatar
                  nickname={archiveVotes.darkestWinner.nickname}
                  jerseyNumber={archiveVotes.darkestWinner.jerseyNumber}
                  avatarBg={archiveVotes.darkestWinner.avatarBg}
                  avatarPreset={archiveVotes.darkestWinner.avatarPreset}
                  size="sm"
                  shape="circle"
                />
                <div className="min-w-0">
                  <span className="text-[10.5px] font-semibold text-white/65 block leading-none">
                    当周最黑
                  </span>
                  <p className="text-[13.5px] font-semibold text-white truncate mt-1">
                    {archiveVotes.darkestWinner.nickname}
                  </p>
                  <p className="text-[11px] text-white/70 tabular-nums">
                    {archiveVotes.darkestWinner.voteCount} 票
                  </p>
                </div>
              </>
            ) : (
              <span className="text-xs text-white/65">当周最黑暂无得票</span>
            )}
          </div>
        </section>
      )}

      {/* Top 3 Live Leaders Podium Strip (#2 left, #1 center elevated, #3 right) */}
      {topLeaders.length > 0 && (
        <section
          aria-label={isMvp ? '周最佳领先前三' : '周最黑领先前三'}
          className="grid grid-cols-3 gap-2 items-end"
        >
          {podiumSlots.map(({ rank, item }) => {
            if (!item) {
              return (
                <div
                  key={`empty-${rank}`}
                  className={`bg-white/65 rounded-[18px] border border-dashed border-[#D2D2D7] px-2 flex flex-col items-center justify-center text-center ${
                    rank === 1 ? 'py-4 min-h-[144px]' : 'py-3 min-h-[126px]'
                  }`}
                >
                  <span className="font-score text-sm font-bold text-[#AEAEB2]">NO.{rank}</span>
                  <span className="text-[11px] text-[#AEAEB2] mt-1">虚位以待</span>
                </div>
              );
            }
            const isLeader = rank === 1;
            return (
              <button
                key={item.playerId}
                type="button"
                onClick={() => (!isArchiveMode ? onSelectPlayer(item.playerId) : undefined)}
                className={`rounded-[18px] px-2.5 flex flex-col items-center text-center transition-all ${
                  isLeader ? 'py-4' : 'py-3'
                } ${
                  isLeader
                    ? isMvp
                      ? 'bg-white ring-1 ring-[#C60100]/35 shadow-[0_4px_16px_rgba(198,1,0,0.08)]'
                      : 'bg-[#1D2432] text-white shadow-[0_4px_16px_rgba(15,23,42,0.18)]'
                    : 'bg-white ring-1 ring-black/[0.05]'
                }`}
              >
                <span
                  className={`font-score text-xs font-extrabold leading-none mb-2 ${
                    isLeader
                      ? isMvp
                        ? 'text-[#C60100]'
                        : 'text-[#FCD34D]'
                      : 'text-[#86868B]'
                  }`}
                >
                  NO.{rank}
                </span>
                <PlayerAvatar
                  nickname={item.nickname}
                  jerseyNumber={item.jerseyNumber}
                  avatarBg={item.avatarBg}
                  avatarPreset={item.avatarPreset}
                  role={item.role}
                  size={isLeader ? 'md' : 'sm'}
                  shape="circle"
                />
                <span
                  className={`text-[12.5px] font-semibold truncate w-full mt-1.5 ${
                    isLeader && !isMvp ? 'text-white' : 'text-[#1D1D1F]'
                  }`}
                >
                  {item.nickname}
                </span>
                <span
                  className={`text-[16px] font-medium tabular-nums leading-tight mt-0.5 ${
                    isLeader
                      ? isMvp
                        ? 'text-[#C60100]'
                        : 'text-[#FCD34D]'
                      : isMvp
                        ? 'text-[#C60100]'
                        : 'text-[#1D2432]'
                  }`}
                >
                  {item.voteCount} 票
                </span>
              </button>
            );
          })}
        </section>
      )}

      {/* Candidate List with Vote Bars & Inline Vote Button */}
      <section
        aria-label={isMvp ? '周最佳候选球手列表' : '周最黑候选球手列表'}
        className="bg-white rounded-[20px] ring-1 ring-black/[0.05] shadow-[0_2px_10px_rgba(0,0,0,0.025)] divide-y divide-black/[0.05] overflow-hidden"
      >
        {candidates.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs text-[#86868B]">
            暂无可参与票选的在册球手
          </div>
        ) : (
          candidates.map((cand, idx) => {
            const isVoted = myVotedPlayerId === cand.playerId;
            const isOpposite = myOppositePlayerId === cand.playerId;
            const barWidth =
              maxVotes > 0 && cand.voteCount > 0
                ? Math.max(8, Math.round((cand.voteCount / maxVotes) * 100))
                : 0;
            const percent =
              totalVotes > 0 ? Math.round((cand.voteCount / totalVotes) * 100) : 0;
            const isBusy = submittingPlayerId === cand.playerId;

            return (
              <div
                key={cand.playerId}
                data-testid={`weekly-vote-row-${cand.playerId}`}
                className={`px-3.5 py-3 transition-colors ${
                  isVoted
                    ? isMvp
                      ? 'bg-[#FFF8F8]'
                      : 'bg-[#F8FAFC]'
                    : 'hover:bg-[#FAFBFD]'
                }`}
              >
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span className="w-5 text-center font-score text-[15px] font-bold text-[#86868B] tabular-nums shrink-0">
                      {idx + 1}
                    </span>

                    <button
                      type="button"
                      onClick={() => (!isArchiveMode ? onViewActivity(cand.playerId) : undefined)}
                      aria-label={`查看 ${cand.nickname} 资料`}
                      className="shrink-0 rounded-full active:scale-95 transition-transform"
                    >
                      <PlayerAvatar
                        nickname={cand.nickname}
                        jerseyNumber={cand.jerseyNumber}
                        avatarBg={cand.avatarBg}
                        avatarPreset={cand.avatarPreset}
                        role={cand.role}
                        size="sm"
                        shape="circle"
                      />
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            !isArchiveMode ? onSelectPlayer(cand.playerId) : undefined
                          }
                          className="text-[14px] font-semibold text-[#1D1D1F] truncate hover:text-[#C60100] transition-colors"
                        >
                          {cand.nickname}
                        </button>
                        <span className="text-[11px] font-score text-[#AEAEB2] shrink-0">
                          #{cand.jerseyNumber}
                        </span>
                        {cand.averageScore !== null && (
                          <span className="text-[11px] text-[#86868B] tabular-nums shrink-0">
                            · 均分 {cand.averageScore.toFixed(1)}
                          </span>
                        )}
                        {isOpposite && (
                          <span className="text-[10.5px] text-[#86868B] shrink-0">
                            · {isMvp ? '已投最黑' : '已投最佳'}
                          </span>
                        )}
                      </div>

                      {/* Vote progress bar + count */}
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="flex-1 h-[5px] rounded-full bg-[#F1F2F6] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              isMvp ? 'bg-[#C60100]' : 'bg-[#334155]'
                            }`}
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                        <span className="text-[11.5px] font-medium text-[#4B5563] tabular-nums shrink-0 min-w-[54px] text-right">
                          {cand.voteCount}票
                          {totalVotes > 0 ? ` (${percent}%)` : ''}
                        </span>
                      </div>

                      {/* Public Voters Row (only shown when super-admin enables weeklyVotePublic) */}
                      {isPublic && cand.voters && cand.voters.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setVotersModalTarget({ candidate: cand, category })}
                          className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-[#6E6E73] hover:text-[#1D1D1F] active:opacity-70 transition-opacity max-w-full"
                        >
                          <div className="flex -space-x-1.5 shrink-0">
                            {cand.voters.slice(0, 4).map((v) => (
                              <span
                                key={v.userId}
                                className="inline-block rounded-full ring-1 ring-white"
                              >
                                <PlayerAvatar
                                  nickname={v.nickname}
                                  jerseyNumber={v.jerseyNumber}
                                  avatarBg={v.avatarBg}
                                  avatarPreset={v.avatarPreset}
                                  size="xs"
                                  shape="circle"
                                />
                              </span>
                            ))}
                          </div>
                          <span className="truncate">
                            {cand.voters
                              .slice(0, 3)
                              .map((v) => v.nickname)
                              .join('、')}
                            {cand.voters.length > 3 ? ` 等${cand.voters.length}人` : ''}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Action button (hidden in archive mode) */}
                  {!isArchiveMode && (
                    <button
                      type="button"
                      data-testid={`weekly-vote-btn-${cand.playerId}`}
                      disabled={isBusy || (!isOpen && !isVoted)}
                      onClick={() => void handleVote(cand)}
                      className={`min-h-[38px] min-w-[68px] px-3 rounded-xl text-[12.5px] font-semibold inline-flex items-center justify-center gap-1 shrink-0 transition-all active:scale-95 disabled:opacity-45 cursor-pointer ${
                        isVoted
                          ? isMvp
                            ? 'bg-[#C60100] text-white'
                            : 'bg-[#1D2432] text-white'
                          : isOpposite
                            ? 'bg-[#F5F5F7] text-[#AEAEB2]'
                            : isMvp
                              ? 'bg-[#FEF0F0] text-[#C60100] hover:bg-[#FDE2E2]'
                              : 'bg-[#F1F5F9] text-[#1E293B] hover:bg-[#E2E8F0]'
                      }`}
                    >
                      {isBusy ? (
                        <span>...</span>
                      ) : isVoted ? (
                        <>
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          <span>已投</span>
                        </>
                      ) : !isOpen ? (
                        <span>未开放</span>
                      ) : (
                        <span>投他</span>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* Public Voter Details Sheet (strictly BottomSheetModal, NO X close button) */}
      {votersModalTarget && (
        <BottomSheetModal
          ariaLabel={`${votersModalTarget.candidate.nickname} 投票明细`}
          zIndexClass="z-[70]"
          onClose={() => setVotersModalTarget(null)}
        >
          <div className="space-y-3.5">
            <div>
              <h3 className="text-[16px] font-bold text-[#141518]">
                投给「{votersModalTarget.candidate.nickname}」的球友
              </h3>
              <p className="text-[12px] text-[#6B7280] mt-0.5 tabular-nums">
                {votersModalTarget.category === 'mvp' ? '周最佳 MVP' : '周最黑'} · 共{' '}
                {votersModalTarget.candidate.voters?.length ?? 0} 人投票
              </p>
            </div>

            <div className="max-h-[46dvh] overflow-y-auto app-scroll divide-y divide-[#F1F2F6] rounded-2xl border border-[#ECEEF2] bg-[#FAFBFD]">
              {(votersModalTarget.candidate.voters ?? []).map((v) => (
                <button
                  key={v.userId}
                  type="button"
                  onClick={() => {
                    setVotersModalTarget(null);
                    onViewActivity(v.userId);
                  }}
                  className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left hover:bg-white active:opacity-75 transition-colors cursor-pointer"
                >
                  <PlayerAvatar
                    nickname={v.nickname}
                    jerseyNumber={v.jerseyNumber}
                    avatarBg={v.avatarBg}
                    avatarPreset={v.avatarPreset}
                    size="xs"
                    shape="circle"
                  />
                  <span className="text-[13.5px] font-semibold text-[#141518] truncate">
                    {v.nickname}
                  </span>
                  <span className="text-[11px] font-score text-[#9CA3AF] shrink-0">
                    #{v.jerseyNumber}
                  </span>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setVotersModalTarget(null)}
              className="w-full min-h-[44px] rounded-xl bg-[#F5F5F7] hover:bg-[#EAECEF] text-sm font-semibold text-[#141518] transition-colors"
            >
              关闭
            </button>
          </div>
        </BottomSheetModal>
      )}
    </div>
  );
};
