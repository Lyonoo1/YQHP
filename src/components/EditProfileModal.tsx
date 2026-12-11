import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Crop,
  Eye,
  EyeOff,
  ImagePlus,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { api } from '../lib/api';
import { usePageView } from '../lib/track';
import type { AvatarCropRect } from '../lib/avatarCrop';
import {
  loadAvatarCropSource,
  renderCroppedAvatarUpload,
  type LoadedAvatarSource,
  type PreparedAvatarUpload,
} from '../lib/avatarUpload';
import { markIOSFilePickerOpened } from '../lib/visualViewport';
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
  SuperAdminAvatar,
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

type EditPane = 'main' | 'avatar' | 'password';
type AvatarTab = 'upload' | 'preset' | 'style';

interface PasswordDraft {
  currentPassword: string;
  password: string;
}

interface InitialSnapshot {
  nickname: string;
  account: string;
  jerseyNumber: string;
  avatarBg: string;
  avatarPreset: string;
}

function resolveInitialAvatarPreset(user: PublicPlayer): string {
  const uploaded = normalizeUploadedAvatarPreset(user.avatarPreset);
  if (uploaded) return uploaded;
  return user.role === 'spectator'
    ? normalizeAnyAvatarPreset(user.avatarPreset) ??
        getDefaultSpectatorAvatarPreset(user.id || user.nickname)
    : normalizeCustomAvatarPreset(user.avatarPreset) ?? '';
}

function getDefaultAvatarTab(
  avatarPreset: string,
  hasPendingUpload: boolean,
): AvatarTab {
  if (hasPendingUpload || isUploadedAvatarPreset(avatarPreset)) return 'upload';
  if (normalizeCustomAvatarPreset(avatarPreset)) return 'preset';
  return 'style';
}

