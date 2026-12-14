import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Crown,
  Link2,
  Lock,
  LogOut,
  MapPin,
  Pencil,
  Send,
  Trash2,
  Unlock,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import {
  DINING_COST_MODE_LABELS,
  canKickRoomMember,
  canManageRoom,
  formatRoomScheduleLabel,
  getDiningCapacity,
  getDiningMembers,
  getRoomDisplayState,
  getRoomMinutesUntilExpiry,
} from '../shared/scoring';
import type {
  DiningJoinRequest,
  MatchRoom,
  PublicPlayer,
  RoomInviteRecord,
  RoomSlotMember,
} from '../shared/types';
import { PlayerAvatar, SuperAdminAvatar } from './PlayerAvatar';

interface DiningRoomCardProps {
  room: MatchRoom;
  currentUser: PublicPlayer | null;
  now: Date;
  isBusy: boolean;
  cancelingInviteIds: Set<string>;
  isHighlighted: boolean;
  onViewActivity: (playerId: string) => void;
  onOpenEdit: (room: MatchRoom) => void;
  onOpenInvite: (roomId: string) => void;
  onToggleLock: (room: MatchRoom) => void;
  onEndDining: (room: MatchRoom) => void;
  onDeleteDining: (room: MatchRoom) => void;
  onLeaveDining: (roomId: string) => void;
  onKickMember: (room: MatchRoom, member: RoomSlotMember) => void;
  onCopyInviteLink: (room: MatchRoom, invite: RoomInviteRecord) => Promise<boolean>;
  onCancelInvite: (roomId: string, inviteId: string, inviteeNickname: string) => void;
  onRespondInvite: (roomId: string, invite: RoomInviteRecord, action: 'accept' | 'decline') => void;
  onApplyJoin: (roomId: string, note?: string) => Promise<boolean>;
  onWithdrawRequest: (roomId: string) => void;
  onRespondJoinRequest: (
    roomId: string,
    request: DiningJoinRequest,
    action: 'approve' | 'reject',
  ) => void;
  onRequireAuth: () => void;
}

