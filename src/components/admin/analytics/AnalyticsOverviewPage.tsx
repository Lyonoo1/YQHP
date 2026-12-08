import React, { useEffect, useMemo, useState } from 'react';
import { StatTile } from '../ui';
import {
  TrendLineSvgChart,
  type TrendChartPoint,
  type TrendSeriesOption,
} from './AnalyticsCharts';
import { AnalyticsControls } from './AnalyticsControls';
import {
  formatCount,
  formatDurationMs,
  formatPercent,
  useAnalyticsAdminContext,
} from './useAnalyticsAdmin';

export type OverviewTrendMetric = 'pv' | 'uv' | 'activeUsers' | 'newDevices';

const TREND_SERIES: ReadonlyArray<TrendSeriesOption<OverviewTrendMetric>> = [
  { key: 'pv', label: 'PV', color: '#C60100' },
  { key: 'uv', label: 'UV', color: '#2563EB' },
  { key: 'activeUsers', label: '活跃用户', color: '#059669' },
  { key: 'newDevices', label: '新增设备', color: '#D97706' },
];

export interface AnalyticsOverviewPageProps {
  showControls?: boolean;
  embedded?: boolean;
  className?: string;
}

export const AnalyticsOverviewPage: React.FC<AnalyticsOverviewPageProps> = ({
  showControls = true,
  embedded = false,
  className = '',
}) => {
  const {
    overview,
    overviewLoading,
    overviewError,
    fetchOverview,
    refreshCurrent,
  } = useAnalyticsAdminContext();

  const [trendMetric, setTrendMetric] = useState<OverviewTrendMetric>('pv');

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  const isInitialLoading = overviewLoading && !overview;
  const summary = overview?.summary;

  const trendPoints = useMemo<TrendChartPoint[]>(() => {
    if (!overview?.trend) return [];
    return overview.trend.map((pt) => ({
      bucketKey: pt.bucketKey,
      label: pt.label,
      shortLabel: pt.shortLabel,
      values: {
        pv: pt.pv,
        uv: pt.uv,
        activeUsers: pt.activeUsers,
        newDevices: pt.newDevices,
      },
    }));
  }, [overview?.trend]);

  const stickinessRatio =
    summary && summary.mau > 0 ? formatPercent(summary.dau / summary.mau) : '—';

  const newDeviceShare =
    summary && summary.uv > 0 ? formatPercent(summary.newDevices / summary.uv) : '0.0%';

  return (
    <div
      className={`${
        embedded ? '' : 'px-3 pt-2 pb-8'
      } space-y-3.5 tabular-nums ${className}`}
    >
      {showControls && (
        <AnalyticsControls
          activeSection="overview"
          periodLabel={overview?.periodLabel}
          loading={overviewLoading}
          onRefresh={() => void refreshCurrent('overview')}
        />
      )}

      {!overview && !overviewLoading ? (
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-6 text-center space-y-3">
          <p className="text-[13.5px] text-[#6B7280]">
            {overviewError ?? '暂无数据概览统计'}
          </p>
          <button
            type="button"
            onClick={() => void fetchOverview()}
            className="px-4 py-2 rounded-full bg-[#FEF2F2] text-[13px] font-semibold text-[#C60100] active:opacity-60 transition-opacity"
          >
            重新加载
          </button>
        </section>
      ) : (
        <>
          {/* Core Overview StatTile Grid */}
          <section className="grid grid-cols-2 gap-3" aria-label="核心流量与行为指标">
            <StatTile
              label="浏览量 (PV)"
              value={formatCount(summary?.pv ?? 0)}
              delta={`总会话 ${formatCount(summary?.sessionCount ?? 0)} 次`}
              loading={isInitialLoading}
            />
            <StatTile
              label="访客设备 (UV)"
              value={formatCount(summary?.uv ?? 0)}
              delta={`新增 ${formatCount(summary?.newDevices ?? 0)} 台`}
              accent
              loading={isInitialLoading}
            />
            <StatTile
              label="活跃用户"
              value={formatCount(summary?.activeUsers ?? 0)}
              delta={`人均会话 ${(summary?.avgSessionsPerUser ?? 0).toFixed(2)} 次`}
              loading={isInitialLoading}
            />
            <StatTile
              label="新增设备"
              value={formatCount(summary?.newDevices ?? 0)}
              delta={`占 UV ${newDeviceShare}`}
              loading={isInitialLoading}
            />
            <StatTile
              label="人均停留时长"
              value={formatDurationMs(summary?.avgDurationMs ?? 0)}
              delta={`人均会话 ${(summary?.avgSessionsPerUser ?? 0).toFixed(2)} 次`}
              loading={isInitialLoading}
            />
            <StatTile
              label="跳出率"
              value={formatPercent(summary?.bounceRate ?? 0)}
              delta="单页即走会话占比"
              loading={isInitialLoading}
            />
          </section>

          {/* DAU / WAU / MAU Card */}
          <section
            className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3"
            aria-label="活跃规模 DAU WAU MAU"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[14.5px] font-bold text-[#141518]">日 / 周 / 月活跃规模</h3>
                <p className="text-[11px] text-[#6B7280] mt-0.5">
                  截至当前周期末去重活跃人数
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-[#FAFBFD] border border-[#E6E8EC] text-[11px] font-semibold text-[#141518] shrink-0">
                DAU/MAU {stickinessRatio}
              </span>
            </div>

            {isInitialLoading ? (
              <div className="grid grid-cols-3 gap-2.5 pt-1">
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="h-14 rounded-xl bg-[#F1F3F6] animate-pulse"
                  />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-3 divide-x divide-[#E6E8EC]/70 pt-1 text-center">
                <div className="px-1.5 min-w-0">
                  <p className="text-[11px] font-medium text-[#6B7280]">DAU (当日)</p>
                  <p className="mt-1 text-[22px] sm:text-[24px] leading-none font-black italic text-[#C60100] truncate">
                    {formatCount(summary?.dau ?? 0)}
                  </p>
                </div>
                <div className="px-1.5 min-w-0">
                  <p className="text-[11px] font-medium text-[#6B7280]">WAU (7日)</p>
                  <p className="mt-1 text-[22px] sm:text-[24px] leading-none font-black italic text-[#141518] truncate">
                    {formatCount(summary?.wau ?? 0)}
                  </p>
                </div>
                <div className="px-1.5 min-w-0">
                  <p className="text-[11px] font-medium text-[#6B7280]">MAU (30日)</p>
                  <p className="mt-1 text-[22px] sm:text-[24px] leading-none font-black italic text-[#141518] truncate">
                    {formatCount(summary?.mau ?? 0)}
                  </p>
                </div>
              </div>
            )}
          </section>

          {/* Trend SVG Line Chart */}
          <TrendLineSvgChart<OverviewTrendMetric>
            title="流量与活跃趋势"
            points={trendPoints}
            series={TREND_SERIES}
            activeSeriesKey={trendMetric}
            onActiveSeriesChange={setTrendMetric}
            loading={overviewLoading}
            renderSelectedDetail={(pt) => (
              <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-semibold text-[#141518]">{pt.label}</span>
                <span>PV {formatCount(pt.values.pv)}</span>
                <span>UV {formatCount(pt.values.uv)}</span>
                <span>活跃 {formatCount(pt.values.activeUsers)}</span>
                <span>新增 {formatCount(pt.values.newDevices)}</span>
              </span>
            )}
          />
        </>
      )}
    </div>
  );
};
