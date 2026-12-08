import React, { useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { TRACK_MODULE_LABELS, type TrackEventModule } from '../../../shared/trackEvents';
import { PillTabs, StatTile } from '../ui';
import { HorizontalBarSvgChart, type HorizontalBarItem } from './AnalyticsCharts';
import { AnalyticsControls } from './AnalyticsControls';
import {
  formatCount,
  formatPercent,
  useAnalyticsAdminContext,
} from './useAnalyticsAdmin';

type FeaturesSubView = 'all' | 'modules' | 'clicks';

const CORE_FEATURE_MODULES: ReadonlyArray<TrackEventModule> = [
  'rating',
  'room',
  'dining',
  'ai',
  'poster',
  'auth',
  'other',
];

export interface AnalyticsFeaturesPageProps {
  showControls?: boolean;
  embedded?: boolean;
  className?: string;
}

export const AnalyticsFeaturesPage: React.FC<AnalyticsFeaturesPageProps> = ({
  showControls = true,
  embedded = false,
  className = '',
}) => {
  const {
    features,
    featuresLoading,
    featuresError,
    fetchFeatures,
    refreshCurrent,
  } = useAnalyticsAdminContext();

  const uid = useId().replace(/:/g, '');
  const [subView, setSubView] = useState<FeaturesSubView>('all');
  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});
  const [showAllClicks, setShowAllClicks] = useState(false);

  useEffect(() => {
    void fetchFeatures();
  }, [fetchFeatures]);

  const activeDenominator = features?.activeDenominator ?? 0;
  const modulesList = features?.modules ?? [];
  const clicksList = features?.clicks ?? [];

  const totalFeatureCount = useMemo(
    () => modulesList.reduce((sum, mod) => sum + mod.totalCount, 0),
    [modulesList],
  );
  const totalClickCount = useMemo(
    () => clicksList.reduce((sum, item) => sum + item.count, 0),
    [clicksList],
  );

  const missingModuleLabels = useMemo(() => {
    const present = new Set(modulesList.map((m) => m.module));
    return CORE_FEATURE_MODULES.filter((mod) => !present.has(mod)).map(
      (mod) => TRACK_MODULE_LABELS[mod],
    );
  }, [modulesList]);

  const clickBarItems = useMemo<HorizontalBarItem[]>(() => {
    const slice = showAllClicks ? clicksList : clicksList.slice(0, 10);
    return slice.map((item) => ({
      key: item.event,
      label: item.label,
      value: item.count,
      valueLabel: `${formatCount(item.count)} 次`,
      percent: item.penetrationRate * 100,
      subLabel: `${formatCount(item.users)} 人触发 · 渗透率 ${formatPercent(item.penetrationRate)}`,
    }));
  }, [clicksList, showAllClicks]);

  const isInitialLoading = featuresLoading && !features;

  const toggleModuleCollapse = (modKey: string) => {
    setCollapsedModules((prev) => ({
      ...prev,
      [modKey]: !prev[modKey],
    }));
  };

  return (
    <div
      className={`${
        embedded ? '' : 'px-3 pt-2 pb-8'
      } space-y-3.5 tabular-nums ${className}`}
    >
      {showControls && (
        <AnalyticsControls
          activeSection="features"
          periodLabel={features?.periodLabel}
          loading={featuresLoading}
          onRefresh={() => void refreshCurrent('features')}
        />
      )}

      {/* Sub-view Switch */}
      <PillTabs<FeaturesSubView>
        options={[
          { value: 'all', label: '全览' },
          { value: 'modules', label: '核心功能', badge: modulesList.length },
          { value: 'clicks', label: '点击排行', badge: clicksList.length },
        ]}
        value={subView}
        onChange={setSubView}
        layoutId={`analytics-features-view-${uid}`}
        ariaLabel="功能与点击视图切换"
        size="sm"
        variant="dark"
        fullWidth
      />

      {!features && !featuresLoading ? (
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-6 text-center space-y-3">
          <p className="text-[13.5px] text-[#6B7280]">
            {featuresError ?? '暂无点击与功能使用统计'}
          </p>
          <button
            type="button"
            onClick={() => void fetchFeatures()}
            className="px-4 py-2 rounded-full bg-[#FEF2F2] text-[13px] font-semibold text-[#C60100] active:opacity-60 transition-opacity"
          >
            重新加载
          </button>
        </section>
      ) : (
        <>
          {/* Summary KPIs */}
          <section className="grid grid-cols-2 gap-3" aria-label="功能与点击概览">
            <StatTile
              label="核心功能触发"
              value={formatCount(totalFeatureCount)}
              delta={`活跃基数 ${formatCount(activeDenominator)} 人`}
              accent
              loading={isInitialLoading}
            />
            <StatTile
              label="声明式点击"
              value={formatCount(totalClickCount)}
              delta={`覆盖 ${clicksList.length} 个按钮入口`}
              loading={isInitialLoading}
            />
          </section>

          {/* Core Feature Module Groups */}
          {(subView === 'all' || subView === 'modules') && (
            <section className="space-y-3" aria-label="核心功能模块渗透与明细">
              <div className="px-1 flex items-center justify-between gap-2 flex-wrap">
                <h3 className="text-[14.5px] font-bold text-[#141518]">核心功能模块</h3>
                <span className="text-[11px] text-[#6B7280]">
                  渗透率 = 使用人数 ÷ {formatCount(activeDenominator)} 活跃人数
                </span>
              </div>

              {isInitialLoading ? (
                <div className="space-y-3">
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="h-32 rounded-[20px] bg-white border border-[#E6E8EC]/60 animate-pulse"
                    />
                  ))}
                </div>
              ) : modulesList.length === 0 ? (
                <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-6 text-center">
                  <p className="text-[12.5px] text-[#6B7280]">当前周期内暂无功能触发记录</p>
                </section>
              ) : (
                <>
                  {modulesList.map((mod) => {
                    const isCollapsed = Boolean(collapsedModules[mod.module]);
                    const modBarW =
                      mod.penetrationRate > 0
                        ? Math.max(8, Math.min(320, mod.penetrationRate * 320))
                        : 0;

                    return (
                      <section
                        key={mod.module}
                        className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3"
                      >
                        <button
                          type="button"
                          onClick={() => toggleModuleCollapse(mod.module)}
                          aria-expanded={!isCollapsed}
                          className="w-full text-left space-y-2 cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <h4 className="text-[14px] font-bold text-[#141518] truncate">
                                {mod.moduleLabel}
                              </h4>
                              <span className="px-2 py-0.5 rounded-full bg-[#FEF2F2] text-[11px] font-bold text-[#C60100] shrink-0">
                                渗透 {formatPercent(mod.penetrationRate)}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0 text-[#6B7280]">
                              <span className="text-[12px] font-bold text-[#141518]">
                                {formatCount(mod.totalCount)} 次
                              </span>
                              <span className="text-[11px]">· {formatCount(mod.users)} 人</span>
                              {isCollapsed ? (
                                <ChevronDown className="w-4 h-4" aria-hidden="true" />
                              ) : (
                                <ChevronUp className="w-4 h-4" aria-hidden="true" />
                              )}
                            </div>
                          </div>

                          {/* Module Penetration SVG Progress Bar */}
                          <svg
                            viewBox="0 0 320 6"
                            preserveAspectRatio="none"
                            className="w-full h-1.5 rounded-full overflow-hidden block"
                            aria-hidden="true"
                          >
                            <rect x={0} y={0} width={320} height={6} rx={3} fill="#F1F3F6" />
                            {modBarW > 0 && (
                              <rect
                                x={0}
                                y={0}
                                width={modBarW}
                                height={6}
                                rx={3}
                                fill="#C60100"
                              />
                            )}
                          </svg>
                        </button>

                        {!isCollapsed && (
                          <div className="pt-1 border-t border-[#E6E8EC]/60 divide-y divide-[#E6E8EC]/45">
                            {mod.items.map((item) => {
                              const itemBarW =
                                item.penetrationRate > 0
                                  ? Math.max(6, Math.min(320, item.penetrationRate * 320))
                                  : 0;

                              return (
                                <div key={item.event} className="py-2.5 first:pt-2 last:pb-0.5 space-y-1.5">
                                  <div className="flex items-center justify-between gap-2 min-w-0">
                                    <span className="text-[12.5px] font-semibold text-[#141518] truncate">
                                      {item.label}
                                    </span>
                                    <div className="flex items-baseline gap-2 shrink-0 whitespace-nowrap text-[11.5px]">
                                      <span className="font-bold text-[#141518]">
                                        {formatCount(item.count)} 次
                                      </span>
                                      <span className="text-[#6B7280]">
                                        {formatCount(item.users)} 人
                                      </span>
                                      <span className="font-bold text-[#C60100]">
                                        {formatPercent(item.penetrationRate)}
                                      </span>
                                    </div>
                                  </div>

                                  <svg
                                    viewBox="0 0 320 5"
                                    preserveAspectRatio="none"
                                    className="w-full h-1.5 rounded-full overflow-hidden block"
                                    aria-hidden="true"
                                  >
                                    <rect x={0} y={0} width={320} height={5} rx={2.5} fill="#F1F3F6" />
                                    {itemBarW > 0 && (
                                      <rect
                                        x={0}
                                        y={0}
                                        width={itemBarW}
                                        height={5}
                                        rx={2.5}
                                        fill="#141518"
                                        fillOpacity={0.78}
                                      />
                                    )}
                                  </svg>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </section>
                    );
                  })}

                  {missingModuleLabels.length > 0 && (
                    <p className="px-1 text-[11.5px] text-[#6B7280]">
                      本周期暂无触发模块：{missingModuleLabels.join(' · ')}
                    </p>
                  )}
                </>
              )}
            </section>
          )}

          {/* Button Click Ranking */}
          {(subView === 'all' || subView === 'clicks') && (
            <section
              className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3"
              aria-label="按钮点击排行"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-[14.5px] font-bold text-[#141518]">按钮点击排行</h3>
                  <p className="text-[11px] text-[#6B7280] mt-0.5">
                    页面核心入口与操作按钮点击热度
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-[#F1F3F6] text-[11px] font-bold text-[#6B7280] shrink-0">
                  {clicksList.length} 项
                </span>
              </div>

              <HorizontalBarSvgChart
                items={clickBarItems}
                loading={isInitialLoading}
                emptyText="当前周期内暂无按钮点击记录"
              />

              {clicksList.length > 10 && (
                <button
                  type="button"
                  onClick={() => setShowAllClicks((prev) => !prev)}
                  className="w-full h-9 rounded-full bg-[#FAFBFD] hover:bg-[#F1F3F6] border border-[#E6E8EC] text-[12px] font-semibold text-[#141518] transition-colors"
                >
                  {showAllClicks ? '收起排行' : `查看全部 (${clicksList.length} 项)`}
                </button>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
};
