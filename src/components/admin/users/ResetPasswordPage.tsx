import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { DEFAULT_INITIAL_PASSWORD } from '../../../shared/scoring';
import { PlayerAvatar, SuperAdminAvatar } from '../../PlayerAvatar';
import { ListRow, ListSection, useNavigation } from '../../ios';
import { getRoleLabel, useAdminUsersContext } from './useAdminUsers';

export interface ResetPasswordPageProps {
  userId: string;
  routeKey: string;
}

export const ResetPasswordPage: React.FC<ResetPasswordPageProps> = ({
  userId,
  routeKey,
}) => {
  const { users, loading, resetPassword } = useAdminUsersContext();
  const { updateRoute, pop } = useNavigation();

  const user = useMemo(() => users.find((u) => u.id === userId), [users, userId]);

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const passwordRef = useRef(password);
  passwordRef.current = password;
  const submittingRef = useRef(submitting);
  submittingRef.current = submitting;
  const poppedRef = useRef(false);

  useEffect(() => {
    if (!loading && !user && !poppedRef.current) {
      poppedRef.current = true;
      pop();
    }
  }, [loading, user, pop]);

  const isDisabled = password.length < 4 || password.length > 32 || submitting;

  const handleSubmit = useCallback(async () => {
    const currentPassword = passwordRef.current;
    if (
      submittingRef.current ||
      currentPassword.length < 4 ||
      currentPassword.length > 32
    ) {
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const res = await resetPassword(userId, currentPassword);
      if (res.ok) {
        if (!poppedRef.current) {
          poppedRef.current = true;
          pop();
        }
      } else {
        setError(res.error);
      }
    } finally {
      setSubmitting(false);
    }
  }, [userId, resetPassword, pop]);

  useEffect(() => {
    updateRoute(routeKey, {
      trailing: (
        <button
          type="button"
          disabled={isDisabled}
          onClick={() => void handleSubmit()}
          className="min-h-[44px] px-1 text-[17px] font-semibold text-[var(--ios-blue)] active:opacity-50 disabled:text-[var(--ios-label3)] disabled:cursor-not-allowed transition-opacity cursor-pointer"
        >
          {submitting ? '提交中' : '完成'}
        </button>
      ),
    });
  }, [routeKey, updateRoute, isDisabled, submitting, handleSubmit]);

  if (!user) return null;

  return (
    <div className="pt-4 pb-10">
      {/* Target User Summary Header */}
      <div className="mx-4 mb-5 rounded-[12px] bg-[var(--ios-card)] p-3.5 flex items-center gap-3">
        {user.hiddenFromRoster ? (
          <SuperAdminAvatar size="md" />
        ) : (
          <PlayerAvatar
            nickname={user.nickname}
            jerseyNumber={user.jerseyNumber}
            avatarBg={user.avatarBg}
            avatarPreset={user.avatarPreset}
            role={user.role}
            size="md"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold text-[var(--ios-label)] truncate">
            {user.nickname}
          </p>
          <p className="text-[13px] text-[var(--ios-label2)] mt-0.5 tabular-nums truncate">
            {getRoleLabel(user.role)} · 账号 {user.account}
            {!user.hiddenFromRoster && user.role !== 'spectator'
              ? ` · #${user.jerseyNumber}`
              : ''}
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mx-4 mb-5 flex items-start gap-2 px-3.5 py-2.5 rounded-[12px] bg-[#FF3B30]/10 border border-[#FF3B30]/20 text-[var(--ios-red)] text-[13px] leading-snug"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <ListSection
        header="免原密码重置"
        footer="重置后对方所有旧设备的登录凭证会立刻失效并强制下线"
      >
        <div className="w-full min-h-[44px] px-4 py-2 flex items-center gap-3">
          <label
            htmlFor="reset-password-input"
            className="shrink-0 min-w-[72px] text-[15px] text-[var(--ios-label)]"
          >
            新密码
          </label>
          <input
            id="reset-password-input"
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.nativeEvent.isComposing &&
                password.length >= 4 &&
                password.length <= 32 &&
                !submitting
              ) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            maxLength={32}
            autoComplete="new-password"
            placeholder="输入 4-32 位新密码"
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
            setError(null);
          }}
        />
      </ListSection>
    </div>
  );
};
