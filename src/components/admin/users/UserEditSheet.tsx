import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { isUploadedAvatarPreset } from '../../../shared/avatarRules';
import {
  AVATAR_BG_PALETTE,
  CUSTOM_AVATAR_PRESETS,
  DEFAULT_INITIAL_PASSWORD,
  SPECTATOR_AVATAR_PRESETS,
  canManageTargetAccount,
  formatJerseyNumber,
  getDefaultSpectatorAvatarPreset,
  normalizeCustomAvatarPreset,
  normalizeSpectatorAvatarPreset,
  validateProfileUpdateInput,
} from '../../../shared/scoring';
import type { AdminUserAccount, UserRole } from '../../../shared/types';
import { BottomSheetModal } from '../../BottomSheetModal';
import {
  AVATAR_BG_CLASS_MAP,
  CUSTOM_AVATAR_IMAGE_MAP,
  PlayerAvatar,
  SpectatorAvatarIcon,
  SuperAdminAvatar,
  getDefaultAvatarBgHex,
} from '../../PlayerAvatar';
import { UserActivityContent } from '../../UserActivityModal';
import { ConfirmSheet, PillTabs, Toggle } from '../ui';
import {
  type UserPatchPayload,
  formatShortDate,
  getRoleLabel,
  useAdminUsersContext,
} from './useAdminUsers';

export interface UserEditSheetProps {
  userId: string | null;
  onClose: () => void;
  zIndexClass?: string;
}

const ROLE_OPTIONS: Array<{ value: UserRole; label: string }> = [
  { value: 'player', label: '球手' },
  { value: 'spectator', label: '游客' },
  { value: 'admin', label: '管理员' },
];

const SPRING_TRANSITION = {
  type: 'spring',
  stiffness: 400,
  damping: 32,
} as const;

function getRoleBadgeStyle(role: UserRole): string {
  if (role === 'super_admin') {
    return 'bg-[#141518] text-white';
  }
  if (role === 'admin') {
    return 'bg-[#FEF2F2] text-[#C60100] border border-[#FECACA]';
  }
  if (role === 'spectator') {
    return 'bg-[#EEF2FF] text-[#3730A3] border border-[#C7D2FE]';
  }
  return 'bg-[#F3F4F6] text-[#4B5563]';
}

function resolveAvatarStyleLabel(
  avatarPreset: string,
  role: UserRole,
  userId: string,
  nickname: string,
): string {
  if (isUploadedAvatarPreset(avatarPreset)) {
    return '自定义上传';
  }
  const customId = normalizeCustomAvatarPreset(avatarPreset);
  if (customId) {
    return CUSTOM_AVATAR_PRESETS.find((p) => p.id === customId)?.label ?? customId;
  }
  if (role === 'spectator') {
    const specId =
      normalizeSpectatorAvatarPreset(avatarPreset) ??
      getDefaultSpectatorAvatarPreset(userId || nickname);
    return SPECTATOR_AVATAR_PRESETS.find((p) => p.id === specId)?.label ?? '游客徽章';
  }
  return '默认球衣号';
}

