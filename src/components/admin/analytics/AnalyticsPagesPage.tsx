import React, { useEffect, useId, useMemo, useState } from 'react';
import type { TrackPageType } from '../../../shared/types';
import { PillTabs, StatTile } from '../ui';
import { HorizontalBarSvgChart, type HorizontalBarItem } from './AnalyticsCharts';
import { AnalyticsControls } from './AnalyticsControls';
import {
  formatCount,
  formatDurationMs,
  formatPercent,
  useAnalyticsAdminContext,
} from './useAnalyticsAdmin';

type PageFilterKey = 'all' | TrackPageType;
type PageRankMetric = 'pv' | 'uv';

const PAGE_TYPE_BADGE: Record<TrackPageType, { label: string; className: string }> = {
  tab: {
    label: '主Tab',
    className: 'bg-[#FEF2F2] text-[#C60100]',
  },
  sheet: {
    label: '弹窗',
    className: 'bg-[#EFF6FF] text-[#1D4ED8]',
  },
  admin: {
    label: '超管页',
    className: 'bg-[#F3F4F6] text-[#374151]',
  },
};

export interface AnalyticsPagesPageProps {
  showControls?: boolean;
  embedded?: boolean;
  className?: string;
}

export const AnalyticsPagesPage: React.FC<AnalyticsPagesPageProps> = ({
  showControls = true,
  embedded = false,
  className = '',
}) => {
  const { pages, pagesLoading, pagesError, includeAdminPages, fetchPages, refreshCurrent } =
    useAnalyticsAdminContext();

  const uid = useId().replace(/:/g, '');
  const [pageTypeFilter, setPageTypeFilter] = useState<PageFilterKey>('all');
  const [rankMetric, setRankMetric] = useState<PageRankMetric>('pv');
  const [showAllChart, setShowAllChart] = useState(false);

  useEffect(() => {
    void fetchPages();
  }, [fetchPages]);

  useEffect(() => {
    if (!includeAdminPages && pageTypeFilter === 'admin') {
      setPageTypeFilter('all');
      setShowAllChart(false);
    }
  }, [includeAdminPages, pageTypeFilter]);

  const allPages = pages?.pages ?? [];

  const typeCounts = useMemo(() => {
    const counts = { all: allPages.length, tab: 0, sheet: 0, admin: 0 };
    for (const item of allPages) {
      counts[item.pageType] += 1;
    }
    return counts;
  }, [allPages]);

  const pageTypeOptions = useMemo(() => {
    const base: Array<{ value: PageFilterKey; label: string; badge: number }> = [
      { value: 'all', label: '全部', badge: typeCounts.all },
      { value: 'tab', label: '主 Tab', badge: typeCounts.tab },
      { value: 'sheet', label: '弹窗', badge: typeCounts.sheet },
    ];
    if (includeAdminPages) {
      base.push({ value: 'admin', label: '超管页', badge: typeCounts.admin });
    }
    return base;
  }, [includeAdminPages, typeCounts.admin, typeCounts.all, typeCounts.sheet, typeCounts.tab]);

  const filteredPages = useMemo(() => {
    const list =
      pageTypeFilter === 'all'
        ? allPages
        : allPages.filter((item) => item.pageType === pageTypeFilter);
    return [...list].sort((a, b) =>
      rankMetric === 'uv'
        ? b.uv - a.uv || b.pv - a.pv || a.page.localeCompare(b.page)
        : b.pv - a.pv || b.uv - a.uv || a.page.localeCompare(b.page),
    );
  }, [allPages, pageTypeFilter, rankMetric]);

  const filteredPvSum = useMemo(
    () => filteredPages.reduce((sum, item) => sum + item.pv, 0),
    [filteredPages],
  );

  const chartItems = useMemo<HorizontalBarItem[]>(() => {
    const slice = showAllChart ? filteredPages : filteredPages.slice(0, 8);
    const denom = rankMetric === 'uv' ? pages?.totalUv ?? 0 : pages?.totalPv ?? 0;
    return slice.map((item) => {
      const value = rankMetric === 'uv' ? item.uv : item.pv;
      const pct = denom > 0 ? Math.min(100, (value / denom) * 100) : undefined;
      return {
        key: item.page,
        label: item.label,
        badge: PAGE_TYPE_BADGE[item.pageType].label,
        value,
        valueLabel: `${formatCount(value)} ${rankMetric.toUpperCase()}`,
        percent: pct,
        subLabel: `停留 ${formatDurationMs(item.avgDurationMs)} · 跳出 ${formatPercent(item.bounceRate)}`,
      };
    });
  }, [filteredPages, pages?.totalPv, pages?.totalUv, rankMetric, showAllChart]);

  const isInitialLoading = pagesLoading && !pages;

  return (
    <div
      className={`${
        embedded ? '' : 'px-3 pt-2 pb-8'
      } space-y-3.5 tabular-nums ${className}`}
    >
      {showControls && (
        <AnalyticsControls
          activeSection="pages"
          periodLabel={pages?.periodLabel}
          loading={pagesLoading}
          onRefresh={() => void refreshCurrent('pages')}
        />
      )}

      {/* Page Type Filter */}
      <PillTabs<PageFilterKey>
        options={pageTypeOptions}
        value={pageTypeFilter}
        onChange={(next) => {
          setPageTypeFilter(next);
          setShowAllChart(false);
        }}
        layoutId={`analytics-page-type-${uid}`}
        ariaLabel="页面类型筛选"
        size="sm"
        variant="dark"
        fullWidth
        className="[&_[role=tab]]:!px-1.5"
      />

      {!pages && !pagesLoading ? (
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-6 text-center space-y-3">
          <p className="text-[13.5px] text-[#6B7280]">
            {pagesError ?? '暂无页面分析统计'}
          </p>
          <button
            type="button"
            onClick={() => void fetchPages()}
            className="px-4 py-2 rounded-full bg-[#FEF2F2] text-[13px] font-semibold text-[#C60100] active:opacity-60 transition-opacity"
          >
            重新加载
          </button>
        </section>
      ) : (
        <>
          {/* Overview Summary Cards */}
          <section className="grid grid-cols-2 gap-3" aria-label="页面访问总览">
            <StatTile
              label="总 PV"
              value={formatCount(pages?.totalPv ?? 0)}
              delta={
                pageTypeFilter === 'all'
                  ? `活跃页面 ${filteredPages.length} 个`
                  : `当前筛选 ${formatCount(filteredPvSum)} PV`
              }
              loading={isInitialLoading}
            />
            <StatTile
              label="总 UV (设备)"
              value={formatCount(pages?.totalUv ?? 0)}
              delta={`筛选列表 ${filteredPages.length} 页`}
              accent
              loading={isInitialLoading}
            />
          </section>

          {/* Top Pages Horizontal Bar Chart */}
          <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[14.5px] font-bold text-[#141518]">热门页面排行</h3>
                <p className="text-[11px] text-[#6B7280] mt-0.5">
                  按页面访问量 / 独立设备数对比
                </p>
              </div>

              <PillTabs<PageRankMetric>
                options={[
                  { value: 'pv', label: 'PV' },
                  { value: 'uv', label: 'UV' },
                ]}
                value={rankMetric}
                onChange={setRankMetric}
                layoutId={`analytics-page-rank-${uid}`}
                ariaLabel="热门页面排序指标"
                size="sm"
                variant="red"
                className="shrink-0"
              />
            </div>

            <HorizontalBarSvgChart
              items={chartItems}
              loading={isInitialLoading}
              emptyText="当前筛选条件下暂无页面浏览记录"
            />

            {filteredPages.length > 8 && (
              <button
                type="button"
                onClick={() => setShowAllChart((prev) => !prev)}
                className="w-full h-9 rounded-full bg-[#FAFBFD] hover:bg-[#F1F3F6] border border-[#E6E8EC] text-[12px] font-semibold text-[#141518] transition-colors"
              >
                {showAllChart ? '收起柱图' : `展开全部 (${filteredPages.length} 页)`}
              </button>
            )}
          </section>

          {/* Per-Page Detail List */}
          <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[14.5px] font-bold text-[#141518]">页面访问明细</h3>
              <span className="px-2 py-0.5 rounded-full bg-[#F1F3F6] text-[11px] font-bold text-[#6B7280]">
                {filteredPages.length} 页
              </span>
            </div>

            {isInitialLoading ? (
              <div className="space-y-3">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="h-20 rounded-2xl bg-[#FAFBFD] animate-pulse" />
                ))}
              </div>
            ) : filteredPages.length === 0 ? (
              <p className="text-[12.5px] text-[#6B7280] text-center py-6">
                当前筛选下暂无页面访问数据
              </p>
            ) : (
              <div className="divide-y divide-[#E6E8EC]/60">
                {filteredPages.map((item) => {
                  const badge = PAGE_TYPE_BADGE[item.pageType];
                  return (
                    <div key={item.page} className="py-3 first:pt-1 last:pb-1 space-y-2">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          <span className="text-[13.5px] font-bold text-[#141518] truncate">
                            {item.label}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold leading-none shrink-0 ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-[#9CA3AF] truncate max-w-[120px] shrink-0">
                          {item.page}
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-1.5 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC]/50 px-2.5 py-2 text-center">
                        <div className="min-w-0">
                          <p className="text-[10px] text-[#6B7280]">PV</p>
                          <p className="text-[13px] font-bold text-[#141518] truncate">
                            {formatCount(item.pv)}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] text-[#6B7280]">UV</p>
                          <p className="text-[13px] font-bold text-[#C60100] truncate">
                            {formatCount(item.uv)}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] text-[#6B7280]">平均停留</p>
                          <p className="text-[13px] font-bold text-[#141518] truncate">
                            {formatDurationMs(item.avgDurationMs)}
                          </p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] text-[#6B7280]">跳出率</p>
                          <p className="text-[13px] font-bold text-[#141518] truncate">
                            {formatPercent(item.bounceRate)}
                          </p>
                        </div>
                      </div>

                      {item.topReferrers.length > 0 && (
                        <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                          <span className="text-[11px] font-medium text-[#6B7280] shrink-0">
                            Top 来源：
                          </span>
                          {item.topReferrers.slice(0, 3).map((ref) => (
                            <span
                              key={`${item.page}-${ref.page}`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F1F3F6] text-[11px] font-medium text-[#141518]"
                            >
                              <span className="truncate max-w-[110px]">{ref.label}</span>
                              <span className="text-[#6B7280] font-bold">
                                {formatCount(ref.count)}
                              </span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
