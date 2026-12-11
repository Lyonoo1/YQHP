import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Dices, Link2, Lock, Search, UserPlus, UtensilsCrossed } from 'lucide-react';
import { api } from '../lib/api';
import { usePageView } from '../lib/track';
import { copyTextToClipboard, getAppShareBaseUrl } from '../lib/clipboard';
import {
  buildDiningInviteLink,
  buildRoomInviteLink,
  canManageRoom,
  formatDiningInviteShareText,
  formatDiningOpenInviteShareText,
  formatRoomInviteShareText,
  getAvailableSlotsForTeam,
  getMemberRoomTeam,
  getRoomAllStarterMembers,
  getRoomStarterTeamSlots,
  getRoomTeamCount,
  getRoomTeamLabel,
  getRoomTeamTextColor,
  getRoomTotalStarterSlots,
  isDiningRoom,
  isHalfCourtBallSpinEligible,
  isRosterUser,
  isUserInBallSpinPool,
} from '../shared/scoring';
import type {
  BootstrapResponse,
  MatchRoom,
  PublicPlayer,
  RoomTeamSlot,
} from '../shared/types';
import { PlayerAvatar } from './PlayerAvatar';
import { BottomSheetModal } from './BottomSheetModal';

interface RoomInviteModalProps {
  room: MatchRoom | null;
  initialTeam: RoomTeamSlot;
  players: PublicPlayer[];
  spectators?: PublicPlayer[];
  currentUser: PublicPlayer | null;
  onClose: () => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
}

