import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Lock } from 'lucide-react';
import { isUploadedAvatarPreset } from '../../../shared/avatarRules';
import {
  AVATAR_BG_PALETTE,
  CUSTOM_AVATAR_PRESETS,
  SPECTATOR_AVATAR_PRESETS,
  canManageTargetAccount,
  formatJerseyNumber,
  getDefaultSpectatorAvatarPreset,
  normalizeCustomAvatarPreset,
  normalizeSpectatorAvatarPreset,
} from '../../../shared/scoring';
import type { AdminUserAccount, UserRole } from '../../../shared/types';
import {
  AVATAR_BG_CLASS_MAP,
  CUSTOM_AVATAR_IMAGE_MAP,
  PlayerAvatar,
  SpectatorAvatarIcon,
  SuperAdminAvatar,
  getDefaultAvatarBgHex,
} from '../../PlayerAvatar';
import { UserActivityContent } from '../../UserActivityModal';
import {
  ActionSheet,
  ListRow,
  ListSection,
  PickerRow,
  Sheet,
  TextFieldRow,
  ToggleRow,
  useNavigation,
} from '../../ios';
import { ResetPasswordPage } from './ResetPasswordPage';
import {
  formatShortDate,
  getRoleLabel,
  useAdminUsersContext,
} from './useAdminUsers';

export interface UserDetailPageProps {
  userId: string;
  routeKey: string;
}

const ROLE_OPTIONS: Array<{ value: UserRole; label: string; description: string }> = [
  {
    value: 'player',
    label: '普通球手',
    description: '参与球场评分、热度榜与约球房间',
  },
  {
    value: 'spectator',
    label: '游客',
    description: '不上球员榜且不可进篮球房，可参与约饭与评论',
  },
  {
    value: 'admin',
    label: '球手管理员',
    description: '可管理普通球手与游客账号',
  },
];

function resolveAvatarStyleLabel(user: AdminUserAccount): string {
  if (isUploadedAvatarPreset(user.avatarPreset)) {
    return '自定义上传';
  }
  const customId = normalizeCustomAvatarPreset(user.avatarPreset);
  if (customId) {
    return CUSTOM_AVATAR_PRESETS.find((p) => p.id === customId)?.label ?? customId;
  }
  if (user.role === 'spectator') {
    const specId =
      normalizeSpectatorAvatarPreset(user.avatarPreset) ??
      getDefaultSpectatorAvatarPreset(user.id || user.nickname);
    return SPECTATOR_AVATAR_PRESETS.find((p) => p.id === specId)?.label ?? '游客徽章';
  }
  return '默认球衣号';
}

