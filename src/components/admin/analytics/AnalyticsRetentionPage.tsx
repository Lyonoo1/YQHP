import React, { useEffect } from 'react';
import { StatTile } from '../ui';
import { RetentionMatrixTable } from './AnalyticsCharts';
import { AnalyticsControls } from './AnalyticsControls';
import {
  formatCount,
  formatPercent,
  useAnalyticsAdminContext,
} from './useAnalyticsAdmin';

export interface AnalyticsRetentionPageProps {
  showControls?: boolean;
  embedded?: boolean;
  className?: string;
}

export const AnalyticsRetentionPage: React.FC<AnalyticsRetentionPageProps> = ({
  showControls = true,
  embedded = false,
  className = '',
}) => {
  const {
    retention,
    retentionLoading,
    retentionError,
    fetchRetention,
    refreshCurrent,
  } = useAnalyticsAdminContext();

  useEffect(() => {
    void fetchRetention();
  }, [fetchRetention]);

  const isInitialLoading = retentionLoading && !retention;
  const summary = retention?.summary;

  return (
    <div
      className={`${
        embedded ? '' : 'px-3 pt-2 pb-8'
      } space-y-3.5 tabular-nums ${className}`}
    >
      {showControls && (
        <AnalyticsControls
          activeSection="retention"
          periodLabel={retention?.periodLabel}
          loading={retentionLoading}
          onRefresh={() => void refreshCurrent('retention')}
        />
      )}

      {!retention && !retentionLoading ? (
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-6 text-center space-y-3">
          <p className="text-[13.5px] text-[#6B7280]">
            {retentionError ?? '暂无用户留存统计'}
          </p>
          <button
            type="button"
            onClick={() => void fetchRetention()}
            className="px-4 py-2 rounded-full bg-[#FEF2F2] text-[13px] font-semibold text-[#C60100] active:opacity-60 transition-opacity"
          >
            重新加载
          </button>
        </section>
      ) : (
        <>
          {/* Average Retention Summary */}
          <section className="grid grid-cols-2 gap-3" aria-label="平均留存率摘要">
            <StatTile
              label="平均次日留存"
              value={formatPercent(summary?.avgD1Rate)}
              delta="第 +1 日回访率"
              accent={typeof summary?.avgD1Rate === 'number' && summary.avgD1Rate >= 0.3}
              loading={isInitialLoading}
            />
            <StatTile
              label="平均 7 日留存"
              value={formatPercent(summary?.avgD7Rate)}
              delta="第 +7 日回访率"
              loading={isInitialLoading}
            />
            <StatTile
              label="平均 30 日留存"
              value={formatPercent(summary?.avgD30Rate)}
              delta="第 +30 日回访率"
              loading={isInitialLoading}
            />
            <StatTile
              label="样本新增设备"
              value={formatCount(summary?.totalNewDevices ?? 0)}
              delta={`覆盖 ${formatCount(summary?.totalCohorts ?? 0)} 个新增日`}
              loading={isInitialLoading}
            />
          </section>

          {/* Retention Cohort Matrix */}
          <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h3 className="text-[14.5px] font-bold text-[#141518]">留存矩阵</h3>
                <p className="text-[11px] text-[#6B7280] mt-0.5">
                  按新增日期统计次日 / 7日 / 30日设备回访率
                </p>
              </div>

              <div className="flex items-center gap-1.5 text-[10.5px] font-semibold shrink-0">
                <span className="px-2 py-0.5 rounded-md bg-[#DCFCE7] text-[#15803D]">
                  高留存
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#FEE2E2] text-[#B91C1C]">
                  偏低
                </span>
                <span className="px-2 py-0.5 rounded-md bg-[#FAFBFD] border border-[#E6E8EC] text-[#9CA3AF]">
                  — 未到期
                </span>
              </div>
            </div>

            <RetentionMatrixTable
              cohorts={retention?.cohorts ?? []}
              loading={isInitialLoading}
            />

            <p className="text-[11px] leading-relaxed text-[#6B7280] pt-1 border-t border-[#E6E8EC]/50">
              说明：按设备首次出现日期（Asia/Shanghai）归入新增队列；平均留存率为已到期队列的样本加权均值。
            </p>
          </section>
        </>
      )}
    </div>
  );
};
