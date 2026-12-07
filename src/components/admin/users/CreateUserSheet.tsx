import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, Check, Eye, EyeOff, KeyRound, Loader2 } from 'lucide-react';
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
import { BottomSheetModal } from '../../BottomSheetModal';
import {
  AVATAR_BG_CLASS_MAP,
  CUSTOM_AVATAR_IMAGE_MAP,
  PlayerAvatar,
  SpectatorAvatarIcon,
} from '../../PlayerAvatar';
import { PillTabs, Toggle } from '../ui';
import { getRoleLabel, useAdminUsersContext } from './useAdminUsers';

export interface CreateUserSheetProps {
  open: boolean;
  onClose: () => void;
  zIndexClass?: string;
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
    label: '管理员',
    description: '可管理普通球手与游客账号',
  },
];

export const CreateUserSheet: React.FC<CreateUserSheetProps> = ({
  open,
  onClose,
  zIndexClass = 'z-[55]',
}) => {
  const { currentUser, createUser, onToast } = useAdminUsersContext();
  const isSuperAdmin = currentUser.role === 'super_admin';
  const roleTabsLayoutId = `create-user-role-${useId()}`;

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

  if (!open) return null;

  const effectiveRole: UserRole = isSuperAdmin ? role : 'player';
  const previewNickname =
    nickname.trim() || (effectiveRole === 'spectator' ? '新游客' : '新球手');
  const previewJersey = jerseyNumber.trim() || '00';
  const previewBadgeNumber =
    effectiveRole === 'spectator'
      ? '--'
      : jerseyNumber.trim()
        ? formatJerseyNumber(jerseyNumber)
        : '自动';
  const showBgSwatches =
    !normalizeCustomAvatarPreset(avatarPreset) && !isUploadedAvatarPreset(avatarPreset);
  const activeRoleDesc =
    ROLE_OPTIONS.find((opt) => opt.value === effectiveRole)?.description ?? '';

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

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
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
    <BottomSheetModal
      ariaLabel="新增成员"
      onClose={() => {
        if (!submitting) onClose();
      }}
      zIndexClass={zIndexClass}
      dismissDisabled={submitting}
      panelClassName="w-full max-w-[460px] max-h-[90dvh] bg-[#FAFBFD] rounded-t-[24px] sm:rounded-[20px] pt-1.5 pb-safe shadow-2xl flex flex-col overflow-hidden"
    >
      {/* Text-only Header (No X close icon) */}
      <header
        data-sheet-drag-zone="true"
        className="grid grid-cols-[1fr_auto_1fr] items-center px-4 pb-2.5 border-b border-[#E6E8EC] shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
      >
        <div className="flex items-center justify-start">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[38px] px-1.5 -ml-1 text-[14px] font-medium text-[#6B7280] hover:text-[#141518] active:opacity-60 disabled:opacity-40 cursor-pointer"
          >
            取消
          </button>
        </div>

        <h2 className="text-[16px] font-bold text-[#141518] tracking-tight text-center">
          新增成员
        </h2>

        <div className="flex items-center justify-end">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSubmit()}
            className="min-h-[38px] px-1.5 -mr-1 text-[14px] font-bold text-[#C60100] hover:text-[#A00100] active:opacity-60 disabled:opacity-40 cursor-pointer"
          >
            {submitting ? '创建中' : '创建'}
          </button>
        </div>
      </header>

      {/* Scrollable Body */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex-1 min-h-0 overflow-y-auto app-scroll sheet-scroll-layer px-4 pt-4 pb-5 space-y-3.5"
      >
        {/* Live Locker-Room Jersey Preview Card */}
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 flex items-center gap-3.5">
          <PlayerAvatar
            nickname={previewNickname}
            jerseyNumber={effectiveRole === 'spectator' ? '--' : previewJersey}
            avatarBg={avatarBg}
            avatarPreset={avatarPreset || undefined}
            role={effectiveRole}
            size="lg"
          />

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="px-2 py-0.5 rounded-lg bg-[#FEF2F2] text-[#C60100] text-[13px] leading-none font-black tabular-nums italic">
                {previewBadgeNumber}
              </span>
              <p className="text-[16px] font-bold text-[#141518] truncate max-w-[160px]">
                {previewNickname}
              </p>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap text-[12px] text-[#6B7280] tabular-nums">
              <span>账号 {account.trim().toUpperCase() || '--'}</span>
              <span aria-hidden="true">·</span>
              <span className="px-1.5 py-0.5 rounded bg-[#F3F4F6] text-[#4B5563] text-[10px] font-semibold leading-none">
                {getRoleLabel(effectiveRole)}
              </span>
              {isSuperAdmin && effectiveRole !== 'spectator' && canCreateDining && (
                <span className="px-1.5 py-0.5 rounded bg-[#FFF7ED] border border-[#FED7AA] text-[#C2410C] text-[10px] font-semibold leading-none">
                  可建饭局
                </span>
              )}
            </div>
          </div>
        </section>

        {/* Inline Error Banner */}
        {formError && (
          <div
            ref={errorRef}
            role="alert"
            className="flex items-start gap-2 px-3.5 py-2.5 rounded-[14px] bg-[#FEF2F2] border border-[#FECACA] text-[#C60100] text-[13px] font-medium leading-snug"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}

        {/* Basic Profile Info Card */}
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[13px] font-bold text-[#141518]">基本资料</h3>
            <span className="text-[11px] text-[#6B7280]">
              {effectiveRole === 'spectator' ? '游客无球衣号' : '球号留空自动分配'}
            </span>
          </div>

          <div className="space-y-2.5">
            <div>
              <label
                htmlFor="create-user-nickname"
                className="block text-[12px] font-semibold text-[#6B7280] mb-1"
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
                placeholder={
                  effectiveRole === 'spectator' ? '例如：场边吃瓜群众' : '例如：园区库里'
                }
                className="w-full h-10 px-3 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] text-[14px] text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#C60100] focus:bg-white transition-colors"
              />
            </div>

            <div
              className={
                effectiveRole !== 'spectator' ? 'grid grid-cols-2 gap-2.5' : undefined
              }
            >
              <div>
                <label
                  htmlFor="create-user-account"
                  className="block text-[12px] font-semibold text-[#6B7280] mb-1"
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
                  placeholder="如 YY19"
                  className="w-full h-10 px-3 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] text-[14px] text-[#141518] placeholder:text-[#9CA3AF] tabular-nums focus:outline-none focus:border-[#C60100] focus:bg-white transition-colors"
                />
              </div>

              {effectiveRole !== 'spectator' && (
                <div>
                  <label
                    htmlFor="create-user-jersey"
                    className="block text-[12px] font-semibold text-[#6B7280] mb-1"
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
                    placeholder="00-99 留空自动"
                    className="w-full h-10 px-3 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] text-[14px] text-[#141518] placeholder:text-[#9CA3AF] tabular-nums focus:outline-none focus:border-[#C60100] focus:bg-white transition-colors"
                  />
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Initial Password Card */}
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-bold text-[#141518] flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-[#C60100]" aria-hidden="true" />
              <span>初始密码</span>
            </h3>
            <button
              type="button"
              onClick={() => {
                setPassword(DEFAULT_INITIAL_PASSWORD);
                setShowPassword(true);
                setFormError(null);
                onToast(`已填入默认密码 ${DEFAULT_INITIAL_PASSWORD}`);
              }}
              className="px-2.5 py-1 rounded-full bg-[#FEF2F2] text-[#C60100] text-[11px] font-semibold hover:bg-[#FEE2E2] active:scale-95 transition-all cursor-pointer"
            >
              填入默认密码 {DEFAULT_INITIAL_PASSWORD}
            </button>
          </div>

          <div className="relative flex items-center">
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
              aria-label="初始登录密码"
              placeholder="输入 4-32 位初始密码"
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

          <p className="text-[11px] text-[#6B7280]">
            密码采用单向加盐哈希存储，后台不保留明文。
          </p>
        </section>

        {/* Role & Dining Permission (Super Admin only) */}
        {isSuperAdmin && (
          <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-bold text-[#141518]">账号角色</h3>
                <span className="text-[11px] text-[#6B7280] truncate">{activeRoleDesc}</span>
              </div>

              <PillTabs<UserRole>
                layoutId={roleTabsLayoutId}
                ariaLabel="选择账号角色"
                size="sm"
                variant="red"
                fullWidth
                value={role}
                onChange={handleRoleChange}
                options={ROLE_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: opt.label,
                }))}
              />
            </div>

            {role !== 'spectator' && (
              <div className="pt-2.5 border-t border-[#F0F2F5] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-[#141518]">可建饭局</p>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">
                    开启后可在创建房间时发起「约饭」局
                  </p>
                </div>
                <Toggle
                  checked={canCreateDining}
                  onChange={setCanCreateDining}
                  ariaLabel="约饭发起权限"
                  size="sm"
                />
              </div>
            )}
          </section>
        )}

        {/* Avatar Preset & Background Color Card */}
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-bold text-[#141518]">头像样式</h3>
            {effectiveRole !== 'spectator' && (
              <button
                type="button"
                onClick={() => setAvatarPreset('')}
                className={`text-[12px] font-semibold cursor-pointer ${
                  !normalizeCustomAvatarPreset(avatarPreset)
                    ? 'text-[#9CA3AF]'
                    : 'text-[#C60100] hover:text-[#A00100]'
                }`}
              >
                {!normalizeCustomAvatarPreset(avatarPreset)
                  ? '当前：默认球衣号'
                  : '恢复默认球衣号'}
              </button>
            )}
          </div>

          {effectiveRole === 'spectator' && (
            <div className="space-y-2">
              <p className="text-[12px] font-semibold text-[#6B7280]">游客专属徽章</p>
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
                      onClick={() => setAvatarPreset(opt.id)}
                      className={`min-h-[40px] px-2 py-1.5 rounded-xl border flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer ${
                        selected
                          ? 'border-[#C60100] bg-[#FEF2F2] ring-1 ring-[#C60100]/30'
                          : 'border-[#E6E8EC] bg-[#FAFBFD] hover:border-[#D1D5DB]'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-md ${bgClass} p-0.5 flex items-center justify-center shrink-0`}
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
            </div>
          )}

          <div className="space-y-2">
            {effectiveRole === 'spectator' && (
              <p className="text-[12px] font-semibold text-[#6B7280]">精选头像</p>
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
                    className={`rounded-xl overflow-hidden flex flex-col text-center transition-all active:scale-[0.97] cursor-pointer ${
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

          {showBgSwatches && (
            <div className="pt-2 border-t border-[#F0F2F5] space-y-2">
              <p className="text-[12px] font-semibold text-[#6B7280]">头像底色</p>
              <div
                className="grid grid-cols-6 gap-2.5"
                role="radiogroup"
                aria-label="选择头像底色"
              >
                {AVATAR_BG_PALETTE.map((option) => {
                  const selected = avatarBg.toUpperCase() === option.hex.toUpperCase();
                  const bgClass =
                    AVATAR_BG_CLASS_MAP[option.hex] ?? 'bg-[#1D2432] text-white';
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
                          ? 'ring-2 ring-offset-2 ring-[#C60100]'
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
        </section>

        {/* Bottom Action Buttons */}
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-[#E6E8EC] bg-white hover:bg-[#F3F4F6] text-[14px] font-semibold text-[#141518] disabled:opacity-50 cursor-pointer transition-colors"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-[14px] font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer transition-colors"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            <span>{submitting ? '创建中…' : '确认创建'}</span>
          </button>
        </div>
      </form>
    </BottomSheetModal>
  );
};
