import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { motion } from 'motion/react';
import { api } from '../../../lib/api';
import type {
  AiCallStatus,
  AiUsageLogRecord,
  AiUsagePeriod,
  AiUserDetailResponse,
} from '../../../shared/types';
import { BottomSheetModal } from '../../BottomSheetModal';
import { PlayerAvatar } from '../../PlayerAvatar';
import { Toggle } from '../ui';
import { formatTimeShort, formatTokens, useAiAdminContext } from './useAiAdmin';

export interface AiLogDetailSheetProps {
  log: AiUsageLogRecord | null;
  onClose: () => void;
  onInspectUser?: (userId: string) => void;
  zIndexClass?: string;
}

function getStatusMeta(status: AiCallStatus): {
  label: string;
  dotClass: string;
  textClass: string;
  badgeClass: string;
} {
  switch (status) {
    case 'completed':
      return {
        label: '成功',
        dotClass: 'bg-[#10B981]',
        textClass: 'text-emerald-700',
        badgeClass: 'bg-emerald-50 text-emerald-700',
      };
    case 'aborted':
      return {
        label: '已中断',
        dotClass: 'bg-[#F59E0B]',
        textClass: 'text-amber-700',
        badgeClass: 'bg-amber-50 text-amber-700',
      };
    default:
      return {
        label: '失败',
        dotClass: 'bg-[#C60100]',
        textClass: 'text-[#C60100]',
        badgeClass: 'bg-[#FEF2F2] text-[#C60100]',
      };
  }
}

