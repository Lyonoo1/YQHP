import React, { useState } from 'react';
import {
  ChevronRight,
  Clock,
  LogIn,
  LogOut,
  Pencil,
  Shield,
  ShieldCheck,
  User,
  UserPlus,
  Users,
} from 'lucide-react';
import { api, setAuthToken } from '../lib/api';
import { setTrackingEnabled } from '../lib/track';
import type { DevInstallMockMode } from '../lib/usePWAInstall';
import { isDiningRoom, isRosterUser, sortLeaderboard } from '../shared/scoring';
import type {
  AiPublicStatus,
  BootstrapResponse,
  MatchRoom,
  PlayerSummary,
  PublicPlayer,
} from '../shared/types';
import { AiDashboard } from './admin/ai/AiDashboard';
import { AiAdminProvider, useAiAdminContext } from './admin/ai/useAiAdmin';
import {
  AnalyticsAdminProvider,
  AnalyticsDashboard,
  type AnalyticsSectionKey,
  useAnalyticsAdminContext,
} from './admin/analytics';
import { PillTabs, Toggle } from './admin/ui';
import { UsersGrid } from './admin/users/UsersGrid';
import { AdminUsersProvider } from './admin/users/useAdminUsers';
import { AdminUsersPanel } from './AdminUsersPanel';
import { BottomSheetModal } from './BottomSheetModal';
import { EditProfileModal } from './EditProfileModal';
import { PlayerAvatar, SuperAdminAvatar } from './PlayerAvatar';

interface ProfileViewProps {
  currentUser: PublicPlayer | null;
  players: PlayerSummary[];
  rooms: MatchRoom[];
  aiStatus: AiPublicStatus;
  installBannerEnabled?: boolean;
  countdownText: string;
  onOpenAuth: (mode: 'login' | 'register') => void;
  onLogout: () => void;
  onSelectPlayer: (playerId: string) => void;
  onSelectRoom: (roomId: string) => void;
  onViewActivity: (playerId: string) => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
  devInstallMockMode?: DevInstallMockMode;
  onSelectDevInstallMock?: (mode: DevInstallMockMode) => void;
}

type SuperAdminMainTab = 'users' | 'ai' | 'analytics';

interface SuperAdminWorkspaceBridgeProps {
  currentUser: PublicPlayer;
  aiStatus: AiPublicStatus;
  installBannerEnabled: boolean;
  activeTab: SuperAdminMainTab;
  onTabChange: (next: SuperAdminMainTab) => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
  onSelectRoom: (roomId: string) => void;
  onOpenEditProfile: () => void;
  onLogout: () => void;
  footerSlot: React.ReactNode;
}