export const RoomInviteModal: React.FC<RoomInviteModalProps> = ({
  room,
  initialTeam,
  players,
  spectators = [],
  currentUser,
  onClose,
  onDataUpdate,
  onToast,
}) => {
  const [targetTeam, setTargetTeam] = useState<RoomTeamSlot>(initialTeam);
  const [query, setQuery] = useState('');
  const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const addBusyKey = (key: string) => {
    setBusyKeys((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const removeBusyKey = (key: string) => {
    setBusyKeys((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };

  useEffect(() => {
    if (room) {
      if (isDiningRoom(room)) {
        setTargetTeam('dining');
      } else {
        const starterSlots = getRoomStarterTeamSlots(room);
        const validOptions: RoomTeamSlot[] =
          room.benchLimit > 0
            ? [...starterSlots, 'bench_red', 'bench_blue']
            : starterSlots;
        const normalizedInitial: RoomTeamSlot =
          initialTeam === 'bench' ? 'bench_red' : initialTeam;
        if (validOptions.includes(normalizedInitial)) {
          setTargetTeam(normalizedInitial);
        } else {
          setTargetTeam('red');
        }
      }
      setQuery('');
      setCopiedKey(null);
      setBusyKeys(new Set());
    }
  }, [room?.id, initialTeam, room?.benchLimit, room?.teamCount]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const markCopied = (key: string) => {
    setCopiedKey(key);
    if (copyTimerRef.current) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey(null);
    }, 1800);
  };

  const filteredPlayers = useMemo(() => {
    if (!room) return [];
    const q = query.trim().toLowerCase();
    const diningRoom = isDiningRoom(room);
    const candidateMap = new Map<string, PublicPlayer>();
    for (const p of players) {
      candidateMap.set(p.id, p);
    }
    if (diningRoom) {
      for (const s of spectators) {
        if (!candidateMap.has(s.id)) {
          candidateMap.set(s.id, s);
        }
      }
    }
    return Array.from(candidateMap.values())
      .filter((p) => p.id !== currentUser?.id)
      .filter((p) => (diningRoom ? !p.hiddenFromRoster : isRosterUser(p)))
      .filter((p) => {
        if (!q) return true;
        return (
          p.nickname.toLowerCase().includes(q) ||
          p.account.toLowerCase().includes(q) ||
          (p.role !== 'spectator' && p.jerseyNumber.includes(q))
        );
      })
      .sort((a, b) => a.account.localeCompare(b.account));
  }, [players, spectators, currentUser?.id, query, room]);

  const isModalOpen = Boolean(
    room &&
      currentUser?.role !== 'spectator' &&
      !(isDiningRoom(room) && !canManageRoom(currentUser, room)),
  );

  usePageView('sheet_room_invite', { pageType: 'sheet', active: isModalOpen });

  if (!room) return null;
  if (currentUser?.role === 'spectator') return null;

  const dining = isDiningRoom(room);
  if (dining && !canManageRoom(currentUser, room)) {
    return null;
  }

  const isBallSpinCollecting =
    !dining && isHalfCourtBallSpinEligible(room) && room.ballSpin?.phase === 'collecting';
  const teamCount = dining ? 0 : getRoomTeamCount(room);
  const starterTeamOptions = dining ? [] : getRoomStarterTeamSlots(room);
  const teamOptions: RoomTeamSlot[] =
    room.benchLimit > 0 ? [...starterTeamOptions, 'bench_red', 'bench_blue'] : starterTeamOptions;
  const effectiveTeam: RoomTeamSlot = dining
    ? 'dining'
    : isBallSpinCollecting
      ? 'red'
      : teamOptions.includes(targetTeam)
        ? targetTeam
        : 'red';
  const teamLabelOf = (slot: RoomTeamSlot) => getRoomTeamLabel(slot, teamCount);

  const remainingSlots = isBallSpinCollecting
    ? Math.max(
        0,
        getRoomTotalStarterSlots(room) -
          getRoomAllStarterMembers(room).length -
          (room.ballSpin?.pool?.length ?? 0),
      )
    : getAvailableSlotsForTeam(room, effectiveTeam);
  const invites = room.invites ?? [];

  const handleSendInvite = async (targetPlayer: PublicPlayer) => {
    const key = `${targetPlayer.id}:invite`;
    addBusyKey(key);
    try {
      const next = await api.inviteToRoom(room.id, targetPlayer.id, effectiveTeam);
      onDataUpdate(next);
      onToast(
        dining
          ? `已向 ${targetPlayer.nickname} 发送约饭专属邀请，对方确认后可直接入局`
          : isBallSpinCollecting
            ? `已向 ${targetPlayer.nickname} 发送待分组大池邀请，等待对方确认`
            : `已向 ${targetPlayer.nickname} 发送加入${teamLabelOf(effectiveTeam)}邀请，等待对方确认`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    } finally {
      removeBusyKey(key);
    }
  };

  const handleCopyTeamLink = async () => {
    if (dining) return;
    const url = buildRoomInviteLink(getAppShareBaseUrl(), {
      roomId: room.id,
      team: effectiveTeam,
    });
    const shareText = formatRoomInviteShareText(room, url, {
      team: effectiveTeam,
      inviterNickname: currentUser?.nickname,
    });
    const ok = await copyTextToClipboard(shareText);
    markCopied('team');
    onToast(
      ok
        ? isBallSpinCollecting
          ? '已复制待分组大池邀请链接'
          : `已复制${teamLabelOf(effectiveTeam)}邀请链接`
        : '邀请链接已生成，请手动复制',
    );
  };

  const handleCopyDiningOpenLink = async () => {
    if (!dining) return;
    const key = 'dining-open-link';
    addBusyKey(key);
    try {
      const { token } = await api.getDiningOpenInviteLink(room.id);
      const url = buildDiningInviteLink(getAppShareBaseUrl(), token);
      const shareText = formatDiningOpenInviteShareText(room, url);
      const ok = await copyTextToClipboard(shareText);
      markCopied('dining-open');
      onToast(
        ok
          ? '已复制约饭公开邀请链接（所有人均可直接加入）'
          : '约饭公开邀请链接已生成，请手动复制',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '生成约饭链接失败');
    } finally {
      removeBusyKey(key);
    }
  };

  const handleCopyPlayerInviteLink = async (targetPlayer: PublicPlayer) => {
    const key = `${targetPlayer.id}:link`;
    addBusyKey(key);
    try {
      const existing = invites.find(
        (inv) => inv.inviteeId === targetPlayer.id && inv.targetTeam === effectiveTeam,
      );
      let inviteId = existing?.id;

      if (!inviteId) {
        const next = await api.inviteToRoom(room.id, targetPlayer.id, effectiveTeam);
        onDataUpdate(next);
        inviteId = next.inviteId;
        if (!inviteId) {
          const updatedRoom = next.rooms.find((r) => r.id === room.id);
          const createdInvite = updatedRoom?.invites?.find(
            (inv) => inv.inviteeId === targetPlayer.id && inv.targetTeam === effectiveTeam,
          );
          inviteId = createdInvite?.id;
        }
      }

      if (dining) {
        if (!inviteId) {
          throw new Error('生成专属邀请记录失败，请重试');
        }
        const { token } = await api.getDiningInviteLinkToken(room.id, inviteId);
        const url = buildDiningInviteLink(getAppShareBaseUrl(), token);
        const shareText = formatDiningInviteShareText(room, url, {
          inviteeNickname: targetPlayer.nickname,
          inviterNickname: currentUser?.nickname,
        });
        const ok = await copyTextToClipboard(shareText);
        markCopied(targetPlayer.id);
        onToast(
          ok
            ? `已复制给 ${targetPlayer.nickname} 的一对一专属链接`
            : `已为 ${targetPlayer.nickname} 生成专属邀请`,
        );
        return;
      }

      const url = buildRoomInviteLink(getAppShareBaseUrl(), {
        roomId: room.id,
        team: effectiveTeam,
        inviteId,
        inviteeAccount: targetPlayer.account,
      });
      const shareText = formatRoomInviteShareText(room, url, {
        team: effectiveTeam,
        inviteeNickname: targetPlayer.nickname,
        inviterNickname: currentUser?.nickname,
      });

      const ok = await copyTextToClipboard(shareText);
      markCopied(targetPlayer.id);
      onToast(
        ok
          ? `已复制给 ${targetPlayer.nickname} 的邀请链接`
          : `已发送邀请给 ${targetPlayer.nickname}`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '生成邀请链接失败');
    } finally {
      removeBusyKey(key);
    }
  };

  return (
    <BottomSheetModal
      ariaLabel={dining ? `邀请好友加入约饭 ${room.title}` : `邀请球手加入 ${room.title}`}
      onClose={onClose}
      panelClassName="w-full max-w-[460px] h-[78dvh] max-h-[620px] bg-white rounded-t-3xl sm:rounded-2xl px-4 sm:px-5 pt-2 pb-6 shadow-2xl flex flex-col"
    >
      <div
        data-sheet-drag-zone="true"
        className="flex items-center justify-between mb-3 shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {dining && (
              <UtensilsCrossed className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
            )}
            <h2 className="text-lg font-bold text-[#141518] truncate">
              {dining ? '邀请好友入局' : '邀请球手加入'}
            </h2>
          </div>
          <p className="text-xs text-[#6B7280] truncate mt-0.5">
            {dining ? `${room.title} · 剩余 ${remainingSlots} 席` : room.title}
          </p>
        </div>
      </div>

      {dining ? (
        <div className="space-y-2 mb-2.5 shrink-0">
          <button
            type="button"
            data-testid="copy-dining-open-link"
            disabled={remainingSlots <= 0 || busyKeys.has('dining-open-link')}
            onClick={() => void handleCopyDiningOpenLink()}
            className="w-full min-h-[42px] px-3 rounded-xl border border-[#C60100]/35 bg-[#FEF2F2]/75 hover:bg-[#FEF2F2] text-[#C60100] text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45 transition-colors"
          >
            {copiedKey === 'dining-open' ? (
              <>
                <Check className="w-4 h-4 shrink-0" />
                <span>已复制所有人可加入链接</span>
              </>
            ) : (
              <>
                <Link2 className="w-4 h-4 shrink-0" />
                <span>
                  {busyKeys.has('dining-open-link')
                    ? '生成链接中...'
                    : '复制约饭邀请链接（所有人均可加入）'}
                </span>
              </>
            )}
          </button>
          <div className="rounded-xl border border-[#F3E2DF] bg-[#FFFBF9] px-3 py-2 flex items-start gap-2">
            <Lock className="w-3.5 h-3.5 text-[#C60100] shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-[11px] text-[#6B7280] leading-relaxed">
              可直接复制上方公开链接发群邀请，也可在下方为指定好友发送或复制<span className="font-semibold text-[#141518]">一对一专属链接</span>（仅受邀本人可入局）。
            </p>
          </div>
        </div>
      ) : (
        <>
          {isBallSpinCollecting ? (
            <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2]/60 px-3 py-2 mb-2.5 shrink-0 flex items-center gap-2">
              <Dices className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
              <p className="text-[11px] text-[#7F1D1D] leading-relaxed">
                当前为半场<span className="font-bold text-[#C60100]">待分组大池</span>模式，受邀球手确认后直接进池等待转球分队（余 {remainingSlots} 位）。
              </p>
            </div>
          ) : (
            <div
              className={`grid gap-1 p-1 bg-[#F2F4F7] rounded-xl mb-2.5 shrink-0 ${
                teamOptions.length === 3 || teamOptions.length >= 5 ? 'grid-cols-3' : 'grid-cols-2'
              }`}
              role="tablist"
              aria-label="选择邀请加入的队伍"
            >
              {teamOptions.map((team) => {
                const active = effectiveTeam === team;
                const free = getAvailableSlotsForTeam(room, team);
                const activeColor = getRoomTeamTextColor(team);
                return (
                  <button
                    key={team}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTargetTeam(team)}
                    className={`min-h-[38px] px-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      active ? `bg-white ${activeColor} shadow-xs` : 'text-[#6B7280]'
                    }`}
                  >
                    {teamLabelOf(team)}（余{free}）
                  </button>
                );
              })}
            </div>
          )}

          {/* General Shareable Invite Link Button (Basketball Only) */}
          <button
            type="button"
            disabled={remainingSlots <= 0}
            onClick={handleCopyTeamLink}
            className="w-full min-h-[42px] px-3 mb-2.5 rounded-xl border border-[#C60100]/30 bg-[#FEF2F2]/60 hover:bg-[#FEF2F2] text-[#C60100] text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45 shrink-0 transition-colors"
          >
            {copiedKey === 'team' ? (
              <>
                <Check className="w-4 h-4 shrink-0" />
                <span>已复制邀请链接</span>
              </>
            ) : (
              <>
                <Link2 className="w-4 h-4 shrink-0" />
                <span>
                  {isBallSpinCollecting
                    ? '复制待分组大池邀请链接'
                    : `复制${teamLabelOf(effectiveTeam)}邀请链接`}
                </span>
              </>
            )}
          </button>
        </>
      )}

      {/* Search Input */}
      <div className="relative mb-2.5 shrink-0">
        <Search
          className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <label htmlFor="invite-player-search" className="sr-only">
          {dining ? '搜索要邀请的好友' : '搜索要邀请的球手'}
        </label>
        <input
          id="invite-player-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={dining ? '搜索好友昵称、账号或球号' : '搜索球手昵称或球号'}
          className={`w-full h-10 pl-9 pr-3 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:bg-white ${
            dining ? 'focus:border-[#D97706]' : 'focus:border-[#C60100]'
          }`}
        />
      </div>

      {remainingSlots <= 0 && (
        <p className="text-xs text-[#B91C1C] mb-2 px-1 shrink-0">
          {dining
            ? '当前约饭局席位已满，请先在编辑中上调人数上限'
            : isBallSpinCollecting
              ? '当前待分组大池已满员，可直接开始转球分组'
              : `${teamLabelOf(effectiveTeam)}当前已满员，可切换上方队伍继续邀请`}
        </p>
      )}

      {/* Registered Players List */}
      <div
        className="flex-1 overflow-y-auto app-scroll divide-y divide-[#F0F2F5] min-h-[210px] pr-0.5"
        aria-label={dining ? '可邀请的好友名单' : '可邀请的球手名单'}
      >
        {filteredPlayers.length === 0 ? (
          <div className="py-10 text-center text-xs text-[#9CA3AF]">
            {dining ? '没有找到匹配的好友' : '没有找到匹配的球手'}
          </div>
        ) : (
          filteredPlayers.map((player) => {
            const currentTeam = getMemberRoomTeam(room, player.id);
            const inBallSpinPool = isBallSpinCollecting && isUserInBallSpinPool(room, player.id);
            const existingInvite = invites.find((inv) => inv.inviteeId === player.id);
            const alreadyInTarget = isBallSpinCollecting
              ? inBallSpinPool || currentTeam !== null
              : currentTeam === effectiveTeam;
            const alreadyInvitedToTarget = isBallSpinCollecting
              ? Boolean(existingInvite)
              : existingInvite?.targetTeam === effectiveTeam;
            const baseDisabled = remainingSlots <= 0 || alreadyInTarget;
            const isInviteBusy = busyKeys.has(`${player.id}:invite`);
            const isLinkBusy = busyKeys.has(`${player.id}:link`);
            const isLinkCopied = copiedKey === player.id;

            const statusText = inBallSpinPool
              ? '已在待分组大池'
              : currentTeam
                ? dining
                  ? '已入局'
                  : `当前在${teamLabelOf(currentTeam)}`
                : existingInvite
                  ? dining
                    ? '已发专属邀请（待确认）'
                    : isBallSpinCollecting
                      ? '已邀进待分组大池（待确认）'
                      : `已邀进${teamLabelOf(existingInvite.targetTeam)}（待确认）`
                  : player.account;

            return (
              <div key={player.id} className="py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <PlayerAvatar
                    nickname={player.nickname}
                    jerseyNumber={player.jerseyNumber}
                    avatarBg={player.avatarBg}
                    avatarPreset={player.avatarPreset}
                    role={player.role}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className="text-sm font-semibold text-[#141518] truncate">
                        {player.nickname}
                      </p>
                      {player.role === 'spectator' && (
                        <span className="px-1.5 py-0.5 rounded bg-[#EEF2FF] border border-[#C7D2FE] text-[#3730A3] text-[10px] font-semibold leading-none shrink-0">
                          游客
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#6B7280] truncate">{statusText}</p>
                  </div>
                </div>

                {alreadyInTarget ? (
                  <span className="text-xs font-medium text-[#9CA3AF] px-2 shrink-0">
                    {dining
                      ? '已入局'
                      : isBallSpinCollecting
                        ? '已在大池'
                        : `已在${teamLabelOf(effectiveTeam)}`}
                  </span>
                ) : (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={baseDisabled || alreadyInvitedToTarget || isInviteBusy}
                      onClick={() => handleSendInvite(player)}
                      aria-label={
                        dining
                          ? `邀请 ${player.nickname} 加入约饭`
                          : isBallSpinCollecting
                            ? `邀请 ${player.nickname} 加入待分组大池`
                            : `邀请 ${player.nickname} 加入${teamLabelOf(effectiveTeam)}`
                      }
                      className={`min-h-[36px] px-2.5 rounded-lg text-white text-xs font-semibold flex items-center gap-1 disabled:opacity-45 whitespace-nowrap ${
                        dining
                          ? 'bg-[#D97706] hover:bg-[#B45309]'
                          : 'bg-[#C60100] hover:bg-[#A00100]'
                      }`}
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>{alreadyInvitedToTarget ? '已邀请' : '发邀请'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={baseDisabled || isLinkBusy}
                      onClick={() => handleCopyPlayerInviteLink(player)}
                      aria-label={
                        dining
                          ? `复制给 ${player.nickname} 的一对一专属链接`
                          : `复制给 ${player.nickname} 的专属邀请链接`
                      }
                      className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1 disabled:opacity-45 whitespace-nowrap ${
                        dining
                          ? 'border-[#F59E0B]/50 bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#B45309]'
                          : 'border-[#C60100]/35 bg-[#FEF2F2]/50 hover:bg-[#FEF2F2] text-[#C60100]'
                      }`}
                    >
                      {isLinkCopied ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Link2 className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isLinkCopied ? '已复制' : dining ? '专属链接' : '复制链接'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </BottomSheetModal>
  );
};

