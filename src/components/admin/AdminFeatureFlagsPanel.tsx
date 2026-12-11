import React, { useState } from 'react';
import { AlertCircle, Award, Flame, LayoutGrid, Smartphone, Sparkles } from 'lucide-react';
import { api } from '../../lib/api';
import type {
  BootstrapResponse,
  SiteFeatureFlagKey,
  SiteFeatureFlags,
} from '../../shared/types';
import { Toggle } from './ui';

interface AdminFeatureFlagsPanelProps {
  featureFlags: SiteFeatureFlags;
  bubbleEnabled: boolean;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
}

interface FlagItemDef {
  key: SiteFeatureFlagKey;
  label: string;
  desc: string;
  dependsOnGlobalAi: boolean;
}

const HEADER_AI_FLAG_ITEMS: ReadonlyArray<FlagItemDef> = [
  {
    key: 'aiHeaderRatings',
    label: '评分页顶部 AI 图标',
    desc: '控制「评分」主页面右上角 AI 球探图标是否显示',
    dependsOnGlobalAi: true,
  },
  {
    key: 'aiHeaderLeaderboard',
    label: '热度榜顶部 AI 图标',
    desc: '控制「热度榜」主页面右上角 AI 球探图标是否显示',
    dependsOnGlobalAi: true,
  },
  {
    key: 'aiHeaderRooms',
    label: '约球房顶部 AI 图标',
    desc: '控制「约球房」主页面顶部栏 AI 球探图标是否显示',
    dependsOnGlobalAi: true,
  },
  {
    key: 'aiHeaderProfile',
    label: '我的页顶部 AI 图标',
    desc: '控制「我的」主页面右上角 AI 球探图标是否显示',
    dependsOnGlobalAi: true,
  },
  {
    key: 'aiPlayerDetailScout',
    label: '球员详情页「AI球探」',
    desc: '控制球员详情页顶部栏一键 AI 球探按钮是否显示',
    dependsOnGlobalAi: true,
  },
];

const SCENE_CARD_FLAG_ITEMS: ReadonlyArray<FlagItemDef> = [
  {
    key: 'aiCommentAssist',
    label: '球员详情「AI帮写」短评',
    desc: '关闭后隐藏热词栏左侧 AI帮写 按钮，后端同步停调大模型',
    dependsOnGlobalAi: true,
  },
  {
    key: 'aiLeaderboardDigest',
    label: '热度榜「AI 园区锐评」卡片',
    desc: '关闭后隐藏榜单顶部 AI 锐评卡，后端同步停刷零 Token 消耗',
    dependsOnGlobalAi: true,
  },
  {
    key: 'leaderboardAwards',
    label: '热度榜「本周荣誉·吃瓜看板」',
    desc: '纯数据实时计算的荣誉横滑卡（独立于 AI 总开关）',
    dependsOnGlobalAi: false,
  },
];

const WEEKLY_VOTE_FLAG_ITEMS: ReadonlyArray<FlagItemDef> = [
  {
    key: 'weeklyVoteWeekendOnly',
    label: '周票选仅周末开放',
    desc: '关闭=全周随时可投票；开启=仅周六 00:00 至周日 24:00 开放投票',
    dependsOnGlobalAi: false,
  },
  {
    key: 'weeklyVotePublic',
    label: '公开周票选投票人',
    desc: '关闭=匿名计票（仅显示票数）；开启=公开展示每位球手的投票人头像与昵称',
    dependsOnGlobalAi: false,
  },
];

const GENERAL_FLAG_ITEMS: ReadonlyArray<FlagItemDef> = [
  {
    key: 'installBannerEnabled',
    label: '桌面安装引导条',
    desc: '开启后按 7 天冷却规则向未安装 PWA 的用户展示引导条',
    dependsOnGlobalAi: false,
  },
];

const HEADER_AI_KEYS: ReadonlyArray<SiteFeatureFlagKey> = HEADER_AI_FLAG_ITEMS.map((i) => i.key);

