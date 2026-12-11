import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Crown,
  Dices,
  RefreshCw,
  Shuffle,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import { api } from '../lib/api';
import type { ShowToastFn } from '../lib/toast';
import {
  canManageRoom,
  getRoomAllStarterMembers,
  getRoomTeamCount,
  getRoomTeamLabel,
  getRoomTeams,
  getRoomTotalStarterSlots,
  isUserInBallSpinPool,
  ROOM_MODE_CONFIGS,
} from '../shared/scoring';
import type {
  BootstrapResponse,
  MatchRoom,
  PublicPlayer,
  RoomBallSpinReveal,
} from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
import { PlayerAvatar } from './PlayerAvatar';

interface HalfCourtBallSpinModalProps {
  room: MatchRoom;
  currentUser: PublicPlayer | null;
  onClose: () => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: ShowToastFn;
  onRequireAuth: () => void;
}

const BasketballGraphic: React.FC<{ spinning: boolean; size?: 'md' | 'lg' }> = ({
  spinning,
  size = 'lg',
}) => {
  const dim = size === 'lg' ? 'w-20 h-20' : 'w-14 h-14';
  return (
    <div className="relative flex items-center justify-center">
      <div
        className={`absolute inset-0 rounded-full blur-xl transition-opacity duration-300 ${
          spinning ? 'bg-[#C60100]/30 opacity-100 scale-110' : 'bg-[#EA580C]/15 opacity-70'
        }`}
      />
      <svg
        viewBox="0 0 80 80"
        aria-hidden="true"
        className={`${dim} relative z-10 drop-shadow-md transition-transform ${
          spinning ? 'animate-spin' : ''
        }`}
        style={spinning ? { animationDuration: '520ms' } : undefined}
      >
        <defs>
          <radialGradient id="yqhp-ball-grad" cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#FB923C" />
            <stop offset="55%" stopColor="#EA580C" />
            <stop offset="100%" stopColor="#9A3412" />
          </radialGradient>
        </defs>
        <circle cx="40" cy="40" r="36" fill="url(#yqhp-ball-grad)" stroke="#7C2D12" strokeWidth="2.5" />
        <path d="M40 4 V76" stroke="#431407" strokeWidth="2.4" fill="none" />
        <path d="M4 40 H76" stroke="#431407" strokeWidth="2.4" fill="none" />
        <path
          d="M15 15 C30 28, 30 52, 15 65"
          stroke="#431407"
          strokeWidth="2.4"
          fill="none"
        />
        <path
          d="M65 15 C50 28, 50 52, 65 65"
          stroke="#431407"
          strokeWidth="2.4"
          fill="none"
        />
        <ellipse cx="28" cy="24" rx="8" ry="4.5" fill="rgba(255,255,255,0.22)" transform="rotate(-24 28 24)" />
      </svg>
    </div>
  );
};

