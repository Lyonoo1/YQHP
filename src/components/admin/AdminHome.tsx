import React from 'react';
import {
  Activity,
  BarChart3,
  FileBarChart,
  Flame,
  KeyRound,
  MousePointerClick,
  Repeat,
  ScrollText,
  ShieldAlert,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  TrendingUp,
  UserCheck,
  Users,
} from 'lucide-react';
import { setTrackingEnabled } from '../../lib/track';
import type {
  AiPublicStatus,
  BootstrapResponse,
  PublicPlayer,
} from '../../shared/types';
import { SuperAdminAvatar } from '../PlayerAvatar';
import {
  ListIconBadge,
  ListRow,
  ListSection,
  NavigationStack,
  ToggleRow,
  useNavigation,
} from '../ios';
import { AiDailyTagsPage } from './ai/AiDailyTagsPage';
import { AiLogsPage } from './ai/AiLogsPage';
import { AiModelPage } from './ai/AiModelPage';
import { AiQualityPage } from './ai/AiQualityPage';
import { AiQuotaPage } from './ai/AiQuotaPage';
import { AiUsagePage } from './ai/AiUsagePage';
import { AiAdminProvider, useAiAdminContext } from './ai/useAiAdmin';
import {
  AnalyticsAdminProvider,
  AnalyticsEnvPage,
  AnalyticsFeaturesPage,
  AnalyticsMembersPage,
  AnalyticsOverviewPage,
  AnalyticsPagesPage,
  AnalyticsRetentionPage,
  useAnalyticsAdminContext,
} from './analytics';
import { UsersListPage } from './users/UsersListPage';
import { AdminUsersProvider, useAdminUsersContext } from './users/useAdminUsers';

export interface AdminHomeProps {
  currentUser: PublicPlayer;
  aiStatus: AiPublicStatus;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
  onSelectRoom?: (roomId: string) => void;
  onOpenEditProfile: () => void;
  onLogout: () => void;
  footerSlot?: React.ReactNode;
}

interface AdminHomeContentProps {
  aiStatus: AiPublicStatus;
  onOpenEditProfile: () => void;
  onLogout: () => void;
  footerSlot?: React.ReactNode;
}

