import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Eye, EyeOff } from 'lucide-react';
import { isUploadedAvatarPreset } from '../../../shared/avatarRules';
import {
  AVATAR_BG_PALETTE,
  CUSTOM_AVATAR_PRESETS,
  DEFAULT_INITIAL_PASSWORD,
  SPECTATOR_AVATAR_PRESETS,
  formatJerseyNumber,
  normalizeAnyAvatarPreset,
  normalizeCustomAvatarPreset,
  normalizeSpectatorAvatarPreset,
  pickRandomSpectatorAvatarPreset,
} from '../../../shared/scoring';
import type { UserRole } from '../../../shared/types';
import {
  AVATAR_BG_CLASS_MAP,
  CUSTOM_AVATAR_IMAGE_MAP,
  PlayerAvatar,
  SpectatorAvatarIcon,
} from '../../PlayerAvatar';
import { ListRow, ListSection, PickerRow, Sheet, ToggleRow } from '../../ios';
import { useAdminUsersContext } from './useAdminUsers';

export interface CreateUserSheetProps {
  open: boolean;
  onClose: () => void;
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

export const CreateUserSheet: React.FC<CreateUserSheetProps> = ({ open, onClose }) => {
  const { currentUser, createUser, onToast } = useAdminUsersContext();
  const isSuperAdmin = currentUser.role === 'super_admin';

  const [nickname, setNickname] = useState('');
  const [account, setAccount] = useState('');
  const [jerseyNumber, setJerseyNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<UserRole>('player');
  const [canCreateDining, setCanCreateDining] = useState(false);
  const [avatarBg, setAvatarBg] = useState(AVATAR_BG_PALETTE[0].hex);
  const [avatarPreset, setAvatarPreset] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const errorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setNickname('');
    setAccount('');
    setJerseyNumber('');
    setPassword('');
    setShowPassword(false);
    setRole('player');
    setCanCreateDining(false);
    setAvatarBg(AVATAR_BG_PALETTE[0].hex);
    setAvatarPreset('');
    setFormError(null);
    setSubmitting(false);
  }, [open]);

