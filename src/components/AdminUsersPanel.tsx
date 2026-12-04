import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  UtensilsCrossed,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  isUploadedAvatarPreset,
  normalizeUploadedAvatarPreset,
} from '../shared/avatarRules';
import {
  AVATAR_BG_PALETTE,
  CUSTOM_AVATAR_PRESETS,
  DEFAULT_INITIAL_PASSWORD,
  SPECTATOR_AVATAR_PRESETS,
  canManageTargetAccount,
  formatJerseyNumber,
  getDefaultSpectatorAvatarPreset,
  normalizeAnyAvatarPreset,
  normalizeCustomAvatarPreset,
  pickRandomSpectatorAvatarPreset,
  type AnyAvatarPresetId,
} from '../shared/scoring';
import type {
  AdminUserAccount,
  BootstrapResponse,
  PublicPlayer,
  UserRole,
} from '../shared/types';
import { UserActivityModal } from './UserActivityModal';
import { BottomSheetModal } from './BottomSheetModal';
import { useOverlayBackGuard } from '../lib/useOverlayBackGuard';
import {
  AVATAR_BG_CLASS_MAP,
  CUSTOM_AVATAR_IMAGE_MAP,
  getDefaultAvatarBgHex,
  PlayerAvatar,
  SpectatorAvatarIcon,
  SuperAdminAvatar,
} from './PlayerAvatar';

const noopClose = () => {};

interface AdminUsersPanelProps {
  currentUser: PublicPlayer;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
  onSelectRoom?: (roomId: string) => void;
  onClose?: () => void;
}

type FilterKey = 'all' | 'admins' | 'players' | 'spectators';

function formatShortDate(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '--';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ts));
}

function getRoleMeta(role: UserRole): { label: string; className: string } {
  if (role === 'super_admin') {
    return {
      label: '系统超管',
      className: 'bg-[#141518] text-white',
    };
  }
  if (role === 'admin') {
    return {
      label: '管理员',
      className: 'bg-[#FEF2F2] text-[#C60100] border border-[#FECACA]',
    };
  }
  if (role === 'spectator') {
    return {
      label: '游客',
      className: 'bg-[#EEF2FF] text-[#3730A3] border border-[#C7D2FE]',
    };
  }
  return {
    label: '球手',
    className: 'bg-[#F3F4F6] text-[#4B5563]',
  };
}