export const AiLogDetailSheet: React.FC<AiLogDetailSheetProps> = ({
  log,
  onClose,
  onInspectUser,
  zIndexClass = 'z-[60]',
}) => {
  if (!log) return null;

  const statusMeta = getStatusMeta(log.status);

  return (
    <BottomSheetModal
      ariaLabel="AI 调用详情"
      onClose={onClose}
      zIndexClass={zIndexClass}
      panelClassName="w-full max-w-[480px] max-h-[88dvh] bg-[#FAFBFD] rounded-t-[24px] sm:rounded-[24px] px-4 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div
        data-sheet-drag-zone="true"
        className="flex items-center justify-between gap-3 px-1 pb-3 shrink-0"
      >
        <div className="min-w-0">
          <h2 className="text-[17px] font-bold text-[#141518] tracking-tight">调用详情</h2>
          <p className="text-[12px] text-[#6B7280] mt-0.5 truncate tabular-nums">
            {formatTimeShort(log.createdAt)} · {log.presetTag || '自由提问'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 px-3 py-1.5 rounded-full bg-[#FEF2F2] text-[13px] font-semibold text-[#C60100] active:opacity-60 transition-opacity"
        >
          完成
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-y-auto app-scroll sheet-scroll-layer overscroll-y-contain space-y-3.5 -mx-1 px-1 pb-2 tabular-nums">
        {/* Basic Info Card */}
        <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 px-4 divide-y divide-[#E6E8EC]/70">
          {onInspectUser ? (
            <button
              type="button"
              onClick={() => {
                const targetUserId = log.userId;
                onClose();
                onInspectUser(targetUserId);
              }}
              className="w-full py-3 flex items-center justify-between gap-3 text-left hover:opacity-80 active:opacity-60 transition-opacity"
            >
              <span className="text-[13px] font-medium text-[#6B7280] shrink-0">成员</span>
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <span className="text-[13.5px] font-semibold text-[#141518] truncate">
                  {log.nickname} · {log.account}
                </span>
                <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0" aria-hidden="true" />
              </span>
            </button>
          ) : (
            <div className="py-3 flex items-center justify-between gap-3">
              <span className="text-[13px] font-medium text-[#6B7280] shrink-0">成员</span>
              <span className="text-[13.5px] font-semibold text-[#141518] truncate text-right">
                {log.nickname} · {log.account}
              </span>
            </div>
          )}

          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#6B7280] shrink-0">时间</span>
            <span className="text-[13.5px] font-medium text-[#141518]">
              {formatTimeShort(log.createdAt)}
            </span>
          </div>

          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#6B7280] shrink-0">提问分类</span>
            <span className="text-[13.5px] font-medium text-[#141518]">
              {log.presetTag || '自由提问'}
            </span>
          </div>

          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#6B7280] shrink-0">模型</span>
            <span className="text-[13px] font-mono font-medium text-[#141518] truncate max-w-[230px]">
              {log.model}
            </span>
          </div>

          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#6B7280] shrink-0">思考模式</span>
            <span className="text-[13.5px] font-medium text-[#141518]">
              {log.enableThinking ? '深度思考' : '极速直答'}
            </span>
          </div>

          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#6B7280] shrink-0">状态</span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[12px] font-semibold ${statusMeta.badgeClass}`}
            >
              <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
              <span>{statusMeta.label}</span>
            </span>
          </div>

          {log.errorMessage ? (
            <div className="py-3 space-y-1">
              <span className="block text-[12.5px] font-semibold text-[#C60100]">异常详情</span>
              <p className="text-[12.5px] text-[#C60100] break-all leading-relaxed">
                {log.errorMessage}
              </p>
            </div>
          ) : null}
        </div>

        {/* Token Usage Card */}
        <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 px-4 divide-y divide-[#E6E8EC]/70">
          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-bold text-[#141518]">总 Token</span>
            <span className="text-[18px] font-black italic text-[#C60100] tabular-nums">
              {log.totalTokens.toLocaleString()}
            </span>
          </div>
          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#6B7280]">输入 Token</span>
            <span className="text-[13.5px] font-semibold text-[#141518]">
              {log.promptTokens.toLocaleString()}
            </span>
          </div>
          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#6B7280]">输出 Token</span>
            <span className="text-[13.5px] font-semibold text-[#141518]">
              {log.completionTokens.toLocaleString()}
            </span>
          </div>
          {log.reasoningTokens > 0 && (
            <div className="py-3 flex items-center justify-between gap-3">
              <span className="text-[13px] font-medium text-[#6B7280]">思考 Token</span>
              <span className="text-[13.5px] font-semibold text-[#141518]">
                {log.reasoningTokens.toLocaleString()}
              </span>
            </div>
          )}
          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#6B7280]">计量方式</span>
            <span className="text-[13.5px] font-medium text-[#141518]">
              {log.usageSource === 'exact' ? '精准' : '估算'}
            </span>
          </div>
        </div>

        {/* Latency & Cost Card */}
        <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 px-4 divide-y divide-[#E6E8EC]/70">
          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#6B7280]">总耗时</span>
            <span className="text-[13.5px] font-semibold text-[#141518]">
              {(log.durationMs / 1000).toFixed(1)}s
            </span>
          </div>
          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#6B7280]">首字延迟</span>
            <span className="text-[13.5px] font-semibold text-[#141518]">{log.ttftMs}ms</span>
          </div>
          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#6B7280]">预估费用</span>
            <span className="text-[13.5px] font-semibold text-[#141518]">
              ¥{log.estimatedCostCny.toFixed(4)}
            </span>
          </div>
          <div className="py-3 flex items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-[#6B7280]">数据源</span>
            <span className="text-[13.5px] font-medium text-[#141518]">
              {log.isMock ? '演示流水' : '真实调用'}
            </span>
          </div>
        </div>
      </div>
    </BottomSheetModal>
  );
};

export interface AiUserSheetProps {
  open: boolean;
  userId: string | null;
  onClose: () => void;
  zIndexClass?: string;
}

const PERIOD_ROWS: Array<{ key: AiUsagePeriod; label: string }> = [
  { key: 'daily', label: '今日' },
  { key: 'weekly', label: '本周' },
  { key: 'monthly', label: '本月' },
  { key: 'yearly', label: '本年' },
];

function formatUserIdentitySubtitle(user: AiUserDetailResponse['user']): string {
  const parts = [`账号 ${user.account}`];
  if (user.role === 'super_admin') {
    parts.push('系统超管');
  } else if (user.role === 'spectator') {
    parts.push('游客');
  } else if (user.role === 'admin') {
    parts.push('管理员');
    if (user.jerseyNumber && user.jerseyNumber !== '--') {
      parts.push(`#${user.jerseyNumber}`);
    }
  } else if (user.jerseyNumber && user.jerseyNumber !== '--') {
    parts.push(`#${user.jerseyNumber}`);
  }
  return parts.join(' · ');
}

export const AiUserSheet: React.FC<AiUserSheetProps> = ({
  open,
  userId,
  onClose,
  zIndexClass = 'z-50',
}) => {
  const { includeMock, togglingUserId, toggleUserAiAccess, disabledUserIds } = useAiAdminContext();

  const [userDetail, setUserDetail] = useState<AiUserDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedLog, setSelectedLog] = useState<AiUsageLogRecord | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!open || !userId) {
      setSelectedLog(null);
      setUserDetail(null);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setUserDetail((prev) => (prev?.user.userId === userId ? prev : null));

    api
      .adminGetAiUserDetail(userId, includeMock)
      .then((res) => {
        if (cancelled || !mountedRef.current) return;
        setUserDetail(res);
      })
      .catch((err) => {
        if (cancelled || !mountedRef.current) return;
        setError(err instanceof Error ? err.message : '加载成员用量明细失败');
      })
      .finally(() => {
        if (cancelled || !mountedRef.current) return;
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, userId, includeMock, reloadNonce]);

  const handleToggleAccess = useCallback(
    async (nextEnabled: boolean) => {
      if (!userId) return;
      const nextDisabled = !nextEnabled;
      setUserDetail((prev) =>
        prev ? { ...prev, user: { ...prev.user, disabled: nextDisabled } } : prev,
      );
      const ok = await toggleUserAiAccess(userId, nextDisabled);
      if (!ok && mountedRef.current) {
        setUserDetail((prev) =>
          prev ? { ...prev, user: { ...prev.user, disabled: !nextDisabled } } : prev,
        );
      }
    },
    [toggleUserAiAccess, userId],
  );

  if (!open || !userId) return null;

  const isDisabledFromContext = disabledUserIds.includes(userId);
  const resolvedDisabled = userDetail ? userDetail.user.disabled : isDisabledFromContext;
  const detailZIndex = zIndexClass === 'z-[60]' ? 'z-[70]' : 'z-[60]';

  return (
    <>
      <BottomSheetModal
        ariaLabel={userDetail ? `${userDetail.user.nickname} 的 AI 用量` : '成员 AI 用量'}
        onClose={onClose}
        zIndexClass={zIndexClass}
        panelClassName="w-full max-w-[480px] max-h-[90dvh] bg-[#FAFBFD] rounded-t-[24px] sm:rounded-[24px] px-4 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div
          data-sheet-drag-zone="true"
          className="flex items-center justify-between gap-3 px-1 pb-3 shrink-0"
        >
          <div className="min-w-0">
            <h2 className="text-[17px] font-bold text-[#141518] tracking-tight truncate">
              {userDetail?.user.nickname ?? '成员 AI 用量'}
            </h2>
            <p className="text-[12px] text-[#6B7280] mt-0.5 truncate tabular-nums">
              {userDetail ? formatUserIdentitySubtitle(userDetail.user) : '正在读取个人调用明细…'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 px-3 py-1.5 rounded-full bg-[#F1F3F6] text-[13px] font-semibold text-[#141518] active:opacity-60 transition-opacity"
          >
            关闭
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto app-scroll sheet-scroll-layer overscroll-y-contain space-y-3.5 -mx-1 px-1 pb-2 tabular-nums">
          {loading && !userDetail ? (
            <div className="space-y-3.5">
              <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 flex items-center gap-3.5">
                <div className="w-14 h-14 rounded-2xl bg-[#F1F3F6] animate-pulse shrink-0" />
                <div className="space-y-2 flex-1 min-w-0">
                  <div className="h-4 w-28 rounded bg-[#F1F3F6] animate-pulse" />
                  <div className="h-3 w-40 rounded bg-[#F1F3F6] animate-pulse" />
                  <div className="h-3 w-48 rounded bg-[#F1F3F6] animate-pulse" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="bg-white rounded-[20px] border border-[#E6E8EC]/60 p-3.5 space-y-2"
                  >
                    <div className="h-3 w-10 rounded bg-[#F1F3F6] animate-pulse" />
                    <div className="h-6 w-20 rounded bg-[#F1F3F6] animate-pulse" />
                    <div className="h-3 w-24 rounded bg-[#F1F3F6] animate-pulse" />
                  </div>
                ))}
              </div>
            </div>
          ) : error && !userDetail ? (
            <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-6 text-center space-y-3">
              <p className="text-[13.5px] font-medium text-[#C60100]">{error}</p>
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="px-4 py-2 rounded-full bg-[#FEF2F2] text-[13px] font-semibold text-[#C60100] active:opacity-60 transition-opacity"
              >
                重新加载
              </button>
            </div>
          ) : userDetail ? (
            <>
              {/* Summary Hero Card */}
              <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
                <div className="flex items-center gap-3.5">
                  <PlayerAvatar
                    nickname={userDetail.user.nickname}
                    jerseyNumber={userDetail.user.jerseyNumber}
                    avatarBg={userDetail.user.avatarBg}
                    avatarPreset={userDetail.user.avatarPreset}
                    role={userDetail.user.role}
                    isSystemAdmin={
                      userDetail.user.role === 'super_admin' &&
                      userDetail.user.jerseyNumber === '--'
                    }
                    size="lg"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <h3 className="text-[17px] font-bold text-[#141518] truncate">
                        {userDetail.user.nickname}
                      </h3>
                      {resolvedDisabled && (
                        <span className="px-2 py-0.5 rounded-full bg-[#FEF2F2] text-[#C60100] text-[11px] font-semibold leading-none shrink-0">
                          已停用
                        </span>
                      )}
                    </div>
                    <p className="text-[12px] text-[#6B7280] mt-0.5 truncate">
                      {formatUserIdentitySubtitle(userDetail.user)}
                    </p>
                  </div>
                </div>

                {/* All-Time Stats Strip */}
                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-[#E6E8EC]/70">
                  <div>
                    <p className="text-[11px] text-[#6B7280]">累计调用</p>
                    <p className="mt-0.5 text-[18px] font-black italic text-[#141518] leading-tight">
                      {userDetail.allTime.totalCalls}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#6B7280]">累计 Token</p>
                    <p className="mt-0.5 text-[18px] font-black italic text-[#C60100] leading-tight">
                      {formatTokens(userDetail.allTime.totalTokens)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#6B7280]">预估费用</p>
                    <p className="mt-0.5 text-[18px] font-black italic text-[#141518] leading-tight">
                      ¥{userDetail.allTime.estimatedCostCny.toFixed(4)}
                    </p>
                  </div>
                </div>
              </div>

              {/* 4 Period Tiles */}
              <div className="grid grid-cols-2 gap-2.5">
                {PERIOD_ROWS.map(({ key, label }) => {
                  const stat = userDetail.periods[key];
                  return (
                    <div
                      key={key}
                      className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-3.5"
                    >
                      <p className="text-[12px] font-semibold text-[#6B7280]">{label}</p>
                      <p className="mt-1.5 text-[22px] leading-none font-black tabular-nums italic text-[#141518]">
                        {formatTokens(stat.totalTokens)}
                      </p>
                      <p className="mt-1.5 text-[11.5px] text-[#6B7280] truncate">
                        {stat.calls} 次 · ¥{stat.estimatedCostCny.toFixed(4)}
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* Access Toggle (Non-Super-Admin Only) */}
              {userDetail.user.role !== 'super_admin' && (
                <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[14px] font-bold text-[#141518]">AI 助手权限</p>
                    <p className="text-[12px] text-[#6B7280] mt-0.5">
                      控制顶部栏是否展示 AI 球探入口并允许对话
                    </p>
                  </div>
                  <Toggle
                    checked={!resolvedDisabled}
                    disabled={togglingUserId === userId}
                    loading={togglingUserId === userId}
                    ariaLabel="AI 助手权限"
                    onChange={(next) => {
                      void handleToggleAccess(next);
                    }}
                  />
                </div>
              )}

              {/* Recent Call Logs */}
              <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 overflow-hidden">
                <div className="px-4 pt-3.5 pb-2 flex items-center justify-between gap-2 border-b border-[#E6E8EC]/60">
                  <span className="text-[13px] font-bold text-[#141518]">
                    {userDetail.recentLogs.length > 0
                      ? `最近调用记录（${userDetail.recentLogs.length}）`
                      : '最近调用记录'}
                  </span>
                </div>

                {userDetail.recentLogs.length === 0 ? (
                  <p className="py-6 text-center text-[13px] text-[#6B7280]">暂无调用记录</p>
                ) : (
                  <div className="divide-y divide-[#E6E8EC]/60">
                    {userDetail.recentLogs.map((log) => {
                      const statusMeta = getStatusMeta(log.status);
                      return (
                        <motion.button
                          key={log.id}
                          type="button"
                          whileTap={{ scale: 0.985 }}
                          onClick={() => setSelectedLog(log)}
                          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#FAFBFD] transition-colors"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-[13.5px] font-semibold text-[#141518] truncate">
                              {log.presetTag || '自由提问'}
                            </p>
                            <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">
                              {formatTimeShort(log.createdAt)} ·{' '}
                              {log.enableThinking ? '思考' : '极速'} ·{' '}
                              {(log.durationMs / 1000).toFixed(1)}s
                              {log.isMock ? ' · 演示' : ''}
                            </p>
                          </div>
                          <div className="inline-flex items-center gap-1.5 shrink-0">
                            <span
                              aria-label={statusMeta.label}
                              className={`w-2 h-2 rounded-full ${statusMeta.dotClass}`}
                            />
                            <span className="text-[13.5px] font-bold text-[#141518]">
                              {formatTokens(log.totalTokens)}
                            </span>
                            <ChevronRight
                              className="w-4 h-4 text-[#9CA3AF]"
                              aria-hidden="true"
                            />
                          </div>
                        </motion.button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </BottomSheetModal>

      <AiLogDetailSheet
        log={selectedLog}
        onClose={() => setSelectedLog(null)}
        zIndexClass={detailZIndex}
      />
    </>
  );
};