const AdminHomeContent: React.FC<AdminHomeContentProps> = ({
  aiStatus,
  onOpenEditProfile,
  onLogout,
  footerSlot,
}) => {
  const { push } = useNavigation();
  const { currentUser, users, loading: usersLoading } = useAdminUsersContext();
  const {
    config,
    configLoading,
    togglingBubble,
    dailyPromptsStatus,
    dailyPromptsLoading,
    todayCalls,
    toggleGlobalBubble,
  } = useAiAdminContext();
  const {
    config: analyticsConfig,
    configLoading: analyticsConfigLoading,
    togglingTracking,
    toggleTrackingEnabled,
  } = useAnalyticsAdminContext();

  const isSuperAdmin = currentUser.role === 'super_admin';
  const bubbleEnabled = config ? config.bubbleEnabled : aiStatus.bubbleEnabled;

  const dailyPromptsSummary =
    configLoading && !config
      ? '…'
      : !config?.dailyCommentPromptsEnabled
        ? '已关闭'
        : dailyPromptsLoading && !dailyPromptsStatus
          ? '…'
          : dailyPromptsStatus?.pack.source === 'ai'
            ? '已同步'
            : '静态库';

  return (
    <div className={`${footerSlot ? 'pt-1' : 'pt-1 pb-6'} tabular-nums`}>
      {/* Top Apple-ID Style Super Admin Card */}
      <ListSection>
        <div className="px-4 py-3.5 flex items-center gap-3">
          <SuperAdminAvatar size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[18px] font-semibold leading-[1.25] tracking-[-0.015em] text-[var(--ios-label)] truncate min-w-0">
                {currentUser.nickname}
              </h2>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onOpenEditProfile}
                  className="min-h-[28px] px-2.5 rounded-full bg-[#007AFF]/10 hover:bg-[#007AFF]/15 text-[13px] font-medium text-[var(--ios-blue)] active:opacity-55 transition-all whitespace-nowrap cursor-pointer"
                >
                  改密
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  aria-label="退出登录"
                  className="min-h-[28px] px-2.5 rounded-full bg-[#007AFF]/10 hover:bg-[#007AFF]/15 text-[13px] font-medium text-[var(--ios-blue)] active:opacity-55 transition-all whitespace-nowrap cursor-pointer"
                >
                  退出
                </button>
              </div>
            </div>

            <p className="mt-1 text-[13px] leading-[1.3] text-[var(--ios-label2)] tabular-nums break-words">
              {`系统超管 · 账号 ${currentUser.account}`}
            </p>
          </div>
        </div>
      </ListSection>

      {/* Section: 账号 */}
      <ListSection header="账号">
        <ListRow
          icon={<ListIconBadge color="#007AFF" icon={<Users />} />}
          title="成员列表"
          value={usersLoading ? '…' : `${users.length} 人`}
          chevron
          onClick={() =>
            push({
              key: 'users',
              title: '成员列表',
              largeTitle: true,
              backLabel: '管理',
              render: () => <UsersListPage routeKey="users" />,
            })
          }
        />
      </ListSection>

      {/* Section: AI */}
      <ListSection header="AI">
        <ToggleRow
          icon={<ListIconBadge color="#34C759" icon={<Sparkles />} />}
          title="AI 助手"
          subtitle={bubbleEnabled ? '全站已开启' : '已全局关闭'}
          checked={bubbleEnabled}
          disabled={configLoading || togglingBubble || !config}
          onChange={() => void toggleGlobalBubble()}
        />

        <ListRow
          icon={<ListIconBadge color="#5856D6" icon={<KeyRound />} />}
          title="模型与密钥"
          value={
            configLoading ? (
              '…'
            ) : config?.configured ? (
              config.model
            ) : (
              <span className="text-[var(--ios-red)] font-medium">未配置</span>
            )
          }
          chevron
          onClick={() =>
            push({
              key: 'ai-model',
              title: '模型与密钥',
              backLabel: '管理',
              render: () => <AiModelPage />,
            })
          }
        />

        <ListRow
          icon={<ListIconBadge color="#FF9500" icon={<Flame />} />}
          title="每日热词"
          value={dailyPromptsSummary}
          chevron
          onClick={() =>
            push({
              key: 'ai-daily-tags',
              title: '每日热词',
              backLabel: '管理',
              render: () => <AiDailyTagsPage />,
            })
          }
        />

        <ListRow
          icon={<ListIconBadge color="#FF3B30" icon={<ShieldAlert />} />}
          title="内容质量与风控"
          subtitle="周榜锐评下架 · 禁用词表 · 帮写监控"
          chevron
          onClick={() =>
            push({
              key: 'ai-quality',
              title: '内容质量与风控',
              backLabel: '管理',
              render: () => <AiQualityPage />,
            })
          }
        />

        <ListRow
          icon={<ListIconBadge color="#007AFF" icon={<BarChart3 />} />}
          title="用量统计"
          value={todayCalls !== null ? `今日 ${todayCalls} 次` : '…'}
          chevron
          onClick={() =>
            push({
              key: 'ai-usage',
              title: '用量统计',
              backLabel: '管理',
              render: () => <AiUsagePage routeKey="ai-usage" />,
            })
          }
        />

        <ListRow
          icon={<ListIconBadge color="#30B0C7" icon={<ScrollText />} />}
          title="调用日志"
          value={config?.mockLogCount ? '含演示' : undefined}
          chevron
          onClick={() =>
            push({
              key: 'ai-logs',
              title: '调用日志',
              backLabel: '管理',
              render: () => <AiLogsPage routeKey="ai-logs" />,
            })
          }
        />

        <ListRow
          icon={<ListIconBadge color="#8E8E93" icon={<SlidersHorizontal />} />}
          title="配额与计价"
          value={
            config
              ? config.governance.dailyRequestLimitPerUser > 0
                ? `${config.governance.dailyRequestLimitPerUser}次/日`
                : '不限'
              : '…'
          }
          chevron
          onClick={() =>
            push({
              key: 'ai-quota',
              title: '配额与计价',
              backLabel: '管理',
              render: () => <AiQuotaPage />,
            })
          }
        />
      </ListSection>

      {/* Section: 数据统计 (严格仅 super_admin 可见) */}
      {isSuperAdmin && (
        <ListSection header="数据统计">
          <ToggleRow
            icon={<ListIconBadge color="#10B981" icon={<Activity />} />}
            title="埋点采集"
            subtitle={
              analyticsConfigLoading && !analyticsConfig
                ? '读取配置中…'
                : analyticsConfig?.trackingEnabled
                  ? '全站行为埋点采集中'
                  : '已暂停全站埋点采集'
            }
            checked={Boolean(analyticsConfig?.trackingEnabled)}
            disabled={analyticsConfigLoading || togglingTracking || !analyticsConfig}
            onChange={() => void toggleTrackingEnabled()}
          />

          <ListRow
            icon={<ListIconBadge color="#C60100" icon={<TrendingUp />} />}
            title="数据概览"
            chevron
            onClick={() =>
              push({
                key: 'analytics-overview',
                title: '数据概览',
                backLabel: '管理',
                render: () => <AnalyticsOverviewPage />,
              })
            }
          />

          <ListRow
            icon={<ListIconBadge color="#007AFF" icon={<FileBarChart />} />}
            title="页面分析"
            chevron
            onClick={() =>
              push({
                key: 'analytics-pages',
                title: '页面分析',
                backLabel: '管理',
                render: () => <AnalyticsPagesPage />,
              })
            }
          />

          <ListRow
            icon={<ListIconBadge color="#FF9500" icon={<MousePointerClick />} />}
            title="点击与功能"
            chevron
            onClick={() =>
              push({
                key: 'analytics-features',
                title: '点击与功能',
                backLabel: '管理',
                render: () => <AnalyticsFeaturesPage />,
              })
            }
          />

          <ListRow
            icon={<ListIconBadge color="#EC4899" icon={<UserCheck />} />}
            title="人员维度"
            chevron
            onClick={() =>
              push({
                key: 'analytics-members',
                title: '人员维度',
                backLabel: '管理',
                render: () => <AnalyticsMembersPage />,
              })
            }
          />

          <ListRow
            icon={<ListIconBadge color="#5856D6" icon={<Repeat />} />}
            title="用户留存"
            chevron
            onClick={() =>
              push({
                key: 'analytics-retention',
                title: '用户留存',
                backLabel: '管理',
                render: () => <AnalyticsRetentionPage />,
              })
            }
          />

          <ListRow
            icon={<ListIconBadge color="#30B0C7" icon={<Smartphone />} />}
            title="运行环境"
            chevron
            onClick={() =>
              push({
                key: 'analytics-env',
                title: '运行环境',
                backLabel: '管理',
                render: () => <AnalyticsEnvPage />,
              })
            }
          />
        </ListSection>
      )}

      {footerSlot ? <div className="px-4 pt-1 pb-6 space-y-3">{footerSlot}</div> : null}
    </div>
  );
};