export const AdminFeatureFlagsPanel: React.FC<AdminFeatureFlagsPanelProps> = ({
  featureFlags,
  bubbleEnabled,
  onDataUpdate,
  onToast,
}) => {
  const [pendingKeys, setPendingKeys] = useState<Record<string, boolean>>({});
  const [batchBusy, setBatchBusy] = useState(false);

  const anyPending = Object.keys(pendingKeys).length > 0;
  const allHeaderAiOn = HEADER_AI_KEYS.every((k) => featureFlags[k]);

  const handleToggleSingle = async (item: FlagItemDef, next: boolean) => {
    if (pendingKeys[item.key] || batchBusy) return;
    setPendingKeys((prev) => ({ ...prev, [item.key]: true }));
    try {
      const res = await api.adminUpdateSiteConfig({ [item.key]: next });
      onDataUpdate(res.bootstrap);
      onToast(
        next
          ? `已开启「${item.label}」${item.dependsOnGlobalAi && !bubbleEnabled ? '（当前 AI 总开关关闭，开启后生效）' : ''}`
          : `已关闭「${item.label}」`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : `更新「${item.label}」失败`);
    } finally {
      setPendingKeys((prev) => {
        const copy = { ...prev };
        delete copy[item.key];
        return copy;
      });
    }
  };

  const handleBatchHeaderAi = async (next: boolean) => {
    if (batchBusy || anyPending) return;
    setBatchBusy(true);
    try {
      const patch: Partial<SiteFeatureFlags> = {};
      for (const k of HEADER_AI_KEYS) {
        patch[k] = next;
      }
      const res = await api.adminUpdateSiteConfig(patch);
      onDataUpdate(res.bootstrap);
      onToast(next ? '已全部开启 5 个页面顶部 AI 入口' : '已全部关闭 5 个页面顶部 AI 入口');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '批量更新顶部 AI 入口失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const renderFlagRow = (item: FlagItemDef) => {
    const checked = featureFlags[item.key];
    const effective = item.dependsOnGlobalAi ? bubbleEnabled && checked : checked;
    const loading = Boolean(pendingKeys[item.key]) || (batchBusy && HEADER_AI_KEYS.includes(item.key));

    return (
      <div
        key={item.key}
        data-testid={`feature-flag-row-${item.key}`}
        className={`py-3 flex items-center justify-between gap-3 ${
          item.dependsOnGlobalAi && !bubbleEnabled ? 'opacity-70' : ''
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              aria-hidden="true"
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                effective ? 'bg-[#10B981]' : 'bg-[#9CA3AF]'
              }`}
            />
            <span className="text-[13.5px] font-semibold text-[#141518] leading-snug">
              {item.label}
            </span>
            {item.dependsOnGlobalAi && !bubbleEnabled && (
              <span className="px-1.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309] text-[10px] font-semibold leading-none">
                总开关关闭
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11.5px] text-[#6B7280] leading-relaxed">{item.desc}</p>
        </div>

        <Toggle
          checked={checked}
          disabled={loading}
          loading={loading}
          ariaLabel={`${item.label}开关`}
          dataTestId={`feature-flag-toggle-${item.key}`}
          size="sm"
          onChange={(next) => void handleToggleSingle(item, next)}
        />
      </div>
    );
  };

  return (
    <div data-testid="admin-feature-flags-panel" className="space-y-3">
      {!bubbleEnabled && (
        <div
          data-testid="feature-flags-global-ai-notice"
          className="rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] px-3.5 py-2.5 flex items-start gap-2 text-[12px] text-[#92400E] leading-relaxed"
        >
          <AlertCircle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" aria-hidden="true" />
          <p>
            全局「AI 助手」总开关当前已关闭，所有 AI 子开关已保留配置但暂不生效；「本周荣誉·吃瓜看板」「周票选规则」和「桌面安装引导条」不受影响。
          </p>
        </div>
      )}

      {/* Group 1: Header AI Entry Icons */}
      <section className="rounded-2xl bg-white border border-[#E6E8EC] shadow-[0_1px_3px_rgba(20,21,24,0.03)] px-4 pt-3.5 pb-1">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#F1F2F6]">
          <div className="flex items-center gap-1.5 min-w-0">
            <Sparkles className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
            <h3 className="text-[13.5px] font-bold text-[#141518] truncate">
              页面顶部 AI 入口图标
            </h3>
          </div>
          <button
            type="button"
            disabled={batchBusy || anyPending}
            data-testid="feature-flags-header-ai-batch-btn"
            onClick={() => void handleBatchHeaderAi(!allHeaderAiOn)}
            className="px-2.5 py-1 rounded-full bg-[#F5F6F8] hover:bg-[#ECEEF2] active:scale-95 disabled:opacity-50 text-[11px] font-semibold text-[#4B5563] hover:text-[#141518] transition-all shrink-0 cursor-pointer"
          >
            {batchBusy ? '更新中…' : allHeaderAiOn ? '一键全关' : '一键全开'}
          </button>
        </div>
        <div className="divide-y divide-[#F1F2F6]">
          {HEADER_AI_FLAG_ITEMS.map(renderFlagRow)}
        </div>
      </section>

      {/* Group 2: AI Scenes & Leaderboard Cards */}
      <section className="rounded-2xl bg-white border border-[#E6E8EC] shadow-[0_1px_3px_rgba(20,21,24,0.03)] px-4 pt-3.5 pb-1">
        <div className="flex items-center gap-1.5 pb-2 border-b border-[#F1F2F6]">
          <Flame className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
          <h3 className="text-[13.5px] font-bold text-[#141518]">AI 场景与榜单卡片</h3>
        </div>
        <div className="divide-y divide-[#F1F2F6]">
          {SCENE_CARD_FLAG_ITEMS.map(renderFlagRow)}
        </div>
      </section>

      {/* Group 3: Weekly Vote Rules */}
      <section className="rounded-2xl bg-white border border-[#E6E8EC] shadow-[0_1px_3px_rgba(20,21,24,0.03)] px-4 pt-3.5 pb-1">
        <div className="flex items-center gap-1.5 pb-2 border-b border-[#F1F2F6]">
          <Award className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
          <h3 className="text-[13.5px] font-bold text-[#141518]">周票选规则（周最佳 / 周最黑）</h3>
        </div>
        <div className="divide-y divide-[#F1F2F6]">
          {WEEKLY_VOTE_FLAG_ITEMS.map(renderFlagRow)}
        </div>
      </section>

      {/* Group 4: General Site Display */}
      <section className="rounded-2xl bg-white border border-[#E6E8EC] shadow-[0_1px_3px_rgba(20,21,24,0.03)] px-4 pt-3.5 pb-1">
        <div className="flex items-center gap-1.5 pb-2 border-b border-[#F1F2F6]">
          <Smartphone className="w-4 h-4 text-[#10B981] shrink-0" aria-hidden="true" />
          <h3 className="text-[13.5px] font-bold text-[#141518]">全站通用展示</h3>
        </div>
        <div className="divide-y divide-[#F1F2F6]">
          {GENERAL_FLAG_ITEMS.map(renderFlagRow)}
        </div>
      </section>

      <div className="px-1 flex items-center gap-1.5 text-[11px] text-[#8E95A2]">
        <LayoutGrid className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>所有开关即时生效并持久化至数据库；AI 类关闭后前端隐藏且后端拒调大模型。</span>
      </div>
    </div>
  );
};
