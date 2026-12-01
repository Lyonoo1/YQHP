import React, { useState } from 'react';
import {
  ChevronRight,
  Clock,
  LogIn,
  LogOut,
  MessageSquare,
  Pencil,
  Shield,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { sortLeaderboard, starsToHupuScore } from '../shared/scoring';
import type {
  AiPublicStatus,
  BootstrapResponse,
  MatchRoom,
  PlayerSummary,
  PublicPlayer,
} from '../shared/types';
import { AdminAiDashboard } from './AdminAiDashboard';
import { AdminUsersPanel } from './AdminUsersPanel';
import { EditProfileModal } from './EditProfileModal';
import { PlayerAvatar } from './PlayerAvatar';

interface ProfileViewProps {
  currentUser: PublicPlayer | null;
  players: PlayerSummary[];
  rooms: MatchRoom[];
  aiStatus: AiPublicStatus;
  aiFloatingVisible: boolean;
  countdownText: string;
  onOpenAuth: (mode: 'login' | 'register') => void;
  onLogout: () => void;
  onSelectPlayer: (playerId: string) => void;
  onSelectRoom: (roomId: string) => void;
  onViewActivity: (playerId: string) => void;
  onToggleAiFloatingVisible: (next: boolean) => void;
  onOpenAiChat: () => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  currentUser,
  players,
  rooms,
  aiStatus,
  aiFloatingVisible,
  countdownText,
  onOpenAuth,
  onLogout,
  onSelectPlayer,
  onSelectRoom,
  onViewActivity,
  onToggleAiFloatingVisible,
  onOpenAiChat,
  onDataUpdate,
  onToast,
}) => {
  const [editOpen, setEditOpen] = useState(false);
  const [adminSheetOpen, setAdminSheetOpen] = useState(false);
  const [superAdminTab, setSuperAdminTab] = useState<'users' | 'ai'>('users');

  const isHiddenSuperAdmin = Boolean(
    currentUser && (currentUser.role === 'super_admin' || currentUser.hiddenFromRoster),
  );
  const isPlayerAdmin = Boolean(
    currentUser && currentUser.role === 'admin' && !currentUser.hiddenFromRoster,
  );

  const myProfile =
    currentUser && !isHiddenSuperAdmin
      ? players.find((p) => p.id === currentUser.id) ?? null
      : null;

  const heatOrder = sortLeaderboard(players, 'heat');
  const myRank =
    currentUser && !isHiddenSuperAdmin
      ? heatOrder.findIndex((p) => p.id === currentUser.id) + 1
      : null;

  const myRatedPlayers = players.filter((p) => p.myStars !== null);
  const myRooms =
    currentUser && !isHiddenSuperAdmin
      ? rooms.filter(
          (r) =>
            r.redTeam.some((s) => s?.userId === currentUser.id) ||
            r.blueTeam.some((s) => s?.userId === currentUser.id) ||
            r.bench.some((b) => b.userId === currentUser.id),
        )
      : [];

  return (
    <div className="px-3 pt-3 pb-6 space-y-3">
      {!currentUser ? (
        <section className="bg-white rounded-2xl border border-[#E6E8EC] p-5 text-center">
          <div className="w-14 h-14 rounded-2xl bg-[#141518] text-white font-score text-2xl font-extrabold flex items-center justify-center mx-auto">
            YY
          </div>
          <h1 className="text-lg font-bold text-[#141518] mt-3">登录园区虎扑</h1>
          <p className="text-xs text-[#6B7280] mt-1.5 leading-relaxed">
            未登录仅可浏览评分、热评与约球房；登录后可参与球员打分、点赞、互相回复及自定义约球报名。
          </p>

          <div className="grid grid-cols-2 gap-2.5 mt-5">
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="min-h-[44px] rounded-xl bg-[#C60100] text-white text-sm font-semibold flex items-center justify-center gap-1.5"
            >
              <LogIn className="w-4 h-4" />
              <span>账号登录</span>
            </button>
            <button
              type="button"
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
      ) : isHiddenSuperAdmin ? (
        <>
          {/* System Super Admin Identity Card */}
          <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4">
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-2xl bg-[#141518] text-white flex items-center justify-center shrink-0">
                  <Shield className="w-6 h-6 text-[#F87171]" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h1 className="text-lg font-bold text-[#141518] truncate">
                    {currentUser.nickname}
                  </h1>
                  <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                    <span className="px-1.5 py-0.5 rounded-md bg-[#141518] text-white text-[10px] font-semibold leading-none shrink-0">
                      系统超管
                    </span>
                    <span className="text-xs text-[#6B7280] tabular-nums truncate">
                      账号 {currentUser.account}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditOpen(true)}
                  className="min-h-[40px] px-2.5 rounded-xl border border-[#C60100]/35 bg-[#FEF2F2]/60 text-xs font-semibold text-[#C60100] hover:bg-[#FEF2F2] flex items-center gap-1 whitespace-nowrap"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>改密</span>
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
          </section>

          {/* Super Admin Workbench Mode Switcher */}
          <div
            role="tablist"
            aria-label="超管后台模块"
            className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-white border border-[#E6E8EC]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={superAdminTab === 'users'}
              onClick={() => setSuperAdminTab('users')}
              className={`min-h-[40px] rounded-xl text-xs font-bold transition-colors ${
                superAdminTab === 'users'
                  ? 'bg-[#141518] text-white'
                  : 'text-[#6B7280] hover:text-[#141518]'
              }`}
            >
              账号管理
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={superAdminTab === 'ai'}
              onClick={() => setSuperAdminTab('ai')}
              className={`min-h-[40px] rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5 ${
                superAdminTab === 'ai'
                  ? 'bg-[#C60100] text-white'
                  : 'text-[#6B7280] hover:text-[#141518]'
              }`}
            >
              <span>AI 中心与监控</span>
              <span
                className={`text-[10px] font-semibold ${
                  superAdminTab === 'ai'
                    ? 'text-white/85'
                    : aiStatus.configured
                      ? 'text-[#16A34A]'
                      : 'text-[#C60100]'
                }`}
              >
                {aiStatus.configured ? '已启用' : '未配置'}
              </span>
            </button>
          </div>

          {/* Floating Ball Settings Card (Hidden for everyone including super admin when API key is not configured) */}
          {aiStatus.configured && (
            <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#141518]">AI 球探悬浮球</p>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  在页面边缘展示可左右收起的 AI 对话气泡
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onOpenAiChat}
                  className="h-8 px-2.5 rounded-lg border border-[#E6E8EC] bg-[#F7F8FA] hover:bg-[#EFF1F5] text-xs font-semibold text-[#141518] whitespace-nowrap"
                >
                  打开对话
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={aiFloatingVisible}
                  aria-label="显示 AI 悬浮球"
                  onClick={() => onToggleAiFloatingVisible(!aiFloatingVisible)}
                  className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                    aiFloatingVisible ? 'bg-[#C60100]' : 'bg-[#D1D5DB]'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                      aiFloatingVisible ? 'translate-x-[22px]' : 'translate-x-[2px]'
                    }`}
                  />
                </button>
              </div>
            </section>
          )}

          {superAdminTab === 'users' ? (
            <AdminUsersPanel
              currentUser={currentUser}
              onDataUpdate={onDataUpdate}
              onToast={onToast}
              onSelectRoom={onSelectRoom}
            />
          ) : (
            <AdminAiDashboard onDataUpdate={onDataUpdate} onToast={onToast} />
          )}
        </>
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
                    <span className="text-xs text-[#6B7280] tabular-nums truncate">
                      账号 {currentUser.account} · #{currentUser.jerseyNumber}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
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
                  <p className="text-[11px] text-[#6B7280] mt-1">今日我的均分</p>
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
                  <p className="text-[11px] text-[#6B7280] mt-1">今日热度值</p>
                </div>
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

          {/* AI Floating Bubble Preference Card (Strictly hidden if Super Admin has not configured API Key) */}
          {aiStatus.configured && (
            <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#141518] text-white flex items-center justify-center shrink-0">
                  <MessageSquare className="w-4 h-4 text-[#FCA5A5]" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#141518]">AI 球探悬浮球</p>
                  <p className="text-xs text-[#6B7280] mt-0.5 truncate">
                    {aiStatus.userDisabled
                      ? '权限已被超管暂停'
                      : '在页面边缘显示可左右收起的 AI 对话气泡'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!aiStatus.userDisabled && (
                  <button
                    type="button"
                    onClick={onOpenAiChat}
                    className="h-8 px-2.5 rounded-lg border border-[#E6E8EC] bg-[#F7F8FA] hover:bg-[#EFF1F5] text-xs font-semibold text-[#141518] whitespace-nowrap"
                  >
                    对话
                  </button>
                )}
                <button
                  type="button"
                  role="switch"
                  aria-checked={aiFloatingVisible}
                  aria-label="显示 AI 悬浮球"
                  onClick={() => onToggleAiFloatingVisible(!aiFloatingVisible)}
                  className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                    aiFloatingVisible ? 'bg-[#C60100]' : 'bg-[#D1D5DB]'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                      aiFloatingVisible ? 'translate-x-[22px]' : 'translate-x-[2px]'
                    }`}
                  />
                </button>
              </div>
            </section>
          )}

          {/* My Today's Ratings */}
          <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4">
            <h2 className="text-sm font-bold text-[#141518] mb-2.5 tabular-nums">
              我今日打过的分 ({myRatedPlayers.length})
            </h2>
            {myRatedPlayers.length === 0 ? (
              <p className="text-xs text-[#9CA3AF]">今天还没有给队友或对手打分</p>
            ) : (
              <div className="divide-y divide-[#F0F2F5]">
                {myRatedPlayers.map((p) => (
                  <div
                    key={p.id}
                    className="w-full min-h-[48px] py-2 flex items-center justify-between gap-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => onViewActivity(p.id)}
                      aria-label={`查看 ${p.nickname} 的个人活动记录`}
                      className="shrink-0 rounded-lg hover:ring-2 hover:ring-[#C60100]/35 active:scale-95 transition-all"
                    >
                      <PlayerAvatar
                        nickname={p.nickname}
                        jerseyNumber={p.jerseyNumber}
                        avatarBg={p.avatarBg}
                        size="sm"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectPlayer(p.id)}
                      className="flex-1 min-w-0 flex items-center justify-between text-left active:opacity-80"
                    >
                      <span className="text-sm font-semibold text-[#141518] truncate">
                        {p.nickname}
                      </span>
                      <span className="font-score text-lg font-bold text-[#C60100] shrink-0 ml-2">
                        {starsToHupuScore(p.myStars!)} 分
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* My Joined Rooms */}
          <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4">
            <h2 className="text-sm font-bold text-[#141518] mb-2 tabular-nums">
              我已报名的约球房 ({myRooms.length})
            </h2>
            {myRooms.length === 0 ? (
              <p className="text-xs text-[#9CA3AF]">当前未在任何约球房间占座</p>
            ) : (
              <div className="space-y-2">
                {myRooms.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onSelectRoom(r.id)}
                    aria-label={`进入约球房 ${r.title}`}
                    className="w-full min-h-[44px] px-3 py-2.5 rounded-xl bg-[#F7F8FA] hover:bg-[#EFF1F5] active:scale-[0.99] transition-all flex items-center justify-between gap-2 text-xs text-left group"
                  >
                    <span className="font-semibold text-[#141518] truncate group-hover:text-[#C60100] transition-colors">
                      {r.title}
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

      {/* Rules & Weekly Monday 00:00 Reset Card */}
      <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4 space-y-2.5 text-xs text-[#4B5563]">
        <div className="flex items-center gap-2 font-semibold text-[#141518]">
          <Clock className="w-4 h-4 text-[#C60100]" aria-hidden="true" />
          <span className="tabular-nums">每周一 00:00 清零评分评论 · 距重置 {countdownText}</span>
        </div>
        <p className="leading-relaxed text-[#6B7280]">
          每周一零点仅清空上周的球员评分、热评回复与点赞数据；约球房间开打后锁定阵容，满 2 小时后自动结束并归档至「约球记录」；已注册球手账号永久保留。
        </p>
        <div className="flex items-center gap-2 pt-1 text-[#6B7280]">
          <ShieldCheck className="w-4 h-4 text-[#6B7280] shrink-0" aria-hidden="true" />
          <span>纯园区虎扑评分与热评互动，不录入得分/篮板等复杂技术统计。</span>
        </div>
      </section>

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
    </div>
  );
};
