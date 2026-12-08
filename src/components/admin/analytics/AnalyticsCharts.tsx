import React, { useEffect, useId, useMemo, useState } from 'react';
import type { AnalyticsRetentionCohortRow } from '../../../shared/types';
import { formatCount, formatPercent } from './useAnalyticsAdmin';

/* -------------------------------------------------------------------------- */
/*                            TrendLineSvgChart                               */
/* -------------------------------------------------------------------------- */

export interface TrendSeriesOption<K extends string = string> {
  key: K;
  label: string;
  color?: string;
  formatValue?: (value: number) => string;
}

export interface TrendChartPoint {
  bucketKey: string;
  label: string;
  shortLabel: string;
  values: Record<string, number>;
}

export interface TrendLineSvgChartProps<K extends string = string> {
  title: string;
  subtitle?: string;
  points: TrendChartPoint[];
  series: ReadonlyArray<TrendSeriesOption<K>>;
  activeSeriesKey: K;
  onActiveSeriesChange?: (key: K) => void;
  loading?: boolean;
  emptyText?: string;
  renderSelectedDetail?: (point: TrendChartPoint, activeKey: K) => React.ReactNode;
  className?: string;
}

export function TrendLineSvgChart<K extends string = string>({
  title,
  subtitle = '点击节点查看当日详情',
  points,
  series,
  activeSeriesKey,
  onActiveSeriesChange,
  loading = false,
  emptyText = '暂无趋势数据',
  renderSelectedDetail,
  className = '',
}: TrendLineSvgChartProps<K>): React.ReactElement {
  const gradId = useId().replace(/:/g, '');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    if (points.length === 0) {
      setSelectedKey(null);
      return;
    }
    setSelectedKey((prev) =>
      prev && points.some((p) => p.bucketKey === prev)
        ? prev
        : points[points.length - 1].bucketKey,
    );
  }, [points]);

  const activeSeries = useMemo(
    () => series.find((s) => s.key === activeSeriesKey) ?? series[0],
    [activeSeriesKey, series],
  );
  const strokeColor = activeSeries?.color ?? '#C60100';

  const selectedPoint = useMemo(() => {
    if (points.length === 0) return null;
    return (
      points.find((p) => p.bucketKey === selectedKey) ??
      points[points.length - 1]
    );
  }, [points, selectedKey]);

  const selectedIndex = useMemo(() => {
    if (!selectedPoint) return -1;
    return points.findIndex((p) => p.bucketKey === selectedPoint.bucketKey);
  }, [points, selectedPoint]);

  const maxVal = useMemo(() => {
    if (points.length === 0) return 0;
    return Math.max(0, ...points.map((pt) => pt.values[activeSeriesKey] ?? 0));
  }, [activeSeriesKey, points]);

  const safeMax = Math.max(1, maxVal);
  const svgW = 360;
  const svgH = 152;
  const padX = 16;
  const plotTop = 18;
  const plotBottom = 114;
  const plotH = plotBottom - plotTop;
  const labelY = 136;
  const usableW = svgW - padX * 2;
  const count = points.length;

  const nodes = useMemo(() => {
    return points.map((pt, idx) => {
      const val = Math.max(0, pt.values[activeSeriesKey] ?? 0);
      const x = count <= 1 ? padX + usableW / 2 : padX + (idx / (count - 1)) * usableW;
      const ratio = maxVal <= 0 ? 0 : Math.min(1, Math.max(0, val / safeMax));
      const y = plotBottom - ratio * plotH;
      return { pt, val, x, y };
    });
  }, [activeSeriesKey, count, maxVal, padX, plotBottom, plotH, points, safeMax, usableW]);

  const linePath = useMemo(() => {
    if (nodes.length < 2) return '';
    return nodes
      .map((node, idx) => `${idx === 0 ? 'M' : 'L'} ${node.x.toFixed(2)} ${node.y.toFixed(2)}`)
      .join(' ');
  }, [nodes]);

  const areaPath = useMemo(() => {
    if (nodes.length < 2 || !linePath) return '';
    const firstX = nodes[0].x.toFixed(2);
    const lastX = nodes[nodes.length - 1].x.toFixed(2);
    return `${linePath} L ${lastX} ${plotBottom} L ${firstX} ${plotBottom} Z`;
  }, [linePath, nodes, plotBottom]);

  const formatMetric = activeSeries?.formatValue ?? ((v: number) => formatCount(v));
  const midVal = maxVal > 0 ? Math.round(maxVal / 2) : 0;

  return (
    <section
      className={`bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3 tabular-nums ${className}`}
    >
      {/* Header + Metric Switch */}
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h3 className="text-[14.5px] font-bold text-[#141518]">{title}</h3>
            {selectedPoint ? (
              <div className="text-[11.5px] text-[#6B7280] mt-0.5 leading-snug break-words">
                {renderSelectedDetail ? (
                  renderSelectedDetail(selectedPoint, activeSeriesKey)
                ) : (
                  <span>
                    {selectedPoint.label} · {activeSeries?.label}:{' '}
                    <span className="font-bold text-[#141518]">
                      {formatMetric(selectedPoint.values[activeSeriesKey] ?? 0)}
                    </span>
                  </span>
                )}
              </div>
            ) : (
              <p className="text-[11.5px] text-[#6B7280] mt-0.5">{subtitle}</p>
            )}
          </div>
        </div>

        {series.length > 1 && onActiveSeriesChange && (
          <div
            role="tablist"
            aria-label="趋势指标切换"
            className="flex items-center gap-1.5 flex-wrap"
          >
            {series.map((s) => {
              const active = s.key === activeSeriesKey;
              const sColor = s.color ?? '#C60100';
              return (
                <button
                  key={s.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onActiveSeriesChange(s.key)}
                  className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[11.5px] font-semibold transition-all cursor-pointer ${
                    active
                      ? 'bg-[#141518] text-white shadow-[0_1px_3px_rgba(20,21,24,0.16)]'
                      : 'bg-[#F1F3F6] text-[#6B7280] hover:text-[#141518]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: sColor }}
                  />
                  <span>{s.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Pure SVG Plot */}
      {loading && count === 0 ? (
        <div className="h-[152px] w-full rounded-2xl bg-[#FAFBFD] animate-pulse" />
      ) : count > 0 ? (
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full h-[152px] overflow-visible select-none"
          role="group"
          aria-label={`${title}折线面积图`}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.24" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal dashed gridlines with subtle scale labels */}
          {[
            { y: plotTop, label: maxVal > 0 ? formatMetric(maxVal) : '' },
            { y: plotTop + plotH / 2, label: midVal > 0 ? formatMetric(midVal) : '' },
            { y: plotBottom, label: '0' },
          ].map((grid, idx) => (
            <g key={idx}>
              <line
                x1={padX}
                y1={grid.y}
                x2={svgW - padX}
                y2={grid.y}
                stroke="#E6E8EC"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              {grid.label && (
                <text
                  x={padX}
                  y={grid.y - 3}
                  fontSize={8.5}
                  fontWeight={500}
                  fill="#9CA3AF"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {grid.label}
                </text>
              )}
            </g>
          ))}

          {/* Multi-point Area & Line */}
          {count >= 2 && areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
          {count >= 2 && linePath && (
            <path
              d={linePath}
              fill="none"
              stroke={strokeColor}
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Single-point visual fallback */}
          {count === 1 && nodes[0] && (
            <>
              <rect
                x={nodes[0].x - 16}
                y={nodes[0].y}
                width={32}
                height={Math.max(2, plotBottom - nodes[0].y)}
                rx={6}
                fill={`url(#${gradId})`}
              />
              <line
                x1={nodes[0].x - 16}
                y1={nodes[0].y}
                x2={nodes[0].x + 16}
                y2={nodes[0].y}
                stroke={strokeColor}
                strokeWidth={2.2}
                strokeLinecap="round"
              />
            </>
          )}

          {/* Data nodes, X labels, and accessible hit targets */}
          {nodes.map((node, idx) => {
            const isSelected = selectedPoint?.bucketKey === node.pt.bucketKey;
            const hitLeft =
              count <= 1 ? 0 : idx === 0 ? 0 : (nodes[idx - 1].x + node.x) / 2;
            const hitRight =
              count <= 1 ? svgW : idx === count - 1 ? svgW : (node.x + nodes[idx + 1].x) / 2;
            const hitWidth = Math.max(12, hitRight - hitLeft);

            const isDense = count > 9;
            const nearSelected =
              selectedIndex >= 0 && Math.abs(idx - selectedIndex) === 1 && isDense;
            const showXLabel =
              isSelected ||
              !isDense ||
              ((idx === 0 || idx === count - 1 || idx % 2 === 0) && !nearSelected);

            return (
              <g key={node.pt.bucketKey}>
                {isSelected && (
                  <>
                    <line
                      x1={node.x}
                      y1={plotTop}
                      x2={node.x}
                      y2={plotBottom}
                      stroke={strokeColor}
                      strokeOpacity="0.3"
                      strokeWidth={1}
                      strokeDasharray="2.5 2.5"
                    />
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={8.5}
                      fill={strokeColor}
                      fillOpacity="0.14"
                    />
                  </>
                )}

                <circle
                  cx={node.x}
                  cy={node.y}
                  r={isSelected ? 4.3 : 2.5}
                  fill={isSelected ? strokeColor : '#FFFFFF'}
                  stroke={strokeColor}
                  strokeWidth={isSelected ? 2 : 1.5}
                />

                {showXLabel && (
                  <text
                    x={node.x}
                    y={labelY}
                    textAnchor="middle"
                    fontSize={count >= 12 ? 8.5 : 9.5}
                    fontWeight={isSelected ? 700 : 500}
                    fill={isSelected ? strokeColor : '#6B7280'}
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {node.pt.shortLabel}
                  </text>
                )}

                <rect
                  x={hitLeft}
                  y={0}
                  width={hitWidth}
                  height={svgH}
                  fill="transparent"
                  role="button"
                  tabIndex={0}
                  aria-label={`${node.pt.label}：${activeSeries?.label ?? ''} ${formatMetric(node.val)}`}
                  onClick={() => setSelectedKey(node.pt.bucketKey)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedKey(node.pt.bucketKey);
                    }
                  }}
                  className="cursor-pointer outline-none"
                />
              </g>
            );
          })}
        </svg>
      ) : (
        <p className="text-[12.5px] text-[#6B7280] text-center py-8">{emptyText}</p>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                           HorizontalBarSvgChart                            */
/* -------------------------------------------------------------------------- */

export interface HorizontalBarItem {
  key: string;
  label: string;
  subLabel?: string;
  badge?: string;
  value: number;
  valueLabel?: string;
  percent?: number; // 0..100
  color?: string;
}

export interface HorizontalBarSvgChartProps {
  items: ReadonlyArray<HorizontalBarItem>;
  maxValue?: number;
  loading?: boolean;
  emptyText?: string;
  showRank?: boolean;
  accentColor?: string;
  trackColor?: string;
  className?: string;
}

export const HorizontalBarSvgChart: React.FC<HorizontalBarSvgChartProps> = ({
  items,
  maxValue,
  loading = false,
  emptyText = '暂无排行数据',
  showRank = true,
  accentColor = '#C60100',
  trackColor = '#F1F3F6',
  className = '',
}) => {
  const computedMax = useMemo(() => {
    if (typeof maxValue === 'number' && Number.isFinite(maxValue) && maxValue > 0) {
      return maxValue;
    }
    if (items.length === 0) return 1;
    return Math.max(1, ...items.map((item) => Math.max(0, item.value)));
  }, [items, maxValue]);

  if (loading && items.length === 0) {
    return (
      <div className={`space-y-3 ${className}`}>
        {[0, 1, 2, 3].map((idx) => (
          <div key={idx} className="space-y-1.5">
            <div className="flex justify-between">
              <div className="h-3.5 w-28 rounded bg-[#F1F3F6] animate-pulse" />
              <div className="h-3.5 w-16 rounded bg-[#F1F3F6] animate-pulse" />
            </div>
            <div className="h-2 w-full rounded-full bg-[#F1F3F6] animate-pulse" />
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return <p className={`text-[12.5px] text-[#6B7280] text-center py-6 ${className}`}>{emptyText}</p>;
  }

  const barViewWidth = 320;
  const barHeight = 8;

  return (
    <div className={`space-y-3 tabular-nums ${className}`}>
      {items.map((item, idx) => {
        const val = Math.max(0, item.value);
        const ratio = Math.min(1, val / computedMax);
        const fillWidth = val > 0 ? Math.max(8, Math.round(ratio * barViewWidth * 10) / 10) : 0;
        const barColor =
          item.color ?? (idx === 0 ? accentColor : idx < 3 ? '#DC2626' : '#64748B');

        const percentText =
          typeof item.percent === 'number' && Number.isFinite(item.percent)
            ? `${(Math.round(item.percent * 10) / 10).toFixed(1)}%`
            : null;

        return (
          <div key={item.key} className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {showRank && (
                  <span
                    className={`w-4 text-center text-[12px] font-black italic shrink-0 ${
                      idx === 0
                        ? 'text-[#C60100]'
                        : idx < 3
                          ? 'text-[#141518]'
                          : 'text-[#9CA3AF]'
                    }`}
                  >
                    {idx + 1}
                  </span>
                )}
                <span className="text-[12.5px] font-semibold text-[#141518] truncate">
                  {item.label}
                </span>
                {item.badge && (
                  <span className="px-1.5 py-0.5 rounded-md bg-[#F1F3F6] text-[10px] font-semibold text-[#6B7280] leading-none shrink-0">
                    {item.badge}
                  </span>
                )}
              </div>

              <div className="flex items-baseline gap-1.5 shrink-0 whitespace-nowrap">
                <span className="text-[12.5px] font-bold text-[#141518]">
                  {item.valueLabel ?? formatCount(val)}
                </span>
                {percentText && (
                  <span className="text-[11px] font-medium text-[#6B7280]">
                    {percentText}
                  </span>
                )}
              </div>
            </div>

            {item.subLabel && (
              <p className={`text-[11px] text-[#6B7280] truncate ${showRank ? 'pl-6' : ''}`}>
                {item.subLabel}
              </p>
            )}

            <svg
              viewBox={`0 0 ${barViewWidth} ${barHeight}`}
              preserveAspectRatio="none"
              className="w-full h-2 rounded-full overflow-hidden block"
              aria-hidden="true"
            >
              <rect
                x={0}
                y={0}
                width={barViewWidth}
                height={barHeight}
                rx={4}
                fill={trackColor}
              />
              {fillWidth > 0 && (
                <rect
                  x={0}
                  y={0}
                  width={fillWidth}
                  height={barHeight}
                  rx={4}
                  fill={barColor}
                />
              )}
            </svg>
          </div>
        );
      })}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*                          ProportionDonutSvgChart                           */
/* -------------------------------------------------------------------------- */

export interface DonutSliceItem {
  key: string;
  label: string;
  count: number;
  percent: number; // 0..100
  color: string;
}

export interface ProportionDonutSvgChartProps {
  title: string;
  subtitle?: string;
  slices: ReadonlyArray<DonutSliceItem>;
  totalValue?: number;
  centerLabel?: string;
  loading?: boolean;
  emptyText?: string;
  className?: string;
}

export const ProportionDonutSvgChart: React.FC<ProportionDonutSvgChartProps> = ({
  title,
  subtitle,
  slices,
  totalValue,
  centerLabel = '总设备',
  loading = false,
  emptyText = '暂无分布数据',
  className = '',
}) => {
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const computedTotal = useMemo(() => {
    const sum = slices.reduce((acc, s) => acc + Math.max(0, s.count), 0);
    if (typeof totalValue === 'number' && Number.isFinite(totalValue)) {
      return Math.max(0, totalValue);
    }
    return sum;
  }, [slices, totalValue]);

  const sliceSum = useMemo(
    () => slices.reduce((acc, s) => acc + Math.max(0, s.count), 0),
    [slices],
  );

  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const nonZeroCount = slices.filter((s) => s.count > 0).length;

  const segments = useMemo(() => {
    if (sliceSum <= 0) return [];
    let offset = 0;
    return slices
      .filter((s) => s.count > 0)
      .map((s) => {
        const rawLen = (s.count / sliceSum) * circumference;
        const gap = nonZeroCount > 1 && rawLen > 4 ? 1.6 : 0;
        const dashLen = Math.max(0.8, rawLen - gap);
        const seg = {
          ...s,
          dashLen,
          dashOffset: -offset,
        };
        offset += rawLen;
        return seg;
      });
  }, [circumference, nonZeroCount, sliceSum, slices]);

  const activeSlice = useMemo(
    () => (activeKey ? slices.find((s) => s.key === activeKey) ?? null : null),
    [activeKey, slices],
  );

  return (
    <section
      className={`bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3 tabular-nums ${className}`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[14.5px] font-bold text-[#141518] truncate">{title}</h3>
        {subtitle && (
          <span className="text-[11px] text-[#6B7280] shrink-0">{subtitle}</span>
        )}
      </div>

      {loading && slices.length === 0 ? (
        <div className="flex items-center gap-4 py-1">
          <div className="w-[104px] h-[104px] rounded-full bg-[#F1F3F6] animate-pulse shrink-0" />
          <div className="flex-1 space-y-2.5">
            <div className="h-3.5 w-28 rounded bg-[#F1F3F6] animate-pulse" />
            <div className="h-3.5 w-24 rounded bg-[#F1F3F6] animate-pulse" />
            <div className="h-3.5 w-20 rounded bg-[#F1F3F6] animate-pulse" />
          </div>
        </div>
      ) : slices.length === 0 ? (
        <p className="text-[12.5px] text-[#6B7280] text-center py-6">{emptyText}</p>
      ) : (
        <div className="flex items-center gap-3.5 sm:gap-4">
          {/* Pure SVG Donut */}
          <div className="relative w-[104px] h-[104px] shrink-0">
            <svg
              viewBox="0 0 120 120"
              className="w-full h-full block select-none"
              role="img"
              aria-label={`${title}环形分布图`}
            >
              <circle
                cx={60}
                cy={60}
                r={radius}
                fill="none"
                stroke="#F1F3F6"
                strokeWidth={14}
              />
              {segments.map((seg) => {
                const isSelected = activeKey === seg.key;
                return (
                  <circle
                    key={seg.key}
                    cx={60}
                    cy={60}
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={isSelected ? 16.5 : 14}
                    strokeLinecap="butt"
                    strokeDasharray={`${seg.dashLen.toFixed(2)} ${circumference.toFixed(2)}`}
                    strokeDashoffset={seg.dashOffset.toFixed(2)}
                    transform="rotate(-90 60 60)"
                    opacity={activeKey && !isSelected ? 0.45 : 1}
                    onClick={() =>
                      setActiveKey((prev) => (prev === seg.key ? null : seg.key))
                    }
                    className="transition-all duration-150 cursor-pointer"
                  />
                );
              })}
            </svg>

            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-2 text-center">
              <span className="text-[18px] leading-none font-black italic text-[#141518] truncate max-w-full">
                {activeSlice ? formatCount(activeSlice.count) : formatCount(computedTotal)}
              </span>
              <span className="mt-1 text-[10px] font-medium text-[#6B7280] leading-tight truncate max-w-[66px]">
                {activeSlice ? activeSlice.label : centerLabel}
              </span>
            </div>
          </div>

          {/* Legend */}
          <div className="flex-1 min-w-0 space-y-1.5">
            {slices.map((slice) => {
              const isSelected = activeKey === slice.key;
              return (
                <button
                  key={slice.key}
                  type="button"
                  onClick={() =>
                    setActiveKey((prev) => (prev === slice.key ? null : slice.key))
                  }
                  className={`w-full px-2 py-1 rounded-xl flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                    isSelected ? 'bg-[#FAFBFD] ring-1 ring-[#E6E8EC]' : 'hover:bg-[#FAFBFD]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: slice.color }}
                    />
                    <span className="text-[12px] font-semibold text-[#141518] truncate">
                      {slice.label}
                    </span>
                  </span>

                  <span className="text-[12px] font-bold text-[#141518] shrink-0 whitespace-nowrap">
                    {formatCount(slice.count)}
                    <span className="ml-1 text-[11px] font-medium text-[#6B7280]">
                      {slice.percent.toFixed(1)}%
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};

/* -------------------------------------------------------------------------- */
/*                           RetentionMatrixTable                             */
/* -------------------------------------------------------------------------- */

export interface RetentionMatrixTableProps {
  cohorts: ReadonlyArray<AnalyticsRetentionCohortRow>;
  loading?: boolean;
  emptyText?: string;
  className?: string;
}

function getRetentionCellClasses(rate: number): string {
  if (rate >= 0.6) return 'bg-[#DCFCE7] text-[#15803D]';
  if (rate >= 0.4) return 'bg-[#ECFDF5] text-[#047857]';
  if (rate >= 0.25) return 'bg-[#F0FDF4] text-[#166534]';
  if (rate >= 0.1) return 'bg-[#FFF1F2] text-[#BE123C]';
  if (rate > 0) return 'bg-[#FEE2E2]/80 text-[#B91C1C]';
  return 'bg-[#FEF2F2] text-[#C60100]';
}

const RetentionCell: React.FC<{
  cell: { retained: number; rate: number } | null;
  horizonLabel: string;
  dateKey: string;
}> = ({ cell, horizonLabel, dateKey }) => {
  if (!cell) {
    return (
      <td className="py-1.5 px-1 text-center">
        <div
          aria-label={`${dateKey} ${horizonLabel}未到期`}
          className="h-10 rounded-lg bg-[#FAFBFD] border border-[#E6E8EC]/50 flex items-center justify-center text-[12px] font-medium text-[#9CA3AF]"
        >
          —
        </div>
      </td>
    );
  }

  return (
    <td className="py-1.5 px-1 text-center">
      <div
        title={`${dateKey} ${horizonLabel}：留存 ${cell.retained} 台 (${formatPercent(cell.rate)})`}
        className={`h-10 rounded-lg flex flex-col items-center justify-center leading-tight ${getRetentionCellClasses(
          cell.rate,
        )}`}
      >
        <span className="text-[11.5px] font-bold">{formatPercent(cell.rate)}</span>
        <span className="text-[9.5px] opacity-75">{formatCount(cell.retained)}台</span>
      </div>
    </td>
  );
};

export const RetentionMatrixTable: React.FC<RetentionMatrixTableProps> = ({
  cohorts,
  loading = false,
  emptyText = '当前周期内暂无新增设备留存队列',
  className = '',
}) => {
  if (loading && cohorts.length === 0) {
    return (
      <div className={`space-y-2 ${className}`}>
        {[0, 1, 2, 3].map((idx) => (
          <div key={idx} className="h-11 w-full rounded-xl bg-[#F1F3F6] animate-pulse" />
        ))}
      </div>
    );
  }

  if (cohorts.length === 0) {
    return (
      <p className={`text-[12.5px] text-[#6B7280] text-center py-8 ${className}`}>
        {emptyText}
      </p>
    );
  }

  return (
    <div className={`overflow-x-auto -mx-1 px-1 tabular-nums ${className}`}>
      <table className="w-full border-collapse table-fixed min-w-[300px]">
        <thead>
          <tr className="border-b border-[#E6E8EC]/70 text-[11px] font-semibold text-[#6B7280]">
            <th className="pb-2 pl-1 text-left w-[22%]">日期</th>
            <th className="pb-2 px-1 text-right w-[18%]">新增设备</th>
            <th className="pb-2 px-1 text-center w-[20%]">次日留存</th>
            <th className="pb-2 px-1 text-center w-[20%]">7日留存</th>
            <th className="pb-2 pr-1 text-center w-[20%]">30日留存</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E6E8EC]/45">
          {cohorts.map((row) => (
            <tr key={row.dateKey}>
              <td className="py-1.5 pl-1 text-left">
                <span
                  title={row.dateKey}
                  className="text-[12px] font-semibold text-[#141518] whitespace-nowrap"
                >
                  {row.dateKey.slice(5)}
                </span>
              </td>
              <td className="py-1.5 px-1 text-right">
                <span className="text-[12px] font-bold text-[#141518]">
                  {formatCount(row.cohortSize)}
                </span>
              </td>
              <RetentionCell cell={row.d1} horizonLabel="次日留存" dateKey={row.dateKey} />
              <RetentionCell cell={row.d7} horizonLabel="7日留存" dateKey={row.dateKey} />
              <RetentionCell cell={row.d30} horizonLabel="30日留存" dateKey={row.dateKey} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
