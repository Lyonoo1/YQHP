import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Crop, ImagePlus, RotateCcw, Upload } from 'lucide-react';
import { api } from '../lib/api';
import type { AvatarCropRect } from '../lib/avatarCrop';
import {
  loadAvatarCropSource,
  renderCroppedAvatarUpload,
  type LoadedAvatarSource,
  type PreparedAvatarUpload,
} from '../lib/avatarUpload';
import {
  isUploadedAvatarPreset,
  normalizeUploadedAvatarPreset,
} from '../shared/avatarRules';
import {
  AVATAR_BG_PALETTE,
  CUSTOM_AVATAR_PRESETS,
  formatJerseyNumber,
  getDefaultSpectatorAvatarPreset,
  normalizeAnyAvatarPreset,
  normalizeCustomAvatarPreset,
  SPECTATOR_AVATAR_PRESETS,
} from '../shared/scoring';
import type { BootstrapResponse, PublicPlayer } from '../shared/types';
import {
  AVATAR_BG_CLASS_MAP,
  CUSTOM_AVATAR_IMAGE_MAP,
  getCustomAvatarImageSrc,
  getDefaultAvatarBgHex,
  PlayerAvatar,
  SpectatorAvatarIcon,
} from './PlayerAvatar';
import { AvatarCropModal, type AvatarCropViewState } from './AvatarCropModal';
import { BottomSheetModal } from './BottomSheetModal';

interface EditProfileModalProps {
  open: boolean;
  currentUser: PublicPlayer;
  onClose: () => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
}