  useEffect(() => {
    if (formError) {
      errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [formError]);

  const effectiveRole: UserRole = isSuperAdmin ? role : 'player';
  const previewNickname =
    nickname.trim() || (effectiveRole === 'spectator' ? '新游客' : '新球手');
  const previewJersey = jerseyNumber.trim() || '00';
  const showBgSwatches =
    !normalizeCustomAvatarPreset(avatarPreset) && !isUploadedAvatarPreset(avatarPreset);

  const handleRoleChange = (next: UserRole) => {
    setRole(next);
    if (next === 'spectator') {
      setCanCreateDining(false);
      if (!normalizeAnyAvatarPreset(avatarPreset)) {
        setAvatarPreset(pickRandomSpectatorAvatarPreset());
      }
    } else if (normalizeSpectatorAvatarPreset(avatarPreset)) {
      setAvatarPreset('');
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setFormError(null);

    const cleanNickname = nickname.trim().replace(/\s+/g, ' ');
    const cleanAccount = account.trim();

    if (cleanNickname.length < 1 || cleanNickname.length > 16) {
      setFormError('昵称需为 1-16 个字符');
      return;
    }
    if (!/^[A-Za-z0-9_]{2,20}$/.test(cleanAccount)) {
      setFormError('账号需为 2-20 位字母、数字或下划线（如 YY19）');
      return;
    }
    if (
      effectiveRole !== 'spectator' &&
      jerseyNumber.trim() !== '' &&
      !/^\d{1,2}$/.test(jerseyNumber.trim())
    ) {
      setFormError('球衣号码需为 0-99 的 1-2 位数字');
      return;
    }
    if (!password || password.length < 4 || password.length > 32) {
      setFormError('初始密码长度需为 4-32 位');
      return;
    }

    setSubmitting(true);
    try {
      const res = await createUser({
        nickname: cleanNickname,
        account: cleanAccount,
        password,
        jerseyNumber:
          effectiveRole === 'spectator' ? undefined : jerseyNumber.trim() || undefined,
        avatarBg,
        avatarPreset:
          effectiveRole === 'spectator'
            ? avatarPreset || pickRandomSpectatorAvatarPreset()
            : normalizeCustomAvatarPreset(avatarPreset) ?? undefined,
        role: effectiveRole,
        canCreateDining:
          isSuperAdmin && effectiveRole !== 'spectator' ? canCreateDining : undefined,
      });

      if (res.ok) {
        onClose();
      } else {
        setFormError(res.error);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="新增成员"
      dismissDisabled={submitting}
      leading={
        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          className="min-h-[44px] px-1 text-[17px] text-[var(--ios-blue)] active:opacity-50 disabled:opacity-40 cursor-pointer"
        >
          取消
        </button>
      }
      trailing={
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleSubmit()}
          className="min-h-[44px] px-1 text-[17px] font-semibold text-[var(--ios-blue)] active:opacity-50 disabled:opacity-40 cursor-pointer"
        >
          {submitting ? '创建中' : '创建'}
        </button>
      }
    >
      {/* Live Avatar Preview Card */}
      <div className="mx-4 mb-5 rounded-[12px] bg-[var(--ios-card)] p-3.5 flex items-center gap-3">
        <PlayerAvatar
          nickname={previewNickname}
          jerseyNumber={effectiveRole === 'spectator' ? '--' : previewJersey}
          avatarBg={avatarBg}
          avatarPreset={avatarPreset || undefined}
          role={effectiveRole}
          size="md"
        />
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold text-[var(--ios-label)] truncate">
            {previewNickname}
          </p>
          <p className="text-[13px] text-[var(--ios-label2)] mt-0.5 tabular-nums truncate">
            账号 {account.trim().toUpperCase() || '--'}
            {effectiveRole === 'spectator'
              ? ' · 游客'
              : jerseyNumber.trim()
                ? ` · #${formatJerseyNumber(jerseyNumber)}`
                : ' · 球号自动分配'}
          </p>
        </div>
      </div>

      {/* Inline Error Banner */}
      {formError && (
        <div
          ref={errorRef}
          role="alert"
          className="mx-4 mb-5 flex items-start gap-2 px-3.5 py-2.5 rounded-[12px] bg-[#FF3B30]/10 border border-[#FF3B30]/20 text-[var(--ios-red)] text-[13px] leading-snug"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      {/* Basic Profile Info */}
      <ListSection
        header="基本资料"
        footer={
          effectiveRole === 'spectator'
            ? '昵称 1-16 字不可重复；账号 2-20 位字母、数字或下划线'
            : '昵称 1-16 字不可重复；账号 2-20 位字母、数字或下划线；球号留空将自动分配最小空闲号'
        }
      >
        <div className="w-full min-h-[44px] px-4 py-2 flex items-center gap-3">
          <label
            htmlFor="create-user-nickname"
            className="shrink-0 min-w-[84px] text-[15px] text-[var(--ios-label)]"
          >
            昵称
          </label>
          <input
            id="create-user-nickname"
            type="text"
            value={nickname}
            onChange={(e) => {
              setNickname(e.target.value);
              if (formError) setFormError(null);
            }}
            maxLength={16}
            placeholder={effectiveRole === 'spectator' ? '例如：场边吃瓜群众' : '例如：园区库里'}
            className="flex-1 min-w-0 bg-transparent text-right text-[15px] text-[var(--ios-label)] placeholder:text-[var(--ios-label3)] focus:outline-none"
          />
        </div>

        <div className="w-full min-h-[44px] px-4 py-2 flex items-center gap-3">
          <label
            htmlFor="create-user-account"
            className="shrink-0 min-w-[84px] text-[15px] text-[var(--ios-label)]"
          >
            登录账号
          </label>
          <input
            id="create-user-account"
            type="text"
            value={account}
            onChange={(e) => {
              setAccount(e.target.value);
              if (formError) setFormError(null);
            }}
            maxLength={20}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            placeholder="例如：YY19"
            className="flex-1 min-w-0 bg-transparent text-right text-[15px] text-[var(--ios-label)] placeholder:text-[var(--ios-label3)] focus:outline-none tabular-nums"
          />
        </div>

        {effectiveRole !== 'spectator' && (
          <div className="w-full min-h-[44px] px-4 py-2 flex items-center gap-3">
            <label
              htmlFor="create-user-jersey"
              className="shrink-0 min-w-[84px] text-[15px] text-[var(--ios-label)]"
            >
              球衣号码
            </label>
            <input
              id="create-user-jersey"
              type="text"
              inputMode="numeric"
              maxLength={2}
              value={jerseyNumber}
              onChange={(e) => {
                setJerseyNumber(e.target.value.replace(/\D/g, '').slice(0, 2));
                if (formError) setFormError(null);
              }}
              placeholder="00-99，留空自动分配"
              className="flex-1 min-w-0 bg-transparent text-right text-[15px] text-[var(--ios-label)] placeholder:text-[var(--ios-label3)] focus:outline-none tabular-nums"
            />
          </div>
        )}
      </ListSection>

      {/* Initial Password */}
      <ListSection
        header="初始密码"
        footer="密码采用单向加盐哈希存储，后台不保留明文。"
      >
        <div className="w-full min-h-[44px] px-4 py-2 flex items-center gap-3">
          <label
            htmlFor="create-user-password"
            className="shrink-0 min-w-[84px] text-[15px] text-[var(--ios-label)]"
          >
            登录密码
          </label>
          <input
            id="create-user-password"
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (formError) setFormError(null);
            }}
            maxLength={32}
            autoComplete="new-password"
            placeholder="4-32 位初始密码"
            className="flex-1 min-w-0 bg-transparent text-right text-[15px] text-[var(--ios-label)] placeholder:text-[var(--ios-label3)] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? '隐藏密码' : '显示密码'}
            className="shrink-0 w-8 h-8 -mr-1.5 rounded-full flex items-center justify-center text-[var(--ios-gray)] hover:text-[var(--ios-label)] active:opacity-50 cursor-pointer"
          >
            {showPassword ? (
              <EyeOff className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Eye className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>

        <ListRow
          title={`填入默认密码 ${DEFAULT_INITIAL_PASSWORD}`}
          accent
          onClick={() => {
            setPassword(DEFAULT_INITIAL_PASSWORD);
            setShowPassword(true);
            setFormError(null);
            onToast(`已填入默认密码 ${DEFAULT_INITIAL_PASSWORD}`);
          }}
        />
      </ListSection>

      {/* Role & Permissions (Super Admin only) */}
      {isSuperAdmin && (
        <ListSection
          header="权限设置"
          footer="游客不上球员榜且不可进篮球房；球手管理员可管理普通球手与游客账号。"
        >
          <PickerRow<UserRole>
            title="账号角色"
            value={role}
            options={ROLE_OPTIONS}
            onChange={handleRoleChange}
          />
          {role !== 'spectator' && (
            <ToggleRow
              title="约饭发起权限"
              subtitle="开启后可在创建房间时发起「约饭」局"
              checked={canCreateDining}
              onChange={setCanCreateDining}
            />
          )}
        </ListSection>
      )}

      {/* Avatar Preset & Background Color */}
      <ListSection
        header={
          <div className="flex items-center justify-between gap-2">
            <span>头像样式</span>
            {effectiveRole !== 'spectator' && (
              <button
                type="button"
                onClick={() => setAvatarPreset('')}
                className={`text-[12px] font-medium cursor-pointer ${
                  !normalizeCustomAvatarPreset(avatarPreset)
                    ? 'text-[var(--ios-label2)]'
                    : 'text-[var(--ios-blue)] active:opacity-60'
                }`}
              >
                {!normalizeCustomAvatarPreset(avatarPreset)
                  ? '当前：默认球衣号'
                  : '恢复默认球衣号'}
              </button>
            )}
          </div>
        }
      >
        {effectiveRole === 'spectator' && (
          <div className="p-3.5">
            <p className="text-[12px] font-medium text-[var(--ios-label2)] mb-2.5">
              游客专属徽章
            </p>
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
        )}

        <div className="p-3.5">
          {effectiveRole === 'spectator' && (
            <p className="text-[12px] font-medium text-[var(--ios-label2)] mb-2.5">
              精选头像
            </p>
          )}
          <div
            className="grid grid-cols-4 gap-2"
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

        {showBgSwatches && (
          <div className="p-3.5">
            <p className="text-[12px] font-medium text-[var(--ios-label2)] mb-2.5">
              头像底色
            </p>
            <div
              className="grid grid-cols-6 gap-2.5"
              role="radiogroup"
              aria-label="选择头像底色"
            >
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
                    className={`h-8 rounded-full ${bgClass} flex items-center justify-center transition-transform active:scale-95 cursor-pointer ${
                      selected
                        ? 'ring-2 ring-offset-2 ring-[var(--ios-blue)]'
                        : 'opacity-90 hover:opacity-100'
                    }`}
                  >
                    {selected && (
                      <Check className="w-4 h-4 text-white stroke-[2.5]" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </ListSection>
    </Sheet>
  );
};