export const UserEditSheet: React.FC<UserEditSheetProps> = ({
  userId,
  onClose,
  zIndexClass = 'z-[55]',
}) => {
  const {
    currentUser,
    users,
    loading,
    aiDisabledUserIds,
    patchUser,
    resetPassword,
    toggleUserAiAccess,
    deleteUser,
    onToast,
    onSelectRoom,
  } = useAdminUsersContext();

  const roleTabsLayoutId = `edit-user-role-${useId()}`;
  const user = useMemo(
    () => (userId ? users.find((u) => u.id === userId) ?? null : null),
    [users, userId],
  );

  // Local draft state for all editable fields (only saved when clicking "完成")
  const [nicknameDraft, setNicknameDraft] = useState('');
  const [accountDraft, setAccountDraft] = useState('');
  const [jerseyDraft, setJerseyDraft] = useState('');
  const [avatarBgDraft, setAvatarBgDraft] = useState(AVATAR_BG_PALETTE[0].hex);
  const [avatarPresetDraft, setAvatarPresetDraft] = useState('');
  const [roleDraft, setRoleDraft] = useState<UserRole>('player');
  const [canCreateDiningDraft, setCanCreateDiningDraft] = useState(false);
  const [aiEnabledDraft, setAiEnabledDraft] = useState(true);

  const [formError, setFormError] = useState<string | null>(null);
  const [savingChanges, setSavingChanges] = useState(false);
  const [copiedAccount, setCopiedAccount] = useState(false);

  // Collapsible password reset state (kept independent)
  const [pwdExpanded, setPwdExpanded] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [resettingPwd, setResettingPwd] = useState(false);

  // Nested overlays
  const [activityOpen, setActivityOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const initializedUserIdRef = useRef<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Reset UI & draft state only when opening/switching target user
  useEffect(() => {
    if (!userId) {
      initializedUserIdRef.current = null;
      return;
    }
    if (!user || initializedUserIdRef.current === user.id) {
      return;
    }
    initializedUserIdRef.current = user.id;

    setNicknameDraft(user.nickname);
    setAccountDraft(user.account);
    setJerseyDraft(
      user.hiddenFromRoster || user.role === 'spectator' || user.jerseyNumber === '--'
        ? ''
        : user.jerseyNumber,
    );
    setAvatarBgDraft(
      user.avatarBg ?? getDefaultAvatarBgHex(user.nickname, user.jerseyNumber),
    );
    setAvatarPresetDraft(user.avatarPreset ?? '');
    setRoleDraft(user.role);
    setCanCreateDiningDraft(Boolean(user.canCreateDining));
    setAiEnabledDraft(!aiDisabledUserIds.includes(user.id));

    setFormError(null);
    setSavingChanges(false);
    setCopiedAccount(false);
    setPwdExpanded(false);
    setNewPassword('');
    setShowPassword(false);
    setPwdError(null);
    setResettingPwd(false);
    setActivityOpen(false);
    setDeleteConfirmOpen(false);
    setDiscardConfirmOpen(false);
    setDeleting(false);
  }, [userId, user, aiDisabledUserIds]);

  useEffect(() => {
    if (formError) {
      errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [formError]);

  useEffect(() => {
    if (userId && !loading && !user) {
      onClose();
    }
  }, [userId, loading, user, onClose]);

  const handleCopyAccount = useCallback(async () => {
    const targetAccount = (accountDraft.trim() || user?.account || '').toUpperCase();
    if (!targetAccount) {
      onToast('当前没有可复制的账号名称');
      return;
    }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(targetAccount);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = targetAccount;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedAccount(true);
      onToast(`已复制账号：${targetAccount}`);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedAccount(false);
      }, 1800);
    } catch {
      onToast('复制失败，请手动选中账号复制');
    }
  }, [accountDraft, user?.account, onToast]);

  if (!userId || !user) return null;

  const isSuperAdmin = currentUser.role === 'super_admin';
  const canEdit = canManageTargetAccount(currentUser, user, 'edit').allowed;
  const canChangeRole = canManageTargetAccount(currentUser, user, 'change_role').allowed;
  const canDelete = canManageTargetAccount(currentUser, user, 'delete').allowed;
  const showPermissionsSection = canChangeRole || (isSuperAdmin && !user.hiddenFromRoster);
  const canSaveAny = canEdit || showPermissionsSection;
  const showJerseyField = !user.hiddenFromRoster && roleDraft !== 'spectator';

  const bigDisplayNumber =
    user.hiddenFromRoster || roleDraft === 'super_admin'
      ? 'ADM'
      : roleDraft === 'spectator'
        ? '--'
        : jerseyDraft.trim()
          ? formatJerseyNumber(jerseyDraft)
          : user.role === 'spectator'
            ? '自动'
            : '--';

  const hasCustomImagePresetDraft =
    Boolean(normalizeCustomAvatarPreset(avatarPresetDraft)) ||
    isUploadedAvatarPreset(avatarPresetDraft);

  const normalizedDraftNick = nicknameDraft.trim().replace(/\s+/g, ' ');
  const normalizedDraftAccount = accountDraft.trim().toUpperCase();
  const normalizedDraftJersey = showJerseyField
    ? jerseyDraft.trim()
      ? formatJerseyNumber(jerseyDraft)
      : ''
    : '';

  const serverAvatarBg =
    user.avatarBg ?? getDefaultAvatarBgHex(user.nickname, user.jerseyNumber);
  const serverAvatarPreset = user.avatarPreset ?? '';
  const serverJersey =
    !user.hiddenFromRoster && user.role !== 'spectator'
      ? formatJerseyNumber(user.jerseyNumber)
      : '';
  const serverAiEnabled = !aiDisabledUserIds.includes(user.id);

  const nicknameChanged = canEdit && normalizedDraftNick !== user.nickname;
  const accountChanged = canEdit && normalizedDraftAccount !== user.account;
  const jerseyChanged = !canEdit
    ? false
    : roleDraft === 'spectator'
      ? false
      : user.role === 'spectator'
        ? normalizedDraftJersey !== ''
        : normalizedDraftJersey !== serverJersey;
  const avatarBgChanged =
    !user.hiddenFromRoster &&
    canEdit &&
    avatarBgDraft.toUpperCase() !== serverAvatarBg.toUpperCase();
  const avatarPresetChanged =
    !user.hiddenFromRoster && canEdit && avatarPresetDraft !== serverAvatarPreset;
  const roleChanged = canChangeRole && roleDraft !== user.role;
  const diningChanged =
    isSuperAdmin &&
    !user.hiddenFromRoster &&
    roleDraft !== 'spectator' &&
    canCreateDiningDraft !== Boolean(user.canCreateDining);

  const profileChanged =
    nicknameChanged ||
    accountChanged ||
    jerseyChanged ||
    avatarBgChanged ||
    avatarPresetChanged ||
    roleChanged ||
    diningChanged;

  const aiChanged =
    isSuperAdmin && !user.hiddenFromRoster && aiEnabledDraft !== serverAiEnabled;

  const hasAnyChanges = profileChanged || aiChanged;
  const isSheetBusy = savingChanges || resettingPwd || deleting;

  const activitySubtitle = user.hiddenFromRoster
    ? '系统账号'
    : user.role === 'spectator'
      ? `发评 ${user.authoredCommentsCount} · 约饭 ${user.joinedRoomsCount}`
      : `本周收评 ${user.receivedRatingsCount} · 发评 ${user.authoredCommentsCount} · 房间 ${user.joinedRoomsCount}`;

  const handleRequestClose = () => {
    if (isSheetBusy) return;
    if (hasAnyChanges) {
      setDiscardConfirmOpen(true);
      return;
    }
    onClose();
  };

  const handleRoleDraftChange = (next: UserRole) => {
    if (!canChangeRole || isSheetBusy || next === roleDraft) return;
    setRoleDraft(next);
    if (next === 'spectator') {
      setCanCreateDiningDraft(false);
    } else if (normalizeSpectatorAvatarPreset(avatarPresetDraft)) {
      setAvatarPresetDraft('');
    }
    if (formError) setFormError(null);
  };

  const handleComplete = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canSaveAny || isSheetBusy || !hasAnyChanges) return;
    setFormError(null);

    const payload: UserPatchPayload = {};
    const optimistic: Partial<AdminUserAccount> = {};

    if (profileChanged) {
      if (nicknameChanged && !normalizedDraftNick) {
        setFormError('昵称不能为空');
        return;
      }
      if (
        showJerseyField &&
        user.role !== 'spectator' &&
        !jerseyDraft.trim()
      ) {
        setFormError('球衣号码需为 0-99 的 1-2 位数字');
        return;
      }

      const validation = validateProfileUpdateInput(
        {
          nickname: nicknameChanged ? normalizedDraftNick : undefined,
          account: accountChanged ? normalizedDraftAccount : undefined,
          jerseyNumber:
            showJerseyField && jerseyChanged && normalizedDraftJersey
              ? normalizedDraftJersey
              : undefined,
          avatarBg: avatarBgChanged ? avatarBgDraft : undefined,
          avatarPreset:
            avatarPresetChanged && !isUploadedAvatarPreset(avatarPresetDraft)
              ? avatarPresetDraft
              : undefined,
        },
        users,
        user.id,
      );
      if (!validation.valid) {
        setFormError(validation.error ?? '资料格式有误');
        return;
      }

      if (nicknameChanged) {
        payload.nickname = normalizedDraftNick;
        optimistic.nickname = normalizedDraftNick;
      }
      if (accountChanged) {
        payload.account = normalizedDraftAccount;
        optimistic.account = normalizedDraftAccount;
      }
      if (showJerseyField && jerseyChanged && normalizedDraftJersey) {
        payload.jerseyNumber = normalizedDraftJersey;
        optimistic.jerseyNumber = normalizedDraftJersey;
      }
      if (avatarBgChanged) {
        payload.avatarBg = avatarBgDraft;
        optimistic.avatarBg = avatarBgDraft;
      }
      if (avatarPresetChanged) {
        payload.avatarPreset = avatarPresetDraft;
        optimistic.avatarPreset = avatarPresetDraft || undefined;
      }
      if (roleChanged) {
        payload.role = roleDraft;
        optimistic.role = roleDraft;
        if (roleDraft === 'spectator') {
          optimistic.canCreateDining = false;
          optimistic.jerseyNumber = '--';
        }
      }
      if (diningChanged) {
        payload.canCreateDining = canCreateDiningDraft;
        optimistic.canCreateDining = canCreateDiningDraft;
      }
    }

    setSavingChanges(true);
    try {
      if (profileChanged) {
        const okProfile = await patchUser(user.id, payload, {
          optimistic,
          successToast: aiChanged ? '' : '已保存成员修改',
        });
        if (!okProfile) {
          return;
        }
      }

      if (aiChanged) {
        const okAi = await toggleUserAiAccess(user.id, aiEnabledDraft, {
          silent: profileChanged,
        });
        if (!okAi) {
          return;
        }
        if (profileChanged) {
          onToast('已保存成员修改');
        }
      }

      onClose();
    } finally {
      setSavingChanges(false);
    }
  };

  const handleResetPassword = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canEdit || resettingPwd) return;
    setPwdError(null);

    if (newPassword.length < 4 || newPassword.length > 32) {
      setPwdError('新密码长度需为 4-32 位');
      return;
    }

    setResettingPwd(true);
    try {
      const res = await resetPassword(user.id, newPassword);
      if (res.ok) {
        setNewPassword('');
        setShowPassword(false);
        setPwdExpanded(false);
      } else {
        setPwdError(res.error);
      }
    } finally {
      setResettingPwd(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      const ok = await deleteUser(user.id);
      if (ok) {
        setDeleteConfirmOpen(false);
        onClose();
      }
    } finally {
      setDeleting(false);
    }
  };

  const nestedOverlays =
    typeof document !== 'undefined' &&
    (activityOpen || deleteConfirmOpen || discardConfirmOpen)
      ? createPortal(
          <div className="contents" onPointerDown={(e) => e.stopPropagation()}>
            {activityOpen && (
              <BottomSheetModal
                ariaLabel={`${user.nickname} 的个人活动记录`}
                onClose={() => setActivityOpen(false)}
                zIndexClass="z-[60]"
                panelClassName="w-full max-w-[460px] h-[82dvh] max-h-[680px] bg-white rounded-t-[24px] sm:rounded-[20px] px-4 pt-2 pb-5 shadow-2xl flex flex-col overflow-hidden"
              >
                <UserActivityContent
                  userId={user.id}
                  mode="admin"
                  fallbackUser={user}
                  onClose={() => setActivityOpen(false)}
                  onSelectRoom={(roomId) => {
                    setActivityOpen(false);
                    onClose();
                    onSelectRoom?.(roomId);
                  }}
                />
                <div className="pt-2.5 border-t border-[#F0F2F5] shrink-0">
                  <button
                    type="button"
                    onClick={() => setActivityOpen(false)}
                    className="w-full min-h-[42px] rounded-xl bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[13px] font-semibold text-[#141518] cursor-pointer transition-colors"
                  >
                    关闭
                  </button>
                </div>
              </BottomSheetModal>
            )}

            <ConfirmSheet
              open={deleteConfirmOpen}
              onClose={() => setDeleteConfirmOpen(false)}
              zIndexClass="z-[60]"
              destructive
              loading={deleting}
              title={`确认永久删除「${user.nickname}」？`}
              description="对方所有设备登录状态立即失效；自动移出所有约球房并清理相关邀请（房主顺延，空房解散）；清理其收到的评分与评论；保留其在他人主页留下的历史评论与回复并脱敏为「已注销球手」。"
              confirmLabel={deleting ? '删除中…' : '确认永久删除'}
              onConfirm={handleConfirmDelete}
            />

            <ConfirmSheet
              open={discardConfirmOpen}
              onClose={() => setDiscardConfirmOpen(false)}
              zIndexClass="z-[60]"
              destructive
              title="放弃未保存的修改？"
              description="你对该成员的修改尚未点击「完成」保存，离开后将不会生效。"
              cancelLabel="继续编辑"
              confirmLabel="放弃修改"
              onConfirm={() => {
                setDiscardConfirmOpen(false);
                onClose();
              }}
            />
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <BottomSheetModal
        ariaLabel={`编辑成员 ${user.nickname}`}
        onClose={onClose}
        zIndexClass={zIndexClass}
        dismissDisabled={isSheetBusy || hasAnyChanges}
        onDismissAttempt={() => {
          if (!isSheetBusy && hasAnyChanges) {
            setDiscardConfirmOpen(true);
          }
        }}
        panelClassName="w-full max-w-[460px] max-h-[90dvh] bg-[#FAFBFD] rounded-t-[24px] sm:rounded-[20px] pt-1.5 pb-safe shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Text-only Header (No X close icon) */}
        <header
          data-sheet-drag-zone="true"
          className="grid grid-cols-[1fr_auto_1fr] items-center px-4 pb-2.5 border-b border-[#E6E8EC] shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
        >
          <div className="flex items-center justify-start">
            {canSaveAny ? (
              <button
                type="button"
                disabled={isSheetBusy}
                onClick={handleRequestClose}
                className="min-h-[36px] px-2 -ml-1 rounded-full text-[14px] font-medium text-[#6B7280] hover:text-[#141518] active:opacity-60 disabled:opacity-40 cursor-pointer transition-colors"
              >
                取消
              </button>
            ) : null}
          </div>

          <div className="flex items-center justify-center gap-1.5 min-w-0 px-2">
            <h2 className="text-[16px] font-bold text-[#141518] tracking-tight truncate">
              {canSaveAny ? '成员编辑' : '成员资料'}
            </h2>
            {hasAnyChanges && (
              <span className="px-1.5 py-0.5 rounded-full bg-[#FEF2F2] border border-[#FECACA] text-[#C60100] text-[10px] font-bold leading-none shrink-0">
                待保存
              </span>
            )}
          </div>

          <div className="flex items-center justify-end">
            {canSaveAny ? (
              <button
                type="button"
                data-testid="edit-user-complete-btn"
                disabled={!hasAnyChanges || isSheetBusy}
                onClick={() => void handleComplete()}
                className={`min-h-[36px] px-2.5 -mr-1 rounded-full text-[14px] font-bold inline-flex items-center gap-1 transition-all whitespace-nowrap ${
                  hasAnyChanges && !isSheetBusy
                    ? 'text-[#C60100] hover:text-[#A00100] active:opacity-60 cursor-pointer'
                    : 'text-[#9CA3AF] cursor-not-allowed'
                }`}
              >
                {savingChanges && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{savingChanges ? '保存中…' : '完成'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isSheetBusy}
                onClick={handleRequestClose}
                className="min-h-[36px] px-2.5 -mr-1 rounded-full text-[14px] font-semibold text-[#6B7280] hover:text-[#141518] active:opacity-60 disabled:opacity-40 cursor-pointer"
              >
                关闭
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto app-scroll sheet-scroll-layer px-4 pt-4 pb-6 space-y-3.5">
          {/* Validation Error Banner */}
          {formError && (
            <div
              ref={errorRef}
              role="alert"
              className="flex items-start gap-2 px-3.5 py-2.5 rounded-2xl bg-[#FEF2F2] border border-[#FECACA] text-[#C60100] text-[12.5px] font-medium"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          {/* 1. Profile Header (Real-time Draft Preview) + Avatar Customization Card */}
          <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-4">
            <div className="flex items-start gap-3.5">
              <div className="relative shrink-0">
                {user.hiddenFromRoster ? (
                  <SuperAdminAvatar size="lg" />
                ) : (
                  <PlayerAvatar
                    nickname={normalizedDraftNick || user.nickname}
                    jerseyNumber={
                      roleDraft === 'spectator'
                        ? '--'
                        : jerseyDraft.trim()
                          ? formatJerseyNumber(jerseyDraft)
                          : '--'
                    }
                    avatarBg={avatarBgDraft}
                    avatarPreset={avatarPresetDraft || undefined}
                    role={roleDraft}
                    size="lg"
                  />
                )}
                {user.isOnline && (
                  <span
                    title="当前在线"
                    aria-label="当前在线"
                    className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[#22C55E] ring-2 ring-white shadow-xs"
                  />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-xl bg-[#FEF2F2] text-[#C60100] text-[18px] leading-tight font-black tabular-nums italic">
                    {bigDisplayNumber}
                  </span>
                  <h3 className="text-[18px] font-bold text-[#141518] leading-tight truncate max-w-[190px]">
                    {normalizedDraftNick || user.nickname}
                  </h3>
                </div>

                <p className="text-[12px] text-[#6B7280] tabular-nums truncate">
                  账号 {normalizedDraftAccount || user.account} · 注册于{' '}
                  {formatShortDate(user.createdAt)}
                </p>

                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold leading-none ${getRoleBadgeStyle(
                      roleDraft,
                    )}`}
                  >
                    {getRoleLabel(roleDraft)}
                  </span>

                  {user.isOnline && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#15803D] text-[10.5px] font-semibold leading-none">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E]" />
                      在线
                    </span>
                  )}

                  {!canEdit && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#6B7280] text-[10.5px] font-semibold leading-none">
                      <Lock className="w-3 h-3" aria-hidden="true" />
                      受保护账号，仅支持查看
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Avatar Color Swatches & Preset Picker (Draft only) */}
            {!user.hiddenFromRoster && canEdit && (
              <div className="pt-3.5 border-t border-[#F0F2F5] space-y-3.5">
                {/* Color Swatches */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[#6B7280]">头像底色</span>
                    {hasCustomImagePresetDraft && (
                      <span className="text-[11px] text-[#9CA3AF]">
                        点选色板将切换为{roleDraft === 'spectator' ? '徽章' : '球衣号'}底色
                      </span>
                    )}
                  </div>
                  <div
                    className="grid grid-cols-6 gap-2"
                    role="radiogroup"
                    aria-label="选择头像底色"
                  >
                    {AVATAR_BG_PALETTE.map((opt) => {
                      const selected =
                        !hasCustomImagePresetDraft &&
                        avatarBgDraft.toUpperCase() === opt.hex.toUpperCase();
                      const bgClass =
                        AVATAR_BG_CLASS_MAP[opt.hex] ?? 'bg-[#1D2432] text-white';
                      return (
                        <button
                          key={opt.hex}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          aria-label={opt.label}
                          title={opt.label}
                          disabled={isSheetBusy}
                          onClick={() => {
                            if (selected) return;
                            setAvatarBgDraft(opt.hex);
                            if (hasCustomImagePresetDraft) {
                              setAvatarPresetDraft(
                                roleDraft === 'spectator'
                                  ? getDefaultSpectatorAvatarPreset(user.id || user.nickname)
                                  : '',
                              );
                            }
                            if (formError) setFormError(null);
                          }}
                          className={`h-7 rounded-full ${bgClass} flex items-center justify-center transition-transform active:scale-90 cursor-pointer disabled:opacity-50 ${
                            selected
                              ? 'ring-2 ring-offset-2 ring-[#C60100]'
                              : 'opacity-90 hover:opacity-100'
                          }`}
                        >
                          {selected && (
                            <Check className="w-3.5 h-3.5 text-white stroke-[2.75]" aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Avatar Style Selector */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[#6B7280]">
                      头像样式 ·{' '}
                      <span className="text-[#141518]">
                        {resolveAvatarStyleLabel(
                          avatarPresetDraft,
                          roleDraft,
                          user.id,
                          normalizedDraftNick || user.nickname,
                        )}
                      </span>
                    </span>
                    {roleDraft !== 'spectator' && (
                      <button
                        type="button"
                        disabled={isSheetBusy}
                        onClick={() => {
                          if (!hasCustomImagePresetDraft) return;
                          setAvatarPresetDraft('');
                          if (formError) setFormError(null);
                        }}
                        className={`text-[12px] font-semibold cursor-pointer ${
                          !hasCustomImagePresetDraft
                            ? 'text-[#9CA3AF]'
                            : 'text-[#C60100] hover:text-[#A00100]'
                        }`}
                      >
                        {!hasCustomImagePresetDraft ? '当前：默认球衣号' : '恢复默认球衣号'}
                      </button>
                    )}
                  </div>

                  {isUploadedAvatarPreset(avatarPresetDraft) && (
                    <p className="px-3 py-2 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC] text-[11.5px] text-[#6B7280] leading-snug">
                      该成员当前使用自定义上传头像；点选下方样式将覆盖原头像。
                    </p>
                  )}

                  {roleDraft === 'spectator' && (
                    <div
                      className="grid grid-cols-3 gap-2"
                      role="radiogroup"
                      aria-label="选择游客头像样式"
                    >
                      {SPECTATOR_AVATAR_PRESETS.map((opt) => {
                        const currentSpectatorPreset =
                          normalizeSpectatorAvatarPreset(avatarPresetDraft) ??
                          (hasCustomImagePresetDraft
                            ? undefined
                            : getDefaultSpectatorAvatarPreset(user.id || user.nickname));
                        const selected = currentSpectatorPreset === opt.id;
                        const bgClass =
                          AVATAR_BG_CLASS_MAP[avatarBgDraft] ?? 'bg-[#1D2432] text-white';
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            aria-label={opt.label}
                            disabled={isSheetBusy}
                            onClick={() => {
                              if (selected) return;
                              setAvatarPresetDraft(opt.id);
                              if (formError) setFormError(null);
                            }}
                            className={`min-h-[38px] px-2 py-1 rounded-xl border flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-50 ${
                              selected
                                ? 'border-[#C60100] bg-[#FEF2F2] ring-1 ring-[#C60100]/30'
                                : 'border-[#E6E8EC] bg-[#FAFBFD] hover:border-[#D1D5DB]'
                            }`}
                          >
                            <span
                              className={`w-5 h-5 rounded-md ${bgClass} p-0.5 flex items-center justify-center shrink-0`}
                            >
                              <SpectatorAvatarIcon preset={opt.id} className="w-full h-full" />
                            </span>
                            <span
                              className={`text-[11px] font-semibold truncate ${
                                selected ? 'text-[#C60100]' : 'text-[#141518]'
                              }`}
                            >
                              {opt.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div
                    className="grid grid-cols-4 gap-2"
                    role="radiogroup"
                    aria-label="选择精选头像"
                  >
                    {CUSTOM_AVATAR_PRESETS.map((opt) => {
                      const selected =
                        normalizeCustomAvatarPreset(avatarPresetDraft) === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={isSheetBusy}
                          onClick={() => {
                            if (selected) return;
                            setAvatarPresetDraft(opt.id);
                            if (formError) setFormError(null);
                          }}
                          className={`rounded-xl overflow-hidden flex flex-col text-center transition-all active:scale-[0.97] cursor-pointer disabled:opacity-50 ${
                            selected
                              ? 'ring-2 ring-[#C60100] bg-[#FEF2F2]'
                              : 'ring-1 ring-[#E6E8EC] bg-[#FAFBFD] hover:ring-[#D1D5DB]'
                          }`}
                        >
                          <span className="w-full aspect-square overflow-hidden block bg-[#1D2432]">
                            <img
                              src={CUSTOM_AVATAR_IMAGE_MAP[opt.id]}
                              alt={opt.label}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover block"
                            />
                          </span>
                          <span
                            className={`py-1.5 px-0.5 text-[10px] font-semibold leading-none truncate w-full ${
                              selected ? 'text-[#C60100]' : 'text-[#141518]'
                            }`}
                          >
                            {opt.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* 2. Role & Permissions (Draft only, saved on "完成") */}
          {showPermissionsSection && (
            <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-bold text-[#141518]">角色与权限</h3>
                <span className="text-[11px] text-[#9CA3AF]">点右上角「完成」生效</span>
              </div>

              {canChangeRole && (
                <div className="space-y-1.5">
                  <span className="block text-[12px] font-semibold text-[#6B7280]">账号角色</span>
                  <PillTabs<UserRole>
                    layoutId={roleTabsLayoutId}
                    ariaLabel="切换账号角色"
                    size="sm"
                    variant="red"
                    fullWidth
                    value={roleDraft}
                    onChange={handleRoleDraftChange}
                    options={ROLE_OPTIONS.map((opt) => ({
                      value: opt.value,
                      label: opt.label,
                      disabled: !canChangeRole || isSheetBusy,
                    }))}
                  />
                </div>
              )}

              {isSuperAdmin && !user.hiddenFromRoster && roleDraft !== 'spectator' && (
                <div className="pt-2.5 border-t border-[#F0F2F5] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-[#141518]">可建饭局</p>
                    <p className="text-[11px] text-[#6B7280] mt-0.5">
                      开启后可在创建房间时发起「约饭」局
                    </p>
                  </div>
                  <Toggle
                    checked={canCreateDiningDraft}
                    disabled={isSheetBusy}
                    dataTestId={`toggle-dining-${user.account}`}
                    ariaLabel="约饭发起权限"
                    size="sm"
                    onChange={(next) => {
                      setCanCreateDiningDraft(next);
                      if (formError) setFormError(null);
                    }}
                  />
                </div>
              )}

              {isSuperAdmin && !user.hiddenFromRoster && (
                <div className="pt-2.5 border-t border-[#F0F2F5] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-[#141518]">AI 助手入口</p>
                    <p className="text-[11px] text-[#6B7280] mt-0.5">
                      控制顶部栏是否展示 AI 球探入口
                    </p>
                  </div>
                  <Toggle
                    checked={aiEnabledDraft}
                    disabled={isSheetBusy}
                    dataTestId={`toggle-ai-${user.account}`}
                    ariaLabel="AI 助手入口"
                    size="sm"
                    onChange={(next) => {
                      setAiEnabledDraft(next);
                      if (formError) setFormError(null);
                    }}
                  />
                </div>
              )}
            </section>
          )}

          {/* 3. Text Fields Card (Saved together via header "完成") */}
          <form
            onSubmit={(e) => void handleComplete(e)}
            className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3"
          >
            <h3 className="text-[13px] font-bold text-[#141518]">基本资料</h3>

            <div className="space-y-2.5">
              <div>
                <label
                  htmlFor="edit-user-nickname"
                  className="block text-[12px] font-semibold text-[#6B7280] mb-1"
                >
                  昵称
                </label>
                <input
                  id="edit-user-nickname"
                  type="text"
                  value={nicknameDraft}
                  disabled={!canEdit || isSheetBusy}
                  maxLength={16}
                  onChange={(e) => {
                    setNicknameDraft(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="1-16 个字符"
                  className="w-full h-10 px-3 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] text-[14px] text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#C60100] focus:bg-white disabled:opacity-60 transition-colors"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-user-account"
                  className="block text-[12px] font-semibold text-[#6B7280] mb-1"
                >
                  登录账号
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="edit-user-account"
                    type="text"
                    value={accountDraft}
                    disabled={!canEdit || isSheetBusy}
                    maxLength={20}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(e) => {
                      setAccountDraft(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="2-20 位字母、数字或下划线"
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] text-[14px] text-[#141518] placeholder:text-[#9CA3AF] tabular-nums focus:outline-none focus:border-[#C60100] focus:bg-white disabled:opacity-60 transition-colors"
                  />
                  <button
                    type="button"
                    data-testid="admin-copy-account-btn"
                    aria-label={`复制账号 ${user.account}`}
                    onClick={() => void handleCopyAccount()}
                    className="h-10 px-3 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] hover:bg-[#F3F4F6] text-[12px] font-semibold text-[#141518] inline-flex items-center gap-1 shrink-0 active:scale-95 transition-all cursor-pointer"
                  >
                    {copiedAccount ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#16A34A]" aria-hidden="true" />
                        <span className="text-[#16A34A]">已复制</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#6B7280]" aria-hidden="true" />
                        <span>复制</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {showJerseyField && (
                <div>
                  <label
                    htmlFor="edit-user-jersey"
                    className="block text-[12px] font-semibold text-[#6B7280] mb-1"
                  >
                    球衣号码
                  </label>
                  <input
                    id="edit-user-jersey"
                    type="text"
                    inputMode="numeric"
                    maxLength={2}
                    value={jerseyDraft}
                    disabled={!canEdit || isSheetBusy}
                    onChange={(e) => {
                      setJerseyDraft(e.target.value.replace(/\D/g, '').slice(0, 2));
                      if (formError) setFormError(null);
                    }}
                    placeholder={
                      user.role === 'spectator' ? '00-99，留空自动分配' : '00-99'
                    }
                    className="w-full h-10 px-3 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] text-[14px] text-[#141518] placeholder:text-[#9CA3AF] tabular-nums focus:outline-none focus:border-[#C60100] focus:bg-white disabled:opacity-60 transition-colors"
                  />
                </div>
              )}
            </div>
          </form>

          {/* 4. Collapsible Password Reset Card */}
          {canEdit && (
            <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 overflow-hidden">
              <button
                type="button"
                aria-expanded={pwdExpanded}
                onClick={() => {
                  setPwdExpanded((prev) => !prev);
                  setPwdError(null);
                }}
                className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-[#FAFBFD] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <KeyRound className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
                  <span className="text-[13px] font-bold text-[#141518]">重置密码</span>
                  <span className="px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#6B7280] text-[10.5px] font-semibold leading-none">
                    {user.isDefaultPassword ? '默认密码' : '已设密码'}
                  </span>
                </div>
                <ChevronDown
                  className={`w-4 h-4 text-[#6B7280] transition-transform duration-200 ${
                    pwdExpanded ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              <AnimatePresence initial={false}>
                {pwdExpanded && (
                  <motion.form
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={SPRING_TRANSITION}
                    onSubmit={(e) => void handleResetPassword(e)}
                    className="overflow-hidden"
                  >
                    <div className="px-4 pb-4 pt-1 border-t border-[#F0F2F5] space-y-2.5">
                      <p className="text-[11px] text-[#6B7280]">
                        免原密码直接重置；重置后对方所有旧设备登录将立即失效。
                      </p>

                      {pwdError && (
                        <div
                          role="alert"
                          className="flex items-start gap-2 px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#C60100] text-[12px] font-medium"
                        >
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{pwdError}</span>
                        </div>
                      )}

                      <div className="relative flex items-center">
                        <input
                          id="edit-user-reset-password"
                          type={showPassword ? 'text' : 'password'}
                          value={newPassword}
                          maxLength={32}
                          autoComplete="new-password"
                          disabled={resettingPwd}
                          onChange={(e) => {
                            setNewPassword(e.target.value);
                            if (pwdError) setPwdError(null);
                          }}
                          placeholder="输入 4-32 位新密码"
                          className="w-full h-10 pl-3 pr-10 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] text-[14px] text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#C60100] focus:bg-white transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? '隐藏密码' : '显示密码'}
                          className="absolute right-1.5 w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#141518] cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <Eye className="w-4 h-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <button
                          type="button"
                          disabled={resettingPwd}
                          onClick={() => {
                            setNewPassword(DEFAULT_INITIAL_PASSWORD);
                            setShowPassword(true);
                            setPwdError(null);
                          }}
                          className="min-h-[36px] px-3 rounded-xl bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#C60100] text-[12px] font-semibold cursor-pointer transition-colors"
                        >
                          填入默认密码 {DEFAULT_INITIAL_PASSWORD}
                        </button>

                        <button
                          type="submit"
                          disabled={
                            resettingPwd || newPassword.length < 4 || newPassword.length > 32
                          }
                          className="min-h-[36px] px-4 rounded-xl bg-[#141518] hover:bg-[#272930] text-white text-[12px] font-bold inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                        >
                          {resettingPwd && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          <span>{resettingPwd ? '重置中…' : '确认重置'}</span>
                        </button>
                      </div>
                    </div>
                  </motion.form>
                )}
              </AnimatePresence>
            </section>
          )}

          {/* 5. Bottom Actions: View Activity + Delete Member */}
          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={() => setActivityOpen(true)}
              className="w-full bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:border-[#D1D5DB] active:scale-[0.99] transition-all cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-[#FEF2F2] text-[#C60100] flex items-center justify-center shrink-0">
                  <Activity className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-[14px] font-bold text-[#141518]">查看活动</p>
                  <p className="text-[11.5px] text-[#6B7280] tabular-nums truncate mt-0.5">
                    {activitySubtitle}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0" aria-hidden="true" />
            </button>

            {canDelete && (
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteConfirmOpen(true)}
                className="w-full min-h-[46px] rounded-[16px] bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] text-[#C60100] text-[14px] font-bold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] disabled:opacity-50 transition-all cursor-pointer"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
                <span>删除成员</span>
              </button>
            )}
          </div>
        </div>
      </BottomSheetModal>

      {nestedOverlays}
    </>
  );
};
