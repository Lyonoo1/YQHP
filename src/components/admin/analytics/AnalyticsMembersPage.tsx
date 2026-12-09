import React, { useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Search, UserRound, X } from 'lucide-react';
import type { AnalyticsMemberItem, TrackRole, UserRole } from '../../../shared/types';
import { PlayerAvatar } from '../../PlayerAvatar';
import { PillTabs, StatTile } from '../ui';
import { AnalyticsControls } from './AnalyticsControls';
import {
  formatCount,
  formatDurationMs,
  useAnalyticsAdminContext,
} from './useAnalyticsAdmin';

type MemberQuickFilter = 'all' | 'ai' | 'active';
type MemberSortKey = 'activity' | 'pv' | 'features' | 'ai' | 'duration';

const ROLE_TEXT: Record<TrackRole, string> = {
  super_admin: '超管',
  admin: '管理员',
  player: '球员',
  spectator: '观众',
  anonymous: '未登录访客',
};

const SORT_OPTIONS: ReadonlyArray<{ key: MemberSortKey; label: string }> = [
  { key: 'activity', label: '综合活跃' },
  { key: 'pv', label: '页面浏览' },
  { key: 'features', label: '功能触发' },
  { key: 'ai', label: 'AI 球探' },
  { key: 'duration', label: '停留时长' },
];

function getActivityScore(m: AnalyticsMemberItem): number {
  return m.pv + m.featureCount * 2 + m.clickCount;
}

function getAiTotal(m: AnalyticsMemberItem): number {
  return m.aiClicks + m.aiOpens + m.aiMessages + m.aiSuggestions;
}

function formatRoleSubtitle(m: AnalyticsMemberItem): string {
  if (m.isAnonymous) {
    const dev = m.anonymousDevices ?? 0;
    return dev > 0 ? `未登录 · 合并 ${formatCount(dev)} 台设备` : '未登录访客';
  }
  const parts: string[] = [ROLE_TEXT[m.role] ?? '成员'];
  if (m.jerseyNumber && m.jerseyNumber !== '--') {
    parts.push(`#${m.jerseyNumber}`);
  }
  if (m.disabled) {
    parts.push('AI已停用');
  }
  return parts.join(' · ');
}

function getPrimaryMetricDisplay(
  m: AnalyticsMemberItem,
  sortBy: MemberSortKey,
): { value: string; sub: string } {
  switch (sortBy) {
    case 'pv':
      return {
        value: `${formatCount(m.pv)} PV`,
        sub: `${formatCount(m.sessionCount)} 次会话`,
      };
    case 'features':
      return {
        value: `${formatCount(m.featureCount)} 次功能`,
        sub: `点击 ${formatCount(m.clickCount)} 次`,
      };
    case 'ai':
      return {
        value: `${formatCount(m.aiClicks)} 次点击`,
        sub: `提问 ${formatCount(m.aiMessages)} 次`,
      };
    case 'duration':
      return {
        value: formatDurationMs(m.totalDurationMs),
        sub: `均停 ${formatDurationMs(m.avgDurationMs)}`,
      };
    case 'activity':
    default:
      return {
        value: `${formatCount(m.pv)} PV`,
        sub: `功能 ${formatCount(m.featureCount)} · AI ${formatCount(m.aiClicks)}`,
      };
  }
}

export interface AnalyticsMembersPageProps {
  showControls?: boolean;
  embedded?: boolean;
  className?: string;
}