const SuperAdminWorkspaceBridge: React.FC<SuperAdminWorkspaceBridgeProps> = ({
  currentUser,
  aiStatus,
  installBannerEnabled,
  activeTab,
  onTabChange,
  onDataUpdate,
  onToast,
  onSelectRoom,
  onOpenEditProfile,
  onLogout,
  footerSlot,
}) => {
  const { disabledUserIds, syncDisabledUserIds, config } = useAiAdminContext();
  const { config: analyticsConfig } = useAnalyticsAdminContext();
  const [analyticsSection, setAnalyticsSection] = useState<AnalyticsSectionKey>('overview');
  const [togglingInstallBanner, setTogglingInstallBanner] = useState(false);

  const isSuperAdmin = currentUser.role === 'super_admin';
  const effectiveTab: SuperAdminMainTab =
    activeTab === 'analytics' && !isSuperAdmin ? 'users' : activeTab;

  const bubbleEnabled = config ? config.bubbleEnabled : aiStatus.bubbleEnabled;
  const analyticsTrackingEnabled = analyticsConfig?.trackingEnabled ?? true;
  const isAiTab = effectiveTab === 'ai';
  const isAnalyticsTab = effectiveTab === 'analytics';

  const handleToggleInstallBanner = async (next: boolean) => {
    if (!isSuperAdmin || togglingInstallBanner) return;
    setTogglingInstallBanner(true);
    try {
      const res = await api.adminUpdateSiteConfig({ installBannerEnabled: next });
      onDataUpdate(res.bootstrap);
      onToast(
        res.installBannerEnabled
          ? '已开启桌面安装引导条（仍按 7 天冷却规则展示）'
          : '已全局关闭桌面安装引导条，所有用户不再显示',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新桌面安装引导开关失败');
    } finally {
      setTogglingInstallBanner(false);
    }
  };

  return (
    <AdminUsersProvider
      currentUser={currentUser}
      onDataUpdate={onDataUpdate}
      onToast={onToast}
      onSelectRoom={onSelectRoom}
      externalAiDisabledUserIds={disabledUserIds}
      onAiDisabledUserIdsChange={syncDisabledUserIds}
    >
      <div className="min-h-full bg-[#FAFBFD] px-3 pt-3 pb-6 space-y-3">
        {/* Top Super Admin Locker Room Card */}
        <section className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-4">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <SuperAdminAvatar size="lg" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h1 className="text-[17px] font-bold text-[#141518] truncate">
                    {currentUser.nickname}
                  </h1>
                  <span className="px-2 py-0.5 rounded-md bg-[#141518] text-white text-[10px] font-bold leading-none shrink-0">
                    系统超管
                  </span>
                </div>
                <p className="text-xs text-[#6B7280] tabular-nums truncate mt-1">
                  账号 {currentUser.account}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onOpenEditProfile}
                className="min-h-[36px] px-3 rounded-xl border border-[#E6E8EC] bg-[#FAFBFD] hover:bg-[#F1F3F6] active:scale-[0.98] text-xs font-semibold text-[#141518] transition-all whitespace-nowrap cursor-pointer"
              >
                改密
              </button>
              <button
                type="button"
                onClick={onLogout}
                aria-label="退出登录"
                className="min-h-[36px] px-3 rounded-xl border border-[#E6E8EC] bg-white hover:bg-[#FEF2F2] hover:border-[#FECACA] active:scale-[0.98] text-xs font-semibold text-[#6B7280] hover:text-[#C60100] transition-all whitespace-nowrap cursor-pointer"
              >
                退出
              </button>
            </div>
          </div>

          {isSuperAdmin && (
            <div className="mt-3.5 pt-3 border-t border-[#E6E8EC]/70 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      installBannerEnabled ? 'bg-[#10B981]' : 'bg-[#9CA3AF]'
                    }`}
                  />
                  <p className="text-[13.5px] font-bold text-[#141518] truncate">
                    桌面安装引导条
                  </p>
                </div>
                <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">
                  {installBannerEnabled
                    ? '已开启 · 未安装用户按原 7 天冷却展示'
                    : '已全局关闭 · 所有人不可见'}
                </p>
              </div>
              <Toggle
                checked={installBannerEnabled}
                disabled={togglingInstallBanner}
                loading={togglingInstallBanner}
                ariaLabel="桌面安装引导条开关"
                dataTestId="super-admin-install-banner-toggle"
                size="sm"
                onChange={(next) => void handleToggleInstallBanner(next)}
              />
            </div>
          )}
        </section>

        {/* Main Workspace Tabs: Users / AI / Analytics */}
        <PillTabs<SuperAdminMainTab>
          layoutId="super-admin-main-tab"
          fullWidth
          variant="red"
          ariaLabel="超管工作台模块"
          value={effectiveTab}
          onChange={onTabChange}
          options={[
            { value: 'users', label: '账号' },
            {
              value: 'ai',
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <span>AI</span>
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
                      isAiTab
                        ? 'bg-white/20 text-white'
                        : bubbleEnabled
                          ? 'bg-[#DCFCE7] text-[#15803D]'
                          : 'bg-white text-[#6B7280] shadow-[0_1px_2px_rgba(20,21,24,0.06)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`w-1.5 h-1.5 rounded-full ${
                        isAiTab
                          ? bubbleEnabled
                            ? 'bg-[#4ADE80]'
                            : 'bg-white/60'
                          : bubbleEnabled
                            ? 'bg-[#16A34A]'
                            : 'bg-[#9CA3AF]'
                      }`}
                    />
                    <span>{bubbleEnabled ? '已开启' : '已关闭'}</span>
                  </span>
                </span>
              ),
            },
            ...(isSuperAdmin
              ? [
                  {
                    value: 'analytics' as const,
                    label: (
                      <span className="inline-flex items-center gap-1.5">
                        <span>统计</span>
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
                            isAnalyticsTab
                              ? 'bg-white/20 text-white'
                              : analyticsTrackingEnabled
                                ? 'bg-[#DCFCE7] text-[#15803D]'
                                : 'bg-white text-[#6B7280] shadow-[0_1px_2px_rgba(20,21,24,0.06)]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`w-1.5 h-1.5 rounded-full ${
                              isAnalyticsTab
                                ? analyticsTrackingEnabled
                                  ? 'bg-[#4ADE80]'
                                  : 'bg-white/60'
                                : analyticsTrackingEnabled
                                  ? 'bg-[#16A34A]'
                                  : 'bg-[#9CA3AF]'
                            }`}
                          />
                          <span>{analyticsTrackingEnabled ? '已开启' : '已关闭'}</span>
                        </span>
                      </span>
                    ),
                  },
                ]
              : []),
          ]}
        />

        {effectiveTab === 'users' ? (
          <UsersGrid className="!px-0 !pt-0 !pb-1" />
        ) : effectiveTab === 'ai' ? (
          <div className="-mx-3 -mt-1 -mb-4">
            <AiDashboard />
          </div>
        ) : (
          <div className="-mx-3 -mt-1 -mb-4">
            <AnalyticsDashboard
              section={analyticsSection}
              onSectionChange={setAnalyticsSection}
            />
          </div>
        )}

        {footerSlot}
      </div>
    </AdminUsersProvider>
  );
};

export const ProfileView: React.FC<ProfileViewProps> = ({
  currentUser,
  players,
  rooms,
  aiStatus,
  installBannerEnabled = true,
  countdownText,
  onOpenAuth,
  onLogout,
  onSelectPlayer,
  onSelectRoom,
  onViewActivity,
  onDataUpdate,
  onToast,
  devInstallMockMode = 'off',
  onSelectDevInstallMock,
}) => {
  const [editOpen, setEditOpen] = useState(false);
  const [adminSheetOpen, setAdminSheetOpen] = useState(false);
  const [superAdminTab, setSuperAdminTab] = useState<SuperAdminMainTab>('users');
  const [switchConfirmOpen, setSwitchConfirmOpen] = useState(false);
  const [switchingToPlayer, setSwitchingToPlayer] = useState(false);
  const [devQuickLoginRole, setDevQuickLoginRole] = useState<'super_admin' | 'player' | null>(
    null,
  );

  const isHiddenSuperAdmin = Boolean(
    currentUser && (currentUser.role === 'super_admin' || currentUser.hiddenFromRoster),
  );
  const isSpectator = Boolean(currentUser && currentUser.role === 'spectator');
  const isPlayerAdmin = Boolean(
    currentUser && currentUser.role === 'admin' && !currentUser.hiddenFromRoster,
  );

  const safePlayers = Array.isArray(players) ? players.filter(isRosterUser) : [];
  const safeRooms = Array.isArray(rooms) ? rooms : [];

  const myProfile =
    currentUser && !isHiddenSuperAdmin && !isSpectator
      ? safePlayers.find((p) => p.id === currentUser.id) ?? null
      : null;

  const heatOrder = sortLeaderboard(safePlayers, 'heat');
  const myRank =
    currentUser && !isHiddenSuperAdmin && !isSpectator
      ? heatOrder.findIndex((p) => p.id === currentUser.id) + 1
      : null;

  const myRooms =
    currentUser && !isHiddenSuperAdmin
      ? safeRooms.filter(
          (r) =>
            r.redTeam.some((s) => s?.userId === currentUser.id) ||
            r.blueTeam.some((s) => s?.userId === currentUser.id) ||
            r.bench.some((b) => b.userId === currentUser.id) ||
            (r.diningMembers ?? []).some((m) => m.userId === currentUser.id),
        )
      : [];

  const handleConfirmSwitchToPlayer = async () => {
    if (switchingToPlayer) return;
    setSwitchingToPlayer(true);
    try {
      const next = await api.switchToPlayer();
      onDataUpdate(next);
      setSwitchConfirmOpen(false);
      const assignedJersey = next.currentUser?.jerseyNumber;
      onToast(
        assignedJersey && assignedJersey !== '--'
          ? `已加入球员榜，已自动分配 #${assignedJersey} 号球衣`
          : '已加入球员榜，并自动分配球衣号码',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '转换失败，请稍后重试');
    } finally {
      setSwitchingToPlayer(false);
    }
  };

  const handleDevQuickLogin = async (role: 'super_admin' | 'player') => {
    if (!import.meta.env.DEV || devQuickLoginRole) return;
    setDevQuickLoginRole(role);
    try {
      const res = await api.devQuickLogin(role);
      setAuthToken(res.token);
      onDataUpdate(res.bootstrap);
      onToast(`[本地测试] 已切换为 ${res.user.nickname}（${res.user.account}）`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '本地快速登录失败');
    } finally {
      setDevQuickLoginRole(null);
    }
  };

  const devAndRulesSections = (
    <>
      {import.meta.env.DEV && (
        <section className="bg-white rounded-2xl border border-dashed border-[#D1D5DB] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#141518]">
              本地快速测试{currentUser ? '切号' : '登录'}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#C60100] text-[10px] font-semibold">
              仅 DEV 可见
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={Boolean(devQuickLoginRole)}
              onClick={() => void handleDevQuickLogin('super_admin')}
              className="min-h-[40px] px-2.5 rounded-xl bg-[#141518] hover:bg-[#272930] active:scale-[0.98] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition-all"
            >
              <Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {devQuickLoginRole === 'super_admin' ? '切换中...' : '一键登录管理员'}
              </span>
            </button>
            <button
              type="button"
              disabled={Boolean(devQuickLoginRole)}
              onClick={() => void handleDevQuickLogin('player')}
              className="min-h-[40px] px-2.5 rounded-xl border border-[#DCE0E6] bg-[#F8F9FB] hover:bg-[#EFF1F5] active:scale-[0.98] text-[#141518] text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition-all"
            >
              <User className="w-3.5 h-3.5 shrink-0 text-[#C60100]" aria-hidden="true" />
              <span>
                {devQuickLoginRole === 'player' ? '切换中...' : '一键登录测试球手'}
              </span>
            </button>
          </div>

          {onSelectDevInstallMock && (
            <div className="pt-2.5 border-t border-dashed border-[#E5E7EB] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-[#374151]">
                  模拟「添加到桌面」机型提示
                </span>
                <span className="text-[10.5px] text-[#6B7280]">切换后立即生效</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { key: 'ios-safari', label: '苹果 Safari' },
                    { key: 'ios-wechat', label: '苹果微信' },
                    { key: 'android-native', label: '安卓一键' },
                    { key: 'android-browser', label: '安卓浏览器' },
                    { key: 'android-wechat', label: '安卓微信' },
                    { key: 'off', label: '恢复真实' },
                  ] as const
                ).map((item) => {
                  const active = devInstallMockMode === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => onSelectDevInstallMock(item.key)}
                      className={`h-8 px-2 rounded-lg text-[11px] font-semibold transition-all ${
                        active
                          ? 'bg-[#C60100] text-white shadow-xs'
                          : 'bg-[#F5F6F8] text-[#374151] hover:bg-[#EAECEF]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Rules & Weekly Monday 00:00 Reset Card */}
      <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4 space-y-2.5 text-xs text-[#4B5563]">
        <div className="flex items-center gap-2 font-semibold text-[#141518]">
          <Clock className="w-4 h-4 text-[#C60100]" aria-hidden="true" />
          <span className="tabular-nums">每周一 00:00 清零评分评论 · 距重置 {countdownText}</span>
        </div>
        <p className="leading-relaxed text-[#6B7280]">
          每人每天可给每位球员打 1 次分，当天可修改、次日可再评，每次评分均独立计入本周均分；每周一零点清空上周的球员评分、热评回复与点赞数据；约球房间开打满 2 小时、约饭开饭满 1 小时后自动结束并归档至「记录」；已注册球手账号永久保留。
        </p>
        <div className="flex items-center gap-2 pt-1 text-[#6B7280]">
          <ShieldCheck className="w-4 h-4 text-[#6B7280] shrink-0" aria-hidden="true" />
          <span>纯园区虎扑评分与热评互动，不录入得分/篮板等复杂技术统计。</span>
        </div>
      </section>
    </>
  );

  if (currentUser && isHiddenSuperAdmin) {
    return (
      <>
        <AiAdminProvider
          enabled={true}
          onDataUpdate={onDataUpdate}
          onToast={onToast}
        >
          <AnalyticsAdminProvider
            enabled={currentUser.role === 'super_admin'}
            onDataUpdate={onDataUpdate}
            onToast={onToast}
            onTrackingEnabledChange={setTrackingEnabled}
          >
            <SuperAdminWorkspaceBridge
              currentUser={currentUser}
              aiStatus={aiStatus}
              installBannerEnabled={installBannerEnabled}
              activeTab={superAdminTab}
              onTabChange={setSuperAdminTab}
              onDataUpdate={onDataUpdate}
              onToast={onToast}
              onSelectRoom={onSelectRoom}
              onOpenEditProfile={() => setEditOpen(true)}
              onLogout={onLogout}
              footerSlot={devAndRulesSections}
            />
          </AnalyticsAdminProvider>
        </AiAdminProvider>
        <EditProfileModal
          open={editOpen}
          currentUser={currentUser}
          onClose={() => setEditOpen(false)}
          onDataUpdate={onDataUpdate}
          onToast={onToast}
        />
      </>
    );
  }

  return (
    <div className="px-3 pt-3 pb-6 space-y-3">
      {!currentUser ? (
        <section className="bg-white rounded-2xl border border-[#E6E8EC] p-5 text-center">
          <h1 className="text-lg font-bold text-[#141518]">登录园区虎扑</h1>
          <p className="text-xs text-[#6B7280] mt-1.5 leading-relaxed">
            未登录仅可浏览评分、热评与约球房；登录后可参与球员打分、点赞、互相回复及自定义约球报名。
          </p>

          <div className="grid grid-cols-2 gap-2.5 mt-5">
            <button
              type="button"
              data-track="click_auth_login_open"
              onClick={() => onOpenAuth('login')}
              className="min-h-[44px] rounded-xl bg-[#C60100] text-white text-sm font-semibold flex items-center justify-center gap-1.5"
            >
              <LogIn className="w-4 h-4" />
              <span>账号登录</span>
            </button>
            <button
              type="button"
              data-track="click_auth_register_open"
              onClick={() => onOpenAuth('register')}
              className="min-h-[44px] rounded-xl border border-[#DCE0E6] bg-white text-[#141518] text-sm font-semibold flex items-center justify-center gap-1.5"
            >
              <UserPlus className="w-4 h-4" />
              <span>注册成球员</span>
            </button>
          </div>

          <p className="text-[11px] text-[#6B7280] mt-4">
            请使用本人账号与密码登录；如尚未修改初始密码，登录后请及时在「编辑」中设置专属密码
          </p>
        </section>
      ) : (
        <>
          {/* Logged-in Player (or Player Admin) Jersey Card */}
          <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4">
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onViewActivity(currentUser.id)}
                  aria-label={`查看 ${currentUser.nickname} 的个人活动记录`}
                  className="shrink-0 rounded-2xl hover:ring-2 hover:ring-[#C60100]/35 active:scale-95 transition-all"
                >
                  <PlayerAvatar
                    nickname={currentUser.nickname}
                    jerseyNumber={currentUser.jerseyNumber}
                    avatarBg={currentUser.avatarBg}
                    avatarPreset={currentUser.avatarPreset}
                    role={currentUser.role}
                    size="lg"
                  />
                </button>
                <div className="min-w-0">
                  <h1 className="text-lg font-bold text-[#141518] truncate">
                    {currentUser.nickname}
                  </h1>
                  <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                    {isPlayerAdmin && (
                      <span className="px-1.5 py-0.5 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#C60100] text-[10px] font-semibold leading-none shrink-0">
                        管理员
                      </span>
                    )}
                    {isSpectator && (
                      <span className="px-1.5 py-0.5 rounded-md bg-[#EEF2FF] border border-[#C7D2FE] text-[#3730A3] text-[10px] font-semibold leading-none shrink-0">
                        游客
                      </span>
                    )}
                    <span className="text-xs text-[#6B7280] tabular-nums truncate">
                      {isSpectator
                        ? `账号 ${currentUser.account} · 仅打分评论与饭局`
                        : `账号 ${currentUser.account} · #${currentUser.jerseyNumber}`}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-track="click_profile_edit_open"
                  onClick={() => setEditOpen(true)}
                  className="min-h-[40px] px-2.5 rounded-xl border border-[#C60100]/35 bg-[#FEF2F2]/60 text-xs font-semibold text-[#C60100] hover:bg-[#FEF2F2] flex items-center gap-1 whitespace-nowrap"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>编辑</span>
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  aria-label="退出登录"
                  className="min-h-[40px] px-2.5 rounded-xl border border-[#E6E8EC] text-xs font-medium text-[#6B7280] hover:text-[#141518] flex items-center gap-1 whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>退出</span>
                </button>
              </div>
            </div>

            {myProfile && (
              <div className="grid grid-cols-3 gap-2 mt-4 pt-4 border-t border-[#F0F2F5] text-center">
                <div>
                  <p className="font-score text-2xl font-extrabold text-[#C60100] leading-none">
                    {myProfile.averageScore !== null
                      ? myProfile.averageScore.toFixed(1)
                      : '--'}
                  </p>
                  <p className="text-[11px] text-[#6B7280] mt-1">本周我的均分</p>
                </div>
                <div>
                  <p className="font-score text-2xl font-extrabold text-[#141518] leading-none">
                    #{myRank}
                  </p>
                  <p className="text-[11px] text-[#6B7280] mt-1">实时热度排名</p>
                </div>
                <div>
                  <p className="font-score text-2xl font-extrabold text-[#141518] leading-none">
                    {myProfile.heatScore}
                  </p>
                  <p className="text-[11px] text-[#6B7280] mt-1">本周热度值</p>
                </div>
              </div>
            )}

            {isSpectator && (
              <div className="mt-4 pt-3.5 border-t border-[#F0F2F5] flex items-center justify-between gap-3">
                <p className="text-xs text-[#6B7280] leading-relaxed">
                  想上场打球并进入园区球员榜？
                </p>
                <button
                  type="button"
                  data-testid="switch-to-player-btn"
                  onClick={() => setSwitchConfirmOpen(true)}
                  className="h-9 px-3.5 rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  加入球员榜
                </button>
              </div>
            )}
          </section>

          {/* Delegated Player Admin Entry Card */}
          {isPlayerAdmin && (
            <button
              type="button"
              onClick={() => setAdminSheetOpen(true)}
              className="w-full bg-white rounded-2xl border border-[#FECACA] p-4 flex items-center justify-between gap-3 text-left hover:bg-[#FFFDFD] active:scale-[0.99] transition-all"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#FEF2F2] text-[#C60100] flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#141518]">账号管理后台</p>
                  <p className="text-xs text-[#6B7280] mt-0.5 truncate">
                    查看全量账号、新增球手、免密重置密码与清理账号
                  </p>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-[#9CA3AF] shrink-0" aria-hidden="true" />
            </button>
          )}

          {/* My Joined Rooms */}
          <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4">
            <h2 className="text-sm font-bold text-[#141518] mb-2 tabular-nums">
              我已报名的房间 ({myRooms.length})
            </h2>
            {myRooms.length === 0 ? (
              <p className="text-xs text-[#9CA3AF]">
                {isSpectator ? '当前未参与任何约饭局' : '当前未在任何约球或约饭房间占座'}
              </p>
            ) : (
              <div className="space-y-2">
                {myRooms.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onSelectRoom(r.id)}
                    aria-label={`进入房间 ${r.title}`}
                    className="w-full min-h-[44px] px-3 py-2.5 rounded-xl bg-[#F7F8FA] hover:bg-[#EFF1F5] active:scale-[0.99] transition-all flex items-center justify-between gap-2 text-xs text-left group"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      {isDiningRoom(r) && (
                        <span className="px-1.5 py-0.5 rounded bg-[#C60100] text-white text-[10px] font-bold leading-none shrink-0">
                          约饭
                        </span>
                      )}
                      <span className="font-semibold text-[#141518] truncate group-hover:text-[#C60100] transition-colors">
                        {r.title}
                      </span>
                    </span>
                    <span className="flex items-center gap-1 text-[#6B7280] shrink-0">
                      <span className="max-w-[140px] truncate">{r.courtNote}</span>
                      <ChevronRight
                        className="w-3.5 h-3.5 text-[#9CA3AF] group-hover:text-[#C60100] transition-colors shrink-0"
                        aria-hidden="true"
                      />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {devAndRulesSections}

      {currentUser && (
        <EditProfileModal
          open={editOpen}
          currentUser={currentUser}
          onClose={() => setEditOpen(false)}
          onDataUpdate={onDataUpdate}
          onToast={onToast}
        />
      )}

      {currentUser && isPlayerAdmin && adminSheetOpen && (
        <AdminUsersPanel
          currentUser={currentUser}
          onDataUpdate={onDataUpdate}
          onToast={onToast}
          onSelectRoom={(roomId) => {
            setAdminSheetOpen(false);
            onSelectRoom(roomId);
          }}
          onClose={() => setAdminSheetOpen(false)}
        />
      )}

      {switchConfirmOpen && isSpectator && (
        <BottomSheetModal
          ariaLabel="确认加入球员榜"
          dismissDisabled={switchingToPlayer}
          onClose={() => {
            if (!switchingToPlayer) setSwitchConfirmOpen(false);
          }}
          panelClassName="w-full max-w-[420px] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-6 shadow-2xl space-y-4"
        >
          <div>
            <h3 className="text-base font-bold text-[#141518]">确认转为园区球员？</h3>
            <p className="text-xs text-[#6B7280] mt-1.5 leading-relaxed">
              加入后系统将为你自动分配一个空闲球衣号码，你的卡片会出现在球员评分列表与每周热度榜中，并可自由报名篮球约球房。
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={switchingToPlayer}
              onClick={() => setSwitchConfirmOpen(false)}
              className="min-h-[44px] rounded-xl border border-[#DCE0E6] bg-white text-sm font-semibold text-[#4B5563]"
            >
              先看看
            </button>
            <button
              type="button"
              data-testid="confirm-switch-to-player-btn"
              disabled={switchingToPlayer}
              onClick={handleConfirmSwitchToPlayer}
              className="min-h-[44px] rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-sm font-semibold disabled:opacity-60"
            >
              {switchingToPlayer ? '加入中...' : '确认加入'}
            </button>
          </div>
        </BottomSheetModal>
      )}
    </div>
  );
};
