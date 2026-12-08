import React, { useEffect, useMemo } from 'react';
import { StatTile } from '../ui';
import {
  type DonutSliceItem,
  HorizontalBarSvgChart,
  type HorizontalBarItem,
  ProportionDonutSvgChart,
} from './AnalyticsCharts';
import { AnalyticsControls } from './AnalyticsControls';
import { formatCount, useAnalyticsAdminContext } from './useAnalyticsAdmin';

const STANDALONE_COLORS: Record<string, string> = {
  standalone: '#C60100',
  browser: '#64748B',
};

const OS_COLORS: Record<string, string> = {
  ios: '#141518',
  android: '#10B981',
  desktop: '#3B82F6',
};

const WECHAT_COLORS: Record<string, string> = {
  wechat: '#07C160',
  non_wechat: '#94A3B8',
};

const VIEWPORT_COLORS: Record<string, string> = {
  '<=375': '#C60100',
  '376-414': '#EF4444',
  '415-480': '#F59E0B',
  '>480': '#3B82F6',
  unknown: '#9CA3AF',
};

const FALLBACK_PALETTE = ['#C60100', '#141518', '#2563EB', '#10B981', '#F59E0B', '#64748B'];

export interface AnalyticsEnvPageProps {
  showControls?: boolean;
  embedded?: boolean;
  className?: string;
}

export const AnalyticsEnvPage: React.FC<AnalyticsEnvPageProps> = ({
  showControls = true,
  embedded = false,
  className = '',
}) => {
  const { env, envLoading, envError, fetchEnv, refreshCurrent } =
    useAnalyticsAdminContext();

  useEffect(() => {
    void fetchEnv();
  }, [fetchEnv]);

  const isInitialLoading = envLoading && !env;
  const totalDevices = env?.totalDevices ?? 0;

  const pwaItem = env?.standalone.find((item) => item.key === 'standalone');
  const wechatItem = env?.wechat.find((item) => item.key === 'wechat');
  const iosItem = env?.os.find((item) => item.key === 'ios');

  const standaloneSlices = useMemo<DonutSliceItem[]>(
    () =>
      (env?.standalone ?? []).map((item, idx) => ({
        ...item,
        color: STANDALONE_COLORS[item.key] ?? FALLBACK_PALETTE[idx % FALLBACK_PALETTE.length],
      })),
    [env?.standalone],
  );

  const osSlices = useMemo<DonutSliceItem[]>(
    () =>
      (env?.os ?? []).map((item, idx) => ({
        ...item,
        color: OS_COLORS[item.key] ?? FALLBACK_PALETTE[idx % FALLBACK_PALETTE.length],
      })),
    [env?.os],
  );

  const wechatSlices = useMemo<DonutSliceItem[]>(
    () =>
      (env?.wechat ?? []).map((item, idx) => ({
        ...item,
        color: WECHAT_COLORS[item.key] ?? FALLBACK_PALETTE[idx % FALLBACK_PALETTE.length],
      })),
    [env?.wechat],
  );

  const viewportSlices = useMemo<DonutSliceItem[]>(
    () =>
      (env?.viewports ?? []).map((item, idx) => ({
        ...item,
        color: VIEWPORT_COLORS[item.key] ?? FALLBACK_PALETTE[idx % FALLBACK_PALETTE.length],
      })),
    [env?.viewports],
  );

  const browserBarItems = useMemo<HorizontalBarItem[]>(
    () =>
      (env?.browsers ?? []).map((item, idx) => ({
        key: item.key,
        label: item.label,
        value: item.count,
        valueLabel: `${formatCount(item.count)} 台`,
        percent: item.percent,
        color: FALLBACK_PALETTE[idx % FALLBACK_PALETTE.length],
      })),
    [env?.browsers],
  );

  return (
    <div
      className={`${
        embedded ? '' : 'px-3 pt-2 pb-8'
      } space-y-3.5 tabular-nums ${className}`}
    >
      {showControls && (
        <AnalyticsControls
          activeSection="env"
          periodLabel={env?.periodLabel}
          loading={envLoading}
          onRefresh={() => void refreshCurrent('env')}
        />
      )}

      {!env && !envLoading ? (
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-6 text-center space-y-3">
          <p className="text-[13.5px] text-[#6B7280]">
            {envError ?? '暂无运行环境统计'}
          </p>
          <button
            type="button"
            onClick={() => void fetchEnv()}
            className="px-4 py-2 rounded-full bg-[#FEF2F2] text-[13px] font-semibold text-[#C60100] active:opacity-60 transition-opacity"
          >
            重新加载
          </button>
        </section>
      ) : (
        <>
          {/* Summary Devices Tiles */}
          <section className="grid grid-cols-2 gap-3" aria-label="设备运行环境总览">
            <StatTile
              label="独立设备总数"
              value={formatCount(totalDevices)}
              delta={`iOS ${iosItem ? `${iosItem.percent.toFixed(1)}%` : '0.0%'}`}
              accent
              loading={isInitialLoading}
            />
            <StatTile
              label="PWA 桌面端占比"
              value={pwaItem ? `${pwaItem.percent.toFixed(1)}%` : '0.0%'}
              delta={`微信内打开 ${wechatItem ? `${wechatItem.percent.toFixed(1)}%` : '0.0%'}`}
              loading={isInitialLoading}
            />
          </section>

          {/* 1. PWA Standalone vs Browser */}
          <ProportionDonutSvgChart
            title="运行模式分布"
            subtitle="PWA 独立模式 vs 浏览器"
            slices={standaloneSlices}
            totalValue={totalDevices}
            centerLabel="设备数"
            loading={isInitialLoading}
          />

          {/* 2. OS Distribution */}
          <ProportionDonutSvgChart
            title="操作系统分布"
            subtitle="iOS / Android / 桌面"
            slices={osSlices}
            totalValue={totalDevices}
            centerLabel="设备数"
            loading={isInitialLoading}
          />

          {/* 3. WeChat Built-in Browser */}
          <ProportionDonutSvgChart
            title="微信内置浏览器占比"
            subtitle="微信打开 vs 外部浏览器"
            slices={wechatSlices}
            totalValue={totalDevices}
            centerLabel="设备数"
            loading={isInitialLoading}
          />

          {/* 4a. Viewport Width Distribution */}
          <ProportionDonutSvgChart
            title="视口宽度分布"
            subtitle="屏幕适配区间"
            slices={viewportSlices}
            totalValue={totalDevices}
            centerLabel="设备数"
            loading={isInitialLoading}
          />

          {/* 4b. Browser Breakdown */}
          <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[14.5px] font-bold text-[#141518]">浏览器明细</h3>
              <span className="text-[11px] text-[#6B7280]">按去重设备统计</span>
            </div>
            <HorizontalBarSvgChart
              items={browserBarItems}
              loading={isInitialLoading}
              emptyText="当前周期内暂无浏览器分布数据"
            />
          </section>
        </>
      )}
    </div>
  );
};