const AdminHomeBridge: React.FC<AdminHomeProps> = ({
  currentUser,
  aiStatus,
  onDataUpdate,
  onToast,
  onSelectRoom,
  onOpenEditProfile,
  onLogout,
  footerSlot,
}) => {
  const { disabledUserIds, syncDisabledUserIds } = useAiAdminContext();

  return (
    <AdminUsersProvider
      currentUser={currentUser}
      onDataUpdate={onDataUpdate}
      onToast={onToast}
      onSelectRoom={onSelectRoom}
      externalAiDisabledUserIds={disabledUserIds}
      onAiDisabledUserIdsChange={syncDisabledUserIds}
    >
      <NavigationStack
        mode="inline-root"
        className="min-h-full"
        root={{
          key: 'admin-home',
          title: '管理',
          largeTitle: true,
          render: () => (
            <AdminHomeContent
              aiStatus={aiStatus}
              onOpenEditProfile={onOpenEditProfile}
              onLogout={onLogout}
              footerSlot={footerSlot}
            />
          ),
        }}
      />
    </AdminUsersProvider>
  );
};

export const AdminHome: React.FC<AdminHomeProps> = (props) => {
  return (
    <AiAdminProvider
      enabled={true}
      onDataUpdate={props.onDataUpdate}
      onToast={props.onToast}
    >
      <AnalyticsAdminProvider
        enabled={props.currentUser.role === 'super_admin'}
        onDataUpdate={props.onDataUpdate}
        onToast={props.onToast}
        onTrackingEnabledChange={setTrackingEnabled}
      >
        <AdminHomeBridge {...props} />
      </AnalyticsAdminProvider>
    </AiAdminProvider>
  );
};
