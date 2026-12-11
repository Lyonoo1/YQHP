import React, { useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Search, UserRound, X } from 'lucide-react';
import { TRACK_MODULE_LABELS, type TrackEventModule } from '../../../shared/trackEvents';
import type { AnalyticsAiMemberItem, TrackRole, UserRole } from '../../../shared/types';
import { PlayerAvatar } from '../../PlayerAvatar';
import { PillTabs, StatTile } from '../ui';
import { HorizontalBarSvgChart, type HorizontalBarItem } from './AnalyticsCharts';
import { AnalyticsControls } from './AnalyticsControls';
import {
  formatCount,
  formatPercent,
  useAnalyticsAdminContext,
} from './useAnalyticsAdmin';

type FeaturesSubView = 'all' | 'ai' | 'modules' | 'clicks';
type AiMemberSortKey = 'clicks' | 'messages' | 'total';

const CORE_FEATURE_MODULES: ReadonlyArray<TrackEventModule> = [
  'rating',
  'room',
  'dining',
  'ai',
  'poster',
  'auth',
  'other',
];

const ROLE_TEXT: Record<TrackRole, string> = {
  super_admin: '超管',
  admin: '管理员',
  player: '球员',
  spectator: '观众',
  anonymous: '未登录访客',
};

function formatMemberRoleMeta(member: {
  isAnonymous: boolean;
  role: TrackRole;
  jerseyNumber: string;
  anonymousDevices?: number;
  disabled?: boolean;
}): string {
  if (member.isAnonymous) {
    const devices = member.anonymousDevices ?? 0;
    return devices > 0 ? `未登录 · 合并 ${formatCount(devices)} 台设备` : '未登录访客';
  }
  const parts: string[] = [ROLE_TEXT[member.role] ?? '成员'];
  if (member.jerseyNumber && member.jerseyNumber !== '--') {
    parts.push(`#${member.jerseyNumber}`);
  }
  if (member.disabled) {
    parts.push('AI已停用');
  }
  return parts.join(' · ');
}