export const EditProfileModal: React.FC<EditProfileModalProps> = ({
  open,
  currentUser,
  onClose,
  onDataUpdate,
  onToast,
}) => {
  const isHiddenAdmin = Boolean(currentUser.hiddenFromRoster);
  const isSpectator = currentUser.role === 'spectator';

  // --- Main form draft state ---
  const [nickname, setNickname] = useState(currentUser.nickname);
  const [account, setAccount] = useState(currentUser.account);
  const [jerseyNumber, setJerseyNumber] = useState(currentUser.jerseyNumber);
  const [avatarBg, setAvatarBg] = useState(
    currentUser.avatarBg ?? getDefaultAvatarBgHex(currentUser.nickname, currentUser.jerseyNumber),
  );
  const [avatarPreset, setAvatarPreset] = useState<string>(() =>
    resolveInitialAvatarPreset(currentUser),
  );
  const [pendingUpload, setPendingUpload] = useState<PreparedAvatarUpload | null>(null);
  const [pendingSource, setPendingSource] = useState<LoadedAvatarSource | null>(null);
  const [cropViewState, setCropViewState] = useState<AvatarCropViewState | undefined>(undefined);
  const [passwordDraft, setPasswordDraft] = useState<PasswordDraft | null>(null);

  // --- Snapshot for dirty detection ---
  const [initialSnapshot, setInitialSnapshot] = useState<InitialSnapshot>(() => ({
    nickname: currentUser.nickname,
    account: currentUser.account,
    jerseyNumber:
      currentUser.hiddenFromRoster || currentUser.role === 'spectator'
        ? ''
        : formatJerseyNumber(currentUser.jerseyNumber),
    avatarBg:
      currentUser.avatarBg ?? getDefaultAvatarBgHex(currentUser.nickname, currentUser.jerseyNumber),
    avatarPreset: resolveInitialAvatarPreset(currentUser),
  }));

  // --- iOS Navigation Stack pane state ---
  const [activePane, setActivePane] = useState<EditPane>('main');
  const [paneDirection, setPaneDirection] = useState<'push' | 'pop'>('push');

  // --- Avatar studio staging state (isolated until user confirms "使用") ---
  const [avatarTab, setAvatarTab] = useState<AvatarTab>('preset');
  const [stagedAvatarBg, setStagedAvatarBg] = useState(avatarBg);
  const [stagedAvatarPreset, setStagedAvatarPreset] = useState(avatarPreset);
  const [stagedUpload, setStagedUpload] = useState<PreparedAvatarUpload | null>(null);
  const [stagedSource, setStagedSource] = useState<LoadedAvatarSource | null>(null);
  const [stagedCropViewState, setStagedCropViewState] = useState<AvatarCropViewState | undefined>(
    undefined,
  );
  const [activeCropSession, setActiveCropSession] = useState<{
    source: LoadedAvatarSource;
    isReedit: boolean;
    target: 'main' | 'avatar';
  } | null>(null);
  const [processingUpload, setProcessingUpload] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // --- Password subview staging state ---
  const [pwdCurrent, setPwdCurrent] = useState('');
  const [pwdNext, setPwdNext] = useState('');
  const [pwdConfirm, setPwdConfirm] = useState('');
  const [showPwdCurrent, setShowPwdCurrent] = useState(false);
  const [showPwdNext, setShowPwdNext] = useState(false);
  const [showPwdConfirm, setShowPwdConfirm] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);

  // --- Overlays & submission state ---
  const [previewLightboxSrc, setPreviewLightboxSrc] = useState<string | null>(null);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const initializedForUserIdRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileUploadTargetRef = useRef<'main' | 'avatar'>('avatar');
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const createdObjectUrlsRef = useRef<Set<string>>(new Set());

  const trackObjectUrl = useCallback((url?: string | null) => {
    if (url && url.startsWith('blob:')) {
      createdObjectUrlsRef.current.add(url);
    }
  }, []);

  const revokeAllObjectUrls = useCallback(() => {
    for (const url of createdObjectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    createdObjectUrlsRef.current.clear();
  }, []);

  const revokeUnusedObjectUrls = useCallback((keepList: Array<string | null | undefined>) => {
    const keepSet = new Set(keepList.filter((u): u is string => Boolean(u)));
    for (const url of Array.from(createdObjectUrlsRef.current)) {
      if (!keepSet.has(url)) {
        URL.revokeObjectURL(url);
        createdObjectUrlsRef.current.delete(url);
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      revokeAllObjectUrls();
    };
  }, [revokeAllObjectUrls]);

  useEffect(() => {
    if (!open) {
      initializedForUserIdRef.current = null;
      revokeAllObjectUrls();
      setPendingUpload(null);
      setPendingSource(null);
      setCropViewState(undefined);
      setStagedUpload(null);
      setStagedSource(null);
      setStagedCropViewState(undefined);
      setActiveCropSession(null);
      setUploadError(null);
      setPreviewLightboxSrc(null);
      setDiscardConfirmOpen(false);
      setActivePane('main');
      setPasswordDraft(null);
      setPwdCurrent('');
      setPwdNext('');
      setPwdConfirm('');
      setPwdError(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      return;
    }

    if (initializedForUserIdRef.current === currentUser.id) {
      return;
    }
    initializedForUserIdRef.current = currentUser.id;

    const initBg =
      currentUser.avatarBg ?? getDefaultAvatarBgHex(currentUser.nickname, currentUser.jerseyNumber);
    const initPreset = resolveInitialAvatarPreset(currentUser);
    const initJerseyFormatted =
      currentUser.hiddenFromRoster || currentUser.role === 'spectator'
        ? ''
        : formatJerseyNumber(currentUser.jerseyNumber);

    setNickname(currentUser.nickname);
    setAccount(currentUser.account);
    setJerseyNumber(currentUser.jerseyNumber);
    setAvatarBg(initBg);
    setAvatarPreset(initPreset);
    setInitialSnapshot({
      nickname: currentUser.nickname,
      account: currentUser.account,
      jerseyNumber: initJerseyFormatted,
      avatarBg: initBg,
      avatarPreset: initPreset,
    });

    revokeAllObjectUrls();
    setPendingUpload(null);
    setPendingSource(null);
    setCropViewState(undefined);
    setStagedUpload(null);
    setStagedSource(null);
    setStagedCropViewState(undefined);
    setActiveCropSession(null);
    setPasswordDraft(null);
    setPwdCurrent('');
    setPwdNext('');
    setPwdConfirm('');
    setShowPwdCurrent(false);
    setShowPwdNext(false);
    setShowPwdConfirm(false);
    setPwdError(null);
    setActivePane('main');
    setUploadError(null);
    setPreviewLightboxSrc(null);
    setDiscardConfirmOpen(false);
    setError(null);
  }, [open, currentUser, revokeAllObjectUrls]);

  // Reset scroll top cleanly whenever switching between panes
  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [activePane]);

  usePageView('sheet_edit_profile', { pageType: 'sheet', active: open });

  if (!open) return null;

  // --- Computed states ---
  const mainHasUploadedAvatar = Boolean(pendingUpload) || isUploadedAvatarPreset(avatarPreset);
  const mainUploadedPreviewSrc =
    pendingUpload?.previewUrl ??
    (isUploadedAvatarPreset(avatarPreset) ? getCustomAvatarImageSrc(avatarPreset) : undefined);
  const mainHasImageAvatar =
    mainHasUploadedAvatar || Boolean(normalizeCustomAvatarPreset(avatarPreset));

  const stagedHasUploadedAvatar =
    Boolean(stagedUpload) || isUploadedAvatarPreset(stagedAvatarPreset);
  const stagedUploadedPreviewSrc =
    stagedUpload?.previewUrl ??
    (isUploadedAvatarPreset(stagedAvatarPreset)
      ? getCustomAvatarImageSrc(stagedAvatarPreset)
      : undefined);
  const stagedHasImageAvatar =
    stagedHasUploadedAvatar || Boolean(normalizeCustomAvatarPreset(stagedAvatarPreset));

  const normalizedCurrentJersey =
    isHiddenAdmin || isSpectator
      ? ''
      : jerseyNumber.trim()
        ? formatJerseyNumber(jerseyNumber)
        : '';

  const isDirty =
    nickname.trim() !== initialSnapshot.nickname ||
    account.trim() !== initialSnapshot.account ||
    (!isHiddenAdmin && !isSpectator && normalizedCurrentJersey !== initialSnapshot.jerseyNumber) ||
    (!isHiddenAdmin &&
      (Boolean(pendingUpload) ||
        avatarPreset !== initialSnapshot.avatarPreset ||
        (!mainHasImageAvatar &&
          avatarBg.toUpperCase() !== initialSnapshot.avatarBg.toUpperCase()))) ||
    Boolean(passwordDraft);

  const isMainValid =
    nickname.trim().length > 0 &&
    account.trim().length > 0 &&
    (isHiddenAdmin || isSpectator || jerseyNumber.trim().length > 0);

  const canSubmitMain = isDirty && isMainValid && !saving && !processingUpload;

  const isPwdLengthValid = pwdNext.length >= 4 && pwdNext.length <= 32;
  const isPwdMatch = pwdConfirm.length > 0 && pwdNext === pwdConfirm;
  const canConfirmPassword =
    pwdCurrent.length > 0 && isPwdLengthValid && isPwdMatch;

  const previewNickname = nickname.trim() || currentUser.nickname;
  const previewJersey = isSpectator
    ? '--'
    : jerseyNumber.trim() || currentUser.jerseyNumber;

  const getAvatarCaption = (
    presetValue: string,
    hasPending: boolean,
  ): string => {
    if (hasPending) return '新头像待保存';
    if (isUploadedAvatarPreset(presetValue)) return '自定义头像';
    const custom = CUSTOM_AVATAR_PRESETS.find((p) => p.id === presetValue);
    if (custom) return `精选头像 · ${custom.label}`;
    if (isSpectator) {
      const badge = SPECTATOR_AVATAR_PRESETS.find((p) => p.id === presetValue);
      return badge ? `观赛徽章 · ${badge.label}` : '观赛徽章';
    }
    return '默认球衣号';
  };

  // --- Navigation handlers ---
  const openAvatarPane = () => {
    if (saving || processingUpload) return;
    setStagedAvatarBg(avatarBg);
    setStagedAvatarPreset(avatarPreset);
    setStagedUpload(pendingUpload);
    setStagedSource(pendingSource);
    setStagedCropViewState(cropViewState);
    setAvatarTab(getDefaultAvatarTab(avatarPreset, Boolean(pendingUpload)));
    setUploadError(null);
    setPaneDirection('push');
    setActivePane('avatar');
  };

  const closeAvatarPaneAndDiscard = () => {
    setStagedUpload(null);
    setStagedSource(null);
    setStagedCropViewState(undefined);
    setUploadError(null);
    revokeUnusedObjectUrls([pendingUpload?.previewUrl, pendingSource?.sourceUrl]);
    setPaneDirection('pop');
    setActivePane('main');
  };

  const commitAvatarPane = () => {
    setAvatarBg(stagedAvatarBg);
    setAvatarPreset(stagedAvatarPreset);
    setPendingUpload(stagedUpload);
    setPendingSource(stagedSource);
    setCropViewState(stagedCropViewState);
    setUploadError(null);
    revokeUnusedObjectUrls([stagedUpload?.previewUrl, stagedSource?.sourceUrl]);
    setPaneDirection('pop');
    setActivePane('main');
  };

  const openPasswordPane = () => {
    if (saving || processingUpload) return;
    setPwdCurrent(passwordDraft?.currentPassword ?? '');
    setPwdNext(passwordDraft?.password ?? '');
    setPwdConfirm(passwordDraft?.password ?? '');
    setShowPwdCurrent(false);
    setShowPwdNext(false);
    setShowPwdConfirm(false);
    setPwdError(null);
    setPaneDirection('push');
    setActivePane('password');
  };

  const closePasswordPane = () => {
    setPwdError(null);
    setPaneDirection('pop');
    setActivePane('main');
  };

  const confirmPasswordPane = () => {
    setPwdError(null);
    if (!pwdCurrent) {
      setPwdError('请输入原密码');
      return;
    }
    if (!pwdNext) {
      setPwdError('请输入新密码');
      return;
    }
    if (pwdNext.length < 4 || pwdNext.length > 32) {
      setPwdError('新密码长度需为 4–32 位');
      return;
    }
    if (pwdNext !== pwdConfirm) {
      setPwdError('两次输入的新密码不一致，请重新确认');
      return;
    }
    setPasswordDraft({ currentPassword: pwdCurrent, password: pwdNext });
    setError(null);
    setPaneDirection('pop');
    setActivePane('main');
  };

  const clearPasswordDraftAndReturn = () => {
    setPasswordDraft(null);
    setPwdCurrent('');
    setPwdNext('');
    setPwdConfirm('');
    setPwdError(null);
    setPaneDirection('pop');
    setActivePane('main');
  };

  const handleRequestClose = () => {
    if (saving || processingUpload) return;
    if (activePane === 'avatar') {
      closeAvatarPaneAndDiscard();
      return;
    }
    if (activePane === 'password') {
      closePasswordPane();
      return;
    }
    if (isDirty) {
      setDiscardConfirmOpen(true);
      return;
    }
    onClose();
  };

  // --- Avatar upload & crop handlers ---
  const triggerFilePicker = (target: 'main' | 'avatar') => {
    if (processingUpload || saving) return;
    markIOSFilePickerOpened();
    fileUploadTargetRef.current = target;
    fileInputRef.current?.click();
  };

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    markIOSFilePickerOpened();
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const target = activePane === 'avatar' ? 'avatar' : fileUploadTargetRef.current;
    setUploadError(null);
    setError(null);
    setProcessingUpload(true);
    try {
      const loaded = await loadAvatarCropSource(file);
      trackObjectUrl(loaded.sourceUrl);
      setActiveCropSession({ source: loaded, isReedit: false, target });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '图片读取失败，请更换有效图片重试');
    } finally {
      setProcessingUpload(false);
    }
  };

  const handleCancelCrop = () => {
    setActiveCropSession(null);
    revokeUnusedObjectUrls([
      pendingUpload?.previewUrl,
      pendingSource?.sourceUrl,
      stagedUpload?.previewUrl,
      stagedSource?.sourceUrl,
    ]);
  };

  const handleConfirmCrop = async (
    cropRect: AvatarCropRect,
    viewState: AvatarCropViewState,
  ) => {
    if (!activeCropSession) return;
    const { source, target } = activeCropSession;
    setProcessingUpload(true);
    setUploadError(null);
    try {
      const prepared = await renderCroppedAvatarUpload(source, cropRect);
      trackObjectUrl(prepared.previewUrl);

      if (target === 'avatar') {
        setStagedUpload(prepared);
        setStagedSource(source);
        setStagedCropViewState(viewState);
        setAvatarTab('upload');
        revokeUnusedObjectUrls([
          pendingUpload?.previewUrl,
          pendingSource?.sourceUrl,
          prepared.previewUrl,
          source.sourceUrl,
        ]);
      } else {
        setPendingUpload(prepared);
        setPendingSource(source);
        setCropViewState(viewState);
        revokeUnusedObjectUrls([
          prepared.previewUrl,
          source.sourceUrl,
          stagedUpload?.previewUrl,
          stagedSource?.sourceUrl,
        ]);
      }
      setActiveCropSession(null);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '图片裁剪失败，请重试');
      handleCancelCrop();
    } finally {
      setProcessingUpload(false);
    }
  };

  const handleOpenRecrop = (target: 'main' | 'avatar') => {
    if (processingUpload || saving) return;
    const source = target === 'avatar' ? stagedSource : pendingSource;
    if (!source) return;
    setActiveCropSession({ source, isReedit: true, target });
  };

  const handleCancelPendingUploadOnMain = () => {
    setPendingUpload(null);
    setPendingSource(null);
    setCropViewState(undefined);
    setUploadError(null);
    revokeUnusedObjectUrls([]);
  };

  const handleSelectStagedPreset = (nextPreset: string) => {
    setStagedUpload(null);
    setStagedSource(null);
    setStagedCropViewState(undefined);
    setUploadError(null);
    setStagedAvatarPreset(nextPreset);
    revokeUnusedObjectUrls([pendingUpload?.previewUrl, pendingSource?.sourceUrl]);
  };

  const handleSelectStagedBg = (hex: string) => {
    setStagedAvatarBg(hex);
    if (stagedHasImageAvatar) {
      // Switching to color palette immediately previews jersey / spectator badge style
      handleSelectStagedPreset(
        isSpectator
          ? normalizeAnyAvatarPreset(stagedAvatarPreset) &&
            !isUploadedAvatarPreset(stagedAvatarPreset) &&
            !normalizeCustomAvatarPreset(stagedAvatarPreset)
            ? stagedAvatarPreset
            : getDefaultSpectatorAvatarPreset(currentUser.id || currentUser.nickname)
          : '',
      );
    }
  };

  // --- Submit ---
  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canSubmitMain) return;
    setError(null);

    const isChangingPassword = Boolean(passwordDraft);
    setSaving(true);
    try {
      let next: BootstrapResponse;
      if (pendingUpload && !isHiddenAdmin) {
        // Validate and persist profile fields first so invalid nickname/password never leaves an orphan avatar upload
        await api.updateProfile({
          nickname: nickname.trim(),
          account: account.trim(),
          currentPassword: isChangingPassword ? passwordDraft?.currentPassword : undefined,
          password: isChangingPassword ? passwordDraft?.password : undefined,
          jerseyNumber: isSpectator ? undefined : formatJerseyNumber(jerseyNumber),
          avatarBg,
        });
        next = await api.uploadAvatar(pendingUpload.blob);
      } else {
        next = await api.updateProfile({
          nickname: nickname.trim(),
          account: account.trim(),
          currentPassword: isChangingPassword ? passwordDraft?.currentPassword : undefined,
          password: isChangingPassword ? passwordDraft?.password : undefined,
          jerseyNumber: isHiddenAdmin || isSpectator ? undefined : formatJerseyNumber(jerseyNumber),
          avatarBg: isHiddenAdmin ? undefined : avatarBg,
          avatarPreset: isHiddenAdmin ? undefined : avatarPreset,
        });
      }
      revokeAllObjectUrls();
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
                : '个人信息已更新',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const sheetDismissDisabled = saving || processingUpload || activePane !== 'main' || isDirty;
  const sheetDismissAttempt =
    saving || processingUpload ? undefined : handleRequestClose;

  const paneAnimClass =
    paneDirection === 'push' ? 'sheet-pane-push' : 'sheet-pane-pop';

  return (
    <>
      {/* Hidden shared file input kept mounted so tests & triggers work seamlessly */}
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

      <BottomSheetModal
        ariaLabel={isHiddenAdmin ? '超管账号设置' : '编辑资料'}
        onClose={onClose}
        dismissDisabled={sheetDismissDisabled}
        onDismissAttempt={sheetDismissAttempt}
        panelClassName="w-full max-w-[460px] max-h-[90dvh] bg-[#F5F5F7] rounded-t-3xl sm:rounded-2xl pt-1.5 pb-safe shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Apple iOS 3-column Sheet Navigation Header (No X close icon) */}
        <header
          data-sheet-drag-zone="true"
          className="relative grid grid-cols-[1fr_auto_1fr] items-center px-3 pb-2.5 border-b border-black/[0.06] shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
        >
          {/* Left slot: Cancel / Back */}
          <div className="flex items-center justify-start">
            {activePane === 'main' ? (
              <button
                type="button"
                disabled={saving || processingUpload}
                onClick={handleRequestClose}
                className="min-h-[44px] px-2 -ml-1 inline-flex items-center text-[15px] font-normal text-[#6E6E73] hover:text-[#141518] active:opacity-60 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                取消
              </button>
            ) : (
              <button
                type="button"
                disabled={processingUpload}
                onClick={
                  activePane === 'avatar' ? closeAvatarPaneAndDiscard : closePasswordPane
                }
                className="min-h-[44px] pr-2 pl-0.5 -ml-1 inline-flex items-center gap-0.5 text-[15px] font-medium text-[#C60100] active:opacity-60 disabled:opacity-40 transition-opacity whitespace-nowrap shrink-0"
              >
                <ChevronLeft className="w-5 h-5 -mr-0.5" aria-hidden="true" />
                <span>返回</span>
              </button>
            )}
          </div>

          {/* Center slot: Title */}
          <h2 className="text-[16px] font-semibold text-[#141518] tracking-tight text-center truncate px-2">
            {activePane === 'avatar'
              ? '编辑头像'
              : activePane === 'password'
                ? '修改密码'
                : isHiddenAdmin
                  ? '超管账号设置'
                  : '编辑资料'}
          </h2>

          {/* Right slot: Primary text action */}
          <div className="flex items-center justify-end">
            {activePane === 'main' ? (
              <button
                type="button"
                disabled={!canSubmitMain}
                onClick={() => void handleSubmit()}
                className={`min-h-[44px] px-2 -mr-1 inline-flex items-center text-[15px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  canSubmitMain
                    ? 'text-[#C60100] hover:text-[#A00100] active:opacity-60'
                    : 'text-[#AEAEB2] cursor-not-allowed'
                }`}
              >
                {saving ? '保存中...' : '完成'}
              </button>
            ) : activePane === 'avatar' ? (
              <button
                type="button"
                disabled={processingUpload}
                onClick={commitAvatarPane}
                className="min-h-[44px] px-2 -mr-1 inline-flex items-center text-[15px] font-semibold text-[#C60100] hover:text-[#A00100] active:opacity-60 disabled:opacity-40 transition-opacity whitespace-nowrap shrink-0"
              >
                使用
              </button>
            ) : (
              <button
                type="button"
                disabled={!canConfirmPassword}
                onClick={confirmPasswordPane}
                className={`min-h-[44px] px-2 -mr-1 inline-flex items-center text-[15px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  canConfirmPassword
                    ? 'text-[#C60100] hover:text-[#A00100] active:opacity-60'
                    : 'text-[#AEAEB2] cursor-not-allowed'
                }`}
              >
                确认
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Content Stage */}
        <div
          ref={scrollContainerRef}
          className="overflow-y-auto app-scroll sheet-scroll-layer flex-1 min-h-0 px-4 pt-5 pb-6"
        >
          {/* ================= PANE 1: MAIN PROFILE OVERVIEW ================= */}
          {activePane === 'main' && (
            <form
              key="pane-main"
              onSubmit={(e) => void handleSubmit(e)}
              className={`space-y-6 ${paneAnimClass}`}
            >
              {/* Centered Apple Contacts-style Hero Avatar */}
              <div className="flex flex-col items-center text-center">
                {isHiddenAdmin ? (
                  <>
                    <SuperAdminAvatar size="xl" />
                    <p className="text-[12px] text-[#6E6E73] mt-2.5">系统超级管理员</p>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        mainUploadedPreviewSrc
                          ? setPreviewLightboxSrc(mainUploadedPreviewSrc)
                          : openAvatarPane()
                      }
                      aria-label={mainUploadedPreviewSrc ? '预览头像大图' : '编辑头像'}
                      className="rounded-[22px] transition-transform active:scale-[0.96] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C60100] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F5F5F7]"
                    >
                      <PlayerAvatar
                        nickname={previewNickname}
                        jerseyNumber={previewJersey}
                        avatarBg={avatarBg}
                        avatarPreset={avatarPreset || undefined}
                        previewImageSrc={pendingUpload?.previewUrl}
                        role={currentUser.role}
                        size="xl"
                      />
                    </button>

                    <button
                      type="button"
                      onClick={openAvatarPane}
                      disabled={saving || processingUpload}
                      className="mt-2 min-h-[36px] px-3.5 rounded-full bg-white text-[13px] font-semibold text-[#C60100] shadow-[0_1px_2px_rgba(0,0,0,0.05)] hover:bg-[#FFF5F5] active:scale-[0.97] transition-all disabled:opacity-50"
                    >
                      编辑头像
                    </button>

                    <p className="text-[12px] text-[#6E6E73] mt-1">
                      {getAvatarCaption(avatarPreset, Boolean(pendingUpload))}
                    </p>

                    {pendingUpload && (
                      <div className="flex items-center justify-center gap-3 mt-1.5 text-[12px]">
                        {pendingSource && (
                          <button
                            type="button"
                            onClick={() => handleOpenRecrop('main')}
                            disabled={processingUpload || saving}
                            className="inline-flex items-center gap-1 py-1 px-1.5 font-medium text-[#141518] hover:text-[#C60100] transition-colors disabled:opacity-50"
                          >
                            <Crop className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>重新裁剪</span>
                          </button>
                        )}
                        <span className="text-[#D1D1D6]" aria-hidden="true">
                          ·
                        </span>
                        <button
                          type="button"
                          onClick={handleCancelPendingUploadOnMain}
                          disabled={processingUpload || saving}
                          className="inline-flex items-center gap-1 py-1 px-1.5 font-medium text-[#6E6E73] hover:text-[#141518] transition-colors disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>撤销新图</span>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Inline Error Alert */}
              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 px-3.5 py-2.5 rounded-2xl bg-[#FEF2F2] text-[#B91C1C] text-[13px] leading-snug"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              {/* Group 1: Profile Basic Fields (Apple insetGrouped White Card) */}
              <section>
                <h3 className="text-[12px] font-medium text-[#6E6E73] px-4 mb-1.5">
                  {isHiddenAdmin ? '管理员信息' : isSpectator ? '个人资料' : '球场资料'}
                </h3>
                <div className="bg-white rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                  {/* Nickname Row */}
                  <div className="flex items-center min-h-[52px] px-4 gap-3">
                    <label
                      htmlFor="edit-nickname"
                      className="w-[74px] shrink-0 text-[15px] font-medium text-[#141518] whitespace-nowrap"
                    >
                      {isHiddenAdmin ? '显示名称' : isSpectator ? '昵称' : '球场昵称'}
                    </label>
                    <input
                      id="edit-nickname"
                      type="text"
                      value={nickname}
                      onChange={(e) => setNickname(e.target.value)}
                      maxLength={16}
                      required
                      enterKeyHint="done"
                      placeholder={
                        isHiddenAdmin
                          ? '如：超级管理员'
                          : isSpectator
                            ? '例如：场边吃瓜群众'
                            : '输入你的球场外号'
                      }
                      className="flex-1 min-w-0 bg-transparent text-[16px] sm:text-[15px] text-[#141518] placeholder:text-[#AEAEB2] focus:outline-none py-2.5"
                    />
                    <span className="text-[12px] text-[#AEAEB2] tabular-nums shrink-0">
                      {nickname.length}/16
                    </span>
                  </div>

                  {/* Jersey Number Row (Players only) */}
                  {!isHiddenAdmin && !isSpectator && (
                    <>
                      <div className="h-px bg-[#ECEEF2] ml-4" aria-hidden="true" />
                      <div className="flex items-center min-h-[52px] px-4 gap-3">
                        <label
                          htmlFor="edit-jersey-number"
                          className="w-[74px] shrink-0 text-[15px] font-medium text-[#141518] whitespace-nowrap"
                        >
                          球衣号码
                        </label>
                        <div className="flex-1 min-w-0 flex items-center gap-1">
                          <span className="text-[15px] font-medium text-[#AEAEB2] select-none">
                            #
                          </span>
                          <input
                            id="edit-jersey-number"
                            type="text"
                            inputMode="numeric"
                            pattern="\d{1,2}"
                            maxLength={2}
                            required
                            enterKeyHint="done"
                            value={jerseyNumber}
                            onChange={(e) =>
                              setJerseyNumber(e.target.value.replace(/\D/g, '').slice(0, 2))
                            }
                            placeholder="00–99"
                            className="flex-1 min-w-0 bg-transparent text-[16px] sm:text-[15px] font-medium tabular-nums text-[#141518] placeholder:text-[#AEAEB2] focus:outline-none py-2.5"
                          />
                        </div>
                        {jerseyNumber.trim().length === 1 && (
                          <span className="text-[12px] text-[#6E6E73] tabular-nums shrink-0">
                            将显示为 #{formatJerseyNumber(jerseyNumber)}
                          </span>
                        )}
                      </div>
                    </>
                  )}
                </div>
                <p className="text-[12px] text-[#6E6E73] px-4 mt-1.5 leading-relaxed">
                  {isHiddenAdmin
                    ? '显示名称长度 1–16 字。'
                    : isSpectator
                      ? '昵称长度 1–16 字，不可与其他球友重复。'
                      : '昵称 1–16 字且不可重复；球衣号码 00–99，个位数保存时自动补零。'}
                </p>
              </section>

              {/* Group 2: Account & Security (Apple insetGrouped White Card) */}
              <section>
                <h3 className="text-[12px] font-medium text-[#6E6E73] px-4 mb-1.5">
                  账号与安全
                </h3>
                <div className="bg-white rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                  {/* Account Row */}
                  <div className="flex items-center min-h-[52px] px-4 gap-3">
                    <label
                      htmlFor="edit-account"
                      className="w-[74px] shrink-0 text-[15px] font-medium text-[#141518] whitespace-nowrap"
                    >
                      登录账号
                    </label>
                    <input
                      id="edit-account"
                      type="text"
                      value={account}
                      onChange={(e) => setAccount(e.target.value)}
                      maxLength={20}
                      required
                      autoCapitalize="characters"
                      autoComplete="username"
                      enterKeyHint="done"
                      placeholder="2–20 位字母、数字或下划线"
                      className="flex-1 min-w-0 bg-transparent text-[16px] sm:text-[15px] text-[#141518] placeholder:text-[#AEAEB2] focus:outline-none py-2.5"
                    />
                  </div>

                  <div className="h-px bg-[#ECEEF2] ml-4" aria-hidden="true" />

                  {/* Password Navigation Row */}
                  <button
                    type="button"
                    onClick={openPasswordPane}
                    disabled={saving || processingUpload}
                    className="w-full flex items-center justify-between min-h-[52px] px-4 gap-3 text-left hover:bg-[#FAFAFC] active:bg-[#F2F2F7] transition-colors disabled:opacity-50"
                  >
                    <span className="text-[15px] font-medium text-[#141518] whitespace-nowrap">
                      登录密码
                    </span>
                    <span className="flex items-center gap-1 min-w-0">
                      <span
                        className={`text-[14px] truncate ${
                          passwordDraft ? 'font-semibold text-[#C60100]' : 'text-[#6E6E73]'
                        }`}
                      >
                        {passwordDraft ? '待更新' : '未修改'}
                      </span>
                      <ChevronRight
                        className="w-4 h-4 text-[#C7C7CC] shrink-0"
                        aria-hidden="true"
                      />
                    </span>
                  </button>
                </div>
                <p className="text-[12px] text-[#6E6E73] px-4 mt-1.5 leading-relaxed">
                  登录账号不可与他人重复；如修改密码，保存后其他设备的旧登录状态将立即失效。
                </p>
              </section>

              {/* Hidden submit button so keyboard Enter submits cleanly */}
              <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true">
                完成
              </button>
            </form>
          )}

          {/* ================= PANE 2: AVATAR STUDIO ================= */}
          {activePane === 'avatar' && !isHiddenAdmin && (
            <div key="pane-avatar" className={`space-y-5 ${paneAnimClass}`}>
              {/* Live Staged Preview */}
              <div className="flex flex-col items-center text-center">
                {stagedUploadedPreviewSrc ? (
                  <button
                    type="button"
                    onClick={() => setPreviewLightboxSrc(stagedUploadedPreviewSrc)}
                    aria-label="查看大图预览"
                    className="rounded-[22px] transition-transform active:scale-[0.96] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C60100] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F5F5F7]"
                  >
                    <PlayerAvatar
                      nickname={previewNickname}
                      jerseyNumber={previewJersey}
                      avatarBg={stagedAvatarBg}
                      avatarPreset={stagedAvatarPreset || undefined}
                      previewImageSrc={stagedUpload?.previewUrl}
                      role={currentUser.role}
                      size="xl"
                    />
                  </button>
                ) : (
                  <PlayerAvatar
                    nickname={previewNickname}
                    jerseyNumber={previewJersey}
                    avatarBg={stagedAvatarBg}
                    avatarPreset={stagedAvatarPreset || undefined}
                    previewImageSrc={stagedUpload?.previewUrl}
                    role={currentUser.role}
                    size="xl"
                  />
                )}
                <p className="text-[12px] text-[#6E6E73] mt-2">
                  {getAvatarCaption(stagedAvatarPreset, Boolean(stagedUpload))}
                  {stagedUploadedPreviewSrc ? ' · 点击头像查看大图' : ''}
                </p>
              </div>

              {/* Apple iOS Segmented Control */}
              <div
                role="tablist"
                aria-label="头像设置方式"
                className="grid grid-cols-3 gap-1 p-1 rounded-[12px] bg-[#E5E5EA]/85"
              >
                {(
                  [
                    { id: 'upload', label: '相册上传' },
                    { id: 'preset', label: '精选头像' },
                    { id: 'style', label: isSpectator ? '观赛徽章' : '球衣配色' },
                  ] as const
                ).map((tab) => {
                  const active = avatarTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setAvatarTab(tab.id)}
                      className={`min-h-[36px] rounded-[9px] text-[13px] font-semibold transition-all whitespace-nowrap ${
                        active
                          ? 'bg-white text-[#141518] shadow-[0_1px_3px_rgba(0,0,0,0.08)]'
                          : 'text-[#6E6E73] hover:text-[#141518]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Tab A: Local Photo Upload */}
              {avatarTab === 'upload' && (
                <div className="space-y-3">
                  <div className="bg-white rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                    <button
                      type="button"
                      disabled={processingUpload || saving}
                      onClick={() => triggerFilePicker('avatar')}
                      className="w-full flex items-center justify-between min-h-[54px] px-4 gap-3 text-left hover:bg-[#FAFAFC] active:bg-[#F2F2F7] transition-colors disabled:opacity-50"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span className="w-8 h-8 rounded-xl bg-[#FCE8E8] text-[#C60100] flex items-center justify-center shrink-0">
                          {stagedHasUploadedAvatar ? (
                            <Upload className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <ImagePlus className="w-4 h-4" aria-hidden="true" />
                          )}
                        </span>
                        <span className="text-[15px] font-medium text-[#141518] truncate">
                          {processingUpload
                            ? '正在处理图片...'
                            : stagedHasUploadedAvatar
                              ? '更换本地照片'
                              : '从相册选择照片'}
                        </span>
                      </span>
                      <ChevronRight
                        className="w-4 h-4 text-[#C7C7CC] shrink-0"
                        aria-hidden="true"
                      />
                    </button>

                    {stagedUploadedPreviewSrc && (
                      <>
                        <div className="h-px bg-[#ECEEF2] ml-4" aria-hidden="true" />
                        <button
                          type="button"
                          data-testid="avatar-upload-preview"
                          onClick={() => setPreviewLightboxSrc(stagedUploadedPreviewSrc)}
                          className="w-full flex items-center justify-between min-h-[50px] px-4 gap-3 text-left hover:bg-[#FAFAFC] active:bg-[#F2F2F7] transition-colors"
                        >
                          <span className="text-[15px] font-medium text-[#141518]">
                            查看大图预览
                          </span>
                          <ChevronRight
                            className="w-4 h-4 text-[#C7C7CC] shrink-0"
                            aria-hidden="true"
                          />
                        </button>
                      </>
                    )}

                    {stagedUpload && stagedSource && (
                      <>
                        <div className="h-px bg-[#ECEEF2] ml-4" aria-hidden="true" />
                        <button
                          type="button"
                          disabled={processingUpload || saving}
                          onClick={() => handleOpenRecrop('avatar')}
                          className="w-full flex items-center justify-between min-h-[50px] px-4 gap-3 text-left hover:bg-[#FAFAFC] active:bg-[#F2F2F7] transition-colors disabled:opacity-50"
                        >
                          <span className="text-[15px] font-medium text-[#141518]">
                            重新裁剪当前照片
                          </span>
                          <Crop
                            className="w-4 h-4 text-[#6E6E73] shrink-0"
                            aria-hidden="true"
                          />
                        </button>
                      </>
                    )}

                    {stagedUpload && (
                      <>
                        <div className="h-px bg-[#ECEEF2] ml-4" aria-hidden="true" />
                        <button
                          type="button"
                          onClick={() => {
                            setStagedUpload(null);
                            setStagedSource(null);
                            setStagedCropViewState(undefined);
                            setUploadError(null);
                            revokeUnusedObjectUrls([
                              pendingUpload?.previewUrl,
                              pendingSource?.sourceUrl,
                            ]);
                          }}
                          className="w-full flex items-center justify-between min-h-[50px] px-4 gap-3 text-left hover:bg-[#FAFAFC] active:bg-[#F2F2F7] transition-colors"
                        >
                          <span className="text-[15px] font-medium text-[#6E6E73]">
                            撤销本次新选照片
                          </span>
                          <RotateCcw
                            className="w-4 h-4 text-[#AEAEB2] shrink-0"
                            aria-hidden="true"
                          />
                        </button>
                      </>
                    )}

                    {!stagedUpload && isUploadedAvatarPreset(stagedAvatarPreset) && (
                      <>
                        <div className="h-px bg-[#ECEEF2] ml-4" aria-hidden="true" />
                        <button
                          type="button"
                          onClick={() =>
                            handleSelectStagedPreset(
                              isSpectator
                                ? getDefaultSpectatorAvatarPreset(
                                    currentUser.id || currentUser.nickname,
                                  )
                                : '',
                            )
                          }
                          className="w-full flex items-center justify-between min-h-[50px] px-4 gap-3 text-left hover:bg-[#FFF5F5] active:bg-[#FCE8E8]/50 transition-colors"
                        >
                          <span className="text-[15px] font-medium text-[#C60100]">
                            {isSpectator ? '恢复默认观赛徽章' : '恢复默认球衣号头像'}
                          </span>
                        </button>
                      </>
                    )}
                  </div>

                  {uploadError && (
                    <div
                      role="alert"
                      data-testid="avatar-upload-error"
                      className="flex items-start gap-2 px-3.5 py-2.5 rounded-2xl bg-[#FEF2F2] text-[#B91C1C] text-[13px]"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{uploadError}</span>
                    </div>
                  )}

                  <p className="text-[12px] text-[#6E6E73] px-4 leading-relaxed">
                    支持 JPG、PNG、WebP 格式，单张不超过 5MB；选图后可自由拖动与双指缩放截取方图。
                  </p>
                </div>
              )}

              {/* Tab B: Popular Basketball Preset Gallery */}
              {avatarTab === 'preset' && (
                <div className="space-y-3">
                  <div className="bg-white rounded-2xl p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                    <div
                      className="grid grid-cols-4 gap-2.5"
                      role="radiogroup"
                      aria-label="选择精选头像"
                    >
                      {CUSTOM_AVATAR_PRESETS.map((opt) => {
                        const selected = !stagedUpload && stagedAvatarPreset === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => handleSelectStagedPreset(opt.id)}
                            className={`relative rounded-xl overflow-hidden flex flex-col text-center transition-transform active:scale-[0.96] ${
                              selected
                                ? 'ring-2 ring-[#C60100] bg-[#FFF5F5]'
                                : 'ring-1 ring-black/[0.06] bg-[#F9FAFB] hover:ring-black/[0.15]'
                            }`}
                          >
                            <span className="relative w-full aspect-square overflow-hidden block bg-[#1D2432]">
                              <img
                                src={CUSTOM_AVATAR_IMAGE_MAP[opt.id]}
                                alt={opt.label}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover block"
                              />
                              {selected && (
                                <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-[#C60100] text-white flex items-center justify-center shadow-sm">
                                  <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
                                </span>
                              )}
                            </span>
                            <span
                              className={`py-1.5 px-1 text-[11px] font-medium leading-none truncate w-full ${
                                selected ? 'text-[#C60100] font-semibold' : 'text-[#141518]'
                              }`}
                            >
                              {opt.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <p className="text-[12px] text-[#6E6E73] px-4 leading-relaxed">
                    点击任意精选头像即可在顶部实时预览，确认后点击右上角「使用」。
                  </p>
                </div>
              )}

              {/* Tab C: Jersey Color Palette / Spectator Badges */}
              {avatarTab === 'style' && (
                <div className="space-y-4">
                  {/* Spectator Badges */}
                  {isSpectator && (
                    <section>
                      <h3 className="text-[12px] font-medium text-[#6E6E73] px-4 mb-1.5">
                        观赛徽章图标
                      </h3>
                      <div className="bg-white rounded-2xl p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                        <div
                          className="grid grid-cols-3 gap-2"
                          role="radiogroup"
                          aria-label="选择游客观赛徽章"
                        >
                          {SPECTATOR_AVATAR_PRESETS.map((opt) => {
                            const selected = !stagedUpload && stagedAvatarPreset === opt.id;
                            const bgClass =
                              AVATAR_BG_CLASS_MAP[stagedAvatarBg] ?? 'bg-[#1D2432] text-white';
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                onClick={() => handleSelectStagedPreset(opt.id)}
                                className={`min-h-[46px] px-2.5 py-2 rounded-xl flex items-center gap-2 transition-all active:scale-[0.97] ${
                                  selected
                                    ? 'bg-[#FCE8E8]/70 ring-2 ring-[#C60100]'
                                    : 'bg-[#F5F5F7] hover:bg-[#ECEEF2]'
                                }`}
                              >
                                <span
                                  className={`w-7 h-7 rounded-lg ${bgClass} p-1 flex items-center justify-center shrink-0`}
                                >
                                  <SpectatorAvatarIcon
                                    preset={opt.id}
                                    className="w-full h-full"
                                  />
                                </span>
                                <span
                                  className={`text-[12px] truncate ${
                                    selected
                                      ? 'font-semibold text-[#C60100]'
                                      : 'font-medium text-[#141518]'
                                  }`}
                                >
                                  {opt.label}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </section>
                  )}

                  {/* Background Color Swatches */}
                  <section>
                    <div className="flex items-center justify-between px-4 mb-1.5">
                      <h3 className="text-[12px] font-medium text-[#6E6E73]">
                        {isSpectator ? '徽章底色' : '球队背景配色'}
                      </h3>
                      {!isSpectator && stagedHasImageAvatar && (
                        <button
                          type="button"
                          onClick={() => handleSelectStagedPreset('')}
                          className="text-[12px] font-medium text-[#C60100] active:opacity-60"
                        >
                          切回球衣号头像
                        </button>
                      )}
                    </div>
                    <div className="bg-white rounded-2xl p-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                      <div
                        className="grid grid-cols-6 gap-3"
                        role="radiogroup"
                        aria-label="选择头像背景色"
                      >
                        {AVATAR_BG_PALETTE.map((option) => {
                          const selected =
                            !stagedHasImageAvatar &&
                            stagedAvatarBg.toUpperCase() === option.hex.toUpperCase();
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
                              onClick={() => handleSelectStagedBg(option.hex)}
                              className={`aspect-square min-h-[44px] rounded-xl ${bgClass} flex items-center justify-center transition-transform active:scale-95 ${
                                selected
                                  ? 'ring-2 ring-offset-2 ring-[#C60100] scale-[1.03]'
                                  : 'opacity-92 hover:opacity-100'
                              }`}
                            >
                              {selected && (
                                <Check className="w-4 h-4 text-white stroke-[2.6]" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <p className="text-[12px] text-[#6E6E73] px-4 mt-1.5 leading-relaxed">
                      {isSpectator
                        ? '点选任意徽章或底色将切换为观赛徽章头像。'
                        : '点选任意配色将使用你的球衣号码生成经典纯色球衣头像。'}
                    </p>
                  </section>
                </div>
              )}
            </div>
          )}

          {/* ================= PANE 3: PASSWORD SUBVIEW ================= */}
          {activePane === 'password' && (
            <form
              key="pane-password"
              onSubmit={(e) => {
                e.preventDefault();
                confirmPasswordPane();
              }}
              className={`space-y-4 ${paneAnimClass}`}
            >
              {pwdError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 px-3.5 py-2.5 rounded-2xl bg-[#FEF2F2] text-[#B91C1C] text-[13px]"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{pwdError}</span>
                </div>
              )}

              <section>
                <h3 className="text-[12px] font-medium text-[#6E6E73] px-4 mb-1.5">
                  设置新密码
                </h3>
                <div className="bg-white rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                  {/* Current Password */}
                  <div className="flex items-center min-h-[52px] pl-4 pr-1 gap-2">
                    <label
                      htmlFor="edit-current-password"
                      className="w-[74px] shrink-0 text-[15px] font-medium text-[#141518] whitespace-nowrap"
                    >
                      原密码
                    </label>
                    <input
                      id="edit-current-password"
                      type={showPwdCurrent ? 'text' : 'password'}
                      value={pwdCurrent}
                      onChange={(e) => {
                        setPwdCurrent(e.target.value);
                        setPwdError(null);
                      }}
                      maxLength={32}
                      autoComplete="current-password"
                      enterKeyHint="next"
                      placeholder="请输入当前密码"
                      className="flex-1 min-w-0 bg-transparent text-[16px] sm:text-[15px] text-[#141518] placeholder:text-[#AEAEB2] focus:outline-none py-2.5"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwdCurrent((v) => !v)}
                      aria-label={showPwdCurrent ? '隐藏原密码' : '显示原密码'}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#8E8E93] hover:text-[#141518] shrink-0"
                    >
                      {showPwdCurrent ? (
                        <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                      ) : (
                        <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  <div className="h-px bg-[#ECEEF2] ml-4" aria-hidden="true" />

                  {/* New Password */}
                  <div className="flex items-center min-h-[52px] pl-4 pr-1 gap-2">
                    <label
                      htmlFor="edit-password"
                      className="w-[74px] shrink-0 text-[15px] font-medium text-[#141518] whitespace-nowrap"
                    >
                      新密码
                    </label>
                    <input
                      id="edit-password"
                      type={showPwdNext ? 'text' : 'password'}
                      value={pwdNext}
                      onChange={(e) => {
                        setPwdNext(e.target.value);
                        setPwdError(null);
                      }}
                      maxLength={32}
                      autoComplete="new-password"
                      enterKeyHint="next"
                      placeholder="4–32 位新密码"
                      className="flex-1 min-w-0 bg-transparent text-[16px] sm:text-[15px] text-[#141518] placeholder:text-[#AEAEB2] focus:outline-none py-2.5"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwdNext((v) => !v)}
                      aria-label={showPwdNext ? '隐藏新密码' : '显示新密码'}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#8E8E93] hover:text-[#141518] shrink-0"
                    >
                      {showPwdNext ? (
                        <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                      ) : (
                        <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  <div className="h-px bg-[#ECEEF2] ml-4" aria-hidden="true" />

                  {/* Confirm New Password */}
                  <div className="flex items-center min-h-[52px] pl-4 pr-1 gap-2">
                    <label
                      htmlFor="edit-confirm-password"
                      className="w-[74px] shrink-0 text-[15px] font-medium text-[#141518] whitespace-nowrap"
                    >
                      确认密码
                    </label>
                    <input
                      id="edit-confirm-password"
                      type={showPwdConfirm ? 'text' : 'password'}
                      value={pwdConfirm}
                      onChange={(e) => {
                        setPwdConfirm(e.target.value);
                        setPwdError(null);
                      }}
                      maxLength={32}
                      autoComplete="new-password"
                      enterKeyHint="done"
                      placeholder="再次输入新密码"
                      className="flex-1 min-w-0 bg-transparent text-[16px] sm:text-[15px] text-[#141518] placeholder:text-[#AEAEB2] focus:outline-none py-2.5"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwdConfirm((v) => !v)}
                      aria-label={showPwdConfirm ? '隐藏确认密码' : '显示确认密码'}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#8E8E93] hover:text-[#141518] shrink-0"
                    >
                      {showPwdConfirm ? (
                        <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                      ) : (
                        <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Live Inline Validation Hints */}
                <div className="px-4 mt-2 space-y-1 text-[12px] leading-relaxed">
                  {pwdNext.length > 0 && !isPwdLengthValid && (
                    <p className="text-[#B45309]">新密码长度需为 4–32 位（当前 {pwdNext.length} 位）</p>
                  )}
                  {pwdConfirm.length > 0 && !isPwdMatch && (
                    <p className="text-[#C60100]">两次输入的新密码不一致</p>
                  )}
                  {isPwdLengthValid && isPwdMatch && (
                    <p className="text-[#15803D] inline-flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>新密码一致，点击右上角「确认」后将随资料保存生效</span>
                    </p>
                  )}
                  <p className="text-[#6E6E73]">
                    修改密码后，其他设备上的旧登录状态将立即失效。
                  </p>
                </div>
              </section>

              {passwordDraft && (
                <button
                  type="button"
                  onClick={clearPasswordDraftAndReturn}
                  className="w-full min-h-[48px] rounded-2xl bg-white text-[15px] font-medium text-[#C60100] hover:bg-[#FFF5F5] active:bg-[#FCE8E8]/50 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors"
                >
                  取消本次密码修改
                </button>
              )}

              <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true">
                确认
              </button>
            </form>
          )}
        </div>
      </BottomSheetModal>

      {/* Crop Modal */}
      {activeCropSession && (
        <AvatarCropModal
          source={activeCropSession.source}
          initialState={
            activeCropSession.isReedit
              ? activeCropSession.target === 'avatar'
                ? stagedCropViewState
                : cropViewState
              : undefined
          }
          confirming={processingUpload}
          onCancel={handleCancelCrop}
          onConfirm={(rect, viewState) => void handleConfirmCrop(rect, viewState)}
        />
      )}

      {/* Unified Large Avatar Preview Bottom Sheet (replaces legacy custom fixed overlay) */}
      {previewLightboxSrc && (
        <BottomSheetModal
          ariaLabel="头像大图预览"
          zIndexClass="z-[70]"
          onClose={() => setPreviewLightboxSrc(null)}
          panelClassName="w-full max-w-[420px] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-6 shadow-2xl flex flex-col items-center gap-4"
        >
          <div
            data-sheet-drag-zone="true"
            className="w-full text-center cursor-grab active:cursor-grabbing touch-none select-none"
          >
            <h3 className="text-[15px] font-semibold text-[#141518]">头像预览</h3>
          </div>
          <div
            data-testid="avatar-preview-lightbox"
            className="w-64 h-64 max-w-[74vw] max-h-[74vw] rounded-2xl overflow-hidden bg-[#1D2432] ring-1 ring-black/[0.08] shadow-md"
          >
            <img
              src={previewLightboxSrc}
              alt="头像大图预览"
              className="w-full h-full object-cover block"
            />
          </div>
          <button
            type="button"
            onClick={() => setPreviewLightboxSrc(null)}
            className="w-full min-h-[46px] rounded-xl bg-[#F5F5F7] hover:bg-[#EBEBF0] text-[15px] font-semibold text-[#141518] transition-colors"
          >
            关闭预览
          </button>
        </BottomSheetModal>
      )}

      {/* Apple ActionSheet-style Unsaved Changes Guard */}
      {discardConfirmOpen && (
        <BottomSheetModal
          ariaLabel="确认放弃未保存的更改"
          zIndexClass="z-[72]"
          onClose={() => setDiscardConfirmOpen(false)}
          panelClassName="w-full max-w-[400px] bg-[#F5F5F7] rounded-t-3xl sm:rounded-2xl px-4 pt-2 pb-6 shadow-2xl space-y-2.5"
        >
          <div className="bg-white rounded-2xl overflow-hidden shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="px-4 py-3.5 text-center">
              <h3 className="text-[14px] font-semibold text-[#141518]">
                放弃未保存的更改？
              </h3>
              <p className="text-[12px] text-[#6E6E73] mt-1">
                你所做的资料修改尚未保存，离开后将不会生效。
              </p>
            </div>
            <div className="h-px bg-[#ECEEF2]" aria-hidden="true" />
            <button
              type="button"
              onClick={() => {
                setDiscardConfirmOpen(false);
                onClose();
              }}
              className="w-full min-h-[50px] text-[16px] font-semibold text-[#C60100] hover:bg-[#FFF5F5] active:bg-[#FCE8E8]/60 transition-colors"
            >
              放弃更改
            </button>
          </div>
          <button
            type="button"
            onClick={() => setDiscardConfirmOpen(false)}
            className="w-full min-h-[50px] rounded-2xl bg-white text-[16px] font-semibold text-[#141518] hover:bg-[#FAFAFC] active:bg-[#EBEBF0] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors"
          >
            继续编辑
          </button>
        </BottomSheetModal>
      )}
    </>
  );
};
