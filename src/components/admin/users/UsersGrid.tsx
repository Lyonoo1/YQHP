import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Loader2, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { canManageTargetAccount } from '../../../shared/scoring';
import type { AdminUserAccount } from '../../../shared/types';
import { ConfirmSheet, PillTabs, useLongPressSelect } from '../ui';
import { CreateUserSheet } from './CreateUserSheet';
import { JerseyCard } from './JerseyCard';
import { UserEditSheet } from './UserEditSheet';
import { type FilterKey, useAdminUsersContext } from './useAdminUsers';

export interface UsersGridProps {
  className?: string;
}

const SPRING_TRANSITION = {
  type: 'spring',
  stiffness: 400,
  damping: 32,
} as const;

export const UsersGrid: React.FC<UsersGridProps> = ({ className = '' }) => {
  const {
    currentUser,
    users,
    loading,
    loadError,
    aiDisabledUserIds,
    savingKey,
    stats,
    reload,
    toggleUserAiAccess,
    batchSetUsersAiAccess,
    batchDeleteUsers,
    onToast,
  } = useAdminUsersContext();

  const isSuperAdmin = currentUser.role === 'super_admin';
  const filterTabsLayoutId = `users-filter-tabs-${useId()}`;

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [batchActionLoading, setBatchActionLoading] = useState<
    'ai-on' | 'ai-off' | 'delete' | null
  >(null);

  const {
    selectedIds,
    selecting,
    isSelected,
    toggle,
    selectAll,
    clear,
    getPressHandlers,
    consumeLongPress,
  } = useLongPressSelect({ delayMs: 450, moveThresholdPx: 10 });

  const canSelectUser = useCallback(
    (u: AdminUserAccount): boolean => {
      if (isSuperAdmin) {
        return !u.hiddenFromRoster && u.role !== 'super_admin' && u.id !== currentUser.id;
      }
      return canManageTargetAccount(currentUser, u, 'delete').allowed;
    },
    [isSuperAdmin, currentUser],
  );

  const filteredUsers = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    const cleanJerseyKeyword = keyword.startsWith('#') ? keyword.slice(1) : keyword;
    return users.filter((u) => {
      if (filter === 'admins' && u.role !== 'super_admin' && u.role !== 'admin') {
        return false;
      }
      if (filter === 'players' && u.role !== 'player') return false;
      if (filter === 'spectators' && u.role !== 'spectator') return false;
      if (!keyword) return true;
      return (
        u.nickname.toLowerCase().includes(keyword) ||
        u.account.toLowerCase().includes(keyword) ||
        u.jerseyNumber.toLowerCase().includes(keyword) ||
        (cleanJerseyKeyword !== '' &&
          u.jerseyNumber.toLowerCase().includes(cleanJerseyKeyword))
      );
    });
  }, [users, search, filter]);

  const selectableFilteredIds = useMemo(
    () => filteredUsers.filter((u) => canSelectUser(u)).map((u) => u.id),
    [filteredUsers, canSelectUser],
  );

  const allFilteredSelected =
    selectableFilteredIds.length > 0 &&
    selectableFilteredIds.every((id) => isSelected(id));

  const selectedUsers = useMemo(
    () => users.filter((u) => selectedIds.has(u.id)),
    [users, selectedIds],
  );

  const deletableSelectedUsers = useMemo(
    () =>
      selectedUsers.filter(
        (u) => canManageTargetAccount(currentUser, u, 'delete').allowed,
      ),
    [selectedUsers, currentUser],
  );

  const protectedSkippedCount = Math.max(
    0,
    selectedUsers.length - deletableSelectedUsers.length,
  );

  const aiTargetIds = useMemo(
    () =>
      selectedUsers
        .filter((u) => !u.hiddenFromRoster && u.role !== 'super_admin')
        .map((u) => u.id),
    [selectedUsers],
  );

  useEffect(() => {
    if (selecting && selectedUsers.length === 0) {
      clear();
    }
  }, [selecting, selectedUsers.length, clear]);

  const handleBatchAi = async (nextEnabled: boolean) => {
    if (batchActionLoading || aiTargetIds.length === 0) return;
    setBatchActionLoading(nextEnabled ? 'ai-on' : 'ai-off');
    try {
      const ok = await batchSetUsersAiAccess(aiTargetIds, nextEnabled);
      if (ok) {
        clear();
      }
    } finally {
      setBatchActionLoading(null);
    }
  };

  const handleOpenBatchDelete = () => {
    if (batchActionLoading) return;
    if (deletableSelectedUsers.length === 0) {
      onToast('所选账号均为受保护账号，不可删除');
      return;
    }
    setBatchDeleteOpen(true);
  };

  const handleConfirmBatchDelete = async () => {
    if (batchActionLoading || deletableSelectedUsers.length === 0) return;
    setBatchActionLoading('delete');
    try {
      await batchDeleteUsers(deletableSelectedUsers.map((u) => u.id));
      setBatchDeleteOpen(false);
      clear();
    } finally {
      setBatchActionLoading(null);
    }
  };

  const portals =
    typeof document !== 'undefined'
      ? createPortal(
          <div className="contents" onPointerDown={(e) => e.stopPropagation()}>
            <CreateUserSheet
              open={createOpen}
              onClose={() => setCreateOpen(false)}
              zIndexClass="z-[55]"
            />

            <UserEditSheet
              userId={editingUserId}
              onClose={() => setEditingUserId(null)}
              zIndexClass="z-[55]"
            />

            <ConfirmSheet
              open={batchDeleteOpen}
              onClose={() => {
                if (batchActionLoading !== 'delete') {
                  setBatchDeleteOpen(false);
                }
              }}
              zIndexClass="z-[55]"
              destructive
              loading={batchActionLoading === 'delete'}
              title={`确认永久删除 ${deletableSelectedUsers.length} 个账号？`}
              description={
                <div className="space-y-2">
                  <p>
                    即将永久删除以下{' '}
                    <span className="font-bold text-[#141518] tabular-nums">
                      {deletableSelectedUsers.length}
                    </span>{' '}
                    名成员：
                  </p>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto app-scroll py-0.5">
                    {deletableSelectedUsers.map((u) => (
                      <span
                        key={u.id}
                        className="px-2 py-0.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#C60100] text-[11.5px] font-semibold"
                      >
                        {u.nickname}
                      </span>
                    ))}
                  </div>
                  {protectedSkippedCount > 0 && (
                    <p className="text-[12px] text-[#B45309] font-medium">
                      已自动排除 {protectedSkippedCount} 个受保护账号。
                    </p>
                  )}
                  <p className="text-[12px] text-[#6B7280]">
                    删除后旧设备立即失效、移出约球房，他人主页评论脱敏为「已注销球手」。
                  </p>
                </div>
              }
              confirmLabel={
                batchActionLoading === 'delete'
                  ? '删除中…'
                  : `确认删除 (${deletableSelectedUsers.length})`
              }
              onConfirm={handleConfirmBatchDelete}
            />
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <div className={`min-h-full flex flex-col px-3.5 pt-3 pb-4 ${className}`}>
        {/* Top Controls: Search + Role Filter Tabs + Optional Multi-Select Bar */}
        <div className="space-y-2.5 shrink-0">
          <div className="relative flex items-center">
            <Search
              className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="搜索成员"
              placeholder="搜索昵称、账号或球号"
              className="w-full h-10 pl-9.5 pr-14 rounded-2xl bg-white border border-[#E6E8EC] shadow-[0_1px_4px_rgba(20,21,24,0.04)] text-[13.5px] text-[#141518] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#C60100] transition-colors"
            />
            {search.trim() !== '' && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 px-2 py-0.5 rounded-full bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[11px] font-semibold text-[#6B7280] hover:text-[#141518] cursor-pointer transition-colors"
              >
                清空
              </button>
            )}
          </div>

          <PillTabs<FilterKey>
            layoutId={filterTabsLayoutId}
            ariaLabel="成员角色筛选"
            size="sm"
            variant="red"
            fullWidth
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: '全部', badge: stats.total },
              { value: 'admins', label: '管理', badge: stats.admins },
              { value: 'players', label: '球手', badge: stats.players },
              { value: 'spectators', label: '游客', badge: stats.spectators },
            ]}
          />

          <AnimatePresence>
            {selecting && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={SPRING_TRANSITION}
                className="rounded-[16px] bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2 flex items-center justify-between gap-2"
              >
                <span className="text-[13px] font-bold text-[#141518] tabular-nums">
                  已选{' '}
                  <span className="text-[#C60100] font-black italic">
                    {selectedUsers.length}
                  </span>{' '}
                  人
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      selectableFilteredIds.length === 0 ||
                      allFilteredSelected ||
                      Boolean(batchActionLoading)
                    }
                    onClick={() => selectAll(selectableFilteredIds)}
                    className="min-h-[30px] px-3 rounded-full bg-white border border-[#E6E8EC] text-[12px] font-semibold text-[#141518] hover:border-[#C60100]/40 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    全选
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(batchActionLoading)}
                    onClick={clear}
                    className="min-h-[30px] px-3 rounded-full bg-white border border-[#E6E8EC] text-[12px] font-semibold text-[#6B7280] hover:text-[#141518] disabled:opacity-45 cursor-pointer transition-colors"
                  >
                    取消
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Main Grid Area */}
        <div className="flex-1 mt-3">
          {loading && users.length === 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div
                  key={idx}
                  className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="h-6 w-10 rounded-xl bg-[#FEF2F2] animate-pulse" />
                    <div className="h-6 w-6 rounded-full bg-[#F3F4F6] animate-pulse" />
                  </div>
                  <div className="flex justify-center py-1">
                    <div className="w-14 h-14 rounded-2xl bg-[#F3F4F6] animate-pulse" />
                  </div>
                  <div className="space-y-1.5 flex flex-col items-center">
                    <div className="h-3.5 w-20 rounded bg-[#F3F4F6] animate-pulse" />
                    <div className="h-3 w-12 rounded bg-[#F3F4F6] animate-pulse" />
                    <div className="h-4 w-14 rounded-md bg-[#F3F4F6] animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          ) : loadError && users.length === 0 ? (
            <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#FECACA] p-6 text-center space-y-3">
              <div className="flex items-center justify-center gap-1.5 text-[13px] font-semibold text-[#C60100]">
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{loadError}</span>
              </div>
              <button
                type="button"
                onClick={() => void reload()}
                className="min-h-[40px] px-5 rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-[13px] font-bold active:scale-95 transition-all cursor-pointer"
              >
                重试加载
              </button>
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="bg-white rounded-[20px] shadow-[0_2px_12px_rgba(20,21,24,0.06)] border border-[#E6E8EC]/60 py-12 px-4 text-center space-y-2.5">
              <p className="text-[14px] font-semibold text-[#6B7280]">
                未找到符合条件的成员
              </p>
              {(search.trim() !== '' || filter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setFilter('all');
                  }}
                  className="min-h-[36px] px-4 rounded-full bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[13px] font-bold text-[#C60100] active:scale-95 transition-all cursor-pointer"
                >
                  重置筛选条件
                </button>
              )}
            </div>
          ) : (
            <>
              <div
                data-testid="admin-users-list"
                className="grid grid-cols-2 sm:grid-cols-3 gap-3"
              >
                {filteredUsers.map((u) => {
                  const canSelect = canSelectUser(u);
                  const aiEnabled = !aiDisabledUserIds.includes(u.id);
                  const aiLoading =
                    savingKey === `ai:${u.id}` ||
                    (savingKey === 'ai:batch' && isSelected(u.id));

                  return (
                    <JerseyCard
                      key={u.id}
                      user={u}
                      isSuperAdmin={isSuperAdmin}
                      isSelf={u.id === currentUser.id}
                      aiEnabled={aiEnabled}
                      aiLoading={aiLoading}
                      selecting={selecting}
                      selected={isSelected(u.id)}
                      canSelect={canSelect}
                      pressHandlers={getPressHandlers(u.id, canSelect)}
                      onToggleAi={() => void toggleUserAiAccess(u.id, !aiEnabled)}
                      onCardClick={() => {
                        if (consumeLongPress()) return;
                        if (selecting) {
                          if (canSelect) {
                            toggle(u.id);
                          }
                          return;
                        }
                        setEditingUserId(u.id);
                      }}
                    />
                  );
                })}
              </div>

              <p className="mt-3 text-center text-[11px] text-[#9CA3AF]">
                点击球衣卡编辑资料 · 长按卡片进入多选批量操作
              </p>
            </>
          )}
        </div>

        {/* Sticky Bottom Slot (transform-safe inside BottomSheetModal and inline scroll pages) */}
        <div className="sticky bottom-4 z-20 mt-4 pointer-events-none">
          <AnimatePresence mode="wait">
            {selecting ? (
              <motion.div
                key="batch-action-bar"
                initial={{ opacity: 0, y: 18, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 18, scale: 0.96 }}
                transition={SPRING_TRANSITION}
                className="pointer-events-auto mx-auto max-w-[430px] rounded-[20px] bg-[#141518]/95 backdrop-blur-md text-white px-3 py-2.5 shadow-[0_10px_28px_rgba(20,21,24,0.28)] border border-white/10 flex items-center justify-between gap-2"
              >
                {isSuperAdmin ? (
                  <div className="w-full grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={Boolean(batchActionLoading) || aiTargetIds.length === 0}
                      onClick={() => void handleBatchAi(true)}
                      className="min-h-[38px] px-2 rounded-xl bg-white/12 hover:bg-white/20 text-white text-[12px] font-bold inline-flex items-center justify-center gap-1 disabled:opacity-45 cursor-pointer transition-colors"
                    >
                      {batchActionLoading === 'ai-on' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5 shrink-0 text-[#FCA5A5]" />
                      )}
                      <span>开启 AI</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(batchActionLoading) || aiTargetIds.length === 0}
                      onClick={() => void handleBatchAi(false)}
                      className="min-h-[38px] px-2 rounded-xl bg-white/12 hover:bg-white/20 text-white text-[12px] font-bold inline-flex items-center justify-center gap-1 disabled:opacity-45 cursor-pointer transition-colors"
                    >
                      {batchActionLoading === 'ai-off' && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      )}
                      <span>关闭 AI</span>
                    </button>

                    <button
                      type="button"
                      disabled={
                        Boolean(batchActionLoading) || deletableSelectedUsers.length === 0
                      }
                      onClick={handleOpenBatchDelete}
                      className="min-h-[38px] px-2 rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-[12px] font-bold inline-flex items-center justify-center gap-1 disabled:opacity-45 cursor-pointer transition-colors"
                    >
                      {batchActionLoading === 'delete' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>删除</span>
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="text-[12.5px] font-semibold text-white/85 pl-1 tabular-nums">
                      已选{' '}
                      <span className="text-white font-black italic">
                        {deletableSelectedUsers.length}
                      </span>{' '}
                      人可删除
                    </span>
                    <button
                      type="button"
                      disabled={
                        Boolean(batchActionLoading) || deletableSelectedUsers.length === 0
                      }
                      onClick={handleOpenBatchDelete}
                      className="min-h-[38px] px-4 rounded-xl bg-[#C60100] hover:bg-[#A00100] text-white text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-45 cursor-pointer transition-colors"
                    >
                      {batchActionLoading === 'delete' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>删除</span>
                    </button>
                  </>
                )}
              </motion.div>
            ) : (
              <motion.div
                key="create-user-fab"
                initial={{ opacity: 0, scale: 0.85 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.85 }}
                transition={SPRING_TRANSITION}
                className="flex justify-end"
              >
                <motion.button
                  type="button"
                  aria-label="新增成员"
                  whileTap={{ scale: 0.94 }}
                  transition={SPRING_TRANSITION}
                  onClick={() => setCreateOpen(true)}
                  className="pointer-events-auto w-13 h-13 rounded-full bg-[#C60100] hover:bg-[#A00100] text-white shadow-[0_6px_20px_rgba(198,1,0,0.36)] flex items-center justify-center cursor-pointer"
                >
                  <Plus className="w-6 h-6" strokeWidth={2.5} aria-hidden="true" />
                </motion.button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {portals}
    </>
  );
};
