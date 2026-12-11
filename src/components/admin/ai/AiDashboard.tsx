import React, { useId, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Flame,
  KeyRound,
  MoreHorizontal,
  RefreshCw,
  ScrollText,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { AiUsagePeriod } from '../../../shared/types';
import { BottomSheetModal } from '../../BottomSheetModal';
import { PlayerAvatar } from '../../PlayerAvatar';
import { ConfirmSheet, PillTabs, StatTile, Toggle } from '../ui';
import { AiDailyTagsSheet } from './AiDailyTagsSheet';
import { AiLogsSheet } from './AiLogsSheet';
import { AiModelSheet } from './AiModelSheet';
import { AiQualitySheet } from './AiQualitySheet';
import { AiQuotaSheet } from './AiQuotaSheet';
import { AiUserSheet } from './AiUserSheet';
import { formatTokens, useAiAdminContext } from './useAiAdmin';

const PERIOD_OPTIONS: ReadonlyArray<{ value: AiUsagePeriod; label: string }> = [
  { value: 'daily', label: '日' },
  { value: 'weekly', label: '周' },
  { value: 'monthly', label: '月' },
  { value: 'yearly', label: '年' },
];

const METRIC_OPTIONS: ReadonlyArray<{ value: 'calls' | 'tokens'; label: string }> = [
  { value: 'calls', label: '调用' },
  { value: 'tokens', label: 'Token' },
];

const SORT_OPTIONS: ReadonlyArray<{ value: 'tokens' | 'calls' | 'recent'; label: string }> = [
  { value: 'tokens', label: '按 Token' },
  { value: 'calls', label: '按次数' },
  { value: 'recent', label: '按最近' },
];

const SORT_LABELS: Record<'tokens' | 'calls' | 'recent', string> = {
  tokens: '按 Token',
  calls: '按次数',
  recent: '按最近',
};

const SPRING_TRANSITION = { type: 'spring' as const, stiffness: 400, damping: 32 };

export const AiDashboard: React.FC = () => {
  const {
    config,
    configLoading,
    togglingBubble,
    dailyPromptsStatus,
    dailyPromptsLoading,
    togglingDailyPrompts,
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
    logsTotal,
    logsLoading,
    toggleGlobalBubble,
    toggleDailyPrompts,
    fetchConfig,
    fetchAnalytics,
    fetchLogs,
    clearMockLogs,
    exportCsv,
  } = useAiAdminContext();

  const areaGradId = useId().replace(/:/g, '');

  const [menuOpen, setMenuOpen] = useState(false);
  const [clearMockConfirmOpen, setClearMockConfirmOpen] = useState(false);
  const [clearingMock, setClearingMock] = useState(false);

  const [modelSheetOpen, setModelSheetOpen] = useState(false);
  const [dailyTagsSheetOpen, setDailyTagsSheetOpen] = useState(false);
  const [qualitySheetOpen, setQualitySheetOpen] = useState(false);
  const [quotaSheetOpen, setQuotaSheetOpen] = useState(false);
  const [logsSheetState, setLogsSheetState] = useState<{
    open: boolean;
    initialSearch?: string;
  }>({ open: false });
  const [inspectUserId, setInspectUserId] = useState<string | null>(null);
  const [showAllUsers, setShowAllUsers] = useState(false);

  const mockCount = config?.mockLogCount ?? analytics?.mockLogCount ?? 0;
  const hasMockLogs = mockCount > 0;

  const summary = analytics?.summary;
  const totalCalls = summary?.totalCalls ?? 0;
  const completedCalls = summary?.completedCalls ?? 0;
  const errorCalls = summary?.errorCalls ?? 0;
  const avgDurationMs = summary?.avgDurationMs ?? 0;
  const avgTtftMs = summary?.avgTtftMs ?? 0;
  const thinkingPct =
    summary && summary.totalCalls > 0
      ? Math.round((summary.thinkingCalls / summary.totalCalls) * 100)
      : 0;
  const successRateLabel =
    totalCalls > 0 ? `${Math.round((completedCalls / totalCalls) * 100)}%` : '0%';
  const estCost = summary?.estimatedCostCny ?? 0;
  const costFormatted = estCost < 10 ? estCost.toFixed(3) : estCost.toFixed(2);

  const isStatsLoading = analyticsLoading && !analytics;

  // Trend chart geometry (safe for length === 0, 1, or N)
  const trendPoints = analytics?.trend ?? [];
  const trendCount = trendPoints.length;
  const svgW = 360;
  const padX = 16;
  const plotTop = 14;
  const plotBottom = 98;
  const plotH = plotBottom - plotTop;
  const labelY = 118;
  const usableW = svgW - padX * 2;
  const safeMax = Math.max(1, maxTrendVal);

  const chartNodes = useMemo(() => {
    return trendPoints.map((pt, idx) => {
      const val = chartMetric === 'tokens' ? pt.totalTokens : pt.calls;
      const x =
        trendCount <= 1 ? padX + usableW / 2 : padX + (idx / (trendCount - 1)) * usableW;
      const ratio = Math.min(1, Math.max(0, val / safeMax));
      const y = plotBottom - ratio * plotH;
      return { pt, val, x, y };
    });
  }, [chartMetric, padX, plotBottom, plotH, safeMax, trendCount, trendPoints, usableW]);

  const linePath = useMemo(() => {
    if (chartNodes.length < 2) return '';
    return chartNodes
      .map((node, i) => `${i === 0 ? 'M' : 'L'} ${node.x.toFixed(2)} ${node.y.toFixed(2)}`)
      .join(' ');
  }, [chartNodes]);

  const areaPath = useMemo(() => {
    if (chartNodes.length < 2 || !linePath) return '';
    const firstX = chartNodes[0].x.toFixed(2);
    const lastX = chartNodes[chartNodes.length - 1].x.toFixed(2);
    return `${linePath} L ${lastX} ${plotBottom} L ${firstX} ${plotBottom} Z`;
  }, [chartNodes, linePath, plotBottom]);

  // Leaderboard users & relative bar reference
  const rankedUsers = analytics?.users ?? [];
  const displayedUsers = showAllUsers ? rankedUsers : rankedUsers.slice(0, 5);
  const topRankValue = useMemo(() => {
    if (rankedUsers.length === 0) return 1;
    const maxVal = Math.max(
      ...rankedUsers.map((u) => (sortBy === 'calls' ? u.calls : u.totalTokens)),
    );
    return Math.max(1, maxVal);
  }, [rankedUsers, sortBy]);

  // Entry 4-grid summaries
  const modelSummaryText =
    configLoading && !config
      ? '读取中…'
      : config?.configured
        ? `已配置 · ${config.model}`
        : '未配置密钥';

  const dailyTagsSummaryText =
    configLoading && !config
      ? '读取中…'
      : !config?.dailyCommentPromptsEnabled
        ? '已关闭'
        : dailyPromptsLoading && !dailyPromptsStatus
          ? '读取中…'
          : dailyPromptsStatus?.pack.source === 'ai'
            ? dailyPromptsStatus.generatedDateKey === dailyPromptsStatus.todayDateKey
              ? '今日已更新'
              : `沿用 ${dailyPromptsStatus.generatedDateKey ?? ''}`.trim()
            : '静态词库';

  const quotaSummaryText =
    configLoading && !config
      ? '读取中…'
      : config
        ? `${
            config.governance.dailyRequestLimitPerUser > 0
              ? `${config.governance.dailyRequestLimitPerUser}次/日`
              : '次数不限'
          } · ¥${config.governance.inputPricePerMillionCny}/M`
        : '未加载';

  const logsSummaryText =
    logsLoading && logsTotal === 0 ? '读取中…' : `共 ${logsTotal} 条`;

  const handleConfirmClearMock = async () => {
    setClearingMock(true);
    try {
      const ok = await clearMockLogs();
      if (ok) {
        setClearMockConfirmOpen(false);
      }
    } finally {
      setClearingMock(false);
    }
  };

  return (
    <div className="px-3 pt-2 pb-6 space-y-3.5 tabular-nums">
      {/* 1. Status Bar Card */}
      <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3.5">
        {/* Top Row: Model Chip + Overflow Menu */}
        <div className="flex items-center justify-between gap-2">
          <motion.button
            type="button"
            whileTap={{ scale: 0.97 }}
            transition={SPRING_TRANSITION}
            onClick={() => setModelSheetOpen(true)}
            className="inline-flex items-center gap-2 min-w-0 max-w-[78%] px-3 py-1.5 rounded-full bg-[#FAFBFD] border border-[#E6E8EC] hover:bg-[#F1F3F6] transition-colors"
          >
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full shrink-0 ${
                configLoading && !config
                  ? 'bg-[#9CA3AF] animate-pulse'
                  : config?.configured
                    ? 'bg-[#10B981]'
                    : 'bg-[#C60100]'
              }`}
            />
            <span className="text-[12.5px] font-bold text-[#141518] font-mono truncate">
              {configLoading && !config
                ? '读取模型…'
                : config?.configured
                  ? config.model
                  : '未配置'}
            </span>
            <ChevronRight className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" aria-hidden="true" />
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.94 }}
            transition={SPRING_TRANSITION}
            onClick={() => setMenuOpen(true)}
            aria-label="统计选项与操作"
            className="w-8 h-8 rounded-full bg-[#FAFBFD] border border-[#E6E8EC] flex items-center justify-center text-[#141518] hover:bg-[#F1F3F6] shrink-0 transition-colors"
          >
            <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
          </motion.button>
        </div>

        {/* Bottom Two Real Backend Switches */}
        <div className="divide-y divide-[#E6E8EC]/70 border-t border-[#E6E8EC]/70 pt-1">
          <div className="py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13.5px] font-bold text-[#141518]">全站 AI 入口</p>
              <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">
                {config?.bubbleEnabled
                  ? '顶部 AI 球探入口对成员开放'
                  : '已全局隐藏全站顶部 AI 入口'}
              </p>
            </div>
            <Toggle
              checked={Boolean(config?.bubbleEnabled)}
              disabled={configLoading || togglingBubble || !config}
              loading={togglingBubble}
              ariaLabel="全站 AI 入口"
              size="sm"
              onChange={() => void toggleGlobalBubble()}
            />
          </div>

          <div className="pt-2.5 pb-0.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13.5px] font-bold text-[#141518]">每日热词</p>
              <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">
                {config?.dailyCommentPromptsEnabled
                  ? '每日 0 点自动刷新热词与称号'
                  : '当前使用本地 1,000+ 静态词库'}
              </p>
            </div>
            <Toggle
              checked={Boolean(config?.dailyCommentPromptsEnabled)}
              disabled={configLoading || togglingDailyPrompts || !config}
              loading={togglingDailyPrompts}
              ariaLabel="每日热词"
              size="sm"
              onChange={() => void toggleDailyPrompts()}
            />
          </div>
        </div>
      </section>

      {/* 2. Period Switcher + Stepper */}
      <section className="space-y-2">
        <PillTabs<AiUsagePeriod>
          options={PERIOD_OPTIONS}
          value={period}
          onChange={(next) => {
            setPeriod(next);
            setOffset(0);
          }}
          layoutId="ai-period-tabs"
          ariaLabel="AI 统计周期"
          variant="red"
          fullWidth
        />

        <div className="h-10 px-1.5 rounded-[16px] bg-white shadow-[0_2px_10px_rgba(20,21,24,0.04)] border border-[#E6E8EC]/60 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setOffset((o) => o - 1)}
            aria-label="上一周期"
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#141518] hover:bg-[#F1F3F6] active:opacity-50 transition-colors"
          >
            <ChevronLeft className="w-4.5 h-4.5" strokeWidth={2.2} aria-hidden="true" />
          </button>

          <span className="text-[13px] font-bold text-[#141518] tabular-nums truncate">
            {analytics?.periodLabel ?? '加载中…'}
          </span>

          <button
            type="button"
            disabled={offset >= 0}
            onClick={() => setOffset((o) => Math.min(0, o + 1))}
            aria-label="下一周期"
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#141518] hover:bg-[#F1F3F6] active:opacity-50 disabled:text-[#D1D5DB] disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors"
          >
            <ChevronRight className="w-4.5 h-4.5" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Empty/Error State if analytics failed to load */}
      {!analytics && !analyticsLoading ? (
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-6 text-center space-y-3">
          <p className="text-[13.5px] text-[#6B7280]">暂无统计数据</p>
          <button
            type="button"
            onClick={() => void fetchAnalytics()}
            className="px-4 py-2 rounded-full bg-[#FEF2F2] text-[13px] font-semibold text-[#C60100] active:opacity-60 transition-opacity"
          >
            重新加载
          </button>
        </section>
      ) : (
        <>
          {/* 3. 4 StatTiles (2x2 Grid) */}
          <section className="grid grid-cols-2 gap-3" aria-label="AI 核心用量指标">
            <StatTile
              label="调用"
              value={totalCalls}
              delta={`成 ${completedCalls} · 败 ${errorCalls}`}
              loading={isStatsLoading}
            />
            <StatTile
              label="Token"
              value={formatTokens(summary?.totalTokens ?? 0)}
              delta={`预估 ¥${costFormatted}`}
              accent
              loading={isStatsLoading}
            />
            <StatTile
              label="成功率"
              value={successRateLabel}
              delta={`均 ${(avgDurationMs / 1000).toFixed(1)}s · 首字 ${avgTtftMs}ms`}
              loading={isStatsLoading}
            />
            <StatTile
              label="活跃"
              value={summary?.activeUsers ?? 0}
              delta={`思考 ${thinkingPct}%`}
              loading={isStatsLoading}
            />
          </section>

          {/* 4. Trend Card (Pure SVG Hupu Red Area Chart + Top Prompts) */}
          <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[14.5px] font-bold text-[#141518]">消耗趋势</h3>
                {selectedTrendPoint ? (
                  <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate tabular-nums">
                    {selectedTrendPoint.label} · {selectedTrendPoint.calls}次 ·{' '}
                    {formatTokens(selectedTrendPoint.totalTokens)} Token
                  </p>
                ) : (
                  <p className="text-[11.5px] text-[#6B7280] mt-0.5">统计周期内走势</p>
                )}
              </div>

              <PillTabs<'calls' | 'tokens'>
                options={METRIC_OPTIONS}
                value={chartMetric}
                onChange={setChartMetric}
                layoutId="ai-trend-metric-tabs"
                ariaLabel="趋势图指标切换"
                size="sm"
                variant="red"
                className="shrink-0"
              />
            </div>

            {isStatsLoading ? (
              <div className="h-[132px] w-full rounded-2xl bg-[#FAFBFD] animate-pulse" />
            ) : trendCount > 0 ? (
              <svg
                viewBox={`0 0 ${svgW} 132`}
                className="w-full h-[132px] overflow-visible select-none"
                role="group"
                aria-label="AI 消耗趋势面积图"
              >
                <defs>
                  <linearGradient id={areaGradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#C60100" stopOpacity="0.24" />
                    <stop offset="100%" stopColor="#C60100" stopOpacity="0.01" />
                  </linearGradient>
                </defs>

                {/* Horizontal dashed gridlines */}
                {[plotTop, plotTop + plotH / 2, plotBottom].map((yPos, idx) => (
                  <line
                    key={idx}
                    x1={padX}
                    y1={yPos}
                    x2={svgW - padX}
                    y2={yPos}
                    stroke="#E6E8EC"
                    strokeWidth={1}
                    strokeDasharray="3 3"
                  />
                ))}

                {/* Multi-point Area & Line */}
                {trendCount >= 2 && areaPath && (
                  <path d={areaPath} fill={`url(#${areaGradId})`} />
                )}
                {trendCount >= 2 && linePath && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke="#C60100"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {/* Single-point safe fallback visual (no divide-by-zero / NaN) */}
                {trendCount === 1 && chartNodes[0] && (
                  <>
                    <rect
                      x={chartNodes[0].x - 14}
                      y={chartNodes[0].y}
                      width={28}
                      height={Math.max(2, plotBottom - chartNodes[0].y)}
                      rx={6}
                      fill={`url(#${areaGradId})`}
                    />
                    <line
                      x1={chartNodes[0].x - 14}
                      y1={chartNodes[0].y}
                      x2={chartNodes[0].x + 14}
                      y2={chartNodes[0].y}
                      stroke="#C60100"
                      strokeWidth={2.2}
                      strokeLinecap="round"
                    />
                  </>
                )}

                {/* Nodes, selected vertical guide, labels, and hit targets */}
                {chartNodes.map((node, idx) => {
                  const isSelected = selectedTrendPoint?.bucketKey === node.pt.bucketKey;
                  const hitLeft =
                    trendCount <= 1
                      ? 0
                      : idx === 0
                        ? 0
                        : (chartNodes[idx - 1].x + node.x) / 2;
                  const hitRight =
                    trendCount <= 1
                      ? svgW
                      : idx === trendCount - 1
                        ? svgW
                        : (node.x + chartNodes[idx + 1].x) / 2;
                  const hitWidth = Math.max(12, hitRight - hitLeft);

                  return (
                    <g key={node.pt.bucketKey}>
                      {isSelected && (
                        <>
                          <line
                            x1={node.x}
                            y1={plotTop}
                            x2={node.x}
                            y2={plotBottom}
                            stroke="#C60100"
                            strokeOpacity="0.28"
                            strokeWidth={1}
                            strokeDasharray="2.5 2.5"
                          />
                          <circle
                            cx={node.x}
                            cy={node.y}
                            r={8}
                            fill="#C60100"
                            fillOpacity="0.16"
                          />
                        </>
                      )}

                      <circle
                        cx={node.x}
                        cy={node.y}
                        r={isSelected ? 4.2 : 2.4}
                        fill={isSelected ? '#C60100' : '#FFFFFF'}
                        stroke="#C60100"
                        strokeWidth={isSelected ? 2 : 1.5}
                      />

                      <text
                        x={node.x}
                        y={labelY}
                        textAnchor="middle"
                        fontSize={trendCount >= 12 ? 8.5 : 9.5}
                        fontWeight={isSelected ? 700 : 500}
                        fill={isSelected ? '#C60100' : '#6B7280'}
                        style={{ fontVariantNumeric: 'tabular-nums' }}
                      >
                        {node.pt.shortLabel}
                      </text>

                      <rect
                        x={hitLeft}
                        y={0}
                        width={hitWidth}
                        height={132}
                        fill="transparent"
                        role="button"
                        tabIndex={0}
                        aria-label={`${node.pt.label}：${node.pt.calls}次，${node.pt.totalTokens} Token`}
                        onClick={() => setSelectedTrendKey(node.pt.bucketKey)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedTrendKey(node.pt.bucketKey);
                          }
                        }}
                        className="cursor-pointer outline-none"
                      />
                    </g>
                  );
                })}
              </svg>
            ) : (
              <p className="text-[12.5px] text-[#6B7280] text-center py-8">暂无趋势数据</p>
            )}

            {/* Hot Prompt Tags */}
            {analytics && analytics.topPrompts.length > 0 && (
              <div className="pt-3 border-t border-[#E6E8EC]/70 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-bold text-[#141518]">热门提问方向</span>
                  <span className="text-[11px] text-[#6B7280]">点击筛选调用日志</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {analytics.topPrompts.map((tp) => (
                    <motion.button
                      key={tp.tag}
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      transition={SPRING_TRANSITION}
                      onClick={() =>
                        setLogsSheetState({ open: true, initialSearch: tp.tag })
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FAFBFD] hover:bg-[#FEF2F2] border border-[#E6E8EC] hover:border-[#C60100]/30 text-[12px] font-semibold text-[#141518] transition-colors"
                    >
                      <span>{tp.tag}</span>
                      <span className="text-[11px] font-bold text-[#C60100] tabular-nums">
                        {tp.calls}次
                      </span>
                    </motion.button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* 5. Player / Member Leaderboard ("得分榜") */}
          <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-[14.5px] font-bold text-[#141518]">得分榜</h3>
                <span className="px-2 py-0.5 rounded-full bg-[#F1F3F6] text-[11px] font-bold text-[#6B7280] tabular-nums">
                  {rankedUsers.length} 人
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  setSortBy((prev) =>
                    prev === 'tokens' ? 'calls' : prev === 'calls' ? 'recent' : 'tokens',
                  )
                }
                aria-label={`当前排序：${SORT_LABELS[sortBy]}，点击切换`}
                className="px-2.5 py-1 rounded-full bg-[#FEF2F2] text-[11.5px] font-semibold text-[#C60100] active:opacity-70 transition-opacity shrink-0"
              >
                {SORT_LABELS[sortBy]}
              </button>
            </div>

            {/* Quick Search */}
            <div className="relative flex items-center">
              <Search
                className="w-4 h-4 text-[#9CA3AF] absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="筛选成员昵称、账号或球号"
                aria-label="筛选成员用量排行"
                className="w-full h-9 pl-9 pr-14 rounded-full bg-[#FAFBFD] border border-[#E6E8EC] text-[12.5px] text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#C60100] focus:bg-white transition-colors"
              />
              {userSearch.length > 0 && (
                <button
                  type="button"
                  onClick={() => setUserSearch('')}
                  className="absolute right-2 px-2 py-0.5 rounded-full bg-[#F1F3F6] text-[11px] font-semibold text-[#6B7280] hover:text-[#141518]"
                >
                  清空
                </button>
              )}
            </div>

            {isStatsLoading ? (
              <div className="space-y-2.5 pt-1">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="flex items-center gap-3 py-1.5">
                    <div className="w-5 h-5 rounded bg-[#F1F3F6] animate-pulse shrink-0" />
                    <div className="w-11 h-11 rounded-xl bg-[#F1F3F6] animate-pulse shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3.5 w-28 rounded bg-[#F1F3F6] animate-pulse" />
                      <div className="h-2 w-full rounded-full bg-[#F1F3F6] animate-pulse" />
                    </div>
                  </div>
                ))}
              </div>
            ) : rankedUsers.length === 0 ? (
              <div className="py-6 text-center space-y-2.5">
                <p className="text-[13px] text-[#6B7280]">
                  {userSearch.trim() ? '未找到匹配的成员记录' : '当前周期内暂无 AI 使用记录'}
                </p>
                {userSearch.trim() && (
                  <button
                    type="button"
                    onClick={() => setUserSearch('')}
                    className="px-3.5 py-1.5 rounded-full bg-[#FEF2F2] text-[12px] font-semibold text-[#C60100]"
                  >
                    重置搜索
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[#E6E8EC]/60">
                {displayedUsers.map((u, idx) => {
                  const isTopThree = idx < 3;
                  const metricVal = sortBy === 'calls' ? u.calls : u.totalTokens;
                  const barPct =
                    metricVal > 0
                      ? Math.max(8, Math.min(100, Math.round((metricVal / topRankValue) * 100)))
                      : 0;

                  if (isTopThree) {
                    const rankColor =
                      idx === 0
                        ? 'text-[#C60100]'
                        : idx === 1
                          ? 'text-[#141518]'
                          : 'text-[#6B7280]';

                    return (
                      <motion.button
                        key={u.userId}
                        type="button"
                        whileTap={{ scale: 0.985 }}
                        transition={SPRING_TRANSITION}
                        onClick={() => setInspectUserId(u.userId)}
                        className="w-full py-3 first:pt-1 flex items-center gap-3 text-left hover:bg-[#FAFBFD] -mx-1 px-1 rounded-xl transition-colors"
                      >
                        <span
                          className={`w-5 text-center text-[20px] leading-none font-black tabular-nums italic shrink-0 ${rankColor}`}
                        >
                          {idx + 1}
                        </span>

                        <PlayerAvatar
                          nickname={u.nickname}
                          jerseyNumber={u.jerseyNumber}
                          avatarBg={u.avatarBg}
                          avatarPreset={u.avatarPreset}
                          role={u.role}
                          isSystemAdmin={u.role === 'super_admin' && u.jerseyNumber === '--'}
                          size="md"
                        />

                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 min-w-0">
                              <span className="text-[14px] font-bold text-[#141518] truncate">
                                {u.nickname}
                              </span>
                              {u.disabled && (
                                <span className="px-1.5 py-0.5 rounded-full bg-[#FEF2F2] text-[#C60100] text-[10px] font-semibold leading-none shrink-0">
                                  已停用
                                </span>
                              )}
                            </span>

                            <span className="text-[14px] font-black tabular-nums italic text-[#141518] shrink-0">
                              {sortBy === 'calls'
                                ? `${u.calls} 次`
                                : formatTokens(u.totalTokens)}
                            </span>
                          </div>

                          {/* Red Progress Bar relative to #1 */}
                          <div className="h-1.5 w-full rounded-full bg-[#F1F3F6] overflow-hidden">
                            <motion.div
                              initial={{ width: 0 }}
                              animate={{ width: `${barPct}%` }}
                              transition={SPRING_TRANSITION}
                              className={`h-full rounded-full ${
                                idx === 0
                                  ? 'bg-gradient-to-r from-[#C60100] to-[#EF4444]'
                                  : 'bg-[#C60100]/75'
                              }`}
                            />
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-[#6B7280] tabular-nums">
                            <span>
                              {u.calls}次 · {formatTokens(u.totalTokens)} Token
                            </span>
                            <span>¥{u.estimatedCostCny.toFixed(4)}</span>
                          </div>
                        </div>

                        <ChevronRight
                          className="w-4 h-4 text-[#9CA3AF] shrink-0"
                          aria-hidden="true"
                        />
                      </motion.button>
                    );
                  }

                  // Compact rows for rank 4+
                  return (
                    <motion.button
                      key={u.userId}
                      type="button"
                      whileTap={{ scale: 0.985 }}
                      transition={SPRING_TRANSITION}
                      onClick={() => setInspectUserId(u.userId)}
                      className="w-full py-2.5 flex items-center gap-2.5 text-left hover:bg-[#FAFBFD] -mx-1 px-1 rounded-xl transition-colors"
                    >
                      <span className="w-5 text-center text-[13px] font-black tabular-nums italic text-[#6B7280] shrink-0">
                        {idx + 1}
                      </span>

                      <PlayerAvatar
                        nickname={u.nickname}
                        jerseyNumber={u.jerseyNumber}
                        avatarBg={u.avatarBg}
                        avatarPreset={u.avatarPreset}
                        role={u.role}
                        isSystemAdmin={u.role === 'super_admin' && u.jerseyNumber === '--'}
                        size="sm"
                      />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[13px] font-semibold text-[#141518] truncate">
                            {u.nickname}
                          </span>
                          {u.disabled && (
                            <span className="px-1.5 py-0.5 rounded-full bg-[#FEF2F2] text-[#C60100] text-[10px] font-semibold leading-none shrink-0">
                              已停用
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#6B7280] truncate">
                          {u.calls}次 · ¥{u.estimatedCostCny.toFixed(4)}
                        </p>
                      </div>

                      <div className="inline-flex items-center gap-1 shrink-0">
                        <span className="text-[13px] font-bold text-[#141518] tabular-nums">
                          {formatTokens(u.totalTokens)}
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

            {rankedUsers.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllUsers((prev) => !prev)}
                className="w-full h-9 rounded-full bg-[#FAFBFD] hover:bg-[#F1F3F6] border border-[#E6E8EC] text-[12.5px] font-semibold text-[#141518] transition-colors"
              >
                {showAllUsers ? '收起榜单' : `查看全部 (${rankedUsers.length})`}
              </button>
            )}
          </section>
        </>
      )}

      {/* 6. 2x2 Feature Entry Grid */}
      <section className="grid grid-cols-2 gap-3" aria-label="AI 管理功能入口">
        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          transition={SPRING_TRANSITION}
          onClick={() => setModelSheetOpen(true)}
          className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-3.5 text-left flex flex-col justify-between gap-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="w-8 h-8 rounded-xl bg-[#FEF2F2] text-[#C60100] inline-flex items-center justify-center">
              <KeyRound className="w-4 h-4" aria-hidden="true" />
            </span>
            <ChevronRight className="w-4 h-4 text-[#9CA3AF]" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[13.5px] font-bold text-[#141518]">模型与密钥</p>
            <p
              className={`text-[11.5px] mt-0.5 truncate ${
                config && !config.configured ? 'text-[#C60100] font-semibold' : 'text-[#6B7280]'
              }`}
            >
              {modelSummaryText}
            </p>
          </div>
        </motion.button>

        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          transition={SPRING_TRANSITION}
          onClick={() => setDailyTagsSheetOpen(true)}
          className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-3.5 text-left flex flex-col justify-between gap-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="w-8 h-8 rounded-xl bg-orange-50 text-orange-600 inline-flex items-center justify-center">
              <Flame className="w-4 h-4" aria-hidden="true" />
            </span>
            <ChevronRight className="w-4 h-4 text-[#9CA3AF]" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[13.5px] font-bold text-[#141518]">每日热词</p>
            <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">{dailyTagsSummaryText}</p>
          </div>
        </motion.button>

        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          transition={SPRING_TRANSITION}
          onClick={() => setQuotaSheetOpen(true)}
          className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-3.5 text-left flex flex-col justify-between gap-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="w-8 h-8 rounded-xl bg-[#F1F3F6] text-[#141518] inline-flex items-center justify-center">
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
            </span>
            <ChevronRight className="w-4 h-4 text-[#9CA3AF]" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[13.5px] font-bold text-[#141518]">配额计价</p>
            <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">{quotaSummaryText}</p>
          </div>
        </motion.button>

        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          transition={SPRING_TRANSITION}
          onClick={() => setLogsSheetState({ open: true })}
          className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-3.5 text-left flex flex-col justify-between gap-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="w-8 h-8 rounded-xl bg-sky-50 text-sky-600 inline-flex items-center justify-center">
              <ScrollText className="w-4 h-4" aria-hidden="true" />
            </span>
            <ChevronRight className="w-4 h-4 text-[#9CA3AF]" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[13.5px] font-bold text-[#141518]">调用日志</p>
            <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">{logsSummaryText}</p>
          </div>
        </motion.button>

        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          transition={SPRING_TRANSITION}
          onClick={() => setQualitySheetOpen(true)}
          data-testid="admin-ai-quality-entry"
          className="col-span-2 bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-3.5 text-left flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#FEF2F2] text-[#C60100] inline-flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4.5 h-4.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[13.5px] font-bold text-[#141518]">内容质量与风控</p>
              <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">
                周榜锐评下架/重生成 · 全局禁用词表 · 帮写筛选监控
              </p>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0" aria-hidden="true" />
        </motion.button>
      </section>

      {/* Overflow Menu Sheet ("...") */}
      {menuOpen && (
        <BottomSheetModal
          ariaLabel="统计选项与操作"
          onClose={() => setMenuOpen(false)}
          zIndexClass="z-50"
          panelClassName="w-full max-w-[460px] max-h-[85dvh] bg-[#FAFBFD] rounded-t-[24px] sm:rounded-[24px] px-4 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl flex flex-col overflow-hidden"
        >
          <div
            data-sheet-drag-zone="true"
            className="flex items-center justify-between gap-3 px-1 pb-3 shrink-0"
          >
            <h2 className="text-[17px] font-bold text-[#141518] tracking-tight">
              统计选项与操作
            </h2>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              className="shrink-0 px-3 py-1.5 rounded-full bg-[#F1F3F6] text-[13px] font-semibold text-[#141518] active:opacity-60 transition-opacity"
            >
              关闭
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto sheet-scroll-layer space-y-3 -mx-1 px-1 pb-1 tabular-nums">
            {/* Sort Mode Switcher */}
            <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-2.5">
              <p className="text-[13px] font-bold text-[#141518]">得分榜排序方式</p>
              <PillTabs<'tokens' | 'calls' | 'recent'>
                options={SORT_OPTIONS}
                value={sortBy}
                onChange={setSortBy}
                layoutId="ai-menu-sort-tabs"
                ariaLabel="得分榜排序方式"
                variant="dark"
                fullWidth
              />
            </div>

            {/* Include Mock Data Switch (only when mockLogCount > 0) */}
            {hasMockLogs && (
              <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[14px] font-bold text-[#141518]">包含演示数据</p>
                  <p className="text-[12px] text-[#6B7280] mt-0.5">
                    当前共 {mockCount} 条预置演示日志
                  </p>
                </div>
                <Toggle
                  checked={includeMock}
                  onChange={setIncludeMock}
                  ariaLabel="包含演示数据"
                />
              </div>
            )}

            {/* Actions */}
            <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 divide-y divide-[#E6E8EC]/60 overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void exportCsv();
                }}
                className="w-full px-4 py-3.5 flex items-center gap-3 text-left text-[14px] font-semibold text-[#141518] hover:bg-[#FAFBFD] transition-colors"
              >
                <Download className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
                <span>导出 CSV 报表</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void Promise.all([fetchConfig(), fetchAnalytics(), fetchLogs(true)]);
                }}
                className="w-full px-4 py-3.5 flex items-center gap-3 text-left text-[14px] font-semibold text-[#141518] hover:bg-[#FAFBFD] transition-colors"
              >
                <RefreshCw className="w-4 h-4 text-[#141518] shrink-0" aria-hidden="true" />
                <span>刷新统计数据</span>
              </button>

              {hasMockLogs && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setClearMockConfirmOpen(true);
                  }}
                  className="w-full px-4 py-3.5 flex items-center gap-3 text-left text-[14px] font-semibold text-[#C60100] hover:bg-[#FEF2F2] transition-colors"
                >
                  <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>清空演示日志</span>
                </button>
              )}
            </div>
          </div>
        </BottomSheetModal>
      )}

      {/* Clear Mock Logs ConfirmSheet */}
      <ConfirmSheet
        open={clearMockConfirmOpen}
        onClose={() => setClearMockConfirmOpen(false)}
        title="确认清空所有演示流水？"
        description={`将删除当前 ${mockCount} 条预置演示日志，真实调用记录不受影响。`}
        confirmLabel="清空演示日志"
        cancelLabel="取消"
        destructive
        loading={clearingMock}
        zIndexClass="z-[60]"
        onConfirm={handleConfirmClearMock}
      />

      {/* 6 Bottom Sheets */}
      <AiModelSheet
        open={modelSheetOpen}
        onClose={() => setModelSheetOpen(false)}
      />

      <AiDailyTagsSheet
        open={dailyTagsSheetOpen}
        onClose={() => setDailyTagsSheetOpen(false)}
      />

      <AiQualitySheet
        open={qualitySheetOpen}
        onClose={() => setQualitySheetOpen(false)}
      />

      <AiQuotaSheet
        open={quotaSheetOpen}
        onClose={() => setQuotaSheetOpen(false)}
      />

      <AiLogsSheet
        open={logsSheetState.open}
        initialSearch={logsSheetState.initialSearch}
        onClose={() => setLogsSheetState({ open: false })}
        onOpenUser={(uid) => setInspectUserId(uid)}
      />

      <AiUserSheet
        open={Boolean(inspectUserId)}
        userId={inspectUserId}
        onClose={() => setInspectUserId(null)}
        zIndexClass={logsSheetState.open ? 'z-[60]' : 'z-50'}
      />
    </div>
  );
};
