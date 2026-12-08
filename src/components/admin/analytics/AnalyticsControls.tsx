import React, { useId } from 'react';
import { ChevronLeft, ChevronRight, PauseCircle, RefreshCw, Shield } from 'lucide-react';
import { motion } from 'motion/react';
import { shiftShanghaiPeriod } from '../../../shared/aiAnalytics';
import { TRACK_ROLE_FILTER_OPTIONS } from '../../../shared/trackEvents';
import type { TrackPeriod, TrackRoleFilter } from '../../../shared/types';
import { PillTabs, Toggle } from '../ui';
import { type AnalyticsSectionKey, useAnalyticsAdminContext } from './useAnalyticsAdmin';

const PERIOD_OPTIONS: ReadonlyArray<{ value: TrackPeriod; label: string }> = [
  { value: 'daily', label: '日' },
  { value: 'weekly', label: '周' },
  { value: 'monthly', label: '月' },
];

const SPRING_TRANSITION = {
  type: 'spring' as const,
  stiffness: 400,
  damping: 32,
};

export interface AnalyticsControlsProps {
  activeSection: AnalyticsSectionKey;
  periodLabel?: string | null;
  loading?: boolean;
  onRefresh?: () => void;
  className?: string;
}

export const AnalyticsControls: React.FC<AnalyticsControlsProps> = ({
  activeSection,
  periodLabel,
  loading = false,
  onRefresh,
  className = '',
}) => {
  const {
    config,
    period,
    setPeriod,
    offset,
    setOffset,
    role,
    setRole,
    includeAdminPages,
    setIncludeAdminPages,
    refreshCurrent,
  } = useAnalyticsAdminContext();

  const uid = useId().replace(/:/g, '');
  const fallbackPeriodLabel = shiftShanghaiPeriod(period, offset).label;
  const displayPeriodLabel = periodLabel ?? fallbackPeriodLabel;
  const isTrackingDisabled = config?.trackingEnabled === false;
  const showAdminPagesToggle = activeSection === 'overview' || activeSection === 'pages';

  const handleRefresh = () => {
    if (onRefresh) {
      onRefresh();
    } else {
      void refreshCurrent(activeSection);
    }
  };

  return (
    <section className={`space-y-2.5 tabular-nums ${className}`} aria-label="埋点统计筛选条件">
      {/* Row 1: Period PillTabs + Refresh Button */}
      <div className="flex items-center gap-2">
        <PillTabs<TrackPeriod>
          options={PERIOD_OPTIONS}
          value={period}
          onChange={(next) => {
            setPeriod(next);
            setOffset(0);
          }}
          layoutId={`analytics-period-${uid}`}
          ariaLabel="统计时间周期"
          variant="red"
          fullWidth
          className="flex-1 min-w-0"
        />

        <motion.button
          type="button"
          whileTap={{ scale: 0.94 }}
          transition={SPRING_TRANSITION}
          onClick={handleRefresh}
          disabled={loading}
          aria-label="刷新统计数据"
          className="w-10 h-10 rounded-full bg-white shadow-[0_2px_10px_rgba(20,21,24,0.04)] border border-[#E6E8EC]/60 flex items-center justify-center text-[#141518] hover:bg-[#F1F3F6] disabled:opacity-60 transition-colors shrink-0"
        >
          <RefreshCw
            className={`w-4 h-4 ${loading ? 'animate-spin text-[#C60100]' : ''}`}
            strokeWidth={2.1}
            aria-hidden="true"
          />
        </motion.button>
      </div>

      {/* Row 2: Period Stepper */}
      <div className="h-10 px-1.5 rounded-[16px] bg-white shadow-[0_2px_10px_rgba(20,21,24,0.04)] border border-[#E6E8EC]/60 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOffset((prev) => prev - 1)}
          aria-label="上一周期"
          className="w-8 h-8 rounded-full flex items-center justify-center text-[#141518] hover:bg-[#F1F3F6] active:opacity-50 transition-colors shrink-0"
        >
          <ChevronLeft className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
        </button>

        <span className="text-[13px] font-bold text-[#141518] tabular-nums truncate">
          {displayPeriodLabel}
        </span>

        <button
          type="button"
          disabled={offset >= 0}
          onClick={() => setOffset((prev) => Math.min(0, prev + 1))}
          aria-label="下一周期"
          className="w-8 h-8 rounded-full flex items-center justify-center text-[#141518] hover:bg-[#F1F3F6] active:opacity-50 disabled:text-[#D1D5DB] disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors shrink-0"
        >
          <ChevronRight className="w-4 h-4" strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      {/* Row 3: Role Filter Horizontal Pill Bar */}
      <div
        role="radiogroup"
        aria-label="按角色筛选"
        className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
      >
        {TRACK_ROLE_FILTER_OPTIONS.map((opt) => {
          const isActive = role === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={isActive}
              onClick={() => {
                if (role !== opt.value) {
                  setRole(opt.value as TrackRoleFilter);
                }
              }}
              className={`h-8 px-3 rounded-full text-[12px] font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                isActive
                  ? 'bg-[#141518] text-white shadow-[0_1px_4px_rgba(20,21,24,0.16)]'
                  : 'bg-white border border-[#E6E8EC]/80 text-[#6B7280] hover:text-[#141518] hover:bg-[#FAFBFD]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Row 3.5: Toggle for Super Admin Pages Statistics (Overview & Pages only) */}
      {showAdminPagesToggle && (
        <div className="h-10 px-3.5 rounded-[16px] bg-white shadow-[0_2px_10px_rgba(20,21,24,0.04)] border border-[#E6E8EC]/60 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Shield className="w-3.5 h-3.5 text-[#6B7280] shrink-0" strokeWidth={2.1} aria-hidden="true" />
            <span className="text-[12.5px] font-semibold text-[#141518] truncate">
              展示超管页统计
            </span>
            <span className="text-[11px] text-[#9CA3AF] truncate hidden xs:inline sm:inline">
              {includeAdminPages ? '已计入后台页' : '已过滤后台页'}
            </span>
          </div>

          <Toggle
            checked={includeAdminPages}
            onChange={setIncludeAdminPages}
            size="sm"
            ariaLabel="展示超管页统计"
          />
        </div>
      )}

      {/* Row 4: Soft Banner When Tracking Disabled */}
      {isTrackingDisabled && (
        <div
          role="status"
          className="rounded-[16px] bg-[#FEF2F2]/85 border border-[#FECACA]/75 px-3.5 py-2.5 flex items-center gap-2 text-[12px] font-medium text-[#991B1B]"
        >
          <PauseCircle className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
          <span>埋点采集当前已关闭，仅展示历史留存数据</span>
        </div>
      )}
    </section>
  );
};