export const EditProfileModal: React.FC<EditProfileModalProps> = ({
  open,
  currentUser,
  onClose,
  onDataUpdate,
  onToast,
}) => {
  const [nickname, setNickname] = useState(currentUser.nickname);
  const [account, setAccount] = useState(currentUser.account);
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [jerseyNumber, setJerseyNumber] = useState(currentUser.jerseyNumber);
  const [avatarBg, setAvatarBg] = useState(
    currentUser.avatarBg ?? getDefaultAvatarBgHex(currentUser.nickname, currentUser.jerseyNumber),
  );
  const [avatarPreset, setAvatarPreset] = useState<string>(() => {
    const uploaded = normalizeUploadedAvatarPreset(currentUser.avatarPreset);
    if (uploaded) return uploaded;
    return currentUser.role === 'spectator'
      ? normalizeAnyAvatarPreset(currentUser.avatarPreset) ??
          getDefaultSpectatorAvatarPreset(currentUser.id || currentUser.nickname)
      : normalizeCustomAvatarPreset(currentUser.avatarPreset) ?? '';
  });
  const [pendingUpload, setPendingUpload] = useState<PreparedAvatarUpload | null>(null);
  const [pendingSource, setPendingSource] = useState<LoadedAvatarSource | null>(null);
  const [cropViewState, setCropViewState] = useState<AvatarCropViewState | undefined>(undefined);
  const [activeCropSession, setActiveCropSession] = useState<{
    source: LoadedAvatarSource;
    isReedit: boolean;
  } | null>(null);
  const [processingUpload, setProcessingUpload] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewLightboxOpen, setPreviewLightboxOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const initializedForUserIdRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingPreviewUrlRef = useRef<string | null>(null);
  const pendingSourceUrlRef = useRef<string | null>(null);
  const activeCropUrlRef = useRef<string | null>(null);

  const clearPendingUpload = () => {
    if (pendingPreviewUrlRef.current) {
      URL.revokeObjectURL(pendingPreviewUrlRef.current);
      pendingPreviewUrlRef.current = null;
    }
    if (
      activeCropUrlRef.current &&
      activeCropUrlRef.current !== pendingSourceUrlRef.current
    ) {
      URL.revokeObjectURL(activeCropUrlRef.current);
    }
    activeCropUrlRef.current = null;
    if (pendingSourceUrlRef.current) {
      URL.revokeObjectURL(pendingSourceUrlRef.current);
      pendingSourceUrlRef.current = null;
    }
    setPendingUpload(null);
    setPendingSource(null);
    setCropViewState(undefined);
    setActiveCropSession(null);
    setPreviewLightboxOpen(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  useEffect(() => {
    return () => {
      if (pendingPreviewUrlRef.current) {
        URL.revokeObjectURL(pendingPreviewUrlRef.current);
        pendingPreviewUrlRef.current = null;
      }
      if (
        activeCropUrlRef.current &&
        activeCropUrlRef.current !== pendingSourceUrlRef.current
      ) {
        URL.revokeObjectURL(activeCropUrlRef.current);
      }
      activeCropUrlRef.current = null;
      if (pendingSourceUrlRef.current) {
        URL.revokeObjectURL(pendingSourceUrlRef.current);
        pendingSourceUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) {
      initializedForUserIdRef.current = null;
      clearPendingUpload();
      setUploadError(null);
      setPreviewLightboxOpen(false);
      return;
    }
    if (initializedForUserIdRef.current === currentUser.id) {
      return;
    }
    initializedForUserIdRef.current = currentUser.id;
    setNickname(currentUser.nickname);
    setAccount(currentUser.account);
    setCurrentPassword('');
    setPassword('');
    setConfirmPassword('');
    setJerseyNumber(currentUser.jerseyNumber);
    setAvatarBg(
      currentUser.avatarBg ??
        getDefaultAvatarBgHex(currentUser.nickname, currentUser.jerseyNumber),
    );
    const uploaded = normalizeUploadedAvatarPreset(currentUser.avatarPreset);
    setAvatarPreset(
      uploaded ??
        (currentUser.role === 'spectator'
          ? normalizeAnyAvatarPreset(currentUser.avatarPreset) ??
              getDefaultSpectatorAvatarPreset(currentUser.id || currentUser.nickname)
          : normalizeCustomAvatarPreset(currentUser.avatarPreset) ?? ''),
    );
    clearPendingUpload();
    setUploadError(null);
    setError(null);
  }, [open, currentUser]);

  useEffect(() => {
    if (!previewLightboxOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewLightboxOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [previewLightboxOpen]);

  if (!open) return null;

  const isChangingPassword =
    currentPassword.length > 0 || password.length > 0 || confirmPassword.length > 0;

  const isHiddenAdmin = Boolean(currentUser.hiddenFromRoster);
  const isSpectator = currentUser.role === 'spectator';
  const hasUploadedAvatar = Boolean(pendingUpload) || isUploadedAvatarPreset(avatarPreset);
  const uploadedPreviewSrc =
    pendingUpload?.previewUrl ??
    (isUploadedAvatarPreset(avatarPreset) ? getCustomAvatarImageSrc(avatarPreset) : undefined);
  const hasImageAvatar = hasUploadedAvatar || Boolean(normalizeCustomAvatarPreset(avatarPreset));

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    setError(null);
    setProcessingUpload(true);
    try {
      const loaded = await loadAvatarCropSource(file);
      if (
        activeCropUrlRef.current &&
        activeCropUrlRef.current !== pendingSourceUrlRef.current
      ) {
        URL.revokeObjectURL(activeCropUrlRef.current);
      }
      activeCropUrlRef.current = loaded.sourceUrl;
      setActiveCropSession({ source: loaded, isReedit: false });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '图片读取失败，请更换有效图片重试');
    } finally {
      setProcessingUpload(false);
    }
  };

  const handleCancelCrop = () => {
    if (
      activeCropSession &&
      !activeCropSession.isReedit &&
      activeCropUrlRef.current &&
      activeCropUrlRef.current !== pendingSourceUrlRef.current
    ) {
      URL.revokeObjectURL(activeCropUrlRef.current);
    }
    activeCropUrlRef.current = null;
    setActiveCropSession(null);
  };

  const handleConfirmCrop = async (
    cropRect: AvatarCropRect,
    viewState: AvatarCropViewState,
  ) => {
    if (!activeCropSession) return;
    const { source, isReedit } = activeCropSession;
    setProcessingUpload(true);
    setUploadError(null);
    try {
      const prepared = await renderCroppedAvatarUpload(source, cropRect);
      if (pendingPreviewUrlRef.current) {
        URL.revokeObjectURL(pendingPreviewUrlRef.current);
      }
      pendingPreviewUrlRef.current = prepared.previewUrl;
      setPendingUpload(prepared);

      if (!isReedit) {
        if (pendingSourceUrlRef.current && pendingSourceUrlRef.current !== source.sourceUrl) {
          URL.revokeObjectURL(pendingSourceUrlRef.current);
        }
        pendingSourceUrlRef.current = source.sourceUrl;
        setPendingSource(source);
      }
      activeCropUrlRef.current = null;
      setCropViewState(viewState);
      setActiveCropSession(null);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '图片裁剪失败，请重试');
      handleCancelCrop();
    } finally {
      setProcessingUpload(false);
    }
  };

  const handleOpenRecrop = () => {
    if (!pendingSource || processingUpload || saving) return;
    activeCropUrlRef.current = pendingSource.sourceUrl;
    setActiveCropSession({ source: pendingSource, isReedit: true });
  };

  const handleSelectPreset = (nextPreset: string) => {
    clearPendingUpload();
    setUploadError(null);
    setAvatarPreset(nextPreset);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isChangingPassword) {
      if (!currentPassword) {
        setError('请输入原密码');
        return;
      }
      if (!password) {
        setError('请输入新密码');
        return;
      }
      if (password.length < 4 || password.length > 32) {
        setError('新密码长度需为 4-32 位');
        return;
      }
      if (password !== confirmPassword) {
        setError('两次输入的新密码不一致，请重新确认');
        return;
      }
    }

    setSaving(true);
    try {
      let next: BootstrapResponse;
      if (pendingUpload && !isHiddenAdmin) {
        // Validate and persist profile fields first so invalid nickname/password never leaves an orphan avatar upload
        await api.updateProfile({
          nickname: nickname.trim(),
          account,
          currentPassword: isChangingPassword ? currentPassword : undefined,
          password: isChangingPassword ? password : undefined,
          jerseyNumber: isSpectator ? undefined : formatJerseyNumber(jerseyNumber),
          avatarBg,
        });
        next = await api.uploadAvatar(pendingUpload.blob);
      } else {
        next = await api.updateProfile({
          nickname: nickname.trim(),
          account,
          currentPassword: isChangingPassword ? currentPassword : undefined,
          password: isChangingPassword ? password : undefined,
          jerseyNumber: isHiddenAdmin || isSpectator ? undefined : formatJerseyNumber(jerseyNumber),
          avatarBg: isHiddenAdmin ? undefined : avatarBg,
          avatarPreset: isHiddenAdmin ? undefined : avatarPreset,
        });
      }
      clearPendingUpload();
      onDataUpdate(next);
      onClose();
      onToast(
        isChangingPassword
          ? '密码已修改，其他设备的旧登录状态已自动失效'
          : isHiddenAdmin
            ? '超级管理员信息已更新'
            : pendingUpload
              ? '自定义头像已上传并保存'
              : isSpectator
                ? '个人信息与游客头像已更新'
                : '个人信息与头像已更新',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const previewNickname = nickname.trim() || currentUser.nickname;

  return (
    <>
    <BottomSheetModal
      ariaLabel={isHiddenAdmin ? '修改超管账号与密码' : '修改个人信息'}
      onClose={onClose}
      panelClassName="w-full max-w-[460px] max-h-[90dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-7 shadow-2xl flex flex-col"
    >
        <div
          data-sheet-drag-zone="true"
          className="flex items-center justify-between mb-4 shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
        >
          <h2 className="text-lg font-bold text-[#141518]">
            {isHiddenAdmin ? '修改超管账号与密码' : '修改个人信息'}
          </h2>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex flex-col min-h-0 flex-1"
        >
          <div className="space-y-4 overflow-y-auto app-scroll sheet-scroll-layer pr-1 flex-1 pb-2">
          {/* Live Avatar Preview */}
          {!isHiddenAdmin && (() => {
            const activeCustomOption = !pendingUpload
              ? CUSTOM_AVATAR_PRESETS.find((p) => p.id === avatarPreset)
              : undefined;
            const avatarEl = (
              <PlayerAvatar
                nickname={previewNickname}
                jerseyNumber={isSpectator ? '--' : jerseyNumber.trim() || currentUser.jerseyNumber}
                avatarBg={avatarBg}
                avatarPreset={avatarPreset || undefined}
                previewImageSrc={pendingUpload?.previewUrl}
                role={currentUser.role}
                size="lg"
              />
            );
            return (
              <div className="rounded-2xl bg-[#FAFBFD] border border-[#E6E8EC] p-3.5 flex items-center gap-3.5">
                {uploadedPreviewSrc ? (
                  <button
                    type="button"
                    onClick={() => setPreviewLightboxOpen(true)}
                    aria-label="预览头像大图"
                    className="rounded-xl shrink-0 transition-transform active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C60100]"
                  >
                    {avatarEl}
                  </button>
                ) : (
                  avatarEl
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-base font-bold text-[#141518] truncate">
                    {previewNickname}
                  </p>
                  <p className="text-xs text-[#6B7280] mt-0.5 leading-relaxed">
                    {pendingUpload
                      ? '新头像预览，保存后生效'
                      : isUploadedAvatarPreset(avatarPreset)
                        ? '当前使用自定义头像'
                        : activeCustomOption
                          ? `精选头像 · ${activeCustomOption.label}`
                          : isSpectator
                            ? '观赛徽章'
                            : '默认球衣号'}
                  </p>
                </div>
              </div>
            );
          })()}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-[#FEF2F2] text-[#B91C1C] text-xs"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Nickname */}
          <div>
            <label
              htmlFor="edit-nickname"
              className="block text-xs font-semibold text-[#4B5563] mb-1.5"
            >
              {isHiddenAdmin
                ? '管理员显示名称（1-16 字）'
                : isSpectator
                  ? '昵称（1-16 字，不可与他人重复）'
                  : '球场昵称（1-16 字，不可与他人重复）'}
            </label>
            <input
              id="edit-nickname"
              type="text"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              maxLength={16}
              required
              placeholder={
                isHiddenAdmin
                  ? '如：超级管理员'
                  : isSpectator
                    ? '例如：场边吃瓜群众'
                    : '输入你的球场外号'
              }
              className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
            />
          </div>

          {!isHiddenAdmin && (
            <>
              {/* Jersey Number (Players only) */}
              {!isSpectator && (
                <div>
                  <label
                    htmlFor="edit-jersey-number"
                    className="block text-xs font-semibold text-[#4B5563] mb-1.5"
                  >
                    球衣号码（00 - 99，个位数自动补 0）
                  </label>
                  <input
                    id="edit-jersey-number"
                    type="text"
                    inputMode="numeric"
                    pattern="\d{1,2}"
                    maxLength={2}
                    required
                    value={jerseyNumber}
                    onChange={(e) => setJerseyNumber(e.target.value.replace(/\D/g, '').slice(0, 2))}
                    placeholder="如：00、01、08、23"
                    className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm font-score font-bold text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
                  />
                </div>
              )}

              {/* Custom User Avatar Upload */}
              <div className="rounded-2xl border border-[#E6E8EC] bg-[#FAFBFD] p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-[#141518] block">
                      自定义头像
                    </span>
                    <span className="text-[11px] text-[#6B7280] block mt-0.5">
                      支持 JPG / PNG / WebP，不超过 5MB
                    </span>
                  </div>
                  <input
                    ref={fileInputRef}
                    id="edit-avatar-file-input"
                    data-testid="avatar-file-input"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    aria-label="选择本地头像图片"
                    onChange={(e) => void handleAvatarFileChange(e)}
                    className="sr-only"
                  />
                  <button
                    type="button"
                    disabled={processingUpload || saving}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[38px] px-3 rounded-xl border border-[#C60100]/40 bg-white hover:bg-[#FEF2F2] text-xs font-semibold text-[#C60100] inline-flex items-center gap-1.5 shrink-0 transition-colors disabled:opacity-50"
                  >
                    {hasUploadedAvatar ? (
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {processingUpload
                        ? '处理中...'
                        : hasUploadedAvatar
                          ? '更换图片'
                          : '上传头像'}
                    </span>
                  </button>
                </div>

                {uploadedPreviewSrc && (
                  <div
                    data-testid="avatar-upload-preview"
                    className="flex items-center gap-3 p-2.5 rounded-xl bg-white border border-[#E6E8EC]"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewLightboxOpen(true)}
                      aria-label="查看大图预览"
                      className="w-14 h-14 rounded-xl overflow-hidden bg-[#1D2432] ring-1 ring-black/[0.08] shrink-0 transition-transform active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C60100]"
                    >
                      <img
                        src={uploadedPreviewSrc}
                        alt={pendingUpload ? '新头像预览' : '当前自定义头像预览'}
                        className="w-full h-full object-cover block"
                      />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#141518]">
                        {pendingUpload ? '新头像预览' : '当前头像'}
                      </p>
                      <p className="text-[11px] text-[#6B7280] mt-0.5">
                        {pendingUpload ? '点击头像查看大图' : '点击头像查看大图'}
                      </p>
                      {pendingUpload && (
                        <div className="flex items-center gap-2 mt-1.5">
                          {pendingSource && (
                            <button
                              type="button"
                              onClick={handleOpenRecrop}
                              disabled={processingUpload || saving}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#DCE0E6] bg-[#FAFBFD] hover:bg-[#F3F4F6] text-[11px] font-semibold text-[#141518] transition-colors disabled:opacity-50"
                            >
                              <Crop className="w-3 h-3" aria-hidden="true" />
                              <span>重新裁剪</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              clearPendingUpload();
                              setUploadError(null);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold text-[#6B7280] hover:text-[#141518] hover:bg-[#F3F4F6] transition-colors"
                          >
                            <RotateCcw className="w-3 h-3" aria-hidden="true" />
                            <span>取消</span>
                          </button>
                        </div>
                      )}
                    </div>
                    {!pendingUpload && (
                      <button
                        type="button"
                        onClick={() =>
                          handleSelectPreset(
                            isSpectator
                              ? getDefaultSpectatorAvatarPreset(currentUser.id || currentUser.nickname)
                              : '',
                          )
                        }
                        className="px-2 py-1 rounded-lg text-[11.5px] font-semibold text-[#C60100] hover:bg-[#FEF2F2] shrink-0 transition-colors"
                      >
                        恢复默认
                      </button>
                    )}
                  </div>
                )}

                {uploadError && (
                  <div
                    role="alert"
                    data-testid="avatar-upload-error"
                    className="flex items-start gap-2 px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-xs"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{uploadError}</span>
                  </div>
                )}
              </div>

              {/* Preset Popular Avatar Gallery (Crow Plane #1 + NBA/Hupu Basketball Avatars) */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-semibold text-[#4B5563]">
                    精选头像
                  </span>
                  {!isSpectator && (
                    <button
                      type="button"
                      onClick={() => handleSelectPreset('')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border transition-colors ${
                        !hasImageAvatar
                          ? 'border-[#C60100] bg-[#FEF2F2] text-[#C60100]'
                          : 'border-[#DCE0E6] bg-white text-[#6B7280] hover:text-[#141518]'
                      }`}
                    >
                      {!hasImageAvatar ? '当前：默认球衣号' : '恢复默认球衣号'}
                    </button>
                  )}
                </div>

                <div
                  className="grid grid-cols-4 gap-2 p-0.5"
                  role="radiogroup"
                  aria-label="选择精选头像"
                >
                  {CUSTOM_AVATAR_PRESETS.map((opt) => {
                    const selected = !pendingUpload && avatarPreset === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => handleSelectPreset(opt.id)}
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

              {/* Spectator Avatar Badge Picker */}
              {isSpectator && (
                <div>
                  <span className="block text-xs font-semibold text-[#4B5563] mb-2">
                    观赛默认徽章
                  </span>
                  <div
                    className="grid grid-cols-3 gap-2"
                    role="radiogroup"
                    aria-label="选择游客观赛徽章"
                  >
                    {SPECTATOR_AVATAR_PRESETS.map((opt) => {
                      const selected = !pendingUpload && avatarPreset === opt.id;
                      const bgClass = AVATAR_BG_CLASS_MAP[avatarBg] ?? 'bg-[#1D2432] text-white';
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => handleSelectPreset(opt.id)}
                          className={`px-2 py-2 rounded-xl border flex items-center gap-2 transition-all active:scale-95 ${
                            selected
                              ? 'border-[#C60100] bg-[#FEF2F2]/70 ring-1 ring-[#C60100]/40'
                              : 'border-[#E6E8EC] bg-[#FAFBFD] hover:border-[#D1D5DB]'
                          }`}
                        >
                          <span
                            className={`w-8 h-8 rounded-lg ${bgClass} p-1 flex items-center justify-center shrink-0`}
                          >
                            <SpectatorAvatarIcon preset={opt.id} className="w-full h-full" />
                          </span>
                          <span className="text-xs font-semibold text-[#141518] truncate">
                            {opt.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Avatar Background Color Swatches (shown when using default jersey or spectator badge) */}
              {!hasImageAvatar && (
              <div>
                <span className="block text-xs font-semibold text-[#4B5563] mb-2">
                  头像背景色
                </span>
                <div className="grid grid-cols-6 gap-2.5" role="radiogroup" aria-label="选择头像背景色">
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
                        className={`h-10 rounded-xl ${bgClass} flex items-center justify-center transition-transform active:scale-95 ${
                          selected
                            ? 'ring-2 ring-offset-2 ring-[#C60100] scale-[1.03]'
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

          {/* Account */}
          <div>
            <label
              htmlFor="edit-account"
              className="block text-xs font-semibold text-[#4B5563] mb-1.5"
            >
              登录账号（不可与他人重复）
            </label>
            <input
              id="edit-account"
              type="text"
              value={account}
              onChange={(e) => setAccount(e.target.value)}
              maxLength={20}
              required
              autoCapitalize="characters"
              placeholder="2-20位字母、数字或下划线"
              className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
            />
          </div>

          {/* Optional Password Change */}
          <div className="space-y-3 rounded-2xl border border-[#E6E8EC] bg-[#FAFBFD] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#141518]">修改密码</span>
              <span className="text-[11px] text-[#6B7280]">不修改请留空</span>
            </div>

            <div>
              <label
                htmlFor="edit-current-password"
                className="block text-xs font-semibold text-[#4B5563] mb-1.5"
              >
                原密码
              </label>
              <input
                id="edit-current-password"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                maxLength={32}
                autoComplete="current-password"
                placeholder="请输入原密码"
                className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-white text-sm text-[#141518] focus:outline-none focus:border-[#C60100]"
              />
            </div>

            <div>
              <label
                htmlFor="edit-password"
                className="block text-xs font-semibold text-[#4B5563] mb-1.5"
              >
                新密码
              </label>
              <input
                id="edit-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                maxLength={32}
                autoComplete="new-password"
                placeholder="输入 4-32 位新密码"
                className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-white text-sm text-[#141518] focus:outline-none focus:border-[#C60100]"
              />
            </div>

            <div>
              <label
                htmlFor="edit-confirm-password"
                className="block text-xs font-semibold text-[#4B5563] mb-1.5"
              >
                确认新密码
              </label>
              <input
                id="edit-confirm-password"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                maxLength={32}
                autoComplete="new-password"
                placeholder="再次输入新密码"
                className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-white text-sm text-[#141518] focus:outline-none focus:border-[#C60100]"
              />
            </div>

            <p className="text-[11px] text-[#6B7280] leading-relaxed">
              修改密码后，其他设备上的旧登录状态将立即失效。
            </p>
          </div>
          </div>

          <div className="pt-3 mt-1 border-t border-[#F0F2F5] shrink-0">
            <button
              type="submit"
              disabled={saving || processingUpload}
              className="w-full h-12 rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-sm font-semibold disabled:opacity-60 transition-colors"
            >
              {saving ? '保存中...' : '保存修改'}
            </button>
          </div>
        </form>
    </BottomSheetModal>

    {activeCropSession && (
      <AvatarCropModal
        source={activeCropSession.source}
        initialState={activeCropSession.isReedit ? cropViewState : undefined}
        confirming={processingUpload}
        onCancel={handleCancelCrop}
        onConfirm={(rect, viewState) => void handleConfirmCrop(rect, viewState)}
      />
    )}

    {previewLightboxOpen && uploadedPreviewSrc && (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="头像大图预览"
        data-testid="avatar-preview-lightbox"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            setPreviewLightboxOpen(false);
          }
        }}
        className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-xs flex flex-col items-center justify-center p-6 gap-4"
      >
        <div className="w-64 h-64 max-w-[76vw] max-h-[76vw] rounded-2xl overflow-hidden bg-[#1D2432] shadow-2xl ring-1 ring-white/20">
          <img
            src={uploadedPreviewSrc}
            alt="头像大图预览"
            className="w-full h-full object-cover block"
          />
        </div>
        <button
          type="button"
          onClick={() => setPreviewLightboxOpen(false)}
          className="px-5 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-semibold backdrop-blur-xs transition-colors"
        >
          关闭预览
        </button>
      </div>
    )}
    </>
  );
};
