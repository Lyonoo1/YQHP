import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Plus } from 'lucide-react';
import { canManageTargetAccount } from '../../../shared/scoring';
import type { AdminUserAccount } from '../../../shared/types';
import { PlayerAvatar, SuperAdminAvatar } from '../../PlayerAvatar';
import {
  ActionSheet,
  ListRow,
  ListSection,
  SearchField,
  SegmentedControl,
  SwipeableRow,
  useNavigation,
} from '../../ios';
import { CreateUserSheet } from './CreateUserSheet';
import { UserDetailPage } from './UserDetailPage';
import {
  type FilterKey,
  getRoleLabel,
  useAdminUsersContext,
} from './useAdminUsers';

export interface UsersListPageProps {
  routeKey?: string;
}

export const UsersListPage: React.FC<UsersListPageProps> = ({
  routeKey = 'users',
}) => {
  const { currentUser, users, loading, loadError, stats, reload, deleteUser } =
    useAdminUsersContext();
  const { push, updateRoute } = useNavigation();

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AdminUserAccount | null>(null);

  useEffect(() => {
    updateRoute(routeKey, {
      trailing: (
        <button
          type="button"
          aria-label="新增成员"
          onClick={() => setCreateOpen(true)}
          className="min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center text-[var(--ios-blue)] active:opacity-50 transition-opacity cursor-pointer"
        >
          <Plus className="w-5 h-5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      ),
    });
  }, [routeKey, updateRoute]);

  const filteredUsers = useMemo(() => {
    const keyword = search.trim().toLowerCase();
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
        u.jerseyNumber.toLowerCase().includes(keyword)
      );
    });
  }, [users, search, filter]);

  return (
    <div className="pt-1 pb-10">
      {/* Search & Role Segmented Filter */}
      <div className="px-4 pb-4 space-y-2.5">
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="搜索昵称、账号或球号"
          ariaLabel="搜索成员"
        />

        <SegmentedControl<FilterKey>
          ariaLabel="成员筛选"
          size="sm"
          className="tabular-nums"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: `全部 ${stats.total}` },
            { value: 'admins', label: `管理 ${stats.admins}` },
            { value: 'players', label: `球手 ${stats.players}` },
            { value: 'spectators', label: `游客 ${stats.spectators}` },
          ]}
        />
      </div>

      {/* Loading / Error / Empty / List */}
      {loading && users.length === 0 ? (
        <div className="mx-4 rounded-[12px] bg-[var(--ios-card)] overflow-hidden divide-y divide-black/[0.06]">
          {[0, 1, 2, 3, 4].map((idx) => (
            <div key={idx} className="px-4 py-3 flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-[var(--ios-fill)] animate-pulse shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-28 rounded bg-[var(--ios-fill)] animate-pulse" />
                <div className="h-3 w-40 rounded bg-[var(--ios-fill-secondary)] animate-pulse" />
              </div>
            </div>
          ))}
        </div>
      ) : loadError && users.length === 0 ? (
        <div className="mx-4 rounded-[12px] bg-[var(--ios-card)] p-5 text-center space-y-3">
          <div className="flex items-center justify-center gap-1.5 text-[14px] text-[var(--ios-red)]">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void reload()}
            className="min-h-[38px] px-5 rounded-[10px] bg-[var(--ios-blue)] text-white text-[14px] font-medium active:opacity-80 transition-opacity cursor-pointer"
          >
            重试加载
          </button>
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="mx-4 rounded-[12px] bg-[var(--ios-card)] py-10 px-4 text-center space-y-2">
          <p className="text-[14px] text-[var(--ios-label2)]">未找到符合条件的成员</p>
          {(search.trim() !== '' || filter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setFilter('all');
              }}
              className="text-[14px] font-medium text-[var(--ios-blue)] active:opacity-50 cursor-pointer"
            >
              重置筛选条件
            </button>
          )}
        </div>
      ) : (
        <ListSection
          listTestId="admin-users-list"
          footer="点击成员查看或编辑资料；向左滑动可快速删除"
        >
          {filteredUsers.map((u) => {
            const isSelf = u.id === currentUser.id;
            const canDelete = canManageTargetAccount(currentUser, u, 'delete').allowed;
            const detailRouteKey = `user-${u.id}`;

            return (
              <SwipeableRow
                key={u.id}
                disabled={!canDelete}
                onDelete={() => setDeleteTarget(u)}
              >
                <ListRow
                  icon={
                    u.hiddenFromRoster ? (
                      <SuperAdminAvatar size="sm" />
                    ) : (
                      <PlayerAvatar
                        nickname={u.nickname}
                        jerseyNumber={u.jerseyNumber}
                        avatarBg={u.avatarBg}
                        avatarPreset={u.avatarPreset}
                        role={u.role}
                        size="sm"
                      />
                    )
                  }
                  title={
                    <span className="inline-flex items-center gap-1.5 flex-wrap max-w-full">
                      <span className="truncate max-w-[160px]">{u.nickname}</span>
                      {u.isOnline && (
                        <span
                          className="w-2 h-2 rounded-full bg-[var(--ios-green)] shrink-0"
                          title="当前在线"
                          aria-label="当前在线"
                        />
                      )}
                      {isSelf && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium leading-none bg-[#007AFF]/10 text-[var(--ios-blue)]">
                          当前
                        </span>
                      )}
                      {!u.hiddenFromRoster &&
                        u.role !== 'spectator' &&
                        u.canCreateDining && (
                          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium leading-none bg-[#FF9500]/12 text-[#C97000]">
                            约饭
                          </span>
                        )}
                    </span>
                  }
                  subtitle={
                    <span className="tabular-nums">
                      {getRoleLabel(u.role)} · {u.account}
                      {!u.hiddenFromRoster && u.role !== 'spectator'
                        ? ` · #${u.jerseyNumber}`
                        : ''}
                    </span>
                  }
                  chevron
                  onClick={() => {
                    push({
                      key: detailRouteKey,
                      title: u.nickname,
                      render: () => (
                        <UserDetailPage userId={u.id} routeKey={detailRouteKey} />
                      ),
                    });
                  }}
                />
              </SwipeableRow>
            );
          })}
        </ListSection>
      )}

      {/* Swipe-Delete Confirmation ActionSheet */}
      <ActionSheet
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={deleteTarget ? `确认永久删除「${deleteTarget.nickname}」？` : undefined}
        message={
          deleteTarget
            ? `账号 ${deleteTarget.account} 将被永久删除：旧设备立刻失效、移出约球房、清理所收评分与评论，他人主页评论脱敏为「已注销球手」。`
            : undefined
        }
        actions={
          deleteTarget
            ? [
                {
                  label: '确认永久删除',
                  destructive: true,
                  onClick: () => {
                    const targetId = deleteTarget.id;
                    void deleteUser(targetId);
                  },
                },
              ]
            : []
        }
      />

      {/* Create User Sheet */}
      <CreateUserSheet open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
};
