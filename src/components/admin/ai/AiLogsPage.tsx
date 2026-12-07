import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type { AiCallStatus, AiUsageLogRecord } from '../../../shared/types';
import {
  ListRow,
  ListSection,
  MoreMenu,
  SearchField,
  Sheet,
  useNavigation,
  type MoreMenuItem,
} from '../../ios';
import { formatTimeShort, formatTokens, useAiAdminContext } from './useAiAdmin';
import { AiUserUsagePage } from './AiUserUsagePage';

export interface AiLogDetailSheetProps {
  log: AiUsageLogRecord | null;
  onClose: () => void;
  onInspectUser?: (userId: string) => void;
}

function getStatusMeta(status: AiCallStatus): {
  label: string;
  dotClass: string;
  textClass: string;
} {
  switch (status) {
    case 'completed':
      return {
        label: '成功',
        dotClass: 'bg-[var(--ios-green)]',
        textClass: 'text-[var(--ios-green)]',
      };
    case 'aborted':
      return {
        label: '已中断',
        dotClass: 'bg-[var(--ios-orange)]',
        textClass: 'text-[var(--ios-orange)]',
      };
    default:
      return {
        label: '失败',
        dotClass: 'bg-[var(--ios-red)]',
        textClass: 'text-[var(--ios-red)]',
      };
  }
}

