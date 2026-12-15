import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, Eye, EyeOff, Lock, Shield, User } from 'lucide-react';
import { api, setAuthToken } from '../lib/api';
import { usePageView } from '../lib/track';
import {
  AVATAR_BG_PALETTE,
  pickRandomSpectatorAvatarPreset,
  SPECTATOR_AVATAR_PRESETS,
  type SpectatorAvatarPresetId,
} from '../shared/scoring';
import type { PublicPlayer } from '../shared/types';
import { AVATAR_BG_CLASS_MAP, PlayerAvatar, SpectatorAvatarIcon } from './PlayerAvatar';
import { BottomSheetModal } from './BottomSheetModal';

interface AuthModalProps {
  open: boolean;
  initialMode?: 'login' | 'register';
  defaultAccount?: string;
  onClose: () => void;
  onSuccess: (user: PublicPlayer, message: string) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  initialMode = 'login',
  defaultAccount = '',
  onClose,
  onSuccess,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [loginAccount, setLoginAccount] = useState(defaultAccount);
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  const [nickname, setNickname] = useState('');
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showRegisterPassword, setShowRegisterPassword] = useState(false);
  const [registerAs, setRegisterAs] = useState<'player' | 'spectator'>('player');
  const [spectatorPreset, setSpectatorPreset] = useState<SpectatorAvatarPresetId>(() =>
    pickRandomSpectatorAvatarPreset(),
  );
  const [spectatorBg, setSpectatorBg] = useState<string>(AVATAR_BG_PALETTE[0].hex);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setLoginAccount(defaultAccount);
      setLoginPassword('');
      setShowLoginPassword(false);
      setPassword('');
      setConfirmPassword('');
      setShowRegisterPassword(false);
      setRegisterAs('player');
      setSpectatorPreset(pickRandomSpectatorAvatarPreset());
      setSpectatorBg(AVATAR_BG_PALETTE[0].hex);
      setError(null);
    } else {
      setIsKeyboardOpen(false);
    }
  }, [open, initialMode, defaultAccount]);

  usePageView('sheet_auth', { pageType: 'sheet', active: open, props: { mode } });

  if (!open) return null;

  const switchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    setError(null);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanAccount = loginAccount.trim();
    if (!cleanAccount || !loginPassword) {
      setError('请输入本人账号和密码');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.login(cleanAccount, loginPassword);
      setAuthToken(res.token);
      setLoginPassword('');
      onSuccess(res.user, `欢迎回来，${res.user.nickname}（${res.user.account}）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请检查账号或密码');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDevQuickLogin = async (role: 'super_admin' | 'player') => {
    if (!import.meta.env.DEV || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.devQuickLogin(role);
      setAuthToken(res.token);
      setLoginPassword('');
      onSuccess(
        res.user,
        `[本地测试] 已一键登录 ${res.user.nickname}（${res.user.account}）`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '本地快速登录失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致，请重新确认');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.register(
        nickname,
        account,
        password,
        registerAs,
        registerAs === 'spectator'
          ? { avatarBg: spectatorBg, avatarPreset: spectatorPreset }
          : undefined,
      );
      setAuthToken(res.token);
      onSuccess(
        res.user,
        registerAs === 'spectator'
          ? `注册成功，${res.user.nickname} 已作为游客加入`
          : `注册成功，${res.user.nickname} 已加入球员大名单`,
      );
      setNickname('');
      setAccount('');
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '注册失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheetModal
      ariaLabel={mode === 'login' ? '球手账号密码登录' : '注册并加入球员榜'}
      onClose={onClose}
      zIndexClass="z-[65]"
      showHandle={!isKeyboardOpen}
      onKeyboardChange={setIsKeyboardOpen}
      panelClassName={`w-full max-w-[460px] max-h-[86dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 ${
        isKeyboardOpen ? 'pt-3 pb-3' : 'pt-2 pb-6'
      } shadow-2xl flex flex-col`}
    >
        <div
          data-sheet-drag-zone="true"
          className={`flex items-center justify-between ${
            isKeyboardOpen ? 'mb-2' : 'mb-3'
          } shrink-0 cursor-grab active:cursor-grabbing touch-none select-none`}
        >
          <h2 className={`${isKeyboardOpen ? 'text-base' : 'text-lg'} font-bold text-[#141518]`}>
            {mode === 'login' ? '球手登录' : '新用户注册'}
          </h2>
        </div>

        <div
          className={`grid grid-cols-2 gap-1 p-1 bg-[#F2F4F7] rounded-xl ${
            isKeyboardOpen ? 'mb-2.5' : 'mb-4'
          } shrink-0`}
        >
          <button
            type="button"
            onClick={() => switchMode('login')}
            className={`${
              isKeyboardOpen ? 'min-h-[36px]' : 'min-h-[40px]'
            } text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
              mode === 'login'
                ? 'bg-white text-[#C60100] shadow-xs'
                : 'text-[#6B7280]'
            }`}
          >
            账号登录
          </button>
          <button
            type="button"
            onClick={() => switchMode('register')}
            className={`${
              isKeyboardOpen ? 'min-h-[36px]' : 'min-h-[40px]'
            } text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
              mode === 'register'
                ? 'bg-white text-[#C60100] shadow-xs'
                : 'text-[#6B7280]'
            }`}
          >
            注册账号
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className={`flex items-start gap-2 px-3 py-2 ${
              isKeyboardOpen ? 'mb-2' : 'mb-3'
            } rounded-xl bg-[#FEF2F2] text-[#B91C1C] text-xs shrink-0`}
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {mode === 'login' ? (
          <form
            onSubmit={handleLogin}
            className={`${
              isKeyboardOpen ? 'space-y-2.5 pb-3' : 'space-y-3.5'
            } overflow-y-auto app-scroll pr-0.5`}
          >
            <div>
              <label
                htmlFor="auth-login-account"
                className={`block text-xs font-medium text-[#4B5563] ${
                  isKeyboardOpen ? 'mb-1' : 'mb-1.5'
                }`}
              >
                球手账号
              </label>
              <input
                id="auth-login-account"
                type="text"
                value={loginAccount}
                onChange={(e) => setLoginAccount(e.target.value)}
                placeholder="输入本人账号，如 YY08"
                maxLength={20}
                required
                autoComplete="username"
                autoCapitalize="characters"
                className={`w-full ${
                  isKeyboardOpen ? 'h-10' : 'h-11'
                } px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white`}
              />
            </div>

            <div>
              <label
                htmlFor="auth-login-password"
                className={`block text-xs font-medium text-[#4B5563] ${
                  isKeyboardOpen ? 'mb-1' : 'mb-1.5'
                }`}
              >
                登录密码
              </label>
              <div className="relative">
                <input
                  id="auth-login-password"
                  type={showLoginPassword ? 'text' : 'password'}
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="请输入本人登录密码"
                  maxLength={32}
                  required
                  autoComplete="current-password"
                  className={`w-full ${
                    isKeyboardOpen ? 'h-10' : 'h-11'
                  } pl-3.5 pr-11 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white`}
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword((v) => !v)}
                  aria-label={showLoginPassword ? '隐藏密码' : '显示密码'}
                  className={`absolute right-0 top-0 ${
                    isKeyboardOpen ? 'h-10 w-10' : 'h-11 w-11'
                  } flex items-center justify-center text-[#6B7280] hover:text-[#141518]`}
                >
                  {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className={`w-full ${
                isKeyboardOpen ? 'h-11' : 'h-12'
              } rounded-xl bg-[#C60100] hover:bg-[#A00100] active:scale-[0.99] text-white font-semibold text-sm transition-all disabled:opacity-60 flex items-center justify-center gap-1.5`}
            >
              <Lock className="w-4 h-4" aria-hidden="true" />
              <span>{submitting ? '验证中...' : '登录'}</span>
            </button>

            {import.meta.env.DEV && (
              <div className="pt-2 border-t border-dashed border-[#E5E7EB] space-y-2">
                <p className="text-[11px] font-semibold text-[#6B7280] text-center">
                  本地开发环境 · 一键快速登录
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleDevQuickLogin('super_admin')}
                    className="min-h-[40px] px-2.5 rounded-xl border border-[#141518]/15 bg-[#141518] hover:bg-[#272930] active:scale-[0.98] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition-all"
                  >
                    <Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>管理员（超管）</span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleDevQuickLogin('player')}
                    className="min-h-[40px] px-2.5 rounded-xl border border-[#DCE0E6] bg-[#F8F9FB] hover:bg-[#EFF1F5] active:scale-[0.98] text-[#141518] text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition-all"
                  >
                    <User className="w-3.5 h-3.5 shrink-0 text-[#C60100]" aria-hidden="true" />
                    <span>普通测试球手</span>
                  </button>
                </div>
              </div>
            )}

            <p className="text-[11px] text-[#6B7280] pt-1 leading-relaxed text-center">
              请使用本人账号和密码登录；登录后可在「我的 → 编辑」修改个人密码
            </p>
          </form>
        ) : (
          <form
            onSubmit={handleRegister}
            className={`${
              isKeyboardOpen ? 'space-y-2.5 pb-3' : 'space-y-3.5'
            } overflow-y-auto app-scroll pr-0.5`}
          >
            <div>
              <span className="block text-xs font-medium text-[#4B5563] mb-1.5">
                注册身份
              </span>
              <div
                className="grid grid-cols-2 gap-2"
                role="radiogroup"
                aria-label="选择注册身份"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={registerAs === 'player'}
                  data-testid="register-role-player"
                  onClick={() => setRegisterAs('player')}
                  className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-left transition-colors ${
                    registerAs === 'player'
                      ? 'border-[#C60100] bg-[#FEF2F2] text-[#C60100]'
                      : 'border-[#DCE0E6] bg-[#FAFBFD] text-[#4B5563]'
                  }`}
                >
                  <p className="text-xs font-bold leading-tight">球员</p>
                  <p className="text-[10px] opacity-80 mt-0.5">上榜被打分 · 可约球</p>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={registerAs === 'spectator'}
                  data-testid="register-role-spectator"
                  onClick={() => setRegisterAs('spectator')}
                  className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-left transition-colors ${
                    registerAs === 'spectator'
                      ? 'border-[#C60100] bg-[#FEF2F2] text-[#C60100]'
                      : 'border-[#DCE0E6] bg-[#FAFBFD] text-[#4B5563]'
                  }`}
                >
                  <p className="text-xs font-bold leading-tight">游客</p>
                  <p className="text-[10px] opacity-80 mt-0.5">只打分吃瓜 · 可进饭局</p>
                </button>
              </div>
            </div>

            {registerAs === 'spectator' && (
              <div className="rounded-2xl bg-[#FAFBFD] border border-[#E6E8EC] p-3 space-y-2.5">
                <div className="flex items-center gap-3">
                  <PlayerAvatar
                    nickname={nickname.trim() || '游客'}
                    jerseyNumber="--"
                    avatarBg={spectatorBg}
                    avatarPreset={spectatorPreset}
                    role="spectator"
                    size="md"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#141518]">选择游客专属徽章</p>
                    <p className="text-[11px] text-[#6B7280] mt-0.5">
                      游客无球衣号，可自由搭配观赛主题徽章与背景色
                    </p>
                  </div>
                </div>

                <div
                  className="grid grid-cols-3 gap-2"
                  role="radiogroup"
                  aria-label="选择游客头像样式"
                >
                  {SPECTATOR_AVATAR_PRESETS.map((opt) => {
                    const selected = spectatorPreset === opt.id;
                    const bgClass = AVATAR_BG_CLASS_MAP[spectatorBg] ?? 'bg-[#1D2432] text-white';
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={opt.label}
                        title={opt.label}
                        onClick={() => setSpectatorPreset(opt.id)}
                        className={`min-h-[44px] px-2 py-1.5 rounded-xl border flex items-center gap-2 transition-all active:scale-95 ${
                          selected
                            ? 'border-[#C60100] bg-[#FEF2F2]/70 ring-1 ring-[#C60100]/40'
                            : 'border-[#E6E8EC] bg-white hover:border-[#D1D5DB]'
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

                <div className="grid grid-cols-6 gap-1.5" role="radiogroup" aria-label="选择游客头像背景色">
                  {AVATAR_BG_PALETTE.map((option) => {
                    const selected = spectatorBg.toUpperCase() === option.hex.toUpperCase();
                    const bgClass = AVATAR_BG_CLASS_MAP[option.hex] ?? 'bg-[#1D2432] text-white';
                    return (
                      <button
                        key={option.hex}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={option.label}
                        title={option.label}
                        onClick={() => setSpectatorBg(option.hex)}
                        className={`h-7 rounded-lg ${bgClass} flex items-center justify-center transition-transform active:scale-95 ${
                          selected
                            ? 'ring-2 ring-offset-1 ring-[#C60100]'
                            : 'opacity-85 hover:opacity-100'
                        }`}
                      >
                        {selected && <Check className="w-3.5 h-3.5 text-white stroke-[2.5]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-nickname" className="block text-xs font-medium text-[#4B5563] mb-1.5">
                {registerAs === 'spectator' ? '昵称（不可重复）' : '球场昵称（不可重复）'}
              </label>
              <input
                id="auth-nickname"
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder={registerAs === 'spectator' ? '例如：场边吃瓜群众' : '例如：园区库里'}
                maxLength={16}
                required
                className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
              />
            </div>

            <div>
              <label htmlFor="auth-account" className="block text-xs font-medium text-[#4B5563] mb-1.5">
                {registerAs === 'spectator' ? '登录账号（不可重复）' : '球手账号（不可重复）'}
              </label>
              <input
                id="auth-account"
                type="text"
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                placeholder="字母、数字或下划线，如 YY19"
                maxLength={20}
                required
                autoComplete="username"
                autoCapitalize="characters"
                className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-[#4B5563] mb-1.5">
                登录密码
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showRegisterPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="设置 4-32 位个人专属密码"
                  maxLength={32}
                  required
                  autoComplete="new-password"
                  className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() => setShowRegisterPassword((v) => !v)}
                  aria-label={showRegisterPassword ? '隐藏密码' : '显示密码'}
                  className="absolute right-0 top-0 h-11 w-11 flex items-center justify-center text-[#6B7280] hover:text-[#141518]"
                >
                  {showRegisterPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="auth-confirm-password"
                className="block text-xs font-medium text-[#4B5563] mb-1.5"
              >
                确认密码
              </label>
              <input
                id="auth-confirm-password"
                type={showRegisterPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="再次输入登录密码"
                maxLength={32}
                required
                autoComplete="new-password"
                className="w-full h-11 px-3.5 rounded-xl border border-[#DCE0E6] bg-[#FAFBFD] text-sm text-[#141518] focus:outline-none focus:border-[#C60100] focus:bg-white"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-12 rounded-xl bg-[#C60100] hover:bg-[#A00100] active:scale-[0.99] text-white font-semibold text-sm transition-all disabled:opacity-60"
            >
              {submitting
                ? '提交中...'
                : registerAs === 'spectator'
                  ? '注册游客账号'
                  : '注册并加入园区球员'}
            </button>

            <p className="text-[11px] text-[#6B7280] pt-1 leading-relaxed text-center">
              {registerAs === 'spectator'
                ? '游客不上球员榜、不参与约球占位，后续可随时在「我的」一键加入球员榜'
                : '注册成功后将自动录入球员评分名单，以后请使用本人账号密码登录'}
            </p>
          </form>
        )}
    </BottomSheetModal>
  );
};