export const HalfCourtBallSpinModal: React.FC<HalfCourtBallSpinModalProps> = ({
  room,
  currentUser,
  onClose,
  onDataUpdate,
  onToast,
  onRequireAuth,
}) => {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [isSpinningVisual, setIsSpinningVisual] = useState(false);
  const [recentReveals, setRecentReveals] = useState<RoomBallSpinReveal[] | null>(null);
  const [revealedCount, setRevealedCount] = useState(0);
  const [myClaimReveal, setMyClaimReveal] = useState<RoomBallSpinReveal | null>(null);
  const spinTimerRef = useRef<number | null>(null);
  const revealIntervalRef = useRef<number | null>(null);

  const canManage = canManageRoom(currentUser, room);
  const isSpectator = currentUser?.role === 'spectator';
  const cfg = ROOM_MODE_CONFIGS[room.mode];
  const teamCount = getRoomTeamCount(room);
  const totalSlots = getRoomTotalStarterSlots(room);
  const roomTeams = useMemo(() => getRoomTeams(room), [room]);
  const starters = useMemo(() => getRoomAllStarterMembers(room), [room]);

  const ballSpin = room.ballSpin;
  const phase = ballSpin?.phase ?? 'assigned';
  const pool = ballSpin?.pool ?? [];
  const spinCount = ballSpin?.spinCount ?? 0;

  const totalParticipants = starters.length + pool.length;
  const userInPool = isUserInBallSpinPool(room, currentUser?.id);
  const userStarterTeam = useMemo(() => {
    if (!currentUser) return null;
    for (const team of roomTeams) {
      const idx = team.members.findIndex((m) => m?.userId === currentUser.id);
      if (idx !== -1) {
        return { team, slotIndex: idx };
      }
    }
    return null;
  }, [roomTeams, currentUser]);

  const clearTimers = () => {
    if (spinTimerRef.current !== null) {
      window.clearTimeout(spinTimerRef.current);
      spinTimerRef.current = null;
    }
    if (revealIntervalRef.current !== null) {
      window.clearInterval(revealIntervalRef.current);
      revealIntervalRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, []);

  // Poll every 3s while self-spin is active so teammates see live draws quickly
  useEffect(() => {
    if (phase !== 'spinning_self') return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (isSpinningVisual || busyAction) return;
      api
        .bootstrap()
        .then((next) => {
          onDataUpdate(next);
        })
        .catch(() => {
          // ignore transient poll failure
        });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [phase, isSpinningVisual, busyAction, onDataUpdate]);

  const handleSkipAnimation = () => {
    clearTimers();
    setIsSpinningVisual(false);
    if (recentReveals) {
      setRevealedCount(recentReveals.length);
    }
  };

  const handleJoinPool = async () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setBusyAction('join');
    try {
      const next = await api.joinBallSpinPool(room.id);
      onDataUpdate(next);
      onToast('已加入待分组大池，等待转球分队');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加入大池失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleEnterCollecting = async () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setBusyAction('collect');
    try {
      const next = await api.enterBallSpinCollecting(room.id);
      onDataUpdate(next);
      setRecentReveals(null);
      setMyClaimReveal(null);
      onToast('已将当前球手收拢至待分组大池');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '切换待分组大池失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSpinAll = async () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    clearTimers();
    setBusyAction('spin-all');
    setIsSpinningVisual(true);
    setMyClaimReveal(null);
    setRecentReveals(null);
    setRevealedCount(0);

    const spinStartedAt = Date.now();
    try {
      const res = await api.executeBallSpinAll(room.id);
      const elapsed = Date.now() - spinStartedAt;
      const waitMs = Math.max(0, 1050 - elapsed);
      const reveals = res.reveals ?? [];

      spinTimerRef.current = window.setTimeout(() => {
        onDataUpdate(res);
        setIsSpinningVisual(false);
        setBusyAction(null);
        setRecentReveals(reveals);
        if (reveals.length === 0) {
          setRevealedCount(0);
          return;
        }
        setRevealedCount(1);
        let current = 1;
        revealIntervalRef.current = window.setInterval(() => {
          current += 1;
          setRevealedCount(current);
          if (current >= reveals.length) {
            if (revealIntervalRef.current !== null) {
              window.clearInterval(revealIntervalRef.current);
              revealIntervalRef.current = null;
            }
          }
        }, 120);
        onToast(`转球分组完成！共 ${reveals.length} 人已随机入队`);
      }, waitMs);
    } catch (err) {
      clearTimers();
      setIsSpinningVisual(false);
      setBusyAction(null);
      onToast(err instanceof Error ? err.message : '转球分组失败');
    }
  };

  const handleStartSelfSpin = async () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setBusyAction('start-self');
    setRecentReveals(null);
    setMyClaimReveal(null);
    try {
      const next = await api.startBallSpinSelf(room.id);
      onDataUpdate(next);
      onToast('已开启全员自抽转球！各位球手可点击转球抽队');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '开启全员自抽失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleClaimSelfSpin = async () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    clearTimers();
    setBusyAction('claim-self');
    setIsSpinningVisual(true);
    const spinStartedAt = Date.now();
    try {
      const res = await api.claimBallSpinSelf(room.id);
      const elapsed = Date.now() - spinStartedAt;
      const waitMs = Math.max(0, 760 - elapsed);
      spinTimerRef.current = window.setTimeout(() => {
        onDataUpdate(res);
        setIsSpinningVisual(false);
        setBusyAction(null);
        if (res.reveal) {
          setMyClaimReveal(res.reveal);
          const teamLabel = getRoomTeamLabel(res.reveal.team, teamCount);
          onToast(`转球落定！你抽中了 ${teamLabel} ${res.reveal.slotIndex + 1}号位`);
        }
      }, waitMs);
    } catch (err) {
      clearTimers();
      setIsSpinningVisual(false);
      setBusyAction(null);
      onToast(err instanceof Error ? err.message : '转球抽队失败');
    }
  };

  const handleAutoAssignRemaining = async () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    clearTimers();
    setBusyAction('auto-assign');
    setIsSpinningVisual(true);
    const spinStartedAt = Date.now();
    try {
      const res = await api.autoAssignRemainingBallSpin(room.id);
      const elapsed = Date.now() - spinStartedAt;
      const waitMs = Math.max(0, 700 - elapsed);
      spinTimerRef.current = window.setTimeout(() => {
        onDataUpdate(res);
        setIsSpinningVisual(false);
        setBusyAction(null);
        const count = res.reveals?.length ?? 0;
        onToast(count > 0 ? `已代转剩余 ${count} 人，全员分组完成` : '分组已完成');
      }, waitMs);
    } catch (err) {
      clearTimers();
      setIsSpinningVisual(false);
      setBusyAction(null);
      onToast(err instanceof Error ? err.message : '代转失败');
    }
  };

  const isAnimatingReveals =
    recentReveals !== null && revealedCount < recentReveals.length;

  const participantList = phase === 'collecting' ? pool : starters;
  const canStartSpin = totalParticipants >= 2;
  const selfSpinDoneCount = starters.length;
  const selfSpinTotalCount = starters.length + pool.length;
  const selfSpinPercent =
    selfSpinTotalCount > 0
      ? Math.round((selfSpinDoneCount / selfSpinTotalCount) * 100)
      : 0;

  return (
    <BottomSheetModal
      ariaLabel={`${room.title} 半场线上转球分组`}
      onClose={onClose}
      dismissDisabled={isSpinningVisual}
      panelClassName="w-full max-w-[480px] max-h-[90dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2.5 pb-6 shadow-2xl flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div
        data-sheet-drag-zone="true"
        className="flex items-start justify-between gap-2 pb-3 border-b border-[#F0F2F5] shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <h2 className="text-[17px] font-bold text-[#1D1D1F] truncate">
              半场转球分组
            </h2>
            <span className="px-2 py-0.5 rounded-md bg-[#F5F5F7] text-[#4B5563] text-[11px] font-semibold tabular-nums">
              {cfg.shortLabel} · {teamCount}队
            </span>
            {spinCount > 0 && (
              <span className="px-2 py-0.5 rounded-md bg-[#FEF2F2] text-[#C60100] text-[11px] font-bold tabular-nums">
                已转球 {spinCount} 次
              </span>
            )}
          </div>
          <p className="text-xs text-[#6B7280] mt-0.5 truncate">
            {room.title} · 半场无队长 · 系统均衡随机分队
          </p>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pt-4 pb-2 space-y-4">
        {/* Central Spin Stage */}
        <div className="rounded-2xl bg-[#F5F5F7] border border-black/[0.05] px-4 py-5 flex flex-col items-center text-center">
          <BasketballGraphic spinning={isSpinningVisual} />

          <div className="mt-3 space-y-1">
            {isSpinningVisual ? (
              <>
                <p className="text-[15px] font-bold text-[#1D1D1F]">
                  {busyAction === 'claim-self'
                    ? '转球中，正在为你抽取队伍...'
                    : '篮球旋转中，正在均衡打散分队...'}
                </p>
                <p className="text-xs text-[#6B7280]">
                  各队人数自动均衡，不设队长，落定即同步全场
                </p>
              </>
            ) : phase === 'collecting' ? (
              <>
                <p className="text-[15px] font-bold text-[#1D1D1F] tabular-nums">
                  待分组大池已集合 {pool.length} / {totalSlots} 人
                </p>
                <p className="text-xs text-[#6B7280]">
                  {canStartSpin
                    ? '房主可一键全员转球，也可开启全员自抽各自转球入队'
                    : '至少集合 2 名球手即可开启线上转球分组'}
                </p>
              </>
            ) : phase === 'spinning_self' ? (
              <>
                <p className="text-[15px] font-bold text-[#1D1D1F] tabular-nums">
                  全员自抽进行中 · 已转 {selfSpinDoneCount}/{selfSpinTotalCount} 人
                </p>
                <p className="text-xs text-[#6B7280]">
                  {userInPool
                    ? '轮到你啦！点击下方转球按钮抽取你的半场队伍'
                    : pool.length > 0
                      ? `还有 ${pool.length} 位球手尚未转球，房主可直接代转剩余人员`
                      : '全员已转球完毕！'}
                </p>
              </>
            ) : (
              <>
                <p className="text-[15px] font-bold text-[#1D1D1F]">
                  {spinCount > 0 ? `第 ${spinCount} 次转球阵容已落定` : '半场阵容就绪'}
                </p>
                <p className="text-xs text-[#6B7280]">
                  开打前房主随时可以重新转球洗牌，转球次数全场透明公示
                </p>
              </>
            )}
          </div>

          {isAnimatingReveals && (
            <button
              type="button"
              onClick={handleSkipAnimation}
              className="mt-2.5 px-3 py-1 rounded-lg bg-white border border-[#E5E7EB] text-xs font-medium text-[#4B5563] hover:text-[#1D1D1F]"
            >
              跳过揭晓动画
            </button>
          )}

          {/* Self-Spin Claim Banner / CTA */}
          {!isSpinningVisual && phase === 'spinning_self' && userInPool && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={handleClaimSelfSpin}
              className="mt-4 w-full min-h-[46px] px-4 rounded-xl bg-[#C60100] hover:bg-[#A00100] active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-all disabled:opacity-60"
            >
              <Dices className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>点击转球，抽取我的队伍</span>
            </button>
          )}

          {/* Newly Claimed Self-Spin Result Highlight */}
          {!isSpinningVisual && myClaimReveal && (
            <div className="mt-3 w-full rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 flex items-center justify-center gap-2 text-xs font-bold text-[#C60100]">
              <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                转球命中！你加入了 {getRoomTeamLabel(myClaimReveal.team, teamCount)}{' '}
                {myClaimReveal.slotIndex + 1}号位
              </span>
            </div>
          )}

          {/* Already Spun Self-Spin Badge */}
          {!isSpinningVisual &&
            phase === 'spinning_self' &&
            !userInPool &&
            !myClaimReveal &&
            userStarterTeam && (
              <div className="mt-3 w-full rounded-xl bg-white border border-[#E5E7EB] px-3.5 py-2 flex items-center justify-center gap-1.5 text-xs font-semibold text-[#1D1D1F]">
                <CheckCircle2 className="w-4 h-4 text-[#0F766E] shrink-0" aria-hidden="true" />
                <span>
                  你已落位{' '}
                  <span className={userStarterTeam.team.theme.text}>
                    {userStarterTeam.team.label} {userStarterTeam.slotIndex + 1}号位
                  </span>
                </span>
              </div>
            )}

          {/* Non-member join pool CTA in collecting phase */}
          {!isSpinningVisual &&
            phase === 'collecting' &&
            !userInPool &&
            !userStarterTeam &&
            !isSpectator &&
            pool.length < totalSlots && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={handleJoinPool}
                className="mt-4 w-full min-h-[44px] px-4 rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                <UserPlus className="w-4 h-4" aria-hidden="true" />
                <span>{busyAction === 'join' ? '加入中...' : '加入待分组大池'}</span>
              </button>
            )}
        </div>

        {/* Self-Spin Progress Bar */}
        {phase === 'spinning_self' && selfSpinTotalCount > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#374151]">自抽转球进度</span>
              <span className="font-bold text-[#1D1D1F] tabular-nums">
                {selfSpinDoneCount} / {selfSpinTotalCount} 人 ({selfSpinPercent}%)
              </span>
            </div>
            <div className="h-2 rounded-full bg-[#ECEEF2] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#C60100] transition-all duration-300"
                style={{ width: `${selfSpinPercent}%` }}
              />
            </div>
            {(ballSpin?.selfSpinReveals?.length ?? 0) > 0 && (
              <div className="pt-1 flex flex-wrap gap-1.5">
                {(ballSpin?.selfSpinReveals ?? [])
                  .slice(-4)
                  .reverse()
                  .map((rev) => (
                    <span
                      key={`${rev.userId}-${rev.revealedAt}`}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FAFBFD] border border-[#E6E8EC] text-[11px] text-[#4B5563]"
                    >
                      <span className="font-semibold text-[#1D1D1F] max-w-[72px] truncate">
                        {rev.nickname}
                      </span>
                      <span className="text-[#9CA3AF]">→</span>
                      <span className="font-bold text-[#C60100]">
                        {getRoomTeamLabel(rev.team, teamCount)}
                      </span>
                    </span>
                  ))}
              </div>
            )}
          </div>
        )}

        {/* Pool Members Section (in collecting or spinning_self when pool has members) */}
        {(phase === 'collecting' || (phase === 'spinning_self' && pool.length > 0)) && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#374151] flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#6B7280]" aria-hidden="true" />
                <span>
                  {phase === 'collecting'
                    ? `待分组球手 (${pool.length}/${totalSlots})`
                    : `尚未转球 (${pool.length})`}
                </span>
              </span>
              {phase === 'collecting' && pool.length < totalSlots && (
                <span className="text-[11px] text-[#86868B] tabular-nums">
                  还可进 {totalSlots - pool.length} 人
                </span>
              )}
            </div>

            {pool.length === 0 ? (
              <p className="text-xs text-[#9CA3AF] py-3 text-center rounded-xl bg-[#FAFBFD] border border-dashed border-[#E5E7EB]">
                暂无球手在待分组池中
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {pool.map((member) => {
                  const isMe = member.userId === currentUser?.id;
                  const isHost = member.userId === room.creatorId;
                  return (
                    <div
                      key={member.userId}
                      className={`px-2.5 py-2 rounded-xl border flex items-center gap-2 ${
                        isMe
                          ? 'bg-[#FEF2F2]/60 border-[#FCA5A5]'
                          : 'bg-white border-[#E6E8EC]'
                      }`}
                    >
                      <PlayerAvatar
                        nickname={member.nickname}
                        jerseyNumber={member.jerseyNumber}
                        avatarBg={member.avatarBg}
                        avatarPreset={member.avatarPreset}
                        role={member.role}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <p className="text-xs font-semibold text-[#1D1D1F] truncate">
                            {member.nickname}
                          </p>
                          {isHost && (
                            <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-[#FFF7ED] border border-[#FDBA74] text-[#C2410C] text-[9px] font-bold leading-none shrink-0">
                              <Crown className="w-2.5 h-2.5" aria-hidden="true" />
                              房主
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-[#86868B] leading-none mt-0.5">
                          {isMe ? '我 · 待转球' : '待转球'}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Live Team Rosters (shown in spinning_self and assigned phases) */}
        {phase !== 'collecting' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#374151]">
                {phase === 'spinning_self' ? '实时分队落位' : '当前分队结果'}
              </span>
              <span className="text-[11px] text-[#86868B] tabular-nums">
                已落位 {starters.length}/{totalSlots} 人
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {roomTeams.map((team) => {
                const filledMembers = team.members.filter(Boolean);
                return (
                  <div
                    key={team.slot}
                    className="rounded-xl bg-[#FAFBFD] border border-[#E6E8EC] p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold ${team.theme.text}`}>
                        {team.label}
                      </span>
                      <span className="text-[11px] font-semibold text-[#6B7280] tabular-nums">
                        {filledMembers.length}/{room.teamSize}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {team.members.map((member, slotIdx) => {
                        if (!member) {
                          return (
                            <div
                              key={`${team.slot}-empty-${slotIdx}`}
                              className="h-9 rounded-lg border border-dashed border-[#E5E7EB] bg-white/70 flex items-center justify-center text-[11px] text-[#9CA3AF]"
                            >
                              待转入
                            </div>
                          );
                        }
                        const revealIdx = recentReveals
                          ? recentReveals.findIndex((r) => r.userId === member.userId)
                          : -1;
                        const hiddenByReveal =
                          recentReveals !== null &&
                          revealIdx !== -1 &&
                          revealIdx >= revealedCount;
                        const isMe = member.userId === currentUser?.id;

                        if (hiddenByReveal) {
                          return (
                            <div
                              key={`${team.slot}-pending-${slotIdx}`}
                              className="h-9 rounded-lg border border-dashed border-[#FCA5A5] bg-[#FEF2F2]/40 flex items-center justify-center text-[11px] font-medium text-[#C60100] animate-pulse"
                            >
                              揭晓中...
                            </div>
                          );
                        }

                        return (
                          <div
                            key={`${team.slot}-${member.userId}`}
                            className={`px-2 py-1.5 rounded-lg border flex items-center gap-2 transition-all ${
                              isMe
                                ? `bg-white ${team.theme.meBorder}`
                                : 'bg-white border-[#E6E8EC]'
                            }`}
                          >
                            <PlayerAvatar
                              nickname={member.nickname}
                              jerseyNumber={member.jerseyNumber}
                              avatarBg={member.avatarBg}
                              avatarPreset={member.avatarPreset}
                              role={member.role}
                              size="sm"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-[#1D1D1F] truncate">
                                {member.nickname}
                              </p>
                              <p className="text-[10px] text-[#86868B] leading-none mt-0.5">
                                {isMe ? '我' : `${slotIdx + 1}号位`}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Host / Admin Controls */}
        {canManage && (
          <div className="rounded-2xl bg-[#FAFBFD] border border-[#E6E8EC] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#1D1D1F]">房主转球控制</span>
              <span className="text-[11px] text-[#86868B] tabular-nums">
                当前共 {totalParticipants} 人参与
              </span>
            </div>

            {phase === 'spinning_self' ? (
              <div className="space-y-2">
                {pool.length > 0 && (
                  <button
                    type="button"
                    disabled={Boolean(busyAction) || isSpinningVisual}
                    onClick={handleAutoAssignRemaining}
                    className="w-full min-h-[44px] px-4 rounded-xl bg-[#1D1D1F] hover:bg-[#111214] text-white text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors"
                  >
                    <Shuffle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {busyAction === 'auto-assign'
                        ? '正在代转...'
                        : `代转剩余 ${pool.length} 人`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={Boolean(busyAction) || isSpinningVisual}
                  onClick={handleEnterCollecting}
                  className="w-full min-h-[40px] px-4 rounded-xl bg-white border border-[#DCE0E6] text-xs font-semibold text-[#4B5563] hover:text-[#1D1D1F] disabled:opacity-50"
                >
                  取消自抽并收拢回待分组大池
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={!canStartSpin || Boolean(busyAction) || isSpinningVisual}
                  onClick={handleSpinAll}
                  className="w-full min-h-[46px] px-4 rounded-xl bg-[#C60100] hover:bg-[#A00100] active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-2 transition-all disabled:opacity-45"
                >
                  <RefreshCw
                    className={`w-4 h-4 shrink-0 ${busyAction === 'spin-all' ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>
                    {phase === 'assigned' && spinCount > 0
                      ? '一键重新全员转球'
                      : '房主一键全员转球'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!canStartSpin || Boolean(busyAction) || isSpinningVisual}
                  onClick={handleStartSelfSpin}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-white border border-[#1D1D1F] text-[#1D1D1F] hover:bg-[#F5F5F7] text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-45"
                >
                  <Dices className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {phase === 'assigned' ? '开启全员自抽重分' : '开启全员自抽转球'}
                  </span>
                </button>

                {phase === 'assigned' && participantList.length > 0 && (
                  <button
                    type="button"
                    disabled={Boolean(busyAction) || isSpinningVisual}
                    onClick={handleEnterCollecting}
                    className="w-full min-h-[38px] px-3 rounded-xl text-xs font-medium text-[#6B7280] hover:text-[#1D1D1F] hover:bg-white transition-colors disabled:opacity-45"
                  >
                    收拢全员至待分组大池（等人齐再转）
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Close Action */}
      <div className="pt-3 border-t border-[#F0F2F5] shrink-0">
        <button
          type="button"
          disabled={isSpinningVisual}
          onClick={onClose}
          className="w-full min-h-[44px] rounded-xl bg-[#F5F5F7] hover:bg-[#ECEEF2] text-sm font-semibold text-[#1D1D1F] transition-colors disabled:opacity-50"
        >
          {phase === 'assigned' && spinCount > 0 ? '完成查看阵容' : '关闭'}
        </button>
      </div>
    </BottomSheetModal>
  );
};