function summarizeTopSourcePages(member: AnalyticsAiMemberItem): string {
  if (member.byPage.length === 0) return '暂无来源页记录';
  const top = member.byPage.slice(0, 3).map((p) => {
    const count = p.clicks > 0 ? `${formatCount(p.clicks)}点` : `${formatCount(p.opens + p.messages)}次`;
    return `${p.label} ${count}`;
  });
  if (member.byPage.length > 3) {
    top.push(`等 ${member.byPage.length} 页`);
  }
  return top.join(' · ');
}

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

  // Interactive AI Scout state
  const [selectedSourcePage, setSelectedSourcePage] = useState<string | null>(null);
  const [aiMemberSearch, setAiMemberSearch] = useState('');
  const [aiMemberSort, setAiMemberSort] = useState<AiMemberSortKey>('clicks');
  const [expandedAiMembers, setExpandedAiMembers] = useState<Record<string, boolean>>({});

  useEffect(() => {
    void fetchFeatures();
  }, [fetchFeatures]);

  const activeDenominator = features?.activeDenominator ?? 0;
  const modulesList = features?.modules ?? [];
  const clicksList = features?.clicks ?? [];
  const aiScout = features?.aiScout;
  const aiScenes = features?.aiScenes;
  const likeSurfaces = features?.likeSurfaces;
  const aiSourcePages = aiScout?.bySourcePage ?? [];
  const aiMembersRaw = aiScout?.members ?? [];

  // Clear selectedSourcePage if it disappears after switching period/role
  useEffect(() => {
    if (
      selectedSourcePage &&
      !aiSourcePages.some((item) => item.page === selectedSourcePage)
    ) {
      setSelectedSourcePage(null);
    }
  }, [aiSourcePages, selectedSourcePage]);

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

  const selectedSourcePageItem = useMemo(
    () =>
      selectedSourcePage
        ? aiSourcePages.find((item) => item.page === selectedSourcePage) ?? null
        : null,
    [aiSourcePages, selectedSourcePage],
  );

  const maxSourceValue = useMemo(() => {
    if (aiSourcePages.length === 0) return 1;
    return Math.max(
      1,
      ...aiSourcePages.map((p) =>
        p.clicks > 0 ? p.clicks : Math.max(p.opens, p.messages + p.suggestions),
      ),
    );
  }, [aiSourcePages]);

  const filteredAiMembers = useMemo(() => {
    const q = aiMemberSearch.trim().toLowerCase();
    const list = aiMembersRaw.filter((m) => {
      if (selectedSourcePage && !m.byPage.some((p) => p.page === selectedSourcePage)) {
        return false;
      }
      if (!q) return true;
      return (
        m.nickname.toLowerCase().includes(q) ||
        m.account.toLowerCase().includes(q) ||
        (m.isAnonymous && '未登录访客'.includes(q))
      );
    });

    const getPageMetric = (m: AnalyticsAiMemberItem, key: AiMemberSortKey): number => {
      if (selectedSourcePage) {
        const hit = m.byPage.find((p) => p.page === selectedSourcePage);
        if (!hit) return 0;
        if (key === 'messages') return hit.messages;
        if (key === 'total') return hit.clicks + hit.opens + hit.messages + hit.suggestions;
        return hit.clicks || hit.opens + hit.messages;
      }
      if (key === 'messages') return m.messages;
      if (key === 'total') return m.totalActions;
      return m.clicks || m.opens + m.messages;
    };

    return [...list].sort((a, b) => {
      const diff = getPageMetric(b, aiMemberSort) - getPageMetric(a, aiMemberSort);
      if (diff !== 0) return diff;
      return (
        b.clicks - a.clicks ||
        b.messages - a.messages ||
        b.totalActions - a.totalActions ||
        a.nickname.localeCompare(b.nickname, 'zh-CN')
      );
    });
  }, [aiMemberSearch, aiMemberSort, aiMembersRaw, selectedSourcePage]);

  const allAiMembersExpanded = useMemo(
    () =>
      filteredAiMembers.length > 0 &&
      filteredAiMembers.every((m) => Boolean(expandedAiMembers[m.memberKey])),
    [expandedAiMembers, filteredAiMembers],
  );

  const toggleAllAiMembers = () => {
    if (allAiMembersExpanded) {
      setExpandedAiMembers({});
    } else {
      const next: Record<string, boolean> = {};
      for (const m of filteredAiMembers) {
        next[m.memberKey] = true;
      }
      setExpandedAiMembers(next);
    }
  };

  const toggleAiMember = (memberKey: string) => {
    setExpandedAiMembers((prev) => ({
      ...prev,
      [memberKey]: !prev[memberKey],
    }));
  };

  const isInitialLoading = featuresLoading && !features;

  const toggleModuleCollapse = (modKey: string) => {
    setCollapsedModules((prev) => ({
      ...prev,
      [modKey]: !prev[modKey],
    }));
  };

  const aiSummary = aiScout?.summary;
  const clickToMsgRate =
    aiSummary && aiSummary.clicks > 0
      ? Math.min(1, aiSummary.messages / aiSummary.clicks)
      : null;
  const commentAssistPickRate =
    aiScenes && aiScenes.commentAssistOpens > 0
      ? Math.min(1, aiScenes.commentAssistPicks / aiScenes.commentAssistOpens)
      : null;
  const awardPenetrationRate =
    aiScenes && activeDenominator > 0
      ? Math.min(1, aiScenes.leaderboardAwardUsers / activeDenominator)
      : 0;

  const likeSurfaceItems = useMemo(() => {
    const feed = likeSurfaces?.feed ?? 0;
    const detail = likeSurfaces?.detail ?? 0;
    const dbltap = likeSurfaces?.detail_dbltap ?? 0;
    const other = likeSurfaces?.other ?? 0;
    const total = feed + detail + dbltap + other;
    const base = [
      { key: 'feed', label: '首页热评', count: feed, color: '#C60100' },
      { key: 'detail', label: '详情页', count: detail, color: '#141518' },
      { key: 'detail_dbltap', label: '双击点亮', count: dbltap, color: '#D97706' },
    ];
    if (other > 0) {
      base.push({ key: 'other', label: '其他/历史', count: other, color: '#9CA3AF' });
    }
    return {
      total,
      items: base.map((item) => ({
        ...item,
        rate: total > 0 ? item.count / total : 0,
      })),
    };
  }, [likeSurfaces]);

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
          {
            value: 'ai',
            label: 'AI 球探',
            badge: aiSummary ? aiSummary.clicks || aiSummary.opens || aiSummary.messages : undefined,
          },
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
        className="[&_[role=tab]]:!px-1.5"
      />

      {!features && !featuresLoading ? (
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-6 text-center space-y-3">
          <p className="text-[13.5px] text-[#6B7280]">
            {featuresError ?? '暂无点击与功能使用统计'}
          </p>
          <button
            type="button"
            onClick={() => void fetchFeatures()}
            className="px-4 py-2 rounded-full bg-[#FEF2F2] text-[13px] font-semibold text-[#C60100] active:opacity-60 transition-opacity cursor-pointer"
          >
            重新加载
          </button>
        </section>
      ) : (
        <>
          {/* Summary KPIs (hidden when focused purely on AI sub-view to save vertical space) */}
          {subView !== 'ai' && (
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
          )}

          {/* Dedicated AI Scout Analytics Section */}
          {(subView === 'all' || subView === 'ai') && (
            <section className="space-y-3" aria-label="AI 球探专属分析">
              {/* Card 1: Funnel + Interactive Source Page Breakdown */}
              <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3.5">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-[14.5px] font-bold text-[#141518]">
                      AI 球探点击来源与转化
                    </h3>
                    <p className="text-[11.5px] text-[#6B7280] mt-0.5">
                      {aiSummary
                        ? `${formatCount(aiSummary.users)} 人使用 · 渗透率 ${formatPercent(aiSummary.penetrationRate)}${
                            clickToMsgRate !== null
                              ? ` · 点击提问比 ${formatPercent(clickToMsgRate)}`
                              : ''
                          }`
                        : '按来源页面拆解 AI 球探入口热度'}
                    </p>
                  </div>
                </div>

                {/* 4-Step Compact Funnel Bar */}
                {isInitialLoading ? (
                  <div className="h-16 rounded-2xl bg-[#FAFBFD] animate-pulse" />
                ) : (
                  <div className="grid grid-cols-4 divide-x divide-[#E6E8EC]/70 rounded-2xl bg-[#FAFBFD] py-2.5 text-center">
                    <div className="px-1.5 min-w-0">
                      <p className="text-[10.5px] text-[#6B7280]">入口点击</p>
                      <p className="text-[15px] font-bold text-[#C60100] mt-0.5 truncate">
                        {formatCount(aiSummary?.clicks ?? 0)}
                      </p>
                    </div>
                    <div className="px-1.5 min-w-0">
                      <p className="text-[10.5px] text-[#6B7280]">打开对话</p>
                      <p className="text-[15px] font-bold text-[#141518] mt-0.5 truncate">
                        {formatCount(aiSummary?.opens ?? 0)}
                      </p>
                    </div>
                    <div className="px-1.5 min-w-0">
                      <p className="text-[10.5px] text-[#6B7280]">发送提问</p>
                      <p className="text-[15px] font-bold text-[#141518] mt-0.5 truncate">
                        {formatCount(aiSummary?.messages ?? 0)}
                      </p>
                    </div>
                    <div className="px-1.5 min-w-0">
                      <p className="text-[10.5px] text-[#6B7280]">猜你想问</p>
                      <p className="text-[15px] font-bold text-[#141518] mt-0.5 truncate">
                        {formatCount(aiSummary?.suggestions ?? 0)}
                      </p>
                    </div>
                  </div>
                )}

                {/* New AI Scene Metrics: Comment Assist / Detail Scout / Leaderboard Digest */}
                {!isInitialLoading && aiScenes && (
                  <div className="space-y-1.5" aria-label="AI 场景破圈指标">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-[#141518]">
                        AI 场景破圈指标
                      </span>
                      {commentAssistPickRate !== null && (
                        <span className="text-[11px] font-semibold text-[#C60100] whitespace-nowrap">
                          帮写采纳率 {formatPercent(commentAssistPickRate)}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-xl bg-[#FAFBFD] border border-[#E6E8EC]/70 px-2.5 py-2 min-w-0">
                        <p className="text-[10.5px] text-[#6B7280] truncate">AI 帮写短评</p>
                        <p className="text-[14px] font-bold text-[#141518] mt-0.5 truncate">
                          {formatCount(aiScenes.commentAssistOpens)}
                          <span className="text-[10.5px] font-medium text-[#6B7280] ml-0.5">
                            次
                          </span>
                        </p>
                        <p className="text-[10.5px] text-[#6B7280] mt-0.5 truncate">
                          采纳{' '}
                          <strong className="text-[#C60100]">
                            {formatCount(aiScenes.commentAssistPicks)}
                          </strong>
                          {' · '}
                          {formatCount(aiScenes.commentAssistUsers)}人
                        </p>
                      </div>

                      <div className="rounded-xl bg-[#FAFBFD] border border-[#E6E8EC]/70 px-2.5 py-2 min-w-0">
                        <p className="text-[10.5px] text-[#6B7280] truncate">详情页球探</p>
                        <p className="text-[14px] font-bold text-[#141518] mt-0.5 truncate">
                          {formatCount(aiScenes.playerScoutOpens)}
                          <span className="text-[10.5px] font-medium text-[#6B7280] ml-0.5">
                            次
                          </span>
                        </p>
                        <p className="text-[10.5px] text-[#6B7280] mt-0.5 truncate">
                          {formatCount(aiScenes.playerScoutUsers)} 人唤起
                        </p>
                      </div>

                      <div className="rounded-xl bg-[#FAFBFD] border border-[#E6E8EC]/70 px-2.5 py-2 min-w-0">
                        <p className="text-[10.5px] text-[#6B7280] truncate">榜单 AI 锐评</p>
                        <p className="text-[14px] font-bold text-[#141518] mt-0.5 truncate">
                          {formatCount(aiScenes.leaderboardDigestClicks)}
                          <span className="text-[10.5px] font-medium text-[#6B7280] ml-0.5">
                            次
                          </span>
                        </p>
                        <p className="text-[10.5px] text-[#6B7280] mt-0.5 truncate">
                          {formatCount(aiScenes.leaderboardDigestUsers)} 人点击
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Interactive Source Page Bars (Tap to Cross-Filter Members Below) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[#141518]">
                      从哪个页面点击进入
                    </span>
                    {selectedSourcePageItem ? (
                      <button
                        type="button"
                        onClick={() => setSelectedSourcePage(null)}
                        className="text-[11.5px] font-semibold text-[#C60100] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        清除筛选
                      </button>
                    ) : aiSourcePages.length > 0 ? (
                      <span className="text-[11px] text-[#6B7280]">
                        点击来源页可联动筛选下方人员
                      </span>
                    ) : null}
                  </div>

                  {isInitialLoading ? (
                    <div className="space-y-2.5">
                      {[0, 1, 2].map((idx) => (
                        <div key={idx} className="h-12 rounded-xl bg-[#FAFBFD] animate-pulse" />
                      ))}
                    </div>
                  ) : aiSourcePages.length === 0 ? (
                    <p className="text-[12.5px] text-[#6B7280] text-center py-5">
                      当前周期内暂无 AI 球探来源页记录
                    </p>
                  ) : (
                    <div className="divide-y divide-[#E6E8EC]/50">
                      {aiSourcePages.map((src, idx) => {
                        const isSelected = selectedSourcePage === src.page;
                        const primaryVal =
                          src.clicks > 0
                            ? src.clicks
                            : Math.max(src.opens, src.messages + src.suggestions);
                        const ratio = Math.min(1, primaryVal / maxSourceValue);
                        const barWidth = primaryVal > 0 ? Math.max(8, ratio * 320) : 0;

                        return (
                          <button
                            key={src.page}
                            type="button"
                            onClick={() =>
                              setSelectedSourcePage((prev) =>
                                prev === src.page ? null : src.page,
                              )
                            }
                            aria-pressed={isSelected}
                            className={`w-full text-left py-2.5 px-2 -mx-2 rounded-xl transition-colors cursor-pointer space-y-1.5 min-h-[48px] ${
                              isSelected
                                ? 'bg-[#FEF2F2]/75'
                                : 'hover:bg-[#FAFBFD] active:bg-[#F1F3F6]'
                            }`}
                          >
                            <div className="flex items-baseline justify-between gap-2 min-w-0">
                              <div className="flex items-baseline gap-2 min-w-0 flex-1">
                                <span
                                  className={`w-4 text-center text-[12px] font-bold shrink-0 ${
                                    isSelected || idx === 0
                                      ? 'text-[#C60100]'
                                      : 'text-[#6B7280]'
                                  }`}
                                >
                                  {idx + 1}
                                </span>
                                <span
                                  className={`text-[13px] font-semibold truncate ${
                                    isSelected ? 'text-[#C60100]' : 'text-[#141518]'
                                  }`}
                                >
                                  {src.label}
                                </span>
                                {isSelected && (
                                  <span className="text-[11px] font-medium text-[#C60100] shrink-0">
                                    · 筛选中
                                  </span>
                                )}
                              </div>

                              <div className="flex items-baseline gap-1.5 shrink-0 whitespace-nowrap">
                                <span className="text-[13px] font-bold text-[#141518]">
                                  {src.clicks > 0
                                    ? `${formatCount(src.clicks)} 次点击`
                                    : `${formatCount(primaryVal)} 次互动`}
                                </span>
                                <span className="text-[11.5px] font-medium text-[#6B7280]">
                                  {formatPercent(src.shareRate)}
                                </span>
                              </div>
                            </div>

                            <p className="pl-6 text-[11px] text-[#6B7280] truncate">
                              {`${formatCount(src.users)} 人 · 打开 ${formatCount(src.opens)} · 提问 ${formatCount(src.messages)}${
                                src.suggestions > 0
                                  ? ` · 猜你想问 ${formatCount(src.suggestions)}`
                                  : ''
                              }`}
                            </p>

                            <div className="pl-6">
                              <svg
                                viewBox="0 0 320 6"
                                preserveAspectRatio="none"
                                className="w-full h-1.5 rounded-full overflow-hidden block"
                                aria-hidden="true"
                              >
                                <rect x={0} y={0} width={320} height={6} rx={3} fill="#F1F3F6" />
                                {barWidth > 0 && (
                                  <rect
                                    x={0}
                                    y={0}
                                    width={barWidth}
                                    height={6}
                                    rx={3}
                                    fill={isSelected || idx === 0 ? '#C60100' : '#141518'}
                                    fillOpacity={isSelected || idx === 0 ? 1 : 0.72}
                                  />
                                )}
                              </svg>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>

              {/* Card 2: AI Scout Member Breakdown (Cross-Filtered + Expandable) */}
              <section
                className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3"
                aria-label="AI 球探人员明细"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-[14.5px] font-bold text-[#141518] truncate">
                      {selectedSourcePageItem
                        ? `${selectedSourcePageItem.label} · 人员明细`
                        : 'AI 球探人员明细'}
                    </h3>
                    <p className="text-[11.5px] text-[#6B7280] mt-0.5">
                      {filteredAiMembers.length > 0
                        ? `共 ${filteredAiMembers.length} 条记录 · 点击成员展开各页点击详情`
                        : '已登录成员按人汇总，未登录访客合并统计'}
                    </p>
                  </div>

                  {filteredAiMembers.length > 1 && (
                    <button
                      type="button"
                      onClick={toggleAllAiMembers}
                      className="text-[11.5px] font-semibold text-[#6B7280] hover:text-[#141518] whitespace-nowrap shrink-0 min-h-[36px] px-2 cursor-pointer"
                    >
                      {allAiMembersExpanded ? '全部收起' : '全部展开'}
                    </button>
                  )}
                </div>

                {/* Active Source Filter Notice */}
                {selectedSourcePageItem && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FEF2F2] text-[12px] text-[#991B1B]">
                    <span className="truncate">
                      当前仅展示从「{selectedSourcePageItem.label}」点击过 AI 球探的人员
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedSourcePage(null)}
                      className="inline-flex items-center gap-0.5 font-semibold text-[#C60100] shrink-0 whitespace-nowrap cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>查看全部</span>
                    </button>
                  </div>
                )}

                {/* Search + Sort Bar */}
                {aiMembersRaw.length > 0 && (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search
                        className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={aiMemberSearch}
                        onChange={(e) => setAiMemberSearch(e.target.value)}
                        placeholder="搜索成员昵称或账号"
                        aria-label="搜索 AI 球探使用成员"
                        className="w-full h-9 pl-8 pr-8 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC]/80 text-[12.5px] text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#141518]/40 transition-colors"
                      />
                      {aiMemberSearch && (
                        <button
                          type="button"
                          onClick={() => setAiMemberSearch('')}
                          aria-label="清空搜索"
                          className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#141518] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    <div
                      role="tablist"
                      aria-label="AI 球探人员排序"
                      className="flex items-center gap-1.5"
                    >
                      {(
                        [
                          { key: 'clicks', label: '按入口点击' },
                          { key: 'messages', label: '按提问数' },
                          { key: 'total', label: '按总互动' },
                        ] as const
                      ).map((opt) => {
                        const active = aiMemberSort === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setAiMemberSort(opt.key)}
                            className={`h-7 px-2.5 rounded-lg text-[11.5px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#141518] text-white'
                                : 'bg-[#F1F3F6] text-[#6B7280] hover:text-[#141518]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {isInitialLoading ? (
                  <div className="space-y-2.5">
                    {[0, 1, 2].map((idx) => (
                      <div key={idx} className="h-14 rounded-xl bg-[#FAFBFD] animate-pulse" />
                    ))}
                  </div>
                ) : filteredAiMembers.length === 0 ? (
                  <p className="text-[12.5px] text-[#6B7280] text-center py-6">
                    {aiMemberSearch.trim()
                      ? '未找到匹配的成员记录'
                      : selectedSourcePageItem
                        ? `暂无从「${selectedSourcePageItem.label}」使用 AI 球探的成员记录`
                        : '当前周期内暂无人员使用 AI 球探'}
                  </p>
                ) : (
                  <div className="divide-y divide-[#E6E8EC]/55">
                    {filteredAiMembers.map((member, idx) => {
                      const isExpanded = Boolean(expandedAiMembers[member.memberKey]);
                      const focusedPageStat = selectedSourcePage
                        ? member.byPage.find((p) => p.page === selectedSourcePage)
                        : null;
                      const primaryNum = focusedPageStat
                        ? aiMemberSort === 'messages'
                          ? focusedPageStat.messages
                          : aiMemberSort === 'total'
                            ? focusedPageStat.clicks +
                              focusedPageStat.opens +
                              focusedPageStat.messages +
                              focusedPageStat.suggestions
                            : focusedPageStat.clicks || focusedPageStat.opens + focusedPageStat.messages
                        : aiMemberSort === 'messages'
                          ? member.messages
                          : aiMemberSort === 'total'
                            ? member.totalActions
                            : member.clicks || member.opens + member.messages;
                      const primaryUnit =
                        aiMemberSort === 'messages'
                          ? '问'
                          : aiMemberSort === 'total'
                            ? '次互动'
                            : '次';

                      const memberPageTotal = Math.max(
                        1,
                        member.byPage.reduce(
                          (sum, p) => sum + (p.clicks > 0 ? p.clicks : p.opens + p.messages),
                          0,
                        ),
                      );

                      return (
                        <div key={member.memberKey} className="py-1 first:pt-0 last:pb-0">
                          <button
                            type="button"
                            onClick={() => toggleAiMember(member.memberKey)}
                            aria-expanded={isExpanded}
                            className="w-full min-h-[54px] py-2 flex items-center gap-2.5 text-left hover:bg-[#FAFBFD] active:bg-[#F1F3F6] rounded-xl px-1.5 -mx-1.5 transition-colors cursor-pointer"
                          >
                            <span
                              className={`w-4 text-center text-[12px] font-bold shrink-0 ${
                                idx === 0
                                  ? 'text-[#C60100]'
                                  : idx < 3
                                    ? 'text-[#141518]'
                                    : 'text-[#9CA3AF]'
                              }`}
                            >
                              {idx + 1}
                            </span>

                            {member.isAnonymous ? (
                              <div className="w-8 h-8 rounded-full bg-[#F1F3F6] text-[#6B7280] flex items-center justify-center shrink-0">
                                <UserRound className="w-4 h-4" aria-hidden="true" />
                              </div>
                            ) : (
                              <PlayerAvatar
                                nickname={member.nickname}
                                jerseyNumber={member.jerseyNumber}
                                avatarBg={member.avatarBg}
                                avatarPreset={member.avatarPreset}
                                role={member.role as UserRole}
                                isSystemAdmin={
                                  member.role === 'super_admin' && member.jerseyNumber === '--'
                                }
                                size="sm"
                              />
                            )}

                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline gap-1.5 min-w-0">
                                <span className="text-[13px] font-bold text-[#141518] truncate">
                                  {member.nickname}
                                </span>
                                <span className="text-[11px] text-[#6B7280] truncate">
                                  {formatMemberRoleMeta(member)}
                                </span>
                              </div>
                              <p className="text-[11px] text-[#6B7280] truncate mt-0.5">
                                {summarizeTopSourcePages(member)}
                              </p>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <div className="text-right">
                                <p className="text-[13px] font-bold text-[#141518] leading-tight whitespace-nowrap">
                                  {formatCount(primaryNum)} {primaryUnit}
                                </p>
                                <p className="text-[10.5px] text-[#6B7280] leading-tight mt-0.5 whitespace-nowrap">
                                  {`提问 ${formatCount(member.messages)}`}
                                </p>
                              </div>
                              {isExpanded ? (
                                <ChevronUp className="w-4 h-4 text-[#9CA3AF]" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-[#9CA3AF]" aria-hidden="true" />
                              )}
                            </div>
                          </button>

                          {isExpanded && (
                            <div className="mt-1 mb-2 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC]/60 px-3 py-2.5 space-y-2.5">
                              {/* Personal Funnel Summary */}
                              <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#6B7280] border-b border-[#E6E8EC]/60 pb-2">
                                <span>
                                  点击{' '}
                                  <strong className="text-[#141518]">
                                    {formatCount(member.clicks)}
                                  </strong>
                                </span>
                                <span>
                                  打开{' '}
                                  <strong className="text-[#141518]">
                                    {formatCount(member.opens)}
                                  </strong>
                                </span>
                                <span>
                                  提问{' '}
                                  <strong className="text-[#C60100]">
                                    {formatCount(member.messages)}
                                  </strong>
                                </span>
                                <span>
                                  猜你想问{' '}
                                  <strong className="text-[#141518]">
                                    {formatCount(member.suggestions)}
                                  </strong>
                                </span>
                              </div>

                              {/* Per-Page Click Breakdown */}
                              <div className="space-y-2">
                                <p className="text-[11px] font-semibold text-[#6B7280]">
                                  各来源页面点击明细
                                </p>
                                {member.byPage.map((pg) => {
                                  const pgWeight =
                                    pg.clicks > 0 ? pg.clicks : pg.opens + pg.messages;
                                  const pgPct = pgWeight / memberPageTotal;
                                  const pgBarW = Math.max(8, Math.min(320, pgPct * 320));
                                  const isMatch = selectedSourcePage === pg.page;

                                  return (
                                    <div key={`${member.memberKey}-${pg.page}`} className="space-y-1">
                                      <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
                                        <span
                                          className={`font-semibold truncate ${
                                            isMatch ? 'text-[#C60100]' : 'text-[#141518]'
                                          }`}
                                        >
                                          {pg.label}
                                        </span>
                                        <span className="text-[#6B7280] whitespace-nowrap shrink-0">
                                          <strong className="text-[#141518]">
                                            {formatCount(pg.clicks)} 点击
                                          </strong>
                                          {` · 打开 ${formatCount(pg.opens)} · 提问 ${formatCount(pg.messages)}`}
                                        </span>
                                      </div>
                                      <svg
                                        viewBox="0 0 320 5"
                                        preserveAspectRatio="none"
                                        className="w-full h-1.5 rounded-full overflow-hidden block"
                                        aria-hidden="true"
                                      >
                                        <rect
                                          x={0}
                                          y={0}
                                          width={320}
                                          height={5}
                                          rx={2.5}
                                          fill="#E6E8EC"
                                          fillOpacity={0.7}
                                        />
                                        <rect
                                          x={0}
                                          y={0}
                                          width={pgBarW}
                                          height={5}
                                          rx={2.5}
                                          fill={isMatch ? '#C60100' : '#141518'}
                                          fillOpacity={isMatch ? 1 : 0.72}
                                        />
                                      </svg>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </section>
          )}

          {/* Core Feature Module Groups */}
          {(subView === 'all' || subView === 'modules') && (
            <section className="space-y-3" aria-label="核心功能模块渗透与明细">
              {/* Like Surface Breakdown & Leaderboard Award Clicks */}
              {!isInitialLoading && (likeSurfaces || aiScenes) && (
                <section
                  className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3"
                  aria-label="核心互动与榜单场景拆解"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-[14px] font-bold text-[#141518]">
                          热评点亮入口分布
                        </h3>
                        <p className="text-[11px] text-[#6B7280] mt-0.5">
                          首页热评条一键点亮 vs 详情页点亮 vs 双击点亮
                        </p>
                      </div>
                      <span className="text-[12px] font-bold text-[#141518] shrink-0 whitespace-nowrap">
                        共 {formatCount(likeSurfaceItems.total)} 次
                      </span>
                    </div>

                    {likeSurfaceItems.total === 0 ? (
                      <p className="text-[12px] text-[#6B7280] py-2 text-center rounded-xl bg-[#FAFBFD]">
                        当前周期内暂无热评点亮记录
                      </p>
                    ) : (
                      <>
                        {/* Stacked Horizontal Proportion Bar */}
                        <svg
                          viewBox="0 0 320 8"
                          preserveAspectRatio="none"
                          className="w-full h-2 rounded-full overflow-hidden block"
                          aria-hidden="true"
                        >
                          <rect x={0} y={0} width={320} height={8} rx={4} fill="#F1F3F6" />
                          {(() => {
                            let cursorX = 0;
                            return likeSurfaceItems.items.map((item) => {
                              if (item.count <= 0) return null;
                              const segW = Math.max(4, item.rate * 320);
                              const rectX = cursorX;
                              cursorX += segW;
                              return (
                                <rect
                                  key={item.key}
                                  x={rectX}
                                  y={0}
                                  width={Math.min(segW, Math.max(0, 320 - rectX))}
                                  height={8}
                                  fill={item.color}
                                />
                              );
                            });
                          })()}
                        </svg>

                        <div
                          className={`grid gap-2 ${
                            likeSurfaceItems.items.length > 3 ? 'grid-cols-2' : 'grid-cols-3'
                          }`}
                        >
                          {likeSurfaceItems.items.map((item) => (
                            <div
                              key={item.key}
                              className="rounded-xl bg-[#FAFBFD] border border-[#E6E8EC]/65 px-2.5 py-2 min-w-0"
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  aria-hidden="true"
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: item.color }}
                                />
                                <span className="text-[11px] text-[#6B7280] truncate">
                                  {item.label}
                                </span>
                              </div>
                              <div className="mt-1 flex items-baseline justify-between gap-1 min-w-0">
                                <span className="text-[13.5px] font-bold text-[#141518] truncate">
                                  {formatCount(item.count)}
                                </span>
                                <span className="text-[10.5px] font-medium text-[#6B7280] shrink-0">
                                  {formatPercent(item.rate)}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  {aiScenes && (
                    <div className="pt-2.5 border-t border-[#E6E8EC]/60 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-semibold text-[#141518] truncate">
                          本周荣誉看板点击
                        </p>
                        <p className="text-[11px] text-[#6B7280] truncate">
                          热度榜荣誉 / 吃瓜卡片直达详情
                        </p>
                      </div>
                      <div className="flex items-baseline gap-2 shrink-0 whitespace-nowrap text-[11.5px]">
                        <span className="font-bold text-[#141518]">
                          {formatCount(aiScenes.leaderboardAwardClicks)} 次
                        </span>
                        <span className="text-[#6B7280]">
                          {formatCount(aiScenes.leaderboardAwardUsers)} 人
                        </span>
                        <span className="font-bold text-[#C60100]">
                          {formatPercent(awardPenetrationRate)}
                        </span>
                      </div>
                    </div>
                  )}
                </section>
              )}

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
                            <div className="flex items-baseline gap-2 min-w-0">
                              <h4 className="text-[14px] font-bold text-[#141518] truncate">
                                {mod.moduleLabel}
                              </h4>
                              <span className="text-[11.5px] font-semibold text-[#C60100] shrink-0">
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
                                <div
                                  key={item.event}
                                  className="py-2.5 first:pt-2 last:pb-0.5 space-y-1.5"
                                >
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
                                    <rect
                                      x={0}
                                      y={0}
                                      width={320}
                                      height={5}
                                      rx={2.5}
                                      fill="#F1F3F6"
                                    />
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
                <span className="text-[11.5px] font-semibold text-[#6B7280] shrink-0">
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
                  className="w-full h-9 rounded-full bg-[#FAFBFD] hover:bg-[#F1F3F6] border border-[#E6E8EC] text-[12px] font-semibold text-[#141518] transition-colors cursor-pointer"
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