export const AnalyticsMembersPage: React.FC<AnalyticsMembersPageProps> = ({
  showControls = true,
  embedded = false,
  className = '',
}) => {
  const {
    members,
    membersLoading,
    membersError,
    fetchMembers,
    refreshCurrent,
  } = useAnalyticsAdminContext();

  const uid = useId().replace(/:/g, '');
  const [quickFilter, setQuickFilter] = useState<MemberQuickFilter>('all');
  const [sortBy, setSortBy] = useState<MemberSortKey>('activity');
  const [search, setSearch] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  useEffect(() => {
    void fetchMembers();
  }, [fetchMembers]);

  const rawList = members?.members ?? [];
  const summary = members?.summary;

  const aiCount = useMemo(
    () => rawList.filter((m) => getAiTotal(m) > 0).length,
    [rawList],
  );
  const activeCount = useMemo(
    () => rawList.filter((m) => m.pv >= 5 || m.featureCount >= 3).length,
    [rawList],
  );

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rawList.filter((m) => {
      if (quickFilter === 'ai' && getAiTotal(m) === 0) return false;
      if (quickFilter === 'active' && m.pv < 5 && m.featureCount < 3) return false;
      if (!q) return true;
      return (
        m.nickname.toLowerCase().includes(q) ||
        m.account.toLowerCase().includes(q) ||
        (m.isAnonymous && '未登录访客'.includes(q))
      );
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'pv':
          return b.pv - a.pv || b.totalDurationMs - a.totalDurationMs || a.nickname.localeCompare(b.nickname, 'zh-CN');
        case 'features':
          return b.featureCount - a.featureCount || b.clickCount - a.clickCount || b.pv - a.pv;
        case 'ai':
          return (
            b.aiClicks - a.aiClicks ||
            b.aiMessages - a.aiMessages ||
            getAiTotal(b) - getAiTotal(a) ||
            b.pv - a.pv
          );
        case 'duration':
          return b.totalDurationMs - a.totalDurationMs || b.pv - a.pv;
        case 'activity':
        default:
          return (
            getActivityScore(b) - getActivityScore(a) ||
            b.pv - a.pv ||
            a.nickname.localeCompare(b.nickname, 'zh-CN')
          );
      }
    });
  }, [quickFilter, rawList, search, sortBy]);

  const allExpanded = useMemo(
    () =>
      filteredMembers.length > 0 &&
      filteredMembers.every((m) => Boolean(expandedKeys[m.memberKey])),
    [expandedKeys, filteredMembers],
  );

  const toggleExpandAll = () => {
    if (allExpanded) {
      setExpandedKeys({});
    } else {
      const next: Record<string, boolean> = {};
      for (const m of filteredMembers) {
        next[m.memberKey] = true;
      }
      setExpandedKeys(next);
    }
  };

  const toggleMember = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const isInitialLoading = membersLoading && !members;
  const prioritizeAiBlock = sortBy === 'ai' || quickFilter === 'ai';

  return (
    <div
      className={`${
        embedded ? '' : 'px-3 pt-2 pb-8'
      } space-y-3.5 tabular-nums ${className}`}
    >
      {showControls && (
        <AnalyticsControls
          activeSection="members"
          periodLabel={members?.periodLabel}
          loading={membersLoading}
          onRefresh={() => void refreshCurrent('members')}
        />
      )}

      {!members && !membersLoading ? (
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-6 text-center space-y-3">
          <p className="text-[13.5px] text-[#6B7280]">
            {membersError ?? '暂无人员维度统计数据'}
          </p>
          <button
            type="button"
            onClick={() => void fetchMembers()}
            className="px-4 py-2 rounded-full bg-[#FEF2F2] text-[13px] font-semibold text-[#C60100] active:opacity-60 transition-opacity cursor-pointer"
          >
            重新加载
          </button>
        </section>
      ) : (
        <>
          {/* Summary KPI Grid */}
          <section className="grid grid-cols-2 gap-3" aria-label="人员活跃概览">
            <StatTile
              label="活跃登录成员"
              value={formatCount(summary?.loggedInUsers ?? 0)}
              delta={`用过 AI 球探 ${formatCount(summary?.aiActiveUsers ?? 0)} 人`}
              accent
              loading={isInitialLoading}
            />
            <StatTile
              label="未登录访客"
              value={formatCount(summary?.anonymousDevices ?? 0)}
              delta="按设备去重 · 列表内合并展示"
              loading={isInitialLoading}
            />
            <StatTile
              label="人均浏览 PV"
              value={String(summary?.avgPvPerMember ?? 0)}
              delta={`总浏览 ${formatCount(summary?.totalPv ?? 0)} PV`}
              loading={isInitialLoading}
            />
            <StatTile
              label="人均功能触发"
              value={String(summary?.avgFeaturesPerMember ?? 0)}
              delta={`总触发 ${formatCount(summary?.totalFeatureCount ?? 0)} 次`}
              loading={isInitialLoading}
            />
          </section>

          {/* Quick Audience Filter */}
          <PillTabs<MemberQuickFilter>
            options={[
              { value: 'all', label: '全部人员', badge: rawList.length },
              { value: 'ai', label: '用过 AI', badge: aiCount },
              { value: 'active', label: '高频活跃', badge: activeCount },
            ]}
            value={quickFilter}
            onChange={(next) => {
              setQuickFilter(next);
              if (next === 'ai') {
                setSortBy('ai');
              }
            }}
            layoutId={`analytics-members-filter-${uid}`}
            ariaLabel="人员快捷筛选"
            size="sm"
            variant="dark"
            fullWidth
          />

          {/* Main Member Ranking & Expandable Detail List */}
          <section
            className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4 space-y-3"
            aria-label="人员活跃排行明细"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[14.5px] font-bold text-[#141518]">人员行为排行</h3>
                <p className="text-[11.5px] text-[#6B7280] mt-0.5">
                  点击成员行展开常访页面、AI 球探来源页与常用功能
                </p>
              </div>
              {filteredMembers.length > 1 && (
                <button
                  type="button"
                  onClick={toggleExpandAll}
                  className="text-[11.5px] font-semibold text-[#6B7280] hover:text-[#141518] whitespace-nowrap shrink-0 min-h-[36px] px-2 cursor-pointer"
                >
                  {allExpanded ? '全部收起' : '全部展开'}
                </button>
              )}
            </div>

            {/* Search Input + Sort Pills */}
            <div className="space-y-2">
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索成员昵称或账号"
                  aria-label="搜索成员昵称或账号"
                  className="w-full h-9 pl-8 pr-8 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC]/80 text-[12.5px] text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#141518]/40 transition-colors"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="清空搜索"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#141518] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div
                role="tablist"
                aria-label="人员排序维度"
                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
              >
                {SORT_OPTIONS.map((opt) => {
                  const active = sortBy === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSortBy(opt.key)}
                      className={`h-7 px-2.5 rounded-lg text-[11.5px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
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

            {isInitialLoading ? (
              <div className="space-y-2.5">
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx} className="h-14 rounded-xl bg-[#FAFBFD] animate-pulse" />
                ))}
              </div>
            ) : filteredMembers.length === 0 ? (
              <p className="text-[12.5px] text-[#6B7280] text-center py-8">
                {search.trim()
                  ? '未找到匹配的成员记录'
                  : quickFilter === 'ai'
                    ? '当前周期内暂无成员使用 AI 球探'
                    : '当前周期内暂无成员访问记录'}
              </p>
            ) : (
              <div className="divide-y divide-[#E6E8EC]/55">
                {filteredMembers.map((member, idx) => {
                  const isExpanded = Boolean(expandedKeys[member.memberKey]);
                  const metric = getPrimaryMetricDisplay(member, sortBy);
                  const hasAi = getAiTotal(member) > 0;
                  const maxPagePv = Math.max(1, ...member.topPages.map((p) => p.pv));
                  const aiTotalWeight = Math.max(
                    1,
                    member.aiByPage.reduce(
                      (sum, p) => sum + (p.clicks > 0 ? p.clicks : p.opens + p.messages),
                      0,
                    ),
                  );

                  const aiSection = (
                    <div className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#6B7280]">
                          AI 球探来源页明细
                        </span>
                        {hasAi && (
                          <span className="text-[11px] text-[#6B7280]">
                            {`点击 ${formatCount(member.aiClicks)} · 打开 ${formatCount(member.aiOpens)} · 提问 ${formatCount(member.aiMessages)}`}
                          </span>
                        )}
                      </div>
                      {!hasAi ? (
                        <p className="text-[11.5px] text-[#9CA3AF]">本周期未使用 AI 球探</p>
                      ) : (
                        <div className="space-y-1.5">
                          {member.aiByPage.map((pg) => {
                            const w = Math.max(
                              8,
                              Math.min(
                                320,
                                ((pg.clicks > 0 ? pg.clicks : pg.opens + pg.messages) /
                                  aiTotalWeight) *
                                  320,
                              ),
                            );
                            return (
                              <div
                                key={`${member.memberKey}-ai-${pg.page}`}
                                className="space-y-1"
                              >
                                <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
                                  <span className="font-semibold text-[#141518] truncate">
                                    {pg.label}
                                  </span>
                                  <span className="text-[#6B7280] whitespace-nowrap shrink-0">
                                    <strong className="text-[#C60100]">
                                      {formatCount(pg.clicks)} 点击
                                    </strong>
                                    {` · 提问 ${formatCount(pg.messages)}`}
                                  </span>
                                </div>
                                <svg
                                  viewBox="0 0 320 4.5"
                                  preserveAspectRatio="none"
                                  className="w-full h-[5px] rounded-full overflow-hidden block"
                                  aria-hidden="true"
                                >
                                  <rect
                                    x={0}
                                    y={0}
                                    width={320}
                                    height={4.5}
                                    rx={2.25}
                                    fill="#E6E8EC"
                                    fillOpacity={0.7}
                                  />
                                  <rect
                                    x={0}
                                    y={0}
                                    width={w}
                                    height={4.5}
                                    rx={2.25}
                                    fill="#C60100"
                                  />
                                </svg>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );

                  const pagesSection = (
                    <div className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#6B7280]">
                          常访页面（Top {Math.min(6, member.topPages.length)}）
                        </span>
                        <span className="text-[11px] text-[#6B7280]">
                          {`总停留 ${formatDurationMs(member.totalDurationMs)}`}
                        </span>
                      </div>
                      {member.topPages.length === 0 ? (
                        <p className="text-[11.5px] text-[#9CA3AF]">暂无页面浏览记录</p>
                      ) : (
                        <div className="space-y-1.5">
                          {member.topPages.slice(0, 6).map((pg) => {
                            const w = Math.max(8, Math.min(320, (pg.pv / maxPagePv) * 320));
                            return (
                              <div
                                key={`${member.memberKey}-pg-${pg.page}`}
                                className="space-y-1"
                              >
                                <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
                                  <span className="font-semibold text-[#141518] truncate">
                                    {pg.label}
                                  </span>
                                  <span className="text-[#6B7280] whitespace-nowrap shrink-0">
                                    <strong className="text-[#141518]">
                                      {formatCount(pg.pv)} PV
                                    </strong>
                                    {pg.avgDurationMs > 0
                                      ? ` · 均停 ${formatDurationMs(pg.avgDurationMs)}`
                                      : ''}
                                  </span>
                                </div>
                                <svg
                                  viewBox="0 0 320 4.5"
                                  preserveAspectRatio="none"
                                  className="w-full h-[5px] rounded-full overflow-hidden block"
                                  aria-hidden="true"
                                >
                                  <rect
                                    x={0}
                                    y={0}
                                    width={320}
                                    height={4.5}
                                    rx={2.25}
                                    fill="#E6E8EC"
                                    fillOpacity={0.7}
                                  />
                                  <rect
                                    x={0}
                                    y={0}
                                    width={w}
                                    height={4.5}
                                    rx={2.25}
                                    fill="#141518"
                                    fillOpacity={0.75}
                                  />
                                </svg>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );

                  const featuresSection =
                    member.topFeatures.length > 0 ? (
                      <div className="space-y-1">
                        <p className="text-[11px] font-semibold text-[#6B7280]">高频互动与功能</p>
                        <p className="text-[11.5px] text-[#141518] leading-relaxed">
                          {member.topFeatures
                            .slice(0, 6)
                            .map((f) => `${f.label} ${formatCount(f.count)}次`)
                            .join(' · ')}
                        </p>
                      </div>
                    ) : null;

                  return (
                    <div key={member.memberKey} className="py-1 first:pt-0 last:pb-0">
                      <button
                        type="button"
                        onClick={() => toggleMember(member.memberKey)}
                        aria-expanded={isExpanded}
                        className="w-full min-h-[56px] py-2 flex items-center gap-2.5 text-left hover:bg-[#FAFBFD] active:bg-[#F1F3F6] rounded-xl px-1.5 -mx-1.5 transition-colors cursor-pointer"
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
                              {formatRoleSubtitle(member)}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#6B7280] truncate mt-0.5">
                            {hasAi && member.aiByPage.length > 0
                              ? `AI 来源：${member.aiByPage
                                  .slice(0, 2)
                                  .map((p) => `${p.label} ${formatCount(p.clicks)}点`)
                                  .join(' · ')}`
                              : member.topPages.length > 0
                                ? `常访：${member.topPages
                                    .slice(0, 2)
                                    .map((p) => `${p.label} ${formatCount(p.pv)}`)
                                    .join(' · ')}`
                                : `功能触发 ${formatCount(member.featureCount)} 次`}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="text-right">
                            <p
                              className={`text-[13px] font-bold leading-tight whitespace-nowrap ${
                                sortBy === 'ai' && member.aiClicks > 0
                                  ? 'text-[#C60100]'
                                  : 'text-[#141518]'
                              }`}
                            >
                              {metric.value}
                            </p>
                            <p className="text-[10.5px] text-[#6B7280] leading-tight mt-0.5 whitespace-nowrap">
                              {metric.sub}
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
                        <div className="mt-1 mb-2 rounded-xl bg-[#FAFBFD] border border-[#E6E8EC]/60 px-3 py-3 space-y-3 divide-y divide-[#E6E8EC]/60">
                          <div>{prioritizeAiBlock ? aiSection : pagesSection}</div>
                          <div className="pt-2.5">
                            {prioritizeAiBlock ? pagesSection : aiSection}
                          </div>
                          {featuresSection && <div className="pt-2.5">{featuresSection}</div>}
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