export const AiLogDetailSheet: React.FC<AiLogDetailSheetProps> = ({
  log,
  onClose,
  onInspectUser,
}) => {
  const statusMeta = log ? getStatusMeta(log.status) : null;

  return (
    <Sheet
      open={Boolean(log)}
      onClose={onClose}
      title="调用详情"
      leading={
        <button
          type="button"
          onClick={onClose}
          className="text-[17px] text-[var(--ios-blue)] font-semibold active:opacity-50 transition-opacity cursor-pointer"
        >
          完成
        </button>
      }
    >
      {log && statusMeta && (
        <div className="pb-2">
          <ListSection header="基本信息">
            <ListRow
              title="成员"
              chevron={Boolean(onInspectUser)}
              onClick={
                onInspectUser
                  ? () => {
                      const targetUserId = log.userId;
                      onClose();
                      onInspectUser(targetUserId);
                    }
                  : undefined
              }
              trailing={
                <span className="text-[15px] text-[var(--ios-label2)] text-right tabular-nums truncate max-w-[210px]">
                  {log.nickname} · {log.account}
                </span>
              }
            />
            <ListRow title="时间" value={formatTimeShort(log.createdAt)} />
            <ListRow title="提问分类" value={log.presetTag || '自由提问'} />
            <ListRow
              title="模型"
              trailing={
                <span className="text-[14px] font-mono text-[var(--ios-label2)] text-right truncate max-w-[210px]">
                  {log.model}
                </span>
              }
            />
            <ListRow
              title="思考模式"
              value={log.enableThinking ? '深度思考' : '极速直答'}
            />
            <ListRow
              title="状态"
              trailing={
                <span
                  className={`inline-flex items-center gap-1.5 text-[15px] font-medium ${statusMeta.textClass}`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-2 h-2 rounded-full ${statusMeta.dotClass}`}
                  />
                  <span>{statusMeta.label}</span>
                </span>
              }
            />
            {log.errorMessage && (
              <ListRow
                title="异常详情"
                subtitle={
                  <span className="text-[var(--ios-red)] break-all">
                    {log.errorMessage}
                  </span>
                }
              />
            )}
          </ListSection>

          <ListSection header="Token 用量">
            <ListRow
              title="总计"
              value={
                <span className="font-semibold text-[var(--ios-label)] tabular-nums">
                  {log.totalTokens.toLocaleString()}
                </span>
              }
            />
            <ListRow
              title="输入 Token"
              value={log.promptTokens.toLocaleString()}
            />
            <ListRow
              title="输出 Token"
              value={log.completionTokens.toLocaleString()}
            />
            {log.reasoningTokens > 0 && (
              <ListRow
                title="思考 Token"
                value={log.reasoningTokens.toLocaleString()}
              />
            )}
            <ListRow
              title="计量方式"
              value={log.usageSource === 'exact' ? '精准' : '估算'}
            />
          </ListSection>

          <ListSection header="性能与费用" className="mb-1">
            <ListRow
              title="总耗时"
              value={`${(log.durationMs / 1000).toFixed(1)}s`}
            />
            <ListRow title="首字延迟" value={`${log.ttftMs}ms`} />
            <ListRow
              title="预估费用"
              value={`¥${log.estimatedCostCny.toFixed(4)}`}
            />
            <ListRow
              title="数据源"
              value={log.isMock ? '演示流水' : '真实调用'}
            />
          </ListSection>
        </div>
      )}
    </Sheet>
  );
};

export interface AiLogsPageProps {
  routeKey?: string;
  initialSearch?: string;
}

const STATUS_LABELS: Record<AiCallStatus, string> = {
  completed: '成功',
  aborted: '已中断',
  error: '失败',
};

const THINKING_LABELS: Record<'on' | 'off', string> = {
  on: '深度思考',
  off: '极速直答',
};

export const AiLogsPage: React.FC<AiLogsPageProps> = ({
  routeKey = 'ai-logs',
  initialSearch,
}) => {
  const {
    config,
    includeMock,
    setIncludeMock,
    logs,
    logsTotal,
    logsLoading,
    logsLoadingMore,
    logStatusFilter,
    setLogStatusFilter,
    logThinkingFilter,
    setLogThinkingFilter,
    logSearch,
    setLogSearch,
    hasMoreLogs,
    fetchLogs,
    loadMoreLogs,
    exportCsv,
  } = useAiAdminContext();
  const { push, updateRoute } = useNavigation();
  const [selectedLog, setSelectedLog] = useState<AiUsageLogRecord | null>(null);

  const logSearchRef = useRef(logSearch);
  logSearchRef.current = logSearch;

  useEffect(() => {
    if (initialSearch !== undefined) {
      if (logSearchRef.current !== initialSearch) {
        setLogSearch(initialSearch);
      } else {
        void fetchLogs(true);
      }
    } else {
      void fetchLogs(true);
    }

    return () => {
      if (initialSearch !== undefined) {
        setLogSearch('');
      }
    };
    // Only apply on mount or when initialSearch prop changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSearch]);

  const showMockOption = (config?.mockLogCount ?? 0) > 0;

  const menuItems = useMemo<MoreMenuItem[]>(() => {
    const items: MoreMenuItem[] = [
      {
        key: 'status-all',
        label: '全部状态',
        checked: logStatusFilter === 'all',
        onClick: () => setLogStatusFilter('all'),
      },
      {
        key: 'status-completed',
        label: '仅成功',
        checked: logStatusFilter === 'completed',
        onClick: () => setLogStatusFilter('completed'),
      },
      {
        key: 'status-aborted',
        label: '仅已中断',
        checked: logStatusFilter === 'aborted',
        onClick: () => setLogStatusFilter('aborted'),
      },
      {
        key: 'status-error',
        label: '仅失败',
        checked: logStatusFilter === 'error',
        onClick: () => setLogStatusFilter('error'),
      },
      {
        key: 'thinking-all',
        label: '全部模式',
        checked: logThinkingFilter === 'all',
        separatorBefore: true,
        onClick: () => setLogThinkingFilter('all'),
      },
      {
        key: 'thinking-on',
        label: '仅深度思考',
        checked: logThinkingFilter === 'on',
        onClick: () => setLogThinkingFilter('on'),
      },
      {
        key: 'thinking-off',
        label: '仅极速直答',
        checked: logThinkingFilter === 'off',
        onClick: () => setLogThinkingFilter('off'),
      },
    ];

    if (showMockOption) {
      items.push({
        key: 'toggle-mock',
        label: '包含演示数据',
        checked: includeMock,
        separatorBefore: true,
        onClick: () => setIncludeMock((prev) => !prev),
      });
    }

    items.push(
      {
        key: 'export-csv',
        label: '导出 CSV 报表',
        icon: <Download aria-hidden="true" />,
        separatorBefore: !showMockOption,
        onClick: () => {
          void exportCsv(logSearch);
        },
      },
      {
        key: 'refresh-logs',
        label: '刷新日志',
        icon: <RefreshCw aria-hidden="true" />,
        onClick: () => {
          void fetchLogs(true);
        },
      },
    );

    return items;
  }, [
    exportCsv,
    fetchLogs,
    includeMock,
    logSearch,
    logStatusFilter,
    logThinkingFilter,
    setIncludeMock,
    setLogStatusFilter,
    setLogThinkingFilter,
    showMockOption,
  ]);

  useEffect(() => {
    updateRoute(routeKey, {
      trailing: <MoreMenu items={menuItems} ariaLabel="日志筛选与操作" />,
    });
  }, [menuItems, routeKey, updateRoute]);

  const handleInspectUser = useCallback(
    (userId: string) => {
      const matched = logs.find((item) => item.userId === userId);
      const targetKey = `ai-user-${userId}`;
      push({
        key: targetKey,
        title: matched?.nickname ?? '成员用量',
        render: () => <AiUserUsagePage userId={userId} routeKey={targetKey} />,
      });
    },
    [logs, push],
  );

  const hasActiveFilterChips =
    logStatusFilter !== 'all' || logThinkingFilter !== 'all';

  return (
    <div className="py-3 pb-8">
      <div className="px-4 mb-3 space-y-2">
        <SearchField
          value={logSearch}
          onChange={setLogSearch}
          placeholder="搜索昵称、账号或提问分类"
        />

        {hasActiveFilterChips && (
          <div className="flex flex-wrap items-center gap-1.5">
            {logStatusFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setLogStatusFilter('all')}
                aria-label={`清除状态筛选：${STATUS_LABELS[logStatusFilter]}`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--ios-blue)]/12 text-[var(--ios-blue)] text-[12px] font-medium active:opacity-60 transition-opacity cursor-pointer"
              >
                <span>状态：{STATUS_LABELS[logStatusFilter]}</span>
                <span aria-hidden="true" className="text-[13px] leading-none">
                  ×
                </span>
              </button>
            )}
            {logThinkingFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setLogThinkingFilter('all')}
                aria-label={`清除模式筛选：${THINKING_LABELS[logThinkingFilter]}`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--ios-blue)]/12 text-[var(--ios-blue)] text-[12px] font-medium active:opacity-60 transition-opacity cursor-pointer"
              >
                <span>模式：{THINKING_LABELS[logThinkingFilter]}</span>
                <span aria-hidden="true" className="text-[13px] leading-none">
                  ×
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {logsLoading && logs.length === 0 ? (
        <ListSection header="调用记录">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="px-4 py-3 flex items-center justify-between gap-3">
              <div className="space-y-2 flex-1 min-w-0">
                <div className="h-4 w-36 rounded bg-[var(--ios-fill)] animate-pulse" />
                <div className="h-3 w-48 rounded bg-[var(--ios-fill)] animate-pulse" />
              </div>
              <div className="h-4 w-14 rounded bg-[var(--ios-fill)] animate-pulse shrink-0" />
            </div>
          ))}
        </ListSection>
      ) : logs.length === 0 ? (
        <ListSection header="调用记录">
          <ListRow
            center
            title={
              <span className="text-[14px] text-[var(--ios-label2)]">
                暂无符合条件的调用记录
              </span>
            }
          />
          {(hasActiveFilterChips || logSearch.trim().length > 0) && (
            <ListRow
              center
              accent
              title="清除筛选条件"
              onClick={() => {
                setLogStatusFilter('all');
                setLogThinkingFilter('all');
                setLogSearch('');
              }}
            />
          )}
        </ListSection>
      ) : (
        <>
          <ListSection
            header={
              <span className="tabular-nums">
                调用记录（共 {logsTotal} 条）
              </span>
            }
            className={logsLoading ? 'opacity-65 transition-opacity' : undefined}
          >
            {logs.map((log) => {
              const statusMeta = getStatusMeta(log.status);
              return (
                <ListRow
                  key={log.id}
                  title={`${log.nickname} · ${log.presetTag || '自由提问'}`}
                  subtitle={
                    <span className="block text-[12px] leading-[1.35] tabular-nums truncate">
                      {formatTimeShort(log.createdAt)} ·{' '}
                      {(log.durationMs / 1000).toFixed(1)}s ·{' '}
                      {log.enableThinking ? '思考' : '极速'}
                      {log.isMock ? ' · 演示' : ''}
                    </span>
                  }
                  value={
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <span
                        aria-label={statusMeta.label}
                        className={`w-2 h-2 rounded-full shrink-0 ${statusMeta.dotClass}`}
                      />
                      <span>{formatTokens(log.totalTokens)}</span>
                    </span>
                  }
                  chevron
                  onClick={() => setSelectedLog(log)}
                />
              );
            })}
          </ListSection>

          {hasMoreLogs ? (
            <ListSection>
              <ListRow
                center
                accent
                disabled={logsLoadingMore}
                title={
                  <span className="tabular-nums">
                    {logsLoadingMore
                      ? '加载中…'
                      : `加载更多（已显示 ${logs.length} / ${logsTotal}）`}
                  </span>
                }
                onClick={() => {
                  void loadMoreLogs();
                }}
              />
            </ListSection>
          ) : (
            <p className="px-6 text-center text-[12px] text-[var(--ios-label2)] tabular-nums">
              已显示全部 {logsTotal} 条记录
            </p>
          )}
        </>
      )}

      <AiLogDetailSheet
        log={selectedLog}
        onClose={() => setSelectedLog(null)}
        onInspectUser={handleInspectUser}
      />
    </div>
  );
};