export const AdminUsersPanel: React.FC<AdminUsersPanelProps> = ({
  currentUser,
  onDataUpdate,
  onToast,
  onSelectRoom,
  onClose,
}) => {
  useOverlayBackGuard(Boolean(onClose), onClose ?? noopClose);
  const [users, setUsers] = useState<AdminUserAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');

  // Create / Edit modal state
  const [formMode, setFormMode] = useState<'create' | 'edit' | null>(null);
  const [editingUser, setEditingUser] = useState<AdminUserAccount | null>(null);
  const [nickname, setNickname] = useState('');
  const [account, setAccount] = useState('');
  const [jerseyNumber, setJerseyNumber] = useState('');
  const [avatarBg, setAvatarBg] = useState(AVATAR_BG_PALETTE[0].hex);
  const [avatarPreset, setAvatarPreset] = useState<string>('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<UserRole>('player');
  const [canCreateDining, setCanCreateDining] = useState(false);
  const [aiDisabledUserIds, setAiDisabledUserIds] = useState<string[]>([]);
  const [aiEntryEnabled, setAiEntryEnabled] = useState(true);
  const [togglingDiningUserId, setTogglingDiningUserId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copiedAccount, setCopiedAccount] = useState(false);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<AdminUserAccount | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Activity record modal state
  const [activityTarget, setActivityTarget] = useState<AdminUserAccount | null>(null);

  const isSuperAdmin = currentUser.role === 'super_admin';

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [res, aiCfg] = await Promise.all([
        api.adminListUsers(),
        isSuperAdmin ? api.adminGetAiConfig().catch(() => null) : Promise.resolve(null),
      ]);
      setUsers(res.users);
      if (aiCfg) {
        setAiDisabledUserIds(aiCfg.governance.disabledUserIds ?? []);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '加载账号列表失败');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const stats = useMemo(() => {
    const total = users.length;
    const admins = users.filter((u) => u.role === 'super_admin' || u.role === 'admin').length;
    const players = users.filter((u) => u.role === 'player').length;
    const spectators = users.filter((u) => u.role === 'spectator').length;
    return { total, admins, players, spectators };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return users.filter((u) => {
      if (filter === 'admins' && u.role !== 'super_admin' && u.role !== 'admin') return false;
      if (filter === 'players' && u.role !== 'player') return false;
      if (filter === 'spectators' && u.role !== 'spectator') return false;
      if (!keyword) return true;
      return (
        u.nickname.toLowerCase().includes(keyword) ||
        u.account.toLowerCase().includes(keyword) ||
        u.jerseyNumber.includes(keyword)
      );
    });
  }, [users, search, filter]);

  const openCreateModal = () => {
    setFormMode('create');
    setEditingUser(null);
    setNickname('');
    setAccount('');
    setJerseyNumber('');
    setAvatarBg(AVATAR_BG_PALETTE[0].hex);
    setAvatarPreset('');
    setPassword('');
    setShowPassword(false);
    setRole('player');
    setCanCreateDining(false);
    setFormError(null);
  };

  const openEditModal = (target: AdminUserAccount) => {
    setFormMode('edit');
    setEditingUser(target);
    setNickname(target.nickname);
    setAccount(target.account);
    setJerseyNumber(target.jerseyNumber);
    setAvatarBg(target.avatarBg ?? getDefaultAvatarBgHex(target.nickname, target.jerseyNumber));
    setAvatarPreset(
      normalizeUploadedAvatarPreset(target.avatarPreset) ??
        (target.role === 'spectator'
          ? normalizeAnyAvatarPreset(target.avatarPreset) ??
              getDefaultSpectatorAvatarPreset(target.id || target.nickname)
          : normalizeCustomAvatarPreset(target.avatarPreset) ?? ''),
    );
    setPassword('');
    setShowPassword(false);
    setRole(target.role);
    setCanCreateDining(target.role === 'spectator' ? false : Boolean(target.canCreateDining));
    setAiEntryEnabled(!aiDisabledUserIds.includes(target.id));
    setFormError(null);
  };

  const closeFormModal = () => {
    setFormMode(null);
    setEditingUser(null);
    setFormError(null);
    setCopiedAccount(false);
  };

  const handleCopyAccount = async () => {
    const targetAccount = (account.trim() || editingUser?.account || '').toUpperCase();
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
      window.setTimeout(() => setCopiedAccount(false), 1800);
    } catch {
      onToast('复制失败，请手动选中账号复制');
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (formMode === 'create') {
      if (!password || password.length < 4 || password.length > 32) {
        setFormError('初始密码长度需为 4-32 位');
        return;
      }
      setSubmitting(true);
      try {
        const effectiveCreateRole: UserRole = isSuperAdmin ? role : 'player';
        const res = await api.adminCreateUser({
          nickname: nickname.trim(),
          account: account.trim(),
          password,
          jerseyNumber:
            effectiveCreateRole === 'spectator' ? undefined : jerseyNumber.trim() || undefined,
          avatarBg,
          avatarPreset:
            effectiveCreateRole === 'spectator'
              ? avatarPreset || pickRandomSpectatorAvatarPreset()
              : normalizeCustomAvatarPreset(avatarPreset) ?? undefined,
          role: effectiveCreateRole,
          canCreateDining:
            isSuperAdmin && effectiveCreateRole !== 'spectator' ? canCreateDining : undefined,
        });
        setUsers(res.users);
        onDataUpdate(res.bootstrap);
        closeFormModal();
        onToast(`已新增账号：${res.user.nickname}（${res.user.account}）`);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : '创建账号失败');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (formMode === 'edit' && editingUser) {
      if (password.length > 0 && (password.length < 4 || password.length > 32)) {
        setFormError('新密码长度需为 4-32 位');
        return;
      }
      const canChangeRole = canManageTargetAccount(currentUser, editingUser, 'change_role').allowed;
      const effectiveRole = canChangeRole ? role : editingUser.role;
      setSubmitting(true);
      try {
        const res = await api.adminUpdateUser(editingUser.id, {
          nickname: nickname.trim(),
          account: account.trim(),
          jerseyNumber:
            editingUser.hiddenFromRoster || effectiveRole === 'spectator'
              ? undefined
              : jerseyNumber.trim() && jerseyNumber.trim() !== '--'
                ? formatJerseyNumber(jerseyNumber)
                : undefined,
          avatarBg: editingUser.hiddenFromRoster ? undefined : avatarBg,
          avatarPreset: editingUser.hiddenFromRoster
            ? undefined
            : isUploadedAvatarPreset(avatarPreset)
              ? avatarPreset
              : effectiveRole === 'spectator'
                ? avatarPreset || getDefaultSpectatorAvatarPreset(editingUser.id || nickname)
                : normalizeCustomAvatarPreset(avatarPreset) ?? '',
          password: password.length > 0 ? password : undefined,
          role: canChangeRole ? role : undefined,
          canCreateDining:
            isSuperAdmin && !editingUser.hiddenFromRoster
              ? effectiveRole === 'spectator'
                ? false
                : canCreateDining
              : undefined,
        });
        if (isSuperAdmin && !editingUser.hiddenFromRoster) {
          const wasEnabled = !aiDisabledUserIds.includes(editingUser.id);
          if (aiEntryEnabled !== wasEnabled) {
            const aiRes = await api.adminSetUserAiAccess(editingUser.id, !aiEntryEnabled);
            setAiDisabledUserIds(aiRes.disabledUserIds);
          }
        }
        setUsers(res.users);
        onDataUpdate(res.bootstrap);
        closeFormModal();
        onToast(
          res.passwordReset
            ? `已更新 ${res.user.nickname} 并重置密码，对方旧登录已立即失效`
            : `已更新账号：${res.user.nickname}`,
        );
      } catch (err) {
        setFormError(err instanceof Error ? err.message : '保存修改失败');
      } finally {
        setSubmitting(false);
      }
    }
  };

  const handleToggleDiningPermission = async (target: AdminUserAccount) => {
    if (
      !isSuperAdmin ||
      target.hiddenFromRoster ||
      target.role === 'spectator' ||
      togglingDiningUserId
    ) {
      return;
    }
    const nextValue = !target.canCreateDining;
    setTogglingDiningUserId(target.id);
    try {
      const res = await api.adminUpdateUser(target.id, { canCreateDining: nextValue });
      setUsers(res.users);
      onDataUpdate(res.bootstrap);
      onToast(
        nextValue
          ? `已为「${target.nickname}」开通约饭发起权限`
          : `已收回「${target.nickname}」的约饭发起权限`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新约饭权限失败');
    } finally {
      setTogglingDiningUserId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await api.adminDeleteUser(deleteTarget.id);
      setUsers(res.users);
      onDataUpdate(res.bootstrap);
      setDeleteTarget(null);
      onToast(`已删除账号「${res.deletedNickname}」并完成数据脱敏清理`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除账号失败');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const canChangeRoleInForm =
    formMode === 'create'
      ? isSuperAdmin
      : Boolean(
          editingUser && canManageTargetAccount(currentUser, editingUser, 'change_role').allowed,
        );

  const previewNickname = nickname.trim() || editingUser?.nickname || '新球手';
  const previewJersey = jerseyNumber.trim() || editingUser?.jerseyNumber || '00';

  const content = (
    <div className="space-y-3">
      {/* Header + Primary Action */}
      <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-bold text-[#141518] truncate">全量账号管理</h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadUsers()}
              aria-label="刷新账号列表"
              className="min-h-[36px] min-w-[36px] rounded-xl border border-[#E6E8EC] text-[#6B7280] hover:text-[#141518] flex items-center justify-center"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="min-h-[36px] px-3 rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>新增账号</span>
            </button>
          </div>
        </div>
      </section>

      {/* Search & Role Filter */}
      <section className="bg-white rounded-2xl border border-[#E6E8EC] p-3 space-y-2.5">
        <div className="relative">
          <Search
            className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="搜索账号"
            placeholder="搜索昵称、登录账号或球号（如 科比 / YY08）"
            className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] text-xs text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
          />
        </div>

        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#F2F4F7]" role="tablist" aria-label="账号筛选">
          {(
            [
              { key: 'all', label: `全部 ${stats.total}` },
              { key: 'admins', label: `管理 ${stats.admins}` },
              { key: 'players', label: `球手 ${stats.players}` },
              { key: 'spectators', label: `游客 ${stats.spectators}` },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={filter === item.key}
              onClick={() => setFilter(item.key)}
              className={`min-h-[34px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                filter === item.key
                  ? 'bg-white text-[#C60100] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#141518]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </section>

      {/* Account List */}
      {loading && users.length === 0 ? (
        <div className="space-y-2.5">
          <div className="h-24 rounded-2xl bg-[#E5E7EB] animate-pulse" />
          <div className="h-24 rounded-2xl bg-[#E5E7EB] animate-pulse" />
        </div>
      ) : loadError ? (
        <div className="bg-white rounded-2xl border border-[#E6E8EC] p-5 text-center">
          <p className="text-xs text-[#B91C1C] font-medium">{loadError}</p>
          <button
            type="button"
            onClick={() => void loadUsers()}
            className="mt-3 min-h-[38px] px-4 rounded-xl bg-[#C60100] text-white text-xs font-semibold"
          >
            重试加载
          </button>
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E6E8EC] p-8 text-center">
          <p className="text-xs text-[#6B7280]">未找到符合条件的账号</p>
        </div>
      ) : (
        <div className="space-y-2.5" data-testid="admin-users-list">
          {filteredUsers.map((u) => {
            const roleMeta = getRoleMeta(u.role);
            const canEdit = canManageTargetAccount(currentUser, u, 'edit').allowed;
            const canDelete = canManageTargetAccount(currentUser, u, 'delete').allowed;
            const isSelf = u.id === currentUser.id;

            return (
              <article
                key={u.id}
                className="bg-white rounded-2xl border border-[#E6E8EC] p-4 space-y-3.5"
              >
                <button
                  type="button"
                  onClick={() => setActivityTarget(u)}
                  aria-label={`查看 ${u.nickname} 的个人活动记录`}
                  className="w-full text-left flex items-center justify-between gap-2.5 rounded-xl -m-1 p-1 pb-3 hover:bg-[#F9FAFB] active:bg-[#F3F4F6] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {u.hiddenFromRoster ? (
                      <SuperAdminAvatar size="md" />
                    ) : (
                      <PlayerAvatar
                        nickname={u.nickname}
                        jerseyNumber={u.jerseyNumber}
                        avatarBg={u.avatarBg}
                        avatarPreset={u.avatarPreset}
                        role={u.role}
                        size="md"
                      />
                    )}

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-bold text-[#141518] truncate max-w-[130px]">
                          {u.nickname}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold leading-none ${roleMeta.className}`}
                        >
                          {roleMeta.label}
                        </span>
                        {!u.hiddenFromRoster && u.role !== 'spectator' && u.canCreateDining && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold leading-none bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A]">
                            <UtensilsCrossed className="w-2.5 h-2.5" aria-hidden="true" />
                            约饭权
                          </span>
                        )}
                        {isSelf && (
                          <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold leading-none bg-[#EEF2FF] text-[#3730A3]">
                            当前
                          </span>
                        )}
                        {u.isOnline && (
                          <span
                            className="inline-flex items-center gap-1 text-[10px] font-medium text-[#15803D]"
                            aria-label="当前在线"
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E]" />
                            在线
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-[#6B7280] mt-1.5 tabular-nums truncate">
                        账号 {u.account}
                        {!u.hiddenFromRoster && u.role !== 'spectator' && ` · #${u.jerseyNumber}`}
                        {` · ${formatShortDate(u.createdAt)}`}
                      </p>
                      <p className="text-xs text-[#6B7280] mt-1 tabular-nums truncate">
                        {u.hiddenFromRoster ? (
                          '系统账号 · 不计入评分榜与热度榜'
                        ) : u.role === 'spectator' ? (
                          `游客账号 · 发评 ${u.authoredCommentsCount} · 约饭 ${u.joinedRoomsCount}`
                        ) : (
                          <>
                            {`本周收评 ${u.receivedRatingsCount} · 发评 ${u.authoredCommentsCount} · 房间 ${u.joinedRoomsCount}`}
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#6B7280] shrink-0">
                    <span>活动</span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#9CA3AF]" aria-hidden="true" />
                  </span>
                </button>

                {/* Actions */}
                <div className="pt-3.5 border-t border-[#F3F4F6]">
                  <div className="flex items-center gap-2 flex-wrap justify-end [&>button]:flex-1">
                    {isSuperAdmin && !u.hiddenFromRoster && u.role !== 'spectator' && (
                      <button
                        type="button"
                        disabled={togglingDiningUserId === u.id}
                        onClick={() => void handleToggleDiningPermission(u)}
                        aria-pressed={Boolean(u.canCreateDining)}
                        aria-label={
                          u.canCreateDining
                            ? `收回 ${u.nickname} 的约饭发起权限`
                            : `为 ${u.nickname} 开通约饭发起权限`
                        }
                        data-testid={`toggle-dining-${u.account}`}
                        className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap transition-colors disabled:opacity-60 ${
                          u.canCreateDining
                            ? 'border-[#F59E0B] bg-[#FFFBEB] text-[#B45309] hover:bg-[#FEF3C7]'
                            : 'border-[#DCE0E6] bg-white text-[#4B5563] hover:bg-[#F9FAFB]'
                        }`}
                      >
                        <UtensilsCrossed className="w-3 h-3" aria-hidden="true" />
                        <span>{u.canCreateDining ? '已开约饭' : '开通约饭'}</span>
                      </button>
                    )}

                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => openEditModal(u)}
                        aria-label={`编辑 ${u.nickname}`}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#DCE0E6] bg-white hover:bg-[#F9FAFB] text-xs font-semibold text-[#141518] flex items-center justify-center gap-1 whitespace-nowrap"
                      >
                        <Pencil className="w-3 h-3 text-[#4B5563]" aria-hidden="true" />
                        <span>{isSelf ? '改密/资料' : '编辑/改密'}</span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-[#9CA3AF] px-1">受保护</span>
                    )}

                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(u)}
                        aria-label={`删除 ${u.nickname}`}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2]/70 hover:bg-[#FEF2F2] text-xs font-semibold text-[#B91C1C] flex items-center justify-center gap-1 whitespace-nowrap"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                        <span>删除</span>
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit Account Modal */}
      {formMode && (
        <BottomSheetModal
          ariaLabel={formMode === 'create' ? '新增账号' : `编辑账号 ${editingUser?.nickname ?? ''}`}
          onClose={closeFormModal}
          panelClassName="w-full max-w-[460px] max-h-[90dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-7 shadow-2xl flex flex-col"
        >
            <div
              data-sheet-drag-zone="true"
              className="flex items-center justify-between mb-3.5 shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
            >
              <h3 className="text-lg font-bold text-[#141518]">
                {formMode === 'create' ? '新增球手账号' : '编辑账号 / 重置密码'}
              </h3>
            </div>

            <form onSubmit={handleFormSubmit} className="flex flex-col min-h-0 flex-1">
              <div className="space-y-3.5 overflow-y-auto app-scroll sheet-scroll-layer pr-1 flex-1 pb-2">
              {!editingUser?.hiddenFromRoster && (
                <div className="rounded-2xl bg-[#FAFBFD] border border-[#E6E8EC] p-3 flex items-center gap-3">
                  <PlayerAvatar
                    nickname={previewNickname}
                    jerseyNumber={role === 'spectator' ? '--' : previewJersey}
                    avatarBg={avatarBg}
                    avatarPreset={avatarPreset || undefined}
                    role={role}
                    size="md"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#141518] truncate">{previewNickname}</p>
                    <p className="text-[11px] text-[#6B7280] mt-0.5 tabular-nums">
                      账号 {account.trim().toUpperCase() || '--'}
                      {role === 'spectator' ? ' · 游客' : ` · #${formatJerseyNumber(previewJersey)}`}
                    </p>
                  </div>
                </div>
              )}

              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-[#FEF2F2] text-[#B91C1C] text-xs"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="admin-form-nickname"
                  className="block text-xs font-semibold text-[#4B5563] mb-1.5"
                >
                  昵称（1-16 字，不可重复）
                </label>
                <input
                  id="admin-form-nickname"
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  maxLength={16}
                  required
                  placeholder={role === 'spectator' ? '例如：场边吃瓜群众' : '例如：园区库里'}
                  className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="admin-form-account"
                    className="block text-xs font-semibold text-[#4B5563]"
                  >
                    登录账号（2-20 位字母、数字或下划线）
                  </label>
                  {formMode === 'edit' && (account.trim() || editingUser?.account) && (
                    <button
                      type="button"
                      data-testid="admin-copy-account-btn"
                      onClick={() => void handleCopyAccount()}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#DCE0E6] bg-white hover:bg-[#F3F4F6] text-[11px] font-semibold text-[#141518] shrink-0 transition-colors"
                    >
                      {copiedAccount ? (
                        <>
                          <Check className="w-3 h-3 text-[#15803D]" aria-hidden="true" />
                          <span className="text-[#15803D]">已复制</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3 text-[#6B7280]" aria-hidden="true" />
                          <span>复制账号</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
                <input
                  id="admin-form-account"
                  type="text"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                  maxLength={20}
                  required
                  autoCapitalize="characters"
                  placeholder="例如：YY19"
                  className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
                />
              </div>

              {!editingUser?.hiddenFromRoster && (
                <>
                  {role !== 'spectator' && (
                    <div>
                      <label
                        htmlFor="admin-form-jersey"
                        className="block text-xs font-semibold text-[#4B5563] mb-1.5"
                      >
                        球衣号码（00-99，留空则自动分配最小空闲号）
                      </label>
                      <input
                        id="admin-form-jersey"
                        type="text"
                        inputMode="numeric"
                        maxLength={2}
                        required={formMode === 'edit' && editingUser?.role !== 'spectator'}
                        value={jerseyNumber === '--' ? '' : jerseyNumber}
                        onChange={(e) => setJerseyNumber(e.target.value.replace(/\D/g, '').slice(0, 2))}
                        placeholder="如：08、23、99"
                        className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm font-score font-bold text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
                      />
                    </div>
                  )}

                  {/* Preset Popular Avatar Gallery (Crow Plane #1 + Basketball/NBA/Hupu) */}
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-xs font-semibold text-[#4B5563]">
                        精选头像
                      </span>
                      {role !== 'spectator' && (
                        <button
                          type="button"
                          onClick={() => setAvatarPreset('')}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors ${
                            !normalizeCustomAvatarPreset(avatarPreset) &&
                            !isUploadedAvatarPreset(avatarPreset)
                              ? 'border-[#C60100] bg-[#FEF2F2] text-[#C60100]'
                              : 'border-[#DCE0E6] bg-white text-[#6B7280] hover:text-[#141518]'
                          }`}
                        >
                          {!normalizeCustomAvatarPreset(avatarPreset) &&
                          !isUploadedAvatarPreset(avatarPreset)
                            ? '当前：默认球衣号'
                            : '恢复默认球衣号'}
                        </button>
                      )}
                    </div>
                    {isUploadedAvatarPreset(avatarPreset) && (
                      <p className="text-[11px] text-[#6B7280] mb-2">
                        该用户当前使用自定义上传头像；如无需修改请保留，或选择下方样式覆盖。
                      </p>
                    )}
                    <div
                      className="grid grid-cols-4 gap-2 p-0.5"
                      role="radiogroup"
                      aria-label="选择精选头像"
                    >
                      {CUSTOM_AVATAR_PRESETS.map((opt) => {
                        const selected = avatarPreset === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => setAvatarPreset(opt.id)}
                            className={`group rounded-xl overflow-hidden flex flex-col text-center transition-all active:scale-[0.97] ${
                              selected
                                ? 'ring-2 ring-[#C60100] bg-[#FEF2F2]/60'
                                : 'ring-1 ring-[#E6E8EC] bg-[#FAFBFD] hover:ring-[#CBD5E1]'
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
                              className={`py-1.5 px-0.5 text-[10.5px] font-semibold leading-none truncate w-full ${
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

                  {role === 'spectator' && (
                    <div>
                      <span className="block text-xs font-semibold text-[#4B5563] mb-2">
                        游客专属徽章
                      </span>
                      <div
                        className="grid grid-cols-3 gap-2"
                        role="radiogroup"
                        aria-label="选择游客头像样式"
                      >
                        {SPECTATOR_AVATAR_PRESETS.map((opt) => {
                          const selected = avatarPreset === opt.id;
                          const bgClass = AVATAR_BG_CLASS_MAP[avatarBg] ?? 'bg-[#1D2432] text-white';
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              aria-label={opt.label}
                              title={opt.label}
                              onClick={() => setAvatarPreset(opt.id)}
                              className={`min-h-[44px] px-2 py-1.5 rounded-xl border flex items-center gap-2 transition-all active:scale-95 ${
                                selected
                                  ? 'border-[#C60100] bg-[#FEF2F2]/70 ring-1 ring-[#C60100]/40'
                                  : 'border-[#E6E8EC] bg-[#FAFBFD] hover:border-[#D1D5DB]'
                              }`}
                            >
                              <span
                                className={`w-7 h-7 rounded-lg ${bgClass} p-1 flex items-center justify-center shrink-0`}
                              >
                                <SpectatorAvatarIcon preset={opt.id} className="w-full h-full" />
                              </span>
                              <span className="text-[11px] font-semibold text-[#141518] truncate">
                                {opt.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {!normalizeCustomAvatarPreset(avatarPreset) &&
                    !isUploadedAvatarPreset(avatarPreset) && (
                  <div>
                    <span className="block text-xs font-semibold text-[#4B5563] mb-2">
                      头像背景色
                    </span>
                    <div className="grid grid-cols-6 gap-2" role="radiogroup" aria-label="选择头像背景色">
                      {AVATAR_BG_PALETTE.map((option) => {
                        const selected = avatarBg.toUpperCase() === option.hex.toUpperCase();
                        const bgClass = AVATAR_BG_CLASS_MAP[option.hex] ?? 'bg-[#1D2432] text-white';
                        return (
                          <button
                            key={option.hex}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            aria-label={option.label}
                            title={option.label}
                            onClick={() => setAvatarBg(option.hex)}
                            className={`h-9 rounded-xl ${bgClass} flex items-center justify-center transition-transform active:scale-95 ${
                              selected
                                ? 'ring-2 ring-offset-2 ring-[#C60100]'
                                : 'opacity-90 hover:opacity-100'
                            }`}
                          >
                            {selected && <Check className="w-4 h-4 text-white stroke-[2.5]" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  )}
                </>
              )}

              {/* Dining Creation Permission Toggle (super_admin only, non-hidden non-spectator users) */}
              {isSuperAdmin && !editingUser?.hiddenFromRoster && role !== 'spectator' && (
                <div className="rounded-2xl border border-[#FDE68A] bg-[#FFFBEB]/70 p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#92400E]">
                        <UtensilsCrossed className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>约饭发起权限</span>
                      </span>
                      <p className="text-[11px] text-[#78350F]/80 mt-1 leading-relaxed">
                        开启后可在创建房间时发起「约饭」局，并独享邀请、专属链接与入局审批权限。
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={canCreateDining}
                      aria-label="切换约饭发起权限"
                      onClick={() => setCanCreateDining((v) => !v)}
                      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                        canCreateDining ? 'bg-[#D97706]' : 'bg-[#D1D5DB]'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                          canCreateDining ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              )}

              {/* Personal Top AI Entry Toggle (super_admin only, edit mode, non-hidden users) */}
              {isSuperAdmin && formMode === 'edit' && editingUser && !editingUser.hiddenFromRoster && (
                <div className="rounded-2xl border border-[#FECACA] bg-[#FEF2F2]/60 p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#991B1B]">
                        <Sparkles className="w-3.5 h-3.5 text-[#C60100]" aria-hidden="true" />
                        <span>个人顶部 AI 入口</span>
                      </span>
                      <p className="text-[11px] text-[#7F1D1D]/80 mt-1 leading-relaxed">
                        控制该成员是否在顶部栏展示 AI 入口并允许使用 AI 球探对话。
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={aiEntryEnabled}
                      aria-label="切换个人顶部 AI 入口"
                      onClick={() => setAiEntryEnabled((v) => !v)}
                      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                        aiEntryEnabled ? 'bg-[#C60100]' : 'bg-[#D1D5DB]'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                          aiEntryEnabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              )}

              {/* Role selector (super_admin only, non-super_admin targets) */}
              {canChangeRoleInForm && (
                <div>
                  <span className="block text-xs font-semibold text-[#4B5563] mb-1.5">
                    账号权限角色
                  </span>
                  <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="账号权限角色">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={role === 'player'}
                      onClick={() => setRole('player')}
                      className={`min-h-[42px] px-2 rounded-xl border text-xs font-semibold transition-colors ${
                        role === 'player'
                          ? 'border-[#C60100] bg-[#FEF2F2] text-[#C60100]'
                          : 'border-[#DCE0E6] bg-white text-[#4B5563]'
                      }`}
                    >
                      普通球手
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={role === 'spectator'}
                      onClick={() => {
                        setRole('spectator');
                        setCanCreateDining(false);
                      }}
                      className={`min-h-[42px] px-2 rounded-xl border text-xs font-semibold transition-colors ${
                        role === 'spectator'
                          ? 'border-[#C60100] bg-[#FEF2F2] text-[#C60100]'
                          : 'border-[#DCE0E6] bg-white text-[#4B5563]'
                      }`}
                    >
                      游客
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={role === 'admin'}
                      onClick={() => setRole('admin')}
                      className={`min-h-[42px] px-2 rounded-xl border text-xs font-semibold transition-colors ${
                        role === 'admin'
                          ? 'border-[#C60100] bg-[#FEF2F2] text-[#C60100]'
                          : 'border-[#DCE0E6] bg-white text-[#4B5563]'
                      }`}
                    >
                      球手管理员
                    </button>
                  </div>
                  <p className="text-[11px] text-[#6B7280] mt-1">
                    游客不上球员榜且不可进篮球房；球手管理员可管理普通球手与游客账号。
                  </p>
                </div>
              )}

              {/* Password / Passwordless Reset */}
              <div className="rounded-2xl border border-[#E6E8EC] bg-[#FAFBFD] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="admin-form-password"
                    className="text-xs font-bold text-[#141518]"
                  >
                    {formMode === 'create' ? '初始登录密码（必填）' : '免原密码重置（选填）'}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setPassword(DEFAULT_INITIAL_PASSWORD);
                      setShowPassword(true);
                    }}
                    className="text-[11px] font-semibold text-[#C60100] hover:underline"
                  >
                    {formMode === 'create' ? '填入 123456' : '设为 123456'}
                  </button>
                </div>

                <div className="relative">
                  <input
                    id="admin-form-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    maxLength={32}
                    required={formMode === 'create'}
                    autoComplete="new-password"
                    placeholder={
                      formMode === 'create'
                        ? '输入 4-32 位初始密码'
                        : '留空则不修改密码；输入 4-32 位直接重置'
                    }
                    className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-[#DCE0E6] bg-white text-sm text-[#141518] focus:outline-none focus:border-[#C60100]"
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

                <p className="text-[11px] text-[#6B7280] leading-relaxed">
                  {formMode === 'create'
                    ? '密码采用单向加盐哈希存储，后台不保留明文。'
                    : '重置后对方所有旧设备的登录凭证会立刻失效并强制下线。'}
                </p>
              </div>
              </div>

              <div className="pt-3 mt-2 border-t border-[#F0F2F5] shrink-0">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-12 rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {submitting
                    ? '提交中...'
                    : formMode === 'create'
                      ? '确认新增账号'
                      : '保存账号修改'}
                </button>
              </div>
            </form>
        </BottomSheetModal>
      )}

      {/* Delete Account Confirmation Modal */}
      {deleteTarget && (
        <BottomSheetModal
          ariaLabel={`确认删除账号 ${deleteTarget.nickname}`}
          onClose={() => setDeleteTarget(null)}
          dismissDisabled={deleting}
          panelClassName="w-full max-w-[420px] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-5 shadow-2xl space-y-4"
        >
            <div
              data-sheet-drag-zone="true"
              className="flex items-start gap-3 cursor-grab active:cursor-grabbing touch-none select-none"
            >
              <div className="w-10 h-10 rounded-xl bg-[#FEF2F2] text-[#C60100] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#141518]">
                  确认永久删除「{deleteTarget.nickname}」？
                </h3>
                <p className="text-xs text-[#6B7280] mt-1 tabular-nums">
                  账号 {deleteTarget.account}
                  {deleteTarget.role === 'spectator'
                    ? ' · 游客'
                    : deleteTarget.jerseyNumber !== '--'
                      ? ` · #${deleteTarget.jerseyNumber}`
                      : ''}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#FAFBFD] border border-[#E6E8EC] p-3 text-xs text-[#4B5563] space-y-1.5 leading-relaxed">
              <p>• 对方所有设备登录状态立即失效，无法再次登录。</p>
              <p>• 自动移出所有约球房并清理相关邀请（房主顺延，空房解散）。</p>
              <p>• 清理其个人主页收到的评分与评论。</p>
              <p>• 保留其在他人主页留下的历史评论与回复，作者脱敏为「已注销球手」。</p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="min-h-[44px] rounded-xl border border-[#DCE0E6] bg-white text-sm font-semibold text-[#141518]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="min-h-[44px] rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-sm font-semibold disabled:opacity-60"
              >
                {deleting ? '删除中...' : '确认永久删除'}
              </button>
            </div>
        </BottomSheetModal>
      )}
      {/* Player Personal Activity Record Modal */}
      <UserActivityModal
        userId={activityTarget?.id ?? null}
        mode="admin"
        fallbackUser={activityTarget}
        onClose={() => setActivityTarget(null)}
        onSelectRoom={onSelectRoom}
      />
    </div>
  );

  if (onClose) {
    return (
      <div
        className="fixed inset-0 z-40 bg-[#F4F5F7] flex justify-center"
        role="dialog"
        aria-modal="true"
        aria-label="账号管理后台"
      >
        <div data-overlay-page="true" className="w-full max-w-[480px] h-full bg-[#F4F5F7] flex flex-col shadow-xl sheet-panel-gpu will-change-transform">
          <header className="shrink-0 bg-[#C60100] text-white pt-safe">
            <div className="h-[52px] px-3 flex items-center justify-between">
              <button
                type="button"
                onClick={onClose}
                aria-label="返回我的页面"
                className="min-h-[44px] px-2 -ml-1 flex items-center gap-1 text-sm font-semibold"
              >
                <ChevronLeft className="w-5 h-5" />
                <span>返回</span>
              </button>
              <span className="text-[15px] font-bold">账号管理后台</span>
              <span className="w-14" aria-hidden="true" />
            </div>
          </header>
          <div className="flex-1 min-h-0 overflow-y-auto app-scroll sheet-scroll-layer will-change-transform px-3 pt-3 pb-8">
            {content}
          </div>
        </div>
      </div>
    );
  }

  return content;
};
