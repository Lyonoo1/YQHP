import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, Download, RefreshCw, Search } from 'lucide-react';
import { motion } from 'motion/react';
import type { AiCallStatus, AiUsageLogRecord } from '../../../shared/types';
import { BottomSheetModal } from '../../BottomSheetModal';
import { AiLogDetailSheet, AiUserSheet, type AiLogDetailSheetProps } from './AiUserSheet';
import { formatTimeShort, formatTokens, useAiAdminContext } from './useAiAdmin';

export { AiLogDetailSheet, type AiLogDetailSheetProps };

export interface AiLogsSheetProps {
  open: boolean;
  onClose: () => void;
  initialSearch?: string;
  onOpenUser?: (userId: string) => void;
  zIndexClass?: string;
}

const STATUS_CHIPS: ReadonlyArray<{ value: AiCallStatus | 'all'; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'completed', label: '成功' },
  { value: 'aborted', label: '已中断' },
  { value: 'error', label: '失败' },
];

const THINKING_CHIPS: ReadonlyArray<{ value: 'all' | 'on' | 'off'; label: string }> = [
  { value: 'all', label: '全部模式' },
  { value: 'on', label: '深度思考' },
  { value: 'off', label: '极速直答' },
];

function getStatusDotClass(status: AiCallStatus): string {
  switch (status) {
    case 'completed':
      return 'bg-[#10B981]';
    case 'aborted':
      return 'bg-[#F59E0B]';
    default:
      return 'bg-[#C60100]';
  }
}

function getStatusAriaLabel(status: AiCallStatus): string {
  switch (status) {
    case 'completed':
      return '成功';
    case 'aborted':
      return '已中断';
    default:
      return '失败';
  }
}

