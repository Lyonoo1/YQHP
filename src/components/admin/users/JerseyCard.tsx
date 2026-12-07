import React from 'react';
import { Check, Loader2, Lock, Sparkles } from 'lucide-react';
import { motion } from 'motion/react';
import { formatJerseyNumber } from '../../../shared/scoring';
import type { AdminUserAccount, UserRole } from '../../../shared/types';
import { PlayerAvatar, SuperAdminAvatar } from '../../PlayerAvatar';
import type { UseLongPressSelectResult } from '../ui';
import { getRoleLabel } from './useAdminUsers';

export interface JerseyCardProps {
  user: AdminUserAccount;
  isSuperAdmin: boolean;
  isSelf?: boolean;
  aiEnabled: boolean;
  aiLoading?: boolean;
  selecting: boolean;
  selected: boolean;
  canSelect: boolean;
  pressHandlers?: ReturnType<UseLongPressSelectResult['getPressHandlers']>;
  onCardClick: () => void;
  onToggleAi?: () => void;
}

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

function resolveDisplayNumber(user: AdminUserAccount): string {
  if (user.hiddenFromRoster || user.role === 'super_admin') {
    return 'ADM';
  }
  if (user.role === 'spectator') {
    return '--';
  }
  return formatJerseyNumber(user.jerseyNumber);
}

export const JerseyCard: React.FC<JerseyCardProps> = ({
  user,
  isSuperAdmin,
  isSelf = false,
  aiEnabled,
  aiLoading = false,
  selecting,
  selected,
  canSelect,
  pressHandlers,
  onCardClick,
  onToggleAi,
}) => {
  const displayNumber = resolveDisplayNumber(user);
  const showAiControl = !selecting && isSuperAdmin && !user.hiddenFromRoster;
  const isDisabledInSelectMode = selecting && !canSelect;

  const cardStateClass =
    selecting && selected
      ? 'border-[#C60100] ring-2 ring-[#C60100]/20 bg-[#FEF2F2]/25'
      : isDisabledInSelectMode
        ? 'border-[#E6E8EC]/60 opacity-55 cursor-not-allowed'
        : 'border-[#E6E8EC]/60 hover:border-[#D1D5DB] cursor-pointer';

  return (
    <motion.div
      role="button"
      tabIndex={0}
      aria-pressed={selecting ? selected : undefined}
      aria-label={`${user.nickname}，${getRoleLabel(user.role)}，账号 ${user.account}${
        user.isOnline ? '，当前在线' : ''
      }`}
      whileTap={isDisabledInSelectMode ? undefined : { scale: 0.97 }}
      transition={SPRING_TRANSITION}
      style={{ WebkitTouchCallout: 'none' }}
      {...(pressHandlers ?? {})}
      onClick={onCardClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onCardClick();
        }
      }}
      className={`bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border p-3.5 flex flex-col justify-between relative select-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C60100] ${cardStateClass}`}
    >
      {/* Top Bar: Jersey Number (top-left) + AI Button or Selection Indicator (top-right) */}
      <div className="flex items-start justify-between gap-2 min-h-[28px]">
        <span className="inline-flex items-center justify-center px-2 py-1 rounded-xl bg-[#FEF2F2] text-[#C60100] text-[15px] leading-none font-black tabular-nums italic tracking-tight">
          {displayNumber}
        </span>

        {selecting ? (
          !canSelect ? (
            <span
              title="受保护账号不可批量操作"
              aria-label="受保护账号不可选"
              className="w-6 h-6 rounded-full bg-[#F3F4F6] text-[#9CA3AF] inline-flex items-center justify-center shrink-0"
            >
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          ) : selected ? (
            <span
              aria-hidden="true"
              className="w-6 h-6 rounded-full bg-[#C60100] text-white inline-flex items-center justify-center shadow-[0_2px_6px_rgba(198,1,0,0.28)] shrink-0"
            >
              <Check className="w-3.5 h-3.5 stroke-[2.8]" />
            </span>
          ) : (
            <span
              aria-hidden="true"
              className="w-6 h-6 rounded-full border-2 border-[#D1D5DB] bg-white inline-flex items-center justify-center shrink-0"
            />
          )
        ) : showAiControl ? (
          <button
            type="button"
            data-testid={`ai-toggle-${user.account}`}
            disabled={aiLoading}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onToggleAi?.();
            }}
            aria-label={
              aiEnabled
                ? `关闭 ${user.nickname} 的 AI 助手入口`
                : `开启 ${user.nickname} 的 AI 助手入口`
            }
            aria-pressed={aiEnabled}
            title={aiEnabled ? 'AI 入口已开启，点击关闭' : 'AI 入口已关闭，点击开启'}
            className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-all active:scale-90 shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
              aiEnabled
                ? 'bg-[#FEF2F2] text-[#C60100] border border-[#FECACA] hover:bg-[#FEE2E2]'
                : 'bg-[#F3F4F6] text-[#9CA3AF] border border-[#E6E8EC] hover:text-[#6B7280]'
            }`}
          >
            {aiLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        ) : null}
      </div>

      {/* Center: Avatar + Online Green Dot */}
      <div className="my-3 flex items-center justify-center">
        <div className="relative inline-flex items-center justify-center">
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
          {user.isOnline && (
            <span
              title="当前在线"
              aria-label="当前在线"
              className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[#22C55E] ring-2 ring-white shadow-xs"
            />
          )}
        </div>
      </div>

      {/* Bottom: Nickname, Account Code, Role Badge & Dining Tag */}
      <div className="text-center space-y-1 min-w-0">
        <div className="flex items-center justify-center gap-1 min-w-0">
          <p className="text-[14px] font-bold text-[#141518] truncate leading-tight">
            {user.nickname}
          </p>
          {isSelf && (
            <span className="px-1 py-0.5 rounded bg-[#F3F4F6] text-[#4B5563] text-[9px] font-bold leading-none shrink-0">
              我
            </span>
          )}
        </div>

        <p className="text-[11px] font-medium text-[#6B7280] tabular-nums truncate">
          {user.account}
        </p>

        <div className="flex items-center justify-center gap-1 flex-wrap pt-1">
          <span
            className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold leading-none ${getRoleBadgeStyle(
              user.role,
            )}`}
          >
            {getRoleLabel(user.role)}
          </span>

          {!user.hiddenFromRoster &&
            user.role !== 'spectator' &&
            user.canCreateDining && (
              <span className="px-1.5 py-0.5 rounded-md bg-[#FFF7ED] border border-[#FED7AA] text-[#C2410C] text-[10px] font-semibold leading-none">
                可建饭局
              </span>
            )}
        </div>
      </div>
    </motion.div>
  );
};