export const UserDetailPage: React.FC<UserDetailPageProps> = ({
  userId,
  routeKey,
}) => {
  const {
    currentUser,
    users,
    loading,
    aiDisabledUserIds,
    patchUser,
    toggleUserAiAccess,
    deleteUser,
    onToast,
    onSelectRoom,
  } = useAdminUsersContext();
  const { push, pop, updateRoute } = useNavigation();

  const user = useMemo(() => users.find((u) => u.id === userId), [users, userId]);

  const [savingField, setSavingField] = useState<'nickname' | 'account' | 'jersey' | null>(
    null,
  );
  const [copiedAccount, setCopiedAccount] = useState(false);
  const [avatarSheetOpen, setAvatarSheetOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const poppedRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);

  const safePop = useCallback(() => {
    if (poppedRef.current) return;
    poppedRef.current = true;
    pop();
  }, [pop]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!loading && !user) {
      safePop();
    }
  }, [loading, user, safePop]);

  useEffect(() => {
    if (user?.nickname) {
      updateRoute(routeKey, { title: user.nickname });
    }
  }, [routeKey, updateRoute, user?.nickname]);

  const handleCopyAccount = useCallback(async () => {
    const targetAccount = (user?.account ?? '').trim().toUpperCase();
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
  }, [user?.account, onToast]);

  if (!user) return null;

  const isSuperAdmin = currentUser.role === 'super_admin';
  const canEdit = canManageTargetAccount(currentUser, user, 'edit').allowed;
  const canChangeRole = canManageTargetAccount(currentUser, user, 'change_role').allowed;
  const canDelete = canManageTargetAccount(currentUser, user, 'delete').allowed;
  const showPermissionsSection = canChangeRole || (isSuperAdmin && !user.hiddenFromRoster);

  const showBgColorRow =
    !user.hiddenFromRoster &&
    canEdit &&
    !normalizeCustomAvatarPreset(user.avatarPreset) &&
    !isUploadedAvatarPreset(user.avatarPreset);

  const resolvedAvatarBg =
    user.avatarBg ?? getDefaultAvatarBgHex(user.nickname, user.jerseyNumber);

  const activitySubtitle = user.hiddenFromRoster
    ? '系统账号'
    : user.role === 'spectator'
      ? `发评 ${user.authoredCommentsCount} · 约饭 ${user.joinedRoomsCount}`
      : `本周收评 ${user.receivedRatingsCount} · 发评 ${user.authoredCommentsCount} · 房间 ${user.joinedRoomsCount}`;

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      const ok = await deleteUser(user.id);
      if (ok) {
        safePop();
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="pt-4 pb-12">
      {/* Top Apple-ID Style Profile Header */}
      <div className="px-4 pt-2 pb-6 flex flex-col items-center text-center">
        {user.hiddenFromRoster ? (
          <SuperAdminAvatar size="lg" />
        ) : (
          <PlayerAvatar
            nickname={user.nickname}
            jerseyNumber={user.jerseyNumber}
            avatarBg={user.avatarBg}
            avatarPreset={user.avatarPreset}
            role={user.role}
            size="lg"
          />
        )}

        <h2 className="mt-3 text-[22px] font-bold tracking-[-0.015em] text-[var(--ios-label)] leading-tight max-w-full truncate">
          {user.nickname}
        </h2>

        <p className="mt-1 text-[13px] text-[var(--ios-label2)] tabular-nums">
          {getRoleLabel(user.role)} · 账号 {user.account} · 注册于{' '}
          {formatShortDate(user.createdAt)}
        </p>

        {(user.isOnline || !canEdit) && (
          <div className="mt-2.5 flex items-center justify-center gap-2 flex-wrap">
            {user.isOnline && (
              <span
                aria-label="当前在线"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#34C759]/12 text-[12px] font-medium text-[#248A3D]"
              >
                <span className="w-2 h-2 rounded-full bg-[var(--ios-green)]" />
                当前在线
              </span>
            )}
            {!canEdit && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--ios-fill)] text-[12px] font-medium text-[var(--ios-label2)]">
                <Lock className="w-3 h-3" aria-hidden="true" />
                受保护账号，仅支持查看
              </span>
            )}
          </div>
        )}
      </div>

      {/* Section: 资料 */}
      <ListSection header="资料">
        <TextFieldRow
          label="昵称"
          value={user.nickname}
          maxLength={16}
          disabled={!canEdit}
          saving={savingField === 'nickname'}
          placeholder="1-16 个字符"
          onCommit={async (nextValue) => {
            const trimmed = nextValue.trim().replace(/\s+/g, ' ');
            if (!trimmed) {
              onToast('昵称不能为空');
              return false;
            }
            if (trimmed === user.nickname) {
              return false;
            }
            setSavingField('nickname');
            try {
              return await patchUser(
                user.id,
                { nickname: trimmed },
                { optimistic: { nickname: trimmed }, successToast: '已更新昵称' },
              );
            } finally {
              setSavingField((curr) => (curr === 'nickname' ? null : curr));
            }
          }}
        />

        <TextFieldRow
          label="登录账号"
          value={user.account}
          maxLength={20}
          autoCapitalize="characters"
          disabled={!canEdit}
          saving={savingField === 'account'}
          placeholder="2-20 位字母、数字或下划线"
          trailing={
            <button
              type="button"
              data-testid="admin-copy-account-btn"
              aria-label={`复制账号 ${user.account}`}
              onClick={() => void handleCopyAccount()}
              className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--ios-blue)] hover:bg-black/[0.04] active:opacity-50 transition-opacity cursor-pointer"
            >
              {copiedAccount ? (
                <Check className="w-3.5 h-3.5 text-[var(--ios-green)]" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
          }
          onCommit={async (nextValue) => {
            const upper = nextValue.trim().toUpperCase();
            if (!/^[A-Za-z0-9_]{2,20}$/.test(upper)) {
              onToast('账号需为 2-20 位字母、数字或下划线');
              return false;
            }
            if (upper === user.account) {
              return false;
            }
            setSavingField('account');
            try {
              return await patchUser(
                user.id,
                { account: upper },
                { optimistic: { account: upper }, successToast: '已更新登录账号' },
              );
            } finally {
              setSavingField((curr) => (curr === 'account' ? null : curr));
            }
          }}
        />

        {!user.hiddenFromRoster && user.role !== 'spectator' && (
          <TextFieldRow
            label="球衣号码"
            value={user.jerseyNumber === '--' ? '' : user.jerseyNumber}
            inputMode="numeric"
            maxLength={2}
            transformInput={(s) => s.replace(/\D/g, '').slice(0, 2)}
            disabled={!canEdit}
            saving={savingField === 'jersey'}
            placeholder="00-99"
            onCommit={async (nextValue) => {
              const digits = nextValue.replace(/\D/g, '').slice(0, 2);
              if (!digits) {
                onToast('球衣号码不能为空');
                return false;
              }
              const formatted = formatJerseyNumber(digits);
              if (formatted === user.jerseyNumber) {
                return false;
              }
              setSavingField('jersey');
              try {
                return await patchUser(
                  user.id,
                  { jerseyNumber: formatted },
                  { optimistic: { jerseyNumber: formatted }, successToast: '已更新球衣号码' },
                );
              } finally {
                setSavingField((curr) => (curr === 'jersey' ? null : curr));
              }
            }}
          />
        )}

        {showBgColorRow && (
          <div className="w-full min-h-[44px] px-4 py-3 flex items-center justify-between gap-3">
            <span className="shrink-0 text-[15px] text-[var(--ios-label)]">头像底色</span>
            <div
              className="grid grid-cols-6 gap-2"
              role="radiogroup"
              aria-label="选择头像底色"
            >
              {AVATAR_BG_PALETTE.map((opt) => {
                const selected = resolvedAvatarBg.toUpperCase() === opt.hex.toUpperCase();
                const bgClass = AVATAR_BG_CLASS_MAP[opt.hex] ?? 'bg-[#1D2432] text-white';
                return (
                  <button
                    key={opt.hex}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={opt.label}
                    title={opt.label}
                    onClick={() => {
                      if (selected) return;
                      void patchUser(
                        user.id,
                        { avatarBg: opt.hex },
                        { optimistic: { avatarBg: opt.hex }, successToast: '已更新头像底色' },
                      );
                    }}
                    className={`w-6 h-6 rounded-full ${bgClass} flex items-center justify-center transition-transform active:scale-90 cursor-pointer ${
                      selected
                        ? 'ring-2 ring-offset-2 ring-[var(--ios-blue)]'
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
        )}

        {!user.hiddenFromRoster && canEdit && (
          <ListRow
            title="头像样式"
            value={resolveAvatarStyleLabel(user)}
            chevron
            onClick={() => setAvatarSheetOpen(true)}
          />
        )}
      </ListSection>

      {/* Section: 权限 */}
      {showPermissionsSection && (
        <ListSection header="权限">
          {canChangeRole && (
            <PickerRow<UserRole>
              title="账号角色"
              value={user.role}
              options={ROLE_OPTIONS}
              onChange={(next) => {
                void patchUser(
                  user.id,
                  { role: next },
                  {
                    optimistic:
                      next === 'spectator'
                        ? { role: next, canCreateDining: false, jerseyNumber: '--' }
                        : { role: next },
                  },
                );
              }}
            />
          )}

          {isSuperAdmin && !user.hiddenFromRoster && user.role !== 'spectator' && (
            <ToggleRow
              title="约饭发起权限"
              subtitle="开启后可在创建房间时发起「约饭」局"
              checked={Boolean(user.canCreateDining)}
              dataTestId={`toggle-dining-${user.account}`}
              onChange={(next) => {
                void patchUser(
                  user.id,
                  { canCreateDining: next },
                  {
                    optimistic: { canCreateDining: next },
                    successToast: next ? '已开通约饭发起权限' : '已收回约饭发起权限',
                  },
                );
              }}
            />
          )}

          {isSuperAdmin && !user.hiddenFromRoster && (
            <ToggleRow
              title="AI 助手入口"
              subtitle="控制顶部栏是否展示 AI 球探入口"
              checked={!aiDisabledUserIds.includes(user.id)}
              onChange={(next) => {
                void toggleUserAiAccess(user.id, next);
              }}
            />
          )}
        </ListSection>
      )}

      {/* Section: 活动 */}
      <ListSection header="活动">
        <ListRow
          title="个人活动记录"
          subtitle={<span className="tabular-nums">{activitySubtitle}</span>}
          chevron
          onClick={() => {
            push({
              key: `activity-${user.id}`,
              title: '活动记录',
              render: () => (
                <UserActivityContent
                  userId={user.id}
                  mode="admin"
                  fallbackUser={user}
                  embedded
                  onSelectRoom={onSelectRoom}
                  onClose={pop}
                />
              ),
            });
          }}
        />
      </ListSection>

      {/* Section: 安全 */}
      {canEdit && (
        <ListSection header="安全">
          <ListRow
            title="重置密码"
            value={user.isDefaultPassword ? '默认密码' : '已设密码'}
            chevron
            onClick={() => {
              const resetKey = `reset-pwd-${user.id}`;
              push({
                key: resetKey,
                title: '重置密码',
                render: () => <ResetPasswordPage userId={user.id} routeKey={resetKey} />,
              });
            }}
          />
        </ListSection>
      )}

      {/* Section: 危险操作 */}
      {canDelete && (
        <ListSection>
          <ListRow
            title="删除成员"
            destructive
            center
            disabled={deleting}
            onClick={() => setDeleteConfirmOpen(true)}
          />
        </ListSection>
      )}

      {/* Avatar Preset Picker Sheet */}
      {!user.hiddenFromRoster && canEdit && (
        <Sheet
          open={avatarSheetOpen}
          onClose={() => setAvatarSheetOpen(false)}
          title="选择头像样式"
          leading={
            <button
              type="button"
              onClick={() => setAvatarSheetOpen(false)}
              className="min-h-[44px] px-1 text-[17px] font-semibold text-[var(--ios-blue)] active:opacity-50 cursor-pointer"
            >
              完成
            </button>
          }
        >
          {isUploadedAvatarPreset(user.avatarPreset) && (
            <p className="mx-4 mb-4 px-3.5 py-2.5 rounded-[12px] bg-[var(--ios-card)] text-[13px] text-[var(--ios-label2)] leading-snug">
              该成员当前使用自定义上传头像；选择下方样式将覆盖原头像。
            </p>
          )}

          {user.role === 'spectator' && (
            <ListSection header="游客专属徽章">
              <div className="p-3.5">
                <div
                  className="grid grid-cols-3 gap-2"
                  role="radiogroup"
                  aria-label="选择游客头像样式"
                >
                  {SPECTATOR_AVATAR_PRESETS.map((opt) => {
                    const currentSpectatorPreset =
                      normalizeSpectatorAvatarPreset(user.avatarPreset) ??
                      (isUploadedAvatarPreset(user.avatarPreset) ||
                      normalizeCustomAvatarPreset(user.avatarPreset)
                        ? undefined
                        : getDefaultSpectatorAvatarPreset(user.id || user.nickname));
                    const selected = currentSpectatorPreset === opt.id;
                    const bgClass =
                      AVATAR_BG_CLASS_MAP[resolvedAvatarBg] ?? 'bg-[#1D2432] text-white';
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={opt.label}
                        title={opt.label}
                        onClick={() => {
                          setAvatarSheetOpen(false);
                          void patchUser(
                            user.id,
                            { avatarPreset: opt.id },
                            {
                              optimistic: { avatarPreset: opt.id },
                              successToast: `已更新头像：${opt.label}`,
                            },
                          );
                        }}
                        className={`min-h-[42px] px-2 py-1.5 rounded-[10px] border flex items-center gap-2 transition-all active:scale-95 cursor-pointer ${
                          selected
                            ? 'border-[var(--ios-blue)] bg-[#007AFF]/[0.06] ring-1 ring-[var(--ios-blue)]/30'
                            : 'border-black/[0.08] bg-[#F9F9FB] hover:border-black/15'
                        }`}
                      >
                        <span
                          className={`w-6 h-6 rounded-md ${bgClass} p-0.5 flex items-center justify-center shrink-0`}
                        >
                          <SpectatorAvatarIcon preset={opt.id} className="w-full h-full" />
                        </span>
                        <span
                          className={`text-[11px] font-medium truncate ${
                            selected ? 'text-[var(--ios-blue)]' : 'text-[var(--ios-label)]'
                          }`}
                        >
                          {opt.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </ListSection>
          )}

          <ListSection
            header={
              <div className="flex items-center justify-between gap-2">
                <span>精选头像</span>
                {user.role !== 'spectator' && (
                  <button
                    type="button"
                    onClick={() => {
                      setAvatarSheetOpen(false);
                      void patchUser(
                        user.id,
                        { avatarPreset: '' },
                        {
                          optimistic: { avatarPreset: undefined },
                          successToast: '已恢复默认球衣号头像',
                        },
                      );
                    }}
                    className={`text-[12px] font-medium cursor-pointer ${
                      !normalizeCustomAvatarPreset(user.avatarPreset) &&
                      !isUploadedAvatarPreset(user.avatarPreset)
                        ? 'text-[var(--ios-label2)]'
                        : 'text-[var(--ios-blue)] active:opacity-60'
                    }`}
                  >
                    {!normalizeCustomAvatarPreset(user.avatarPreset) &&
                    !isUploadedAvatarPreset(user.avatarPreset)
                      ? '当前：默认球衣号'
                      : '恢复默认球衣号'}
                  </button>
                )}
              </div>
            }
          >
            <div className="p-3.5">
              <div
                className="grid grid-cols-4 gap-2"
                role="radiogroup"
                aria-label="选择精选头像"
              >
                {CUSTOM_AVATAR_PRESETS.map((opt) => {
                  const selected = normalizeCustomAvatarPreset(user.avatarPreset) === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        setAvatarSheetOpen(false);
                        void patchUser(
                          user.id,
                          { avatarPreset: opt.id },
                          {
                            optimistic: { avatarPreset: opt.id },
                            successToast: `已更新头像：${opt.label}`,
                          },
                        );
                      }}
                      className={`rounded-[10px] overflow-hidden flex flex-col text-center transition-all active:scale-[0.97] cursor-pointer ${
                        selected
                          ? 'ring-2 ring-[var(--ios-blue)] bg-[#007AFF]/[0.06]'
                          : 'ring-1 ring-black/[0.08] bg-[#F9F9FB] hover:ring-black/20'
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
                        className={`py-1.5 px-0.5 text-[10.5px] font-medium leading-none truncate w-full ${
                          selected ? 'text-[var(--ios-blue)]' : 'text-[var(--ios-label)]'
                        }`}
                      >
                        {opt.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </ListSection>
        </Sheet>
      )}

      {/* Delete Confirmation ActionSheet */}
      <ActionSheet
        open={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        title={`确认永久删除「${user.nickname}」？`}
        message="对方所有设备登录状态立即失效；自动移出所有约球房并清理相关邀请（房主顺延，空房解散）；清理其收到的评分与评论；保留其在他人主页留下的历史评论与回复并脱敏为「已注销球手」。"
        actions={[
          {
            label: deleting ? '删除中…' : '确认永久删除',
            destructive: true,
            disabled: deleting,
            onClick: () => {
              void handleConfirmDelete();
            },
          },
        ]}
      />
    </div>
  );
};