export const AiLogsSheet: React.FC<AiLogsSheetProps> = ({
  open,
  onClose,
  initialSearch,
  onOpenUser,
  zIndexClass = 'z-50',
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

  const [selectedLog, setSelectedLog] = useState<AiUsageLogRecord | null>(null);
  const [nestedUserId, setNestedUserId] = useState<string | null>(null);

  const logSearchRef = useRef(logSearch);
  logSearchRef.current = logSearch;
  const hadInitialSearchOnOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      setSelectedLog(null);
      setNestedUserId(null);
      if (hadInitialSearchOnOpenRef.current) {
        hadInitialSearchOnOpenRef.current = false;
        setLogSearch('');
      }
      return;
    }

    if (initialSearch !== undefined) {
      hadInitialSearchOnOpenRef.current = true;
      if (logSearchRef.current !== initialSearch) {
        setLogSearch(initialSearch);
      } else {
        void fetchLogs(true);
      }
    } else {
      hadInitialSearchOnOpenRef.current = false;
      void fetchLogs(true);
    }
    // Sync when sheet opens or initialSearch changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialSearch]);

  const handleInspectUser = useCallback(
    (userId: string) => {
      if (onOpenUser) {
        onOpenUser(userId);
      } else {
        setNestedUserId(userId);
      }
    },
    [onOpenUser],
  );

  if (!open) return null;

  const hasMockLogs = (config?.mockLogCount ?? 0) > 0;
  const hasActiveFilters = logStatusFilter !== 'all' || logThinkingFilter !== 'all';
  const nestedZIndex = zIndexClass === 'z-[60]' ? 'z-[70]' : 'z-[60]';

  return (
    <>
      <BottomSheetModal
        ariaLabel="AI 调用日志"
        onClose={onClose}
        zIndexClass={zIndexClass}
        panelClassName="w-full max-w-[480px] max-h-[90dvh] bg-[#FAFBFD] rounded-t-[24px] sm:rounded-[24px] px-4 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div
          data-sheet-drag-zone="true"
          className="flex items-center justify-between gap-2 px-1 pb-2.5 shrink-0"
        >
          <div className="min-w-0">
            <h2 className="text-[17px] font-bold text-[#141518] tracking-tight">调用日志</h2>
            <p className="text-[12px] text-[#6B7280] mt-0.5 tabular-nums">
              {logsLoading && logsTotal === 0 ? '正在加载调用记录…' : `共 ${logsTotal} 条记录`}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void exportCsv(logSearch)}
              aria-label="导出 CSV 报表"
              className="h-8 px-2.5 rounded-full bg-white border border-[#E6E8EC] text-[12px] font-semibold text-[#141518] inline-flex items-center gap-1 active:opacity-60 transition-opacity"
            >
              <Download className="w-3.5 h-3.5 text-[#C60100]" aria-hidden="true" />
              <span>导出</span>
            </button>
            <button
              type="button"
              onClick={() => void fetchLogs(true)}
              aria-label="刷新日志"
              className="w-8 h-8 rounded-full bg-white border border-[#E6E8EC] text-[#141518] inline-flex items-center justify-center active:opacity-60 transition-opacity"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${logsLoading ? 'animate-spin text-[#C60100]' : ''}`}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-full bg-[#F1F3F6] text-[13px] font-semibold text-[#141518] active:opacity-60 transition-opacity"
            >
              关闭
            </button>
          </div>
        </div>

        {/* Search & Filter Controls */}
        <div className="space-y-2 pb-3 shrink-0">
          <div className="relative flex items-center">
            <Search
              className="w-4 h-4 text-[#9CA3AF] absolute left-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="搜索昵称、账号或提问分类"
              aria-label="搜索调用日志"
              className="w-full h-9.5 pl-9 pr-14 rounded-full bg-white border border-[#E6E8EC] text-[13px] text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#C60100] transition-colors"
            />
            {logSearch.length > 0 && (
              <button
                type="button"
                onClick={() => setLogSearch('')}
                className="absolute right-2 px-2 py-0.5 rounded-full bg-[#F1F3F6] text-[11px] font-semibold text-[#6B7280] hover:text-[#141518]"
              >
                清空
              </button>
            )}
          </div>

          {/* Status Filter Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {STATUS_CHIPS.map((chip) => {
              const active = logStatusFilter === chip.value;
              return (
                <button
                  key={chip.value}
                  type="button"
                  onClick={() => setLogStatusFilter(chip.value)}
                  className={`px-3 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap transition-colors shrink-0 ${
                    active
                      ? 'bg-[#C60100] text-white shadow-xs'
                      : 'bg-white border border-[#E6E8EC] text-[#6B7280] hover:text-[#141518]'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          {/* Thinking Mode & Mock Filter Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {THINKING_CHIPS.map((chip) => {
              const active = logThinkingFilter === chip.value;
              return (
                <button
                  key={chip.value}
                  type="button"
                  onClick={() => setLogThinkingFilter(chip.value)}
                  className={`px-3 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap transition-colors shrink-0 ${
                    active
                      ? 'bg-[#141518] text-white shadow-xs'
                      : 'bg-white border border-[#E6E8EC] text-[#6B7280] hover:text-[#141518]'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}

            {hasMockLogs && (
              <button
                type="button"
                onClick={() => setIncludeMock((prev) => !prev)}
                className={`px-3 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap transition-colors shrink-0 ${
                  includeMock
                    ? 'bg-[#FEF2F2] text-[#C60100] border border-[#C60100]/30'
                    : 'bg-white border border-[#E6E8EC] text-[#6B7280]'
                }`}
              >
                {includeMock ? '含演示数据' : '仅真实数据'}
              </button>
            )}
          </div>
        </div>

        {/* Logs List */}
        <div className="flex-1 min-h-0 overflow-y-auto app-scroll sheet-scroll-layer overscroll-y-contain space-y-3 -mx-1 px-1 pb-2 tabular-nums">
          {logsLoading && logs.length === 0 ? (
            <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 divide-y divide-[#E6E8EC]/60">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="px-4 py-3.5 flex items-center justify-between gap-3">
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="h-4 w-36 rounded bg-[#F1F3F6] animate-pulse" />
                    <div className="h-3 w-48 rounded bg-[#F1F3F6] animate-pulse" />
                  </div>
                  <div className="h-4 w-14 rounded bg-[#F1F3F6] animate-pulse shrink-0" />
                </div>
              ))}
            </div>
          ) : logs.length === 0 ? (
            <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-6 text-center space-y-3">
              <p className="text-[13.5px] text-[#6B7280]">暂无符合条件的调用记录</p>
              {(hasActiveFilters || logSearch.trim().length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setLogStatusFilter('all');
                    setLogThinkingFilter('all');
                    setLogSearch('');
                  }}
                  className="px-4 py-2 rounded-full bg-[#FEF2F2] text-[13px] font-semibold text-[#C60100] active:opacity-60 transition-opacity"
                >
                  清除筛选条件
                </button>
              )}
            </div>
          ) : (
            <>
              <div
                className={`bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 divide-y divide-[#E6E8EC]/60 overflow-hidden transition-opacity ${
                  logsLoading ? 'opacity-65' : ''
                }`}
              >
                {logs.map((log) => (
                  <motion.button
                    key={log.id}
                    type="button"
                    whileTap={{ scale: 0.985 }}
                    onClick={() => setSelectedLog(log)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#FAFBFD] transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-semibold text-[#141518] truncate">
                        {log.nickname} · {log.presetTag || '自由提问'}
                      </p>
                      <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">
                        {formatTimeShort(log.createdAt)} · {(log.durationMs / 1000).toFixed(1)}s ·{' '}
                        {log.enableThinking ? '思考' : '极速'}
                        {log.isMock ? ' · 演示' : ''}
                      </p>
                    </div>
                    <div className="inline-flex items-center gap-1.5 shrink-0">
                      <span
                        aria-label={getStatusAriaLabel(log.status)}
                        className={`w-2 h-2 rounded-full shrink-0 ${getStatusDotClass(log.status)}`}
                      />
                      <span className="text-[13.5px] font-bold text-[#141518]">
                        {formatTokens(log.totalTokens)}
                      </span>
                      <ChevronRight className="w-4 h-4 text-[#9CA3AF]" aria-hidden="true" />
                    </div>
                  </motion.button>
                ))}
              </div>

              {hasMoreLogs ? (
                <button
                  type="button"
                  disabled={logsLoadingMore}
                  onClick={() => void loadMoreLogs()}
                  className="w-full h-10 rounded-[16px] bg-white border border-[#E6E8EC] text-[13px] font-semibold text-[#C60100] hover:bg-[#FEF2F2]/60 disabled:opacity-50 transition-colors"
                >
                  {logsLoadingMore
                    ? '加载中…'
                    : `加载更多（已显示 ${logs.length} / ${logsTotal}）`}
                </button>
              ) : (
                <p className="text-center text-[11.5px] text-[#6B7280] py-1">
                  已显示全部 {logsTotal} 条记录
                </p>
              )}
            </>
          )}
        </div>
      </BottomSheetModal>

      <AiLogDetailSheet
        log={selectedLog}
        onClose={() => setSelectedLog(null)}
        onInspectUser={handleInspectUser}
        zIndexClass={nestedZIndex}
      />

      {!onOpenUser && (
        <AiUserSheet
          open={Boolean(nestedUserId)}
          userId={nestedUserId}
          onClose={() => setNestedUserId(null)}
          zIndexClass={nestedZIndex}
        />
      )}
    </>
  );
};