export const DiningRoomCard: React.FC<DiningRoomCardProps> = ({
  room,
  currentUser,
  now,
  isBusy,
  cancelingInviteIds,
  isHighlighted,
  onViewActivity,
  onOpenEdit,
  onOpenInvite,
  onToggleLock,
  onEndDining,
  onDeleteDining,
  onLeaveDining,
  onKickMember,
  onCopyInviteLink,
  onCancelInvite,
  onRespondInvite,
  onApplyJoin,
  onWithdrawRequest,
  onRespondJoinRequest,
  onRequireAuth,
}) => {
  const [applyFormOpen, setApplyFormOpen] = useState(false);
  const [applyNote, setApplyNote] = useState('');
  const [copyingInviteIds, setCopyingInviteIds] = useState<Set<string>>(() => new Set());
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyInviteClick = async (inv: RoomInviteRecord) => {
    setCopyingInviteIds((prev) => {
      if (prev.has(inv.id)) return prev;
      const next = new Set(prev);
      next.add(inv.id);
      return next;
    });
    try {
      const ok = await onCopyInviteLink(room, inv);
      if (ok) {
        setCopiedInviteId(inv.id);
        if (copyTimerRef.current) {
          window.clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = window.setTimeout(() => {
          setCopiedInviteId(null);
        }, 1800);
      }
    } finally {
      setCopyingInviteIds((prev) => {
        if (!prev.has(inv.id)) return prev;
        const next = new Set(prev);
        next.delete(inv.id);
        return next;
      });
    }
  };

  const members = getDiningMembers(room);
  const capacity = getDiningCapacity(room);
  const canManage = canManageRoom(currentUser, room);
  const inDining = Boolean(currentUser && members.some((m) => m.userId === currentUser.id));
  const isLocked = Boolean(room.diningJoinLocked);
  const isFull = members.length >= capacity;
  const displayState = getRoomDisplayState(room, now);
  const isStarted = displayState === 'playing' || displayState === 'ended';
  const minutesUntilExpiry =
    displayState === 'playing' ? getRoomMinutesUntilExpiry(room, now) : null;
  const costLabel = DINING_COST_MODE_LABELS[room.diningCostMode ?? 'aa'] ?? 'AA 制';

  const invites = room.invites ?? [];
  const joinRequests = room.joinRequests ?? [];
  const myPendingInvite = currentUser
    ? invites.find((inv) => inv.inviteeId === currentUser.id)
    : undefined;
  const myJoinRequest = currentUser
    ? joinRequests.find((req) => req.userId === currentUser.id)
    : undefined;
  const showNonManagerAction =
    !isStarted && !canManage && Boolean(myPendingInvite || inDining || myJoinRequest || !isLocked);

  const statusBadge =
    displayState === 'playing'
      ? {
          label: '已开饭',
          className: 'bg-[#0F766E] text-white',
        }
      : isFull
        ? {
            label: '已满席',
            className: 'bg-[#B45309] text-white',
          }
        : {
            label: '邀约中',
            className: 'bg-[#FFFBEB] text-[#B45309] border border-[#FCD34D]',
          };

  const handleSubmitApply = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onApplyJoin(room.id, applyNote.trim() || undefined);
    if (ok) {
      setApplyNote('');
      setApplyFormOpen(false);
    }
  };

  const remainingSeats = Math.max(0, capacity - members.length);

  return (
    <article
      id={`room-card-${room.id}`}
      data-room-kind="dining"
      className={`scroll-mt-3 bg-white rounded-2xl border border-t-[3px] border-t-[#C60100] overflow-hidden transition-shadow ${
        isHighlighted
          ? 'border-[#C60100] ring-2 ring-[#C60100]/25'
          : 'border-[#F3D2CE]'
      }`}
    >
      {/* Dining Room Header — Distinct Red Tag + Integrated Restaurant / Capacity / Cost Strip */}
      <div className="px-3.5 pt-3 pb-3 bg-gradient-to-b from-[#FFF5F5] via-[#FFFBF9] to-white border-b border-[#F5E0DC] space-y-2.5">
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                data-testid="dining-red-tag"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#C60100] text-white text-[11px] font-bold leading-4 tracking-wide shadow-xs shrink-0"
              >
                <UtensilsCrossed className="w-3 h-3" aria-hidden="true" />
                <span>约饭</span>
              </span>
              <h2 className="text-[15px] font-bold text-[#141518] truncate max-w-[195px]">
                {room.title}
              </h2>
              {canManage && !isStarted && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onOpenEdit(room)}
                  aria-label={`编辑约饭 ${room.title}`}
                  className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md border border-[#E6E8EC] bg-[#FAFBFD] hover:border-[#C60100] hover:text-[#C60100] text-[11px] font-medium text-[#4B5563] shrink-0 transition-colors"
                >
                  <Pencil className="w-3 h-3" aria-hidden="true" />
                  <span>编辑</span>
                </button>
              )}
              {!isStarted && isLocked && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#F3F4F6] text-[#4B5563] text-[10px] font-semibold leading-none shrink-0">
                  <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                  已锁报名
                </span>
              )}
            </div>

            <div className="text-[11px] text-[#4B5563] mt-1.5 flex items-center gap-1.5 flex-wrap tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3 text-[#C60100] shrink-0" aria-hidden="true" />
                <span>{formatRoomScheduleLabel(room.scheduledAt)} 开饭</span>
              </span>
              {minutesUntilExpiry !== null && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#FFF7ED] border border-[#FED7AA] text-[#C2410C] text-[10px] font-semibold leading-none">
                  约 {minutesUntilExpiry} 分钟后归档
                </span>
              )}
            </div>
          </div>

          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold leading-4 whitespace-nowrap shrink-0 ${statusBadge.className}`}
          >
            {statusBadge.label}
          </span>
        </div>

        {/* Integrated Dining Info Panel: Restaurant, Capacity Limit, AA / Host Treat */}
        <div
          data-testid="dining-info-panel"
          className="rounded-xl bg-white/95 border border-[#F3D8D4] p-2.5 space-y-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-6 h-6 rounded-lg bg-[#FEF2F2] text-[#C60100] flex items-center justify-center shrink-0">
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <span className="block text-[10px] font-medium text-[#9CA3AF] leading-none">
                聚餐餐厅
              </span>
              <p className="text-xs font-semibold text-[#141518] truncate mt-0.5">
                {room.courtNote || '餐厅待定'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#F7E8E5]">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-lg bg-[#FFF7ED] text-[#C2410C] flex items-center justify-center shrink-0">
                <Users className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <span className="block text-[10px] font-medium text-[#9CA3AF] leading-none">
                  人数上限
                </span>
                <p className="text-xs font-bold text-[#141518] tabular-nums mt-0.5 truncate">
                  {members.length}/{capacity} 人
                  <span className="text-[10px] font-normal text-[#6B7280] ml-1">
                    {remainingSeats > 0 ? `余${remainingSeats}` : '已满'}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-lg bg-[#FEF2F2] text-[#C60100] flex items-center justify-center shrink-0">
                <Wallet className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <span className="block text-[10px] font-medium text-[#9CA3AF] leading-none">
                  消费方式
                </span>
                <p className="text-xs font-bold text-[#B91C1C] mt-0.5 truncate">
                  {costLabel}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Unified Dining Roster Body */}
      <div className="p-3 bg-[#FFFDFB] space-y-3">
        <div className="space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-xs font-bold text-[#991B1B]">
              已入局成员（{members.length}/{capacity}）
            </span>
            <span className="text-[11px] text-[#6B7280] inline-flex items-center gap-1">
              <Crown className="w-3 h-3 text-[#C60100]" aria-hidden="true" />
              <span>房主 {room.creatorNickname} 主理</span>
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {members.map((member) => {
              const isMe = member.userId === currentUser?.id;
              const isRoomHost = member.userId === room.creatorId;
              const isSystemAdminMember = Boolean(member.isSystemAdmin);
              const canKick = canKickRoomMember(currentUser, room, member.userId, now);
              return (
                <div
                  key={member.userId}
                  className={`min-h-[46px] ${
                    canKick ? 'px-2 gap-1.5' : 'px-2.5 gap-2'
                  } py-1.5 rounded-xl bg-white border flex items-center ${
                    isRoomHost
                      ? 'border-[#C60100]/45'
                      : isMe
                        ? 'border-[#C60100]/70'
                        : 'border-[#EDE6E4]'
                  }`}
                >
                  {isSystemAdminMember ? (
                    <div className="w-9 h-9 rounded-lg overflow-hidden shrink-0 flex items-center justify-center">
                      <SuperAdminAvatar size="sm" />
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onViewActivity(member.userId)}
                      aria-label={`查看 ${member.nickname} 的个人活动记录`}
                      className="shrink-0 rounded-lg hover:ring-2 hover:ring-[#C60100]/30 active:scale-95 transition-all"
                    >
                      <PlayerAvatar
                        nickname={member.nickname}
                        jerseyNumber={member.jerseyNumber}
                        avatarBg={member.avatarBg}
                        avatarPreset={member.avatarPreset}
                        role={member.role}
                        size="sm"
                      />
                    </button>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 min-w-0">
                      <p className="text-xs font-semibold text-[#141518] truncate min-w-0">
                        {member.nickname}
                      </p>
                      {isRoomHost && (
                        <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-[#FEF2F2] border border-[#FECACA] text-[#C60100] text-[9px] font-bold leading-none shrink-0">
                          <Crown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                          房主
                        </span>
                      )}
                    </div>
                    <span className="block text-[10px] text-[#9CA3AF] leading-none mt-0.5">
                      {isMe ? '我' : member.role === 'spectator' ? '游客 · 已入局' : '已入局'}
                    </span>
                  </div>
                  {canKick && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onKickMember(room, member)}
                      aria-label={`请离 ${member.nickname}`}
                      title={`将 ${member.nickname} 请离饭局`}
                      className="w-7 h-7 -mr-0.5 rounded-lg flex items-center justify-center text-[#9CA3AF] hover:text-[#B91C1C] hover:bg-[#FEF2F2] active:scale-95 transition-colors shrink-0 disabled:opacity-45"
                    >
                      <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Manager-Only (Host or Super Admin): Pending Join Requests */}
        {!isStarted && canManage && joinRequests.length > 0 && (
          <div className="pt-2.5 border-t border-[#F0E6D2] space-y-2">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[11px] font-bold text-[#B45309] flex items-center gap-1">
                <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>待审批加入申请（{joinRequests.length}）</span>
              </span>
            </div>
            <div className="space-y-1.5">
              {joinRequests.map((req) => (
                <div
                  key={req.id}
                  className="px-2.5 py-2 rounded-xl bg-white border border-[#FDE68A] flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <PlayerAvatar
                      nickname={req.nickname}
                      jerseyNumber={req.jerseyNumber}
                      avatarBg={req.avatarBg}
                      avatarPreset={req.avatarPreset}
                      role={req.role}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#141518] truncate">
                        {req.nickname}
                        <span className="text-[11px] font-normal text-[#6B7280] ml-1">
                          申请入局
                        </span>
                      </p>
                      {req.note && (
                        <p className="text-[11px] text-[#6B7280] truncate mt-0.5">
                          「{req.note}」
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy || isFull}
                      onClick={() => onRespondJoinRequest(room.id, req, 'approve')}
                      aria-label={`同意 ${req.nickname} 加入约饭`}
                      className="min-h-[34px] px-2.5 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white text-[11px] font-semibold flex items-center justify-center disabled:opacity-45 whitespace-nowrap"
                    >
                      <span>同意</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onRespondJoinRequest(room.id, req, 'reject')}
                      aria-label={`婉拒 ${req.nickname} 加入约饭`}
                      className="min-h-[34px] px-2 rounded-lg border border-[#DCE0E6] bg-white text-[#6B7280] text-[11px] font-medium whitespace-nowrap"
                    >
                      婉拒
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Manager-Only (Host or Super Admin): Pending Exclusive Invites */}
        {!isStarted && canManage && invites.length > 0 && (
          <div className="pt-2.5 border-t border-[#F0E6D2] space-y-1.5">
            <span className="block text-[11px] font-semibold text-[#6B7280] px-0.5">
              待确认本人专属邀请（{invites.length}）
            </span>
            <div className="space-y-1.5">
              {invites.map((inv) => {
                const isCopying = copyingInviteIds.has(inv.id);
                const isCopied = copiedInviteId === inv.id;
                return (
                  <div
                    key={inv.id}
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-[#EDE6D8] flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[#374151] truncate">
                        <span className="font-semibold text-[#141518]">{inv.inviteeNickname}</span>
                        <span className="text-[#9CA3AF] ml-1">受邀中</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {currentUser?.role !== 'spectator' && (
                        <button
                          type="button"
                          disabled={isBusy || isCopying}
                          onClick={() => void handleCopyInviteClick(inv)}
                          aria-label={`复制给 ${inv.inviteeNickname} 的专属链接`}
                          className="min-h-[32px] px-2 rounded-md border border-[#F59E0B]/50 bg-[#FFFBEB] text-[#B45309] text-[11px] font-semibold flex items-center gap-0.5 whitespace-nowrap disabled:opacity-45"
                        >
                          {isCopied ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Link2 className="w-3 h-3" />
                          )}
                          <span>{isCopied ? '已复制' : '复制专属链接'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy || cancelingInviteIds.has(inv.id)}
                        onClick={() => onCancelInvite(room.id, inv.id, inv.inviteeNickname)}
                        aria-label={`撤回对 ${inv.inviteeNickname} 的约饭邀请`}
                        className="min-h-[32px] px-1.5 text-[11px] text-[#6B7280] hover:text-[#B91C1C] shrink-0 disabled:opacity-45"
                      >
                        撤回
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Non-Manager Actions inside Card */}
        {showNonManagerAction && (
          <div className="pt-2 border-t border-[#F0E6D2]">
            {myPendingInvite ? (
              <div className="rounded-xl bg-[#FFFBEB] border border-[#FCD34D] px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-[#92400E]">
                    {myPendingInvite.inviterId === room.creatorId ? '房主 ' : ''}
                    {myPendingInvite.inviterNickname} 专属邀请你入局
                  </p>
                  <p className="text-[11px] text-[#78350F]/80 mt-0.5">
                    本人确认后直接入座，无需再次审批
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onRespondInvite(room.id, myPendingInvite, 'accept')}
                    className="min-h-[36px] px-3 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>直接入局</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onRespondInvite(room.id, myPendingInvite, 'decline')}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#DCE0E6] bg-white text-[#6B7280] text-xs font-medium whitespace-nowrap"
                  >
                    婉拒
                  </button>
                </div>
              </div>
            ) : inDining ? (
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onLeaveDining(room.id)}
                  className="min-h-[36px] px-3 rounded-lg border border-[#E6E8EC] bg-white text-xs font-medium text-[#4B5563] hover:text-[#141518] flex items-center gap-1 shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>退出饭局</span>
                </button>
              </div>
            ) : myJoinRequest ? (
              <div className="rounded-xl bg-white border border-[#FDE68A] px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#92400E]">
                    已提交加入申请，等待房主审批
                  </p>
                  {myJoinRequest.note && (
                    <p className="text-[11px] text-[#6B7280] truncate mt-0.5">
                      备注：「{myJoinRequest.note}」
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onWithdrawRequest(room.id)}
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#DCE0E6] bg-white text-xs font-medium text-[#4B5563] hover:text-[#B91C1C] shrink-0 whitespace-nowrap"
                >
                  撤回申请
                </button>
              </div>
            ) : isFull ? (
              <div className="rounded-xl bg-[#F8F9FB] border border-[#E6E8EC] px-3 py-2.5 text-xs text-[#6B7280] text-center">
                当前饭局席位已满
              </div>
            ) : applyFormOpen ? (
              <form onSubmit={handleSubmitApply} className="space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={applyNote}
                    onChange={(e) => setApplyNote(e.target.value)}
                    maxLength={40}
                    placeholder="选填留言给房主（如：打完球正好一起）"
                    aria-label="给房主的申请留言"
                    className="flex-1 h-10 px-3 rounded-xl border border-[#DCE0E6] bg-white text-xs text-[#141518] focus:outline-none focus:border-[#D97706]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setApplyFormOpen(false);
                      setApplyNote('');
                    }}
                    aria-label="取消申请"
                    className="min-w-[36px] min-h-[36px] rounded-xl border border-[#E6E8EC] bg-white text-[#6B7280] flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={isBusy}
                  className="w-full min-h-[42px] rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-55"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isBusy ? '提交中...' : '提交入局申请（需房主同意）'}</span>
                </button>
              </form>
            ) : (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  if (!currentUser) {
                    onRequireAuth();
                    return;
                  }
                  setApplyFormOpen(true);
                }}
                aria-label={`申请加入约饭 ${room.title}`}
                className="w-full min-h-[42px] rounded-xl border border-[#F59E0B] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#92400E] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>申请加入（需房主同意）</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Manager Control Footer (Host or Super Admin) */}
      {canManage && (
        <div className="px-3.5 py-2.5 bg-white border-t border-[#F5E6C8] text-xs">
          <div className="flex items-center justify-end gap-2 flex-wrap">
            {isStarted ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onEndDining(room)}
                aria-label={`结束约饭 ${room.title}`}
                className="min-h-[36px] px-3 shrink-0 rounded-lg border border-[#CCFBF1] bg-[#F0FDFA] text-[#0F766E] hover:bg-[#CCFBF1]/60 font-medium flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>结束</span>
              </button>
            ) : (
              <>
                {currentUser?.role !== 'spectator' && (
                  <button
                    type="button"
                    disabled={isBusy || isFull}
                    onClick={() => onOpenInvite(room.id)}
                    aria-label={`邀请好友加入约饭 ${room.title}`}
                    className="min-h-[36px] px-3 shrink-0 rounded-lg border border-[#D97706]/45 text-[#B45309] hover:bg-[#FFFBEB] font-medium flex items-center justify-center gap-1 disabled:opacity-45 whitespace-nowrap transition-colors"
                  >
                    <UserPlus className="w-3.5 h-3.5 shrink-0" />
                    <span>邀请</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onToggleLock(room)}
                  aria-label={isLocked ? `开放外部申请 ${room.title}` : `锁定外部申请 ${room.title}`}
                  className={`min-h-[36px] px-3 rounded-lg border font-medium flex items-center justify-center gap-1 whitespace-nowrap shrink-0 ${
                    isLocked
                      ? 'border-[#F59E0B] bg-[#FFFBEB] text-[#B45309]'
                      : 'border-[#E6E8EC] bg-[#FAFBFD] text-[#374151]'
                  }`}
                >
                  {isLocked ? (
                    <>
                      <Unlock className="w-3.5 h-3.5 shrink-0" />
                      <span>开放</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      <span>锁定</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onDeleteDining(room)}
                  aria-label={`解散约饭 ${room.title}`}
                  className="min-h-[36px] px-3 shrink-0 rounded-lg border border-[#FEE2E2] bg-[#FEF2F2]/60 text-[#B91C1C] hover:bg-[#FEE2E2] font-medium flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>解散</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </article>
  );
};
