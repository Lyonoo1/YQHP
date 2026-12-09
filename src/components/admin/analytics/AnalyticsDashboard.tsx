import React, { useId, useState } from 'react';
import { PillTabs, Toggle } from '../ui';
import { AnalyticsControls } from './AnalyticsControls';
import { AnalyticsEnvPage } from './AnalyticsEnvPage';
import { AnalyticsFeaturesPage } from './AnalyticsFeaturesPage';
import { AnalyticsMembersPage } from './AnalyticsMembersPage';
import { AnalyticsOverviewPage } from './AnalyticsOverviewPage';
import { AnalyticsPagesPage } from './AnalyticsPagesPage';
import { AnalyticsRetentionPage } from './AnalyticsRetentionPage';
import { type AnalyticsSectionKey, useAnalyticsAdminContext } from './useAnalyticsAdmin';

const SECTION_OPTIONS: ReadonlyArray<{ value: AnalyticsSectionKey; label: string }> = [
  { value: 'overview', label: '概览' },
  { value: 'pages', label: '页面' },
  { value: 'features', label: '功能' },
  { value: 'members', label: '人员' },
  { value: 'retention', label: '留存' },
  { value: 'env', label: '环境' },
];

export interface AnalyticsDashboardProps {
  defaultSection?: AnalyticsSectionKey;
  section?: AnalyticsSectionKey;
  onSectionChange?: (next: AnalyticsSectionKey) => void;
  className?: string;
}

export const AnalyticsDashboard: React.FC<AnalyticsDashboardProps> = ({
  defaultSection = 'overview',
  section,
  onSectionChange,
  className = '',
}) => {
  const {
    config,
    configLoading,
    togglingTracking,
    toggleTrackingEnabled,
    overview,
    overviewLoading,
    pages,
    pagesLoading,
    features,
    featuresLoading,
    members,
    membersLoading,
    retention,
    retentionLoading,
    env,
    envLoading,
    refreshCurrent,
  } = useAnalyticsAdminContext();

  const uid = useId().replace(/:/g, '');
  const [internalSection, setInternalSection] = useState<AnalyticsSectionKey>(defaultSection);

  const activeSection = section ?? internalSection;
  const handleSectionChange = (next: AnalyticsSectionKey) => {
    if (section === undefined) {
      setInternalSection(next);
    }
    onSectionChange?.(next);
  };

  const trackingEnabled = Boolean(config?.trackingEnabled);
  const retentionDays = config?.retentionDays ?? 90;

  const activeMeta = (() => {
    switch (activeSection) {
      case 'overview':
        return { periodLabel: overview?.periodLabel, loading: overviewLoading };
      case 'pages':
        return { periodLabel: pages?.periodLabel, loading: pagesLoading };
      case 'features':
        return { periodLabel: features?.periodLabel, loading: featuresLoading };
      case 'members':
        return { periodLabel: members?.periodLabel, loading: membersLoading };
      case 'retention':
        return { periodLabel: retention?.periodLabel, loading: retentionLoading };
      case 'env':
        return { periodLabel: env?.periodLabel, loading: envLoading };
    }
  })();

  return (
    <div className={`px-3 pt-2 pb-6 space-y-3.5 tabular-nums ${className}`}>
      {/* 1. Global Tracking Switch & Status Card */}
      <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full shrink-0 ${
                  configLoading && !config
                    ? 'bg-[#9CA3AF] animate-pulse'
                    : !config
                      ? 'bg-[#9CA3AF]'
                      : trackingEnabled
                        ? 'bg-[#10B981]'
                        : 'bg-[#C60100]'
                }`}
              />
              <h2 className="text-[14.5px] font-bold text-[#141518]">埋点采集</h2>
            </div>
            <p className="text-[11.5px] text-[#6B7280] mt-1 leading-snug">
              {configLoading && !config
                ? '正在读取埋点配置…'
                : !config
                  ? '采集配置暂未加载，请点击下方刷新重试'
                  : trackingEnabled
                    ? `全站采集中（明细保留 ${retentionDays} 天 / 日报永久）`
                    : '已暂停采集'}
            </p>
          </div>

          <Toggle
            checked={trackingEnabled}
            disabled={configLoading || togglingTracking || !config}
            loading={togglingTracking}
            ariaLabel="埋点采集"
            size="md"
            onChange={() => void toggleTrackingEnabled()}
          />
        </div>
      </section>

      {/* 2. Sub-module 6-Tab PillTabs (Single-row compact fit on 375px~480px) */}
      <PillTabs<AnalyticsSectionKey>
        options={SECTION_OPTIONS}
        value={activeSection}
        onChange={handleSectionChange}
        layoutId={`analytics-section-${uid}`}
        ariaLabel="埋点分析维度切换"
        size="sm"
        variant="red"
        fullWidth
        className="[&_[role=tab]]:!px-1 [&_[role=tab]]:text-[11.5px]"
      />

      {/* 3. Shared Controls Bar */}
      <AnalyticsControls
        activeSection={activeSection}
        periodLabel={activeMeta.periodLabel}
        loading={activeMeta.loading}
        onRefresh={() => void refreshCurrent(activeSection)}
      />

      {/* 4. Active Section Content */}
      {activeSection === 'overview' && (
        <AnalyticsOverviewPage showControls={false} embedded />
      )}
      {activeSection === 'pages' && (
        <AnalyticsPagesPage showControls={false} embedded />
      )}
      {activeSection === 'features' && (
        <AnalyticsFeaturesPage showControls={false} embedded />
      )}
      {activeSection === 'members' && (
        <AnalyticsMembersPage showControls={false} embedded />
      )}
      {activeSection === 'retention' && (
        <AnalyticsRetentionPage showControls={false} embedded />
      )}
      {activeSection === 'env' && (
        <AnalyticsEnvPage showControls={false} embedded />
      )}
    </div>
  );
};
