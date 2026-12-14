import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Eye,
  EyeOff,
  Lock,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { api, setAuthToken } from '../lib/api';
import { track, usePageView } from '../lib/track';
import {
  DINING_COST_MODE_LABELS,
  formatRoomScheduleLabel,
  getDiningCapacity,
  getDiningMembers,
} from '../shared/scoring';
import type {
  BootstrapResponse,
  DiningInviteResolveResponse,
  MatchRoom,
  PublicPlayer,
} from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';

interface DiningInviteDialogProps {
  token: string | null;
  rooms: MatchRoom[];
  currentUser: PublicPlayer | null;
  onClose: () => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onRequireRegister: () => void;
  onToast: (msg: string) => void;
  onJumpToRoom?: (roomId: string) => void;
}

export const DiningInviteDialog: React.FC<DiningInviteDialogProps> = ({
  token,
  rooms,
  currentUser,
  onClose,
  onDataUpdate,
  onRequireRegister,
  onToast,
  onJumpToRoom,
}) => {
  const [loading, setLoading] = useState(false);
  const [resolved, setResolved] = useState<DiningInviteResolveResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [showSwitchLogin, setShowSwitchLogin] = useState(false);
  const [loginAccount, setLoginAccount] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadInvite = useCallback(async (inviteToken: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.resolveDiningInvite(inviteToken);
      setResolved(res);
    } catch (err) {
      setResolved({
        status: 'invalid',
        error: err instanceof Error ? err.message : '验证专属邀请失败，请稍后重试',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!token) {
      setResolved(null);
      setShowSwitchLogin(false);
      setLoginAccount('');
      setLoginPassword('');
      setErrorMsg(null);
      return;
    }
    setShowSwitchLogin(false);
    setErrorMsg(null);
    void loadInvite(token);
  }, [token, currentUser?.id, loadInvite]);

  usePageView('sheet_dining_invite', { pageType: 'sheet', active: Boolean(token) });

  const prevTokenTrackedRef = useRef<string | null>(null);
  useEffect(() => {
    if (token && prevTokenTrackedRef.current !== token) {
      track('dining_invite_open');
    }
    prevTokenTrackedRef.current = token;
  }, [token]);

  const resolvedRoomId = resolved?.room?.id ?? null;
  const activeTargetRoomId =
    resolvedRoomId && rooms.some((r) => r.id === resolvedRoomId) ? resolvedRoomId : null;

  const preFocusedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!token || !activeTargetRoomId || !onJumpToRoom) return;
    const key = `${token}:${activeTargetRoomId}`;
    if (preFocusedRef.current === key) return;
    preFocusedRef.current = key;
    onJumpToRoom(activeTargetRoomId);
  }, [token, activeTargetRoomId, onJumpToRoom]);

  if (!token) return null;

  const handleCloseAndFocus = () => {
    onClose();
    if (activeTargetRoomId && onJumpToRoom) {
      onJumpToRoom(activeTargetRoomId);
    }
  };

  const handleLoginAndVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanAccount = loginAccount.trim();
    if (!cleanAccount || !loginPassword) {
      setErrorMsg('请输入受邀本人账号与密码');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const loginRes = await api.login(cleanAccount, loginPassword);
      setAuthToken(loginRes.token);
      setLoginPassword('');
      const [bootstrapData, nextResolve] = await Promise.all([
        api.bootstrap(),
        api.resolveDiningInvite(token),
      ]);
      onDataUpdate(bootstrapData);
      setResolved(nextResolve);
      setShowSwitchLogin(false);
      if (nextResolve.status === 'forbidden') {
        setErrorMsg('该账号并非此专属约饭邀请的受邀本人，无法加入');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '登录失败，请核对账号与密码');
    } finally {
      setBusy(false);
    }
  };

  const handleRespond = async (action: 'accept' | 'decline') => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const next = await api.respondDiningInvite(token, action);
      onDataUpdate(next);
      const roomTitle = resolved?.room?.title ?? '约饭局';
      const roomId = resolved?.room?.id;
      onToast(
        action === 'accept'
          ? resolved?.openInvite
            ? `已加入约饭「${roomTitle}」`
            : `已验证本人身份，直接加入约饭「${roomTitle}」`
          : `已婉拒「${roomTitle}」的约饭邀请`,
      );
      onClose();
      if (roomId && next.rooms.some((r) => r.id === roomId) && onJumpToRoom) {
        onJumpToRoom(roomId);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '操作失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  const roomInfo = resolved?.room;
  const isOpenInvite = Boolean(resolved?.openInvite);
  const costLabel = roomInfo
    ? DINING_COST_MODE_LABELS[roomInfo.diningCostMode ?? 'aa'] ?? 'AA 制'
    : '';

  return (
    <BottomSheetModal
      ariaLabel={isOpenInvite ? '约饭邀请' : '约饭本人专属邀请验证'}
      onClose={handleCloseAndFocus}
      panelClassName="w-full max-w-[460px] max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-7 shadow-2xl flex flex-col"
    >
      <div
        data-sheet-drag-zone="true"
        className="flex items-center justify-between mb-3 shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-[#FEF2F2] text-[#C60100] flex items-center justify-center shrink-0">
            <UtensilsCrossed className="w-4 h-4" aria-hidden="true" />
          </span>
          <h2 className="text-lg font-bold text-[#141518] truncate">
            {isOpenInvite ? '约饭邀请' : '约饭本人专属邀请'}
          </h2>
        </div>
      </div>

      <div className="space-y-3 overflow-y-auto app-scroll flex-1 pr-0.5">
        {loading || !resolved ? (
          <div className="py-10 text-center space-y-2">
            <div className="w-8 h-8 mx-auto rounded-full border-2 border-[#C60100] border-t-transparent animate-spin" />
            <p className="text-xs text-[#6B7280]">正在核验邀请链接...</p>
          </div>
        ) : resolved.status === 'invalid' || resolved.status === 'room_ended' ? (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-4 flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-[#B91C1C] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-[#991B1B]">邀请链接已失效</p>
                <p className="text-xs text-[#7F1D1D] leading-relaxed">
                  {resolved.error ??
                    '该约饭邀请链接无效、已被使用、被房主撤回，或饭局已结束。'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full h-11 rounded-xl bg-[#141518] text-white text-sm font-semibold"
            >
              前往约球房列表
            </button>
          </div>
        ) : resolved.status === 'auth_required' || showSwitchLogin ? (
          <form onSubmit={handleLoginAndVerify} className="space-y-3">
            <div className="rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] p-3.5 flex items-start gap-2.5">
              <Lock className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-xs text-[#78350F] leading-relaxed">
                {isOpenInvite ? (
                  <>请先登录你的账号，验证后即可直接加入本次约饭局。</>
                ) : (
                  <>
                    该约饭邀请为<span className="font-bold">一对一专属链接</span>
                    ，请使用受邀本人账号与密码登录核验身份。非受邀本人无法进入。
                  </>
                )}
              </p>
            </div>

            {errorMsg && (
              <p
                role="alert"
                className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2"
              >
                {errorMsg}
              </p>
            )}

            <div>
              <label
                htmlFor="dining-invite-account"
                className="block text-xs font-medium text-[#4B5563] mb-1"
              >
                受邀本人账号
              </label>
              <input
                id="dining-invite-account"
                type="text"
                value={loginAccount}
                onChange={(e) => setLoginAccount(e.target.value)}
                placeholder="输入本人账号，如 YY02"
                maxLength={20}
                required
                autoComplete="username"
                autoCapitalize="characters"
                className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#D97706] focus:bg-white"
              />
            </div>

            <div>
              <label
                htmlFor="dining-invite-password"
                className="block text-xs font-medium text-[#4B5563] mb-1"
              >
                登录密码
              </label>
              <div className="relative">
                <input
                  id="dining-invite-password"
                  type={showPassword ? 'text' : 'password'}
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="请输入本人登录密码"
                  maxLength={32}
                  required
                  autoComplete="current-password"
                  className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#D97706] focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-[#6B7280] hover:text-[#141518]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[46px] rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white text-sm font-semibold disabled:opacity-55 flex items-center justify-center gap-1.5"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{busy ? '核验身份中...' : '登录并验证专属邀请'}</span>
            </button>

            <div className="flex items-center justify-between text-xs pt-0.5">
              <button
                type="button"
                onClick={() => {
                  handleCloseAndFocus();
                  onRequireRegister();
                }}
                className="text-[#D97706] font-medium hover:underline py-1"
              >
                新球手？先注册账号
              </button>
              {currentUser && showSwitchLogin ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowSwitchLogin(false);
                    setErrorMsg(null);
                  }}
                  className="text-[#6B7280] py-1"
                >
                  返回提示
                </button>
              ) : (
                <button type="button" onClick={handleCloseAndFocus} className="text-[#6B7280] py-1">
                  暂不登录
                </button>
              )}
            </div>
          </form>
        ) : resolved.status === 'forbidden' ? (
          <div className="space-y-4" data-testid="dining-invite-forbidden">
            <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-4 flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-[#B91C1C] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1.5">
                <p className="text-sm font-bold text-[#991B1B]">仅限受邀本人验证进入</p>
                <p className="text-xs text-[#7F1D1D] leading-relaxed">
                  当前登录账号为「{currentUser?.nickname ?? '当前用户'}
                  」，与该约饭专属链接绑定的受邀人不一致。为防止链接被转发或篡改，无法使用当前账号加入此饭局。
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setLoginAccount('');
                  setLoginPassword('');
                  setErrorMsg(null);
                  setShowSwitchLogin(true);
                }}
                className="min-h-[44px] rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-semibold"
              >
                切换为本人账号登录
              </button>
              <button
                type="button"
                onClick={handleCloseAndFocus}
                className="min-h-[44px] rounded-xl border border-[#DCE0E6] bg-white text-[#4B5563] text-xs font-semibold"
              >
                关闭
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3.5" data-testid={`dining-invite-${resolved.status}`}>
            {roomInfo && (
              <div className="rounded-2xl bg-[#FFFBEB]/75 border border-[#FDE68A] p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#C60100] text-white text-[10px] font-bold">
                        约饭
                      </span>
                      <h3 className="text-[15px] font-bold text-[#141518] truncate">
                        {roomInfo.title}
                      </h3>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-white border border-[#FDE68A] text-[#92400E] text-[11px] font-bold shrink-0">
                    {costLabel}
                  </span>
                </div>

                <div className="text-xs text-[#6B7280] space-y-1">
                  <p className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-[#D97706] shrink-0" aria-hidden="true" />
                    <span>餐厅：{roomInfo.courtNote || '待定'}</span>
                  </p>
                  <p className="flex items-center gap-1.5 tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-[#D97706] shrink-0" aria-hidden="true" />
                    <span>时间：{formatRoomScheduleLabel(roomInfo.scheduledAt)} 开饭</span>
                  </p>
                  <p className="flex items-center gap-1.5 tabular-nums">
                    <Users className="w-3.5 h-3.5 text-[#D97706] shrink-0" aria-hidden="true" />
                    <span>
                      房主：{roomInfo.creatorNickname} · 当前席位 {getDiningMembers(roomInfo).length}/
                      {getDiningCapacity(roomInfo)}
                    </span>
                  </p>
                </div>
              </div>
            )}

            {errorMsg && (
              <p
                role="alert"
                className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2"
              >
                {errorMsg}
              </p>
            )}

            {resolved.status === 'already_joined' ? (
              <div className="space-y-3">
                <p className="text-xs text-[#0F766E] bg-[#F0FDFA] border border-[#99F6E4] rounded-xl px-3 py-2.5">
                  你已在「{roomInfo?.title ?? '该约饭局'}」席位中，无需重复接受邀请。
                </p>
                <button
                  type="button"
                  onClick={handleCloseAndFocus}
                  className="w-full h-11 rounded-xl bg-[#D97706] text-white text-sm font-semibold"
                >
                  前往查看饭局
                </button>
              </div>
            ) : resolved.status === 'room_full' ? (
              <div className="space-y-3">
                <p className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-3 py-2.5">
                  该约饭局当前席位已满，请联系房主调整人数上限后再试。
                </p>
                <button
                  type="button"
                  onClick={handleCloseAndFocus}
                  className="w-full h-11 rounded-xl bg-[#141518] text-white text-sm font-semibold"
                >
                  查看当前房间
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <p className="text-xs text-[#0F766E] bg-[#F0FDFA] border border-[#99F6E4] rounded-xl px-3 py-2.5 flex items-start gap-1.5">
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    {isOpenInvite
                      ? `当前账号（${currentUser?.nickname}）可通过此链接直接加入该约饭局，无需等待审批。`
                      : `已核验为受邀本人（${currentUser?.nickname}），接受后直接入局，无需房主二次审批。`}
                  </span>
                </p>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRespond('accept')}
                  data-testid="dining-invite-accept"
                  className="w-full min-h-[48px] px-4 rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-55"
                >
                  <Check className="w-4 h-4 shrink-0" />
                  <span>
                    {busy
                      ? '正在入局...'
                      : isOpenInvite
                        ? '接受邀请直接入局'
                        : '接受专属邀请直接入局'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRespond('decline')}
                  className="w-full min-h-[42px] rounded-xl border border-[#DCE0E6] bg-white text-[#4B5563] text-xs font-semibold disabled:opacity-55"
                >
                  {isOpenInvite ? '暂不加入' : '婉拒邀请'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </BottomSheetModal>
  );
};
