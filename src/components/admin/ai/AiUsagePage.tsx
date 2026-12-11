import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { AiCallStatus, AiUsagePeriod } from '../../../shared/types';
import { PlayerAvatar } from '../../PlayerAvatar';
import {
  ActionSheet,
  ListRow,
  ListSection,
  MoreMenu,
  SearchField,
  SegmentedControl,
  useNavigation,
  type MoreMenuItem,
} from '../../ios';
import { AiLogsPage } from './AiLogsPage';
import { AiUserUsagePage } from './AiUserUsagePage';
import { formatTokens, useAiAdminContext } from './useAiAdmin';

export interface AiUsagePageProps {
  routeKey?: string;
}

const PERIOD_OPTIONS: Array<{ value: AiUsagePeriod; label: string }> = [
  { value: 'daily', label: '日' },
  { value: 'weekly', label: '周' },
  { value: 'monthly', label: '月' },
  { value: 'yearly', label: '年' },
];

const SORT_LABELS: Record<'tokens' | 'calls' | 'recent', string> = {
  tokens: '按 Token',
  calls: '按次数',
  recent: '按最近',
};

function formatAlertErrorRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '0%';
  const pct = rate > 1 ? rate : rate * 100;
  const rounded = Math.round(pct * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`;
}

interface ErrorFilteredAiLogsPageProps {
  routeKey: string;
  initialSearch: string;
  previousStatusFilter: AiCallStatus | 'all';
}

const ErrorFilteredAiLogsPage: React.FC<ErrorFilteredAiLogsPageProps> = ({
  routeKey,
  initialSearch,
  previousStatusFilter,
}) => {
  const { setLogStatusFilter } = useAiAdminContext();

  useEffect(() => {
    setLogStatusFilter('error');
    return () => {
      setLogStatusFilter(previousStatusFilter);
    };
  }, [previousStatusFilter, setLogStatusFilter]);

  return <AiLogsPage routeKey={routeKey} initialSearch={initialSearch} />;
};

export const AiUsagePage: React.FC<AiUsagePageProps> = ({
  routeKey = 'ai-usage',
}) => {
  const {
    config,
    dailyPromptsStatus,
    refreshingDailyPrompts,
    refreshElapsedSec,
    analytics,
    analyticsLoading,
    period,
    setPeriod,
    offset,
    setOffset,
    sortBy,
    setSortBy,
    userSearch,
    setUserSearch,
    includeMock,
    setIncludeMock,
    chartMetric,
    setChartMetric,
    setSelectedTrendKey,
    selectedTrendPoint,
    maxTrendVal,
    logStatusFilter,
    setLogStatusFilter,
    refreshDailyPrompts,
    fetchAnalytics,
    clearMockLogs,
    exportCsv,
  } = useAiAdminContext();
  const { push, updateRoute } = useNavigation();
  const [clearMockConfirmOpen, setClearMockConfirmOpen] = useState(false);

  const mockCount = config?.mockLogCount ?? 0;
  const hasMockLogs = mockCount > 0;

  const menuItems = useMemo<MoreMenuItem[]>(() => {
    const items: MoreMenuItem[] = [
      {
        key: 'chart-tokens',
        label: '趋势按 Token',
        checked: chartMetric === 'tokens',
        onClick: () => setChartMetric('tokens'),
      },
      {
        key: 'chart-calls',
        label: '趋势按次数',
        checked: chartMetric === 'calls',
        onClick: () => setChartMetric('calls'),
      },
      {
        key: 'sort-tokens',
        label: '排行按 Token',
        checked: sortBy === 'tokens',
        separatorBefore: true,
        onClick: () => setSortBy('tokens'),
      },
      {
        key: 'sort-calls',
        label: '排行按次数',
        checked: sortBy === 'calls',
        onClick: () => setSortBy('calls'),
      },
      {
        key: 'sort-recent',
        label: '排行按最近',
        checked: sortBy === 'recent',
        onClick: () => setSortBy('recent'),
      },
    ];

    if (hasMockLogs) {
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
        separatorBefore: !hasMockLogs,
        onClick: () => {
          void exportCsv();
        },
      },
      {
        key: 'refresh-analytics',
        label: '刷新统计',
        icon: <RefreshCw aria-hidden="true" />,
        onClick: () => {
          void fetchAnalytics();
        },
      },
    );

    if (hasMockLogs) {
      items.push({
        key: 'clear-mock',
        label: '清空演示日志',
        icon: <Trash2 aria-hidden="true" />,
        destructive: true,
        separatorBefore: true,
        onClick: () => setClearMockConfirmOpen(true),
      });
    }

    return items;
  }, [
    chartMetric,
    exportCsv,
    fetchAnalytics,
    hasMockLogs,
    includeMock,
    setChartMetric,
    setIncludeMock,
    setSortBy,
    sortBy,
  ]);

  useEffect(() => {
    updateRoute(routeKey, {
      trailing: <MoreMenu items={menuItems} ariaLabel="统计选项与操作" />,
    });
  }, [menuItems, routeKey, updateRoute]);

  const summary = analytics?.summary;
  const thinkingPct =
    summary && summary.totalCalls > 0
      ? Math.round((summary.thinkingCalls / summary.totalCalls) * 100)
      : 0;

  const healthAlerts = analytics?.healthAlerts ?? [];
  const isDailyPromptsError = dailyPromptsStatus?.lastStatus === 'error';
  const isDailyPromptsStale = Boolean(
    dailyPromptsStatus?.enabled &&
      dailyPromptsStatus?.configured &&
      dailyPromptsStatus.generatedDateKey !== dailyPromptsStatus.todayDateKey,
  );
  const showDailyPromptsAlert = isDailyPromptsError || isDailyPromptsStale;
  const showHealthAlertBanner = healthAlerts.length > 0 || showDailyPromptsAlert;
  const alertTotalCount = healthAlerts.length + (showDailyPromptsAlert ? 1 : 0);

  const openErrorLogs = (tag?: string) => {
    const previousStatusFilter = logStatusFilter;
    setLogStatusFilter('error');
    const searchableTag = tag && tag !== '整体调用' ? tag : undefined;
    const targetKey = searchableTag
      ? `ai-logs-error-${searchableTag}`
      : 'ai-logs-error-all';
    push({
      key: targetKey,
      title: searchableTag ? `${searchableTag} · 失败日志` : '失败调用日志',
      render: () => (
        <ErrorFilteredAiLogsPage
          routeKey={targetKey}
          initialSearch={searchableTag ?? ''}
          previousStatusFilter={previousStatusFilter}
        />
      ),
    });
  };

  const trendPoints = analytics?.trend ?? [];
  const trendCount = trendPoints.length;
  const svgWidth = 360;
  const sidePad = 4;
  const plotTop = 10;
  const plotBottom = 96;
  const plotH = plotBottom - plotTop;
  const labelY = 114;
  const usableWidth = svgWidth - sidePad * 2;
  const slotW = trendCount > 0 ? usableWidth / trendCount : usableWidth;
  const barW = Math.min(24, Math.max(10, slotW * 0.56));

  return (
    <div className="py-3 pb-8">
      {/* Top Controls: Period SegmentedControl + Stepper */}
      <div className="px-4 mb-3 space-y-2.5">
        <SegmentedControl<AiUsagePeriod>
          ariaLabel="AI 统计周期"
          options={PERIOD_OPTIONS}
          value={period}
          onChange={(next) => {
            setPeriod(next);
            setOffset(0);
          }}
        />

        <div className="h-[40px] px-1.5 rounded-[12px] bg-[var(--ios-card)] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setOffset((o) => o - 1)}
            aria-label="上一周期"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--ios-blue)] active:opacity-50 transition-opacity cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
          </button>

          <span className="text-[14px] font-semibold text-[var(--ios-label)] tabular-nums truncate">
            {analytics?.periodLabel ?? '加载中…'}
          </span>

          <button
            type="button"
            disabled={offset >= 0}
            onClick={() => setOffset((o) => Math.min(0, o + 1))}
            aria-label="下一周期"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--ios-blue)] active:opacity-50 disabled:text-[var(--ios-label3)] disabled:opacity-60 disabled:cursor-not-allowed transition-opacity cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Health Alert Banner */}
      {showHealthAlertBanner && (
        <section
          role="alert"
          aria-label="AI 健康告警"
          className="mx-4 mb-3.5 rounded-[12px] bg-[#FF3B30]/[0.08] border border-[#FF3B30]/25 px-3.5 py-3 space-y-2.5 tabular-nums"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <AlertTriangle
                className="w-4 h-4 text-[var(--ios-red)] shrink-0"
                aria-hidden="true"
              />
              <span className="text-[13.5px] font-semibold text-[var(--ios-red)] truncate">
                AI 运行异常告警
              </span>
            </div>
            <span className="px-1.5 py-0.5 rounded-md bg-[#FF3B30]/15 text-[11px] font-semibold text-[var(--ios-red)] shrink-0">
              {alertTotalCount} 项
            </span>
          </div>

          <div className="space-y-2">
            {showDailyPromptsAlert && (
              <div className="rounded-[9px] bg-[var(--ios-card)]/90 border border-[#FF3B30]/15 px-3 py-2 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="font-semibold text-[var(--ios-label)] truncate">
                    每日词库
                  </span>
                  <span className="font-semibold text-[var(--ios-red)] shrink-0">
                    {isDailyPromptsError ? '更新失败' : '今日未更新'}
                  </span>
                </div>
                <p className="text-[11.5px] leading-snug text-[var(--ios-red)]/85 line-clamp-2 break-all">
                  {isDailyPromptsError
                    ? dailyPromptsStatus?.lastError || '上次自动更新失败，当前使用旧词库/静态词库兜底'
                    : dailyPromptsStatus?.generatedDateKey
                      ? `今日（${dailyPromptsStatus.todayDateKey}）尚未生成，当前沿用 ${dailyPromptsStatus.generatedDateKey}`
                      : `今日（${dailyPromptsStatus?.todayDateKey ?? ''}）尚未生成，当前使用本地静态词库兜底`}
                </p>
              </div>
            )}

            {healthAlerts.map((alert) => (
              <button
                key={alert.tag}
                type="button"
                onClick={() => openErrorLogs(alert.tag)}
                className="w-full text-left rounded-[9px] bg-[var(--ios-card)]/90 border border-[#FF3B30]/15 px-3 py-2 space-y-1 active:opacity-75 transition-opacity cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="font-semibold text-[var(--ios-label)] truncate">
                    {alert.tag}
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--ios-red)] shrink-0 whitespace-nowrap">
                    <span>
                      {alert.errorCalls}/{alert.calls} 失败（
                      {formatAlertErrorRate(alert.errorRate)}）
                    </span>
                    <ChevronRight
                      className="w-3.5 h-3.5 text-[var(--ios-red)]/70"
                      aria-hidden="true"
                    />
                  </span>
                </div>
                {alert.latestError && (
                  <p className="text-[11.5px] leading-snug text-[var(--ios-label2)] line-clamp-2 break-all">
                    {alert.latestError}
                  </p>
                )}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {showDailyPromptsAlert && dailyPromptsStatus?.configured && (
              <button
                type="button"
                disabled={refreshingDailyPrompts}
                onClick={() => {
                  void refreshDailyPrompts();
                }}
                className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-full bg-[var(--ios-red)] text-white text-[12px] font-semibold active:opacity-75 disabled:opacity-60 disabled:cursor-not-allowed transition-opacity cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${
                    refreshingDailyPrompts ? 'animate-spin' : ''
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {refreshingDailyPrompts
                    ? `重刷中 ${refreshElapsedSec}s…`
                    : '立即重刷每日词库'}
                </span>
              </button>
            )}

            {(healthAlerts.length > 0 || (summary?.errorCalls ?? 0) > 0) && (
              <button
                type="button"
                onClick={() =>
                  openErrorLogs(
                    healthAlerts.length === 1 ? healthAlerts[0].tag : undefined,
                  )
                }
                className="inline-flex items-center justify-center gap-1 h-8 px-3 rounded-full bg-[var(--ios-card)] border border-[#FF3B30]/30 text-[var(--ios-red)] text-[12px] font-semibold active:opacity-75 transition-opacity cursor-pointer"
              >
                <span>查看失败日志</span>
              </button>
            )}
          </div>
        </section>
      )}

      {analyticsLoading && !analytics ? (
        <div className="space-y-4">
          <div className="mx-4 rounded-[12px] bg-[var(--ios-card)] p-4">
            <div className="grid grid-cols-4 gap-3">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="space-y-2 flex flex-col items-center">
                  <div className="h-3 w-8 rounded bg-[var(--ios-fill)] animate-pulse" />
                  <div className="h-5 w-12 rounded bg-[var(--ios-fill)] animate-pulse" />
                  <div className="h-3 w-10 rounded bg-[var(--ios-fill)] animate-pulse" />
                </div>
              ))}
            </div>
          </div>
          <div className="mx-4 rounded-[12px] bg-[var(--ios-card)] p-4">
            <div className="h-4 w-32 rounded bg-[var(--ios-fill)] animate-pulse mb-3" />
            <div className="h-[124px] w-full rounded bg-[var(--ios-fill-secondary)] animate-pulse" />
          </div>
        </div>
      ) : !analytics || !summary ? (
        <ListSection>
          <ListRow
            center
            title={
              <span className="text-[14px] text-[var(--ios-label2)]">
                暂无统计数据
              </span>
            }
          />
          <ListRow
            center
            accent
            title="重新加载"
            onClick={() => {
              void fetchAnalytics();
            }}
          />
        </ListSection>
      ) : (
        <>
          {/* 4 Core Metrics in ONE Row */}
          <div className="mb-5">
            <div className="mx-4 rounded-[12px] bg-[var(--ios-card)] px-1.5 py-3">
              <div className="grid grid-cols-4 divide-x divide-[var(--ios-sep)]/40">
                <div className="px-1.5 text-center min-w-0">
                  <p className="text-[11px] text-[var(--ios-label2)] leading-tight">
                    次数
                  </p>
                  <p className="mt-1 text-[17px] sm:text-[19px] font-semibold tracking-[-0.015em] text-[var(--ios-label)] tabular-nums truncate leading-tight">
                    {summary.totalCalls}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--ios-label2)] tabular-nums truncate">
                    成{summary.completedCalls}
                  </p>
                </div>

                <div className="px-1.5 text-center min-w-0">
                  <p className="text-[11px] text-[var(--ios-label2)] leading-tight">
                    Token
                  </p>
                  <p className="mt-1 text-[17px] sm:text-[19px] font-semibold tracking-[-0.015em] text-[var(--ios-blue)] tabular-nums truncate leading-tight">
                    {formatTokens(summary.totalTokens)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--ios-label2)] tabular-nums truncate">
                    入{formatTokens(summary.promptTokens)}
                  </p>
                </div>

                <div className="px-1.5 text-center min-w-0">
                  <p className="text-[11px] text-[var(--ios-label2)] leading-tight">
                    费用
                  </p>
                  <p className="mt-1 text-[17px] sm:text-[19px] font-semibold tracking-[-0.015em] text-[var(--ios-label)] tabular-nums truncate leading-tight">
                    ¥
                    {summary.estimatedCostCny < 10
                      ? summary.estimatedCostCny.toFixed(3)
                      : summary.estimatedCostCny.toFixed(2)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--ios-label2)] tabular-nums truncate">
                    思{thinkingPct}%
                  </p>
                </div>

                <div className="px-1.5 text-center min-w-0">
                  <p className="text-[11px] text-[var(--ios-label2)] leading-tight">
                    活跃
                  </p>
                  <p className="mt-1 text-[17px] sm:text-[19px] font-semibold tracking-[-0.015em] text-[var(--ios-label)] tabular-nums truncate leading-tight">
                    {summary.activeUsers}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--ios-label2)] tabular-nums truncate">
                    均{(summary.avgDurationMs / 1000).toFixed(1)}s
                  </p>
                </div>
              </div>
            </div>

            <p className="mx-8 pt-1.5 text-[12px] leading-relaxed text-[var(--ios-label2)] tabular-nums">
              成功 {summary.completedCalls} · 中断 {summary.abortedCalls} · 失败{' '}
              {summary.errorCalls} · 首字均耗 {summary.avgTtftMs}ms · 入{' '}
              {formatTokens(summary.promptTokens)} / 出{' '}
              {formatTokens(summary.completionTokens)}
            </p>
          </div>

          {/* Pure SVG Trend Chart */}
          <div className="mx-4 mb-5 rounded-[12px] bg-[var(--ios-card)] p-4">
            <div className="mb-2.5">
              <p className="text-[15px] font-semibold text-[var(--ios-label)]">
                消耗趋势（{chartMetric === 'tokens' ? 'Token' : '次数'}）
              </p>
              {selectedTrendPoint && (
                <p className="text-[12px] text-[var(--ios-label2)] tabular-nums truncate mt-0.5">
                  {selectedTrendPoint.label} · {selectedTrendPoint.calls}次 ·{' '}
                  {formatTokens(selectedTrendPoint.totalTokens)} Token
                </p>
              )}
            </div>

            {trendCount > 0 ? (
              <svg
                viewBox={`0 0 ${svgWidth} 124`}
                className="w-full h-[124px] overflow-visible select-none"
                role="group"
                aria-label="AI 消耗趋势柱状图"
              >
                {/* Horizontal dashed gridlines */}
                {[plotTop, plotTop + plotH / 2, plotBottom].map((yPos, idx) => (
                  <line
                    key={idx}
                    x1={sidePad}
                    y1={yPos}
                    x2={svgWidth - sidePad}
                    y2={yPos}
                    stroke="rgba(60, 60, 67, 0.14)"
                    strokeWidth={1}
                    strokeDasharray="3 3"
                  />
                ))}

                {trendPoints.map((pt, idx) => {
                  const val =
                    chartMetric === 'tokens' ? pt.totalTokens : pt.calls;
                  const barH =
                    val > 0
                      ? Math.max(8, Math.round((val / maxTrendVal) * plotH))
                      : 4;
                  const slotX = sidePad + idx * slotW;
                  const barX = slotX + (slotW - barW) / 2;
                  const barY = plotBottom - barH;
                  const barRadius = Math.min(4, barW / 2);

                  const isSelected =
                    selectedTrendPoint?.bucketKey === pt.bucketKey;
                  const isCurrent = pt.bucketKey === analytics.periodKey;
                  const fillColor = isSelected
                    ? '#007AFF'
                    : isCurrent
                      ? '#1C1C1E'
                      : '#D1D5DB';

                  return (
                    <g key={pt.bucketKey}>
                      <rect
                        x={barX}
                        y={barY}
                        width={barW}
                        height={barH}
                        rx={barRadius}
                        ry={barRadius}
                        fill={fillColor}
                        className="transition-colors duration-150"
                      />
                      <text
                        x={slotX + slotW / 2}
                        y={labelY}
                        textAnchor="middle"
                        fontSize={trendCount >= 12 ? 8.5 : 9.5}
                        fontWeight={isSelected ? 600 : 400}
                        fill={
                          isSelected ? '#007AFF' : 'rgba(60, 60, 67, 0.6)'
                        }
                        style={{ fontVariantNumeric: 'tabular-nums' }}
                      >
                        {pt.shortLabel}
                      </text>
                      <rect
                        x={slotX}
                        y={0}
                        width={slotW}
                        height={124}
                        fill="transparent"
                        role="button"
                        tabIndex={0}
                        aria-label={`${pt.label}：${pt.calls}次，${pt.totalTokens} Token`}
                        onClick={() => setSelectedTrendKey(pt.bucketKey)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedTrendKey(pt.bucketKey);
                          }
                        }}
                        className="cursor-pointer outline-none"
                      />
                    </g>
                  );
                })}
              </svg>
            ) : (
              <p className="text-[13px] text-[var(--ios-label2)] text-center py-8">
                暂无趋势数据
              </p>
            )}
          </div>

          {/* Top Prompt Categories */}
          {analytics.topPrompts.length > 0 && (
            <ListSection header="热门提问方向">
              {analytics.topPrompts.map((tp) => {
                const targetKey = `ai-logs-tag-${tp.tag}`;
                return (
                  <ListRow
                    key={tp.tag}
                    title={tp.tag}
                    value={`${tp.calls}次 · ${formatTokens(tp.totalTokens)}`}
                    chevron
                    onClick={() =>
                      push({
                        key: targetKey,
                        title: tp.tag,
                        render: () => (
                          <AiLogsPage
                            routeKey={targetKey}
                            initialSearch={tp.tag}
                          />
                        ),
                      })
                    }
                  />
                );
              })}
            </ListSection>
          )}

          {/* Per-User Usage Ranking */}
          <div className="mb-5">
            <div className="px-8 pb-1.5 flex items-center justify-between gap-2 text-[13px] font-normal text-[var(--ios-label2)] leading-snug">
              <span className="tabular-nums">
                成员用量排行（{analytics.users.length}）
              </span>
              <span>{SORT_LABELS[sortBy]}</span>
            </div>

            <div className="px-4 mb-2.5">
              <SearchField
                value={userSearch}
                onChange={setUserSearch}
                placeholder="筛选成员昵称或账号"
              />
            </div>

            <ListSection className="mb-0">
              {analytics.users.length === 0 ? (
                <ListRow
                  center
                  title={
                    <span className="text-[14px] text-[var(--ios-label2)]">
                      {userSearch.trim()
                        ? '未找到匹配的成员记录'
                        : '当前周期内暂无 AI 使用记录'}
                    </span>
                  }
                />
              ) : (
                analytics.users.map((u, idx) => {
                  const targetKey = `ai-user-${u.userId}`;
                  return (
                    <ListRow
                      key={u.userId}
                      icon={
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`w-4 text-center text-[13px] font-semibold tabular-nums ${
                              idx < 3
                                ? 'text-[var(--ios-blue)]'
                                : 'text-[var(--ios-label2)]'
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <PlayerAvatar
                            nickname={u.nickname}
                            jerseyNumber={u.jerseyNumber}
                            avatarBg={u.avatarBg}
                            avatarPreset={u.avatarPreset}
                            role={u.role}
                            isSystemAdmin={
                              u.role === 'super_admin' && u.jerseyNumber === '--'
                            }
                            size="sm"
                          />
                        </div>
                      }
                      title={
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{u.nickname}</span>
                          {u.disabled && (
                            <span className="px-1.5 py-0.5 rounded bg-[var(--ios-red)]/10 text-[var(--ios-red)] text-[10px] font-semibold leading-none shrink-0">
                              已停用
                            </span>
                          )}
                        </span>
                      }
                      subtitle={
                        <span className="tabular-nums">
                          {u.calls}次 · ¥{u.estimatedCostCny.toFixed(4)}
                        </span>
                      }
                      value={formatTokens(u.totalTokens)}
                      chevron
                      onClick={() =>
                        push({
                          key: targetKey,
                          title: u.nickname,
                          render: () => (
                            <AiUserUsagePage
                              userId={u.userId}
                              routeKey={targetKey}
                            />
                          ),
                        })
                      }
                    />
                  );
                })
              )}
            </ListSection>
          </div>
        </>
      )}

      <ActionSheet
        open={clearMockConfirmOpen}
        onClose={() => setClearMockConfirmOpen(false)}
        title="确认清空所有演示流水？"
        message={`将删除当前 ${mockCount} 条预置演示日志，真实调用记录不受影响。`}
        actions={[
          {
            label: '清空演示日志',
            destructive: true,
            onClick: () => {
              void clearMockLogs();
            },
          },
        ]}
      />
    </div>
  );
};
