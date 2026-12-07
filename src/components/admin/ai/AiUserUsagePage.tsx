import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import type {
  AiUsageLogRecord,
  AiUsagePeriod,
  AiUserDetailResponse,
} from '../../../shared/types';
import { PlayerAvatar } from '../../PlayerAvatar';
import {
  ListRow,
  ListSection,
  ToggleRow,
  useNavigation,
} from '../../ios';
import { AiLogDetailSheet } from './AiLogsPage';
import { formatTimeShort, formatTokens, useAiAdminContext } from './useAiAdmin';

export interface AiUserUsagePageProps {
  userId: string;
  routeKey?: string;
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

function getLogDotClass(status: AiUsageLogRecord['status']): string {
  switch (status) {
    case 'completed':
      return 'bg-[var(--ios-green)]';
    case 'aborted':
      return 'bg-[var(--ios-orange)]';
    default:
      return 'bg-[var(--ios-red)]';
  }
}

export const AiUserUsagePage: React.FC<AiUserUsagePageProps> = ({
  userId,
  routeKey,
}) => {
  const resolvedRouteKey = routeKey ?? `ai-user-${userId}`;
  const { includeMock, togglingUserId, toggleUserAiAccess } = useAiAdminContext();
  const { updateRoute } = useNavigation();

  const [userDetail, setUserDetail] = useState<AiUserDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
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
    let cancelled = false;
    setLoading(true);
    setError(null);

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
  }, [includeMock, reloadNonce, userId]);

  useEffect(() => {
    if (userDetail?.user.nickname) {
      updateRoute(resolvedRouteKey, { title: userDetail.user.nickname });
    }
  }, [resolvedRouteKey, updateRoute, userDetail?.user.nickname]);

  const handleToggleAccess = useCallback(
    async (nextEnabled: boolean) => {
      const nextDisabled = !nextEnabled;
      setUserDetail((prev) =>
        prev ? { ...prev, user: { ...prev.user, disabled: nextDisabled } } : prev,
      );
      const ok = await toggleUserAiAccess(userId, nextDisabled);
      if (!ok && mountedRef.current) {
        setUserDetail((prev) =>
          prev
            ? { ...prev, user: { ...prev.user, disabled: !nextDisabled } }
            : prev,
        );
      }
    },
    [toggleUserAiAccess, userId],
  );

  if (loading && !userDetail) {
    return (
      <div className="py-4 pb-8 space-y-5">
        <div className="mx-4 rounded-[12px] bg-[var(--ios-card)] p-4 flex items-center gap-3.5">
          <div className="w-14 h-14 rounded-xl bg-[var(--ios-fill)] animate-pulse shrink-0" />
          <div className="space-y-2 flex-1 min-w-0">
            <div className="h-4 w-28 rounded bg-[var(--ios-fill)] animate-pulse" />
            <div className="h-3 w-40 rounded bg-[var(--ios-fill)] animate-pulse" />
            <div className="h-3 w-48 rounded bg-[var(--ios-fill)] animate-pulse" />
          </div>
        </div>
        <ListSection header="分周期用量">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="px-4 py-3 flex items-center justify-between">
              <div className="h-4 w-16 rounded bg-[var(--ios-fill)] animate-pulse" />
              <div className="h-4 w-24 rounded bg-[var(--ios-fill)] animate-pulse" />
            </div>
          ))}
        </ListSection>
      </div>
    );
  }

  if (error && !userDetail) {
    return (
      <div className="py-4 pb-8">
        <ListSection>
          <ListRow
            center
            title={
              <span className="text-[14px] text-[var(--ios-red)]">{error}</span>
            }
          />
          <ListRow
            center
            accent
            title="重新加载"
            onClick={() => setReloadNonce((n) => n + 1)}
          />
        </ListSection>
      </div>
    );
  }

  if (!userDetail) return null;

  const { user, allTime, periods, recentLogs } = userDetail;

  return (
    <div className="py-4 pb-8">
      {/* Top User Summary Card */}
      <div className="mx-4 mb-5 rounded-[12px] bg-[var(--ios-card)] p-4 flex items-center gap-3.5">
        <PlayerAvatar
          nickname={user.nickname}
          jerseyNumber={user.jerseyNumber}
          avatarBg={user.avatarBg}
          avatarPreset={user.avatarPreset}
          role={user.role}
          isSystemAdmin={user.role === 'super_admin' && user.jerseyNumber === '--'}
          size="lg"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-[18px] font-semibold text-[var(--ios-label)] truncate">
              {user.nickname}
            </h2>
            {user.disabled && (
              <span className="px-1.5 py-0.5 rounded bg-[var(--ios-red)]/10 text-[var(--ios-red)] text-[11px] font-semibold leading-none shrink-0">
                已停用
              </span>
            )}
          </div>
          <p className="text-[13px] text-[var(--ios-label2)] mt-0.5 truncate tabular-nums">
            {formatUserIdentitySubtitle(user)}
          </p>
          <p className="text-[12px] text-[var(--ios-label2)] mt-1 tabular-nums truncate">
            累计 {allTime.totalCalls} 次 · {formatTokens(allTime.totalTokens)} Token · ¥
            {allTime.estimatedCostCny.toFixed(4)}
          </p>
        </div>
      </div>

      {/* Period Usage Section */}
      <ListSection header="分周期用量">
        {PERIOD_ROWS.map(({ key, label }) => {
          const stat = periods[key];
          return (
            <ListRow
              key={key}
              title={label}
              subtitle={
                <span className="tabular-nums">
                  {stat.calls} 次 · ¥{stat.estimatedCostCny.toFixed(4)}
                </span>
              }
              value={`${formatTokens(stat.totalTokens)} Token`}
            />
          );
        })}
      </ListSection>

      {/* Permission Section (Non-Super-Admin Only) */}
      {user.role !== 'super_admin' && (
        <ListSection header="权限">
          <ToggleRow
            title="AI 助手权限"
            subtitle="控制顶部栏是否展示 AI 球探入口并允许对话"
            checked={!user.disabled}
            disabled={togglingUserId === userId}
            onChange={(next) => {
              void handleToggleAccess(next);
            }}
          />
        </ListSection>
      )}

      {/* Recent Call Logs Section */}
      <ListSection
        header={
          <span className="tabular-nums">
            {recentLogs.length > 0
              ? `最近调用记录（${recentLogs.length}）`
              : '最近调用记录'}
          </span>
        }
      >
        {recentLogs.length === 0 ? (
          <ListRow
            center
            title={
              <span className="text-[14px] text-[var(--ios-label2)]">
                暂无调用记录
              </span>
            }
          />
        ) : (
          recentLogs.map((log) => (
            <ListRow
              key={log.id}
              title={log.presetTag || '自由提问'}
              subtitle={
                <span className="block text-[12px] leading-[1.35] tabular-nums truncate">
                  {formatTimeShort(log.createdAt)} ·{' '}
                  {log.enableThinking ? '思考' : '极速'} ·{' '}
                  {(log.durationMs / 1000).toFixed(1)}s
                  {log.isMock ? ' · 演示' : ''}
                </span>
              }
              value={
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <span
                    aria-hidden="true"
                    className={`w-2 h-2 rounded-full shrink-0 ${getLogDotClass(log.status)}`}
                  />
                  <span>{formatTokens(log.totalTokens)}</span>
                </span>
              }
              chevron
              onClick={() => setSelectedLog(log)}
            />
          ))
        )}
      </ListSection>

      <AiLogDetailSheet
        log={selectedLog}
        onClose={() => setSelectedLog(null)}
      />
    </div>
  );
};
