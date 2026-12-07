import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api } from '../../../lib/api';
import { formatJerseyNumber } from '../../../shared/scoring';
import type {
  AdminUserAccount,
  BootstrapResponse,
  PublicPlayer,
  UserRole,
} from '../../../shared/types';

export type FilterKey = 'all' | 'admins' | 'players' | 'spectators';

export function formatShortDate(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '--';
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ts));
}

export function getRoleLabel(role: UserRole): string {
  if (role === 'super_admin') return '系统超管';
  if (role === 'admin') return '管理员';
  if (role === 'spectator') return '游客';
  return '球手';
}

export interface UserPatchPayload {
  nickname?: string;
  account?: string;
  jerseyNumber?: string;
  avatarBg?: string;
  avatarPreset?: string;
  role?: UserRole;
  canCreateDining?: boolean;
}

export interface CreateUserPayload {
  nickname: string;
  account: string;
  password: string;
  jerseyNumber?: string;
  avatarBg?: string;
  avatarPreset?: string;
  role?: UserRole;
  canCreateDining?: boolean;
}

export interface UseAdminUsersOptions {
  currentUser: PublicPlayer;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
  externalAiDisabledUserIds?: string[];
  onAiDisabledUserIdsChange?: (nextIds: string[]) => void;
}

export interface AdminUsersStats {
  total: number;
  admins: number;
  players: number;
  spectators: number;
}

export interface PatchUserOptions {
  optimistic?: Partial<AdminUserAccount>;
  successToast?: string;
}

export interface UseAdminUsersResult {
  users: AdminUserAccount[];
  loading: boolean;
  loadError: string | null;
  aiDisabledUserIds: string[];
  savingKey: string | null;
  stats: AdminUsersStats;
  reload: () => Promise<void>;
  createUser: (
    payload: CreateUserPayload,
  ) => Promise<{ ok: true; user: PublicPlayer } | { ok: false; error: string }>;
  patchUser: (
    userId: string,
    partial: UserPatchPayload,
    options?: PatchUserOptions,
  ) => Promise<boolean>;
  resetPassword: (
    userId: string,
    newPassword: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  toggleUserAiAccess: (
    userId: string,
    nextEnabled: boolean,
    options?: { silent?: boolean },
  ) => Promise<boolean>;
  batchSetUsersAiAccess: (userIds: string[], nextEnabled: boolean) => Promise<boolean>;
  deleteUser: (userId: string) => Promise<boolean>;
  batchDeleteUsers: (
    userIds: string[],
  ) => Promise<{ succeeded: number; failed: number; failedNames: string[] }>;
}

export function useAdminUsers({
  currentUser,
  onDataUpdate,
  onToast,
  externalAiDisabledUserIds,
  onAiDisabledUserIdsChange,
}: UseAdminUsersOptions): UseAdminUsersResult {
  const [users, setUsers] = useState<AdminUserAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [internalAiDisabledUserIds, setInternalAiDisabledUserIds] = useState<string[]>(
    () => externalAiDisabledUserIds ?? [],
  );
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (externalAiDisabledUserIds !== undefined) {
      setInternalAiDisabledUserIds(externalAiDisabledUserIds);
    }
  }, [externalAiDisabledUserIds]);

  const aiDisabledUserIds =
    externalAiDisabledUserIds !== undefined
      ? externalAiDisabledUserIds
      : internalAiDisabledUserIds;

  const usersRef = useRef(users);
  usersRef.current = users;

  const aiDisabledUserIdsRef = useRef(aiDisabledUserIds);
  aiDisabledUserIdsRef.current = aiDisabledUserIds;

  const externalAiDisabledUserIdsRef = useRef(externalAiDisabledUserIds);
  externalAiDisabledUserIdsRef.current = externalAiDisabledUserIds;

  const onDataUpdateRef = useRef(onDataUpdate);
  onDataUpdateRef.current = onDataUpdate;

  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;

  const onAiDisabledUserIdsChangeRef = useRef(onAiDisabledUserIdsChange);
  onAiDisabledUserIdsChangeRef.current = onAiDisabledUserIdsChange;

  const isSuperAdmin = currentUser.role === 'super_admin';

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      // Guard: Ordinary admin must NEVER call /api/admin/ai/config, and super_admin
      // skips it when externalAiDisabledUserIds is managed by AiAdminProvider.
      const shouldFetchAiConfig =
        isSuperAdmin && externalAiDisabledUserIdsRef.current === undefined;
      const [res, aiCfg] = await Promise.all([
        api.adminListUsers(),
        shouldFetchAiConfig ? api.adminGetAiConfig().catch(() => null) : Promise.resolve(null),
      ]);
      if (!mountedRef.current) return;
      setUsers(res.users);
      if (aiCfg && externalAiDisabledUserIdsRef.current === undefined) {
        const nextIds = aiCfg.governance.disabledUserIds ?? [];
        setInternalAiDisabledUserIds(nextIds);
        onAiDisabledUserIdsChangeRef.current?.(nextIds);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setLoadError(err instanceof Error ? err.message : '加载账号列表失败');
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const stats = useMemo<AdminUsersStats>(() => {
    const total = users.length;
    const admins = users.filter((u) => u.role === 'super_admin' || u.role === 'admin').length;
    const players = users.filter((u) => u.role === 'player').length;
    const spectators = users.filter((u) => u.role === 'spectator').length;
    return { total, admins, players, spectators };
  }, [users]);

  const createUser = useCallback(
    async (
      payload: CreateUserPayload,
    ): Promise<{ ok: true; user: PublicPlayer } | { ok: false; error: string }> => {
      if (!payload.password || payload.password.length < 4 || payload.password.length > 32) {
        return { ok: false, error: '初始密码长度需为 4-32 位' };
      }
      const key = 'create';
      setSavingKey(key);
      try {
        const res = await api.adminCreateUser(payload);
        if (mountedRef.current) {
          setUsers(res.users);
        }
        onDataUpdateRef.current(res.bootstrap);
        onToastRef.current(`已新增账号：${res.user.nickname}（${res.user.account}）`);
        return { ok: true, user: res.user };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : '创建账号失败',
        };
      } finally {
        if (mountedRef.current) {
          setSavingKey((curr) => (curr === key ? null : curr));
        }
      }
    },
    [],
  );

  const patchUser = useCallback(
    async (
      userId: string,
      partial: UserPatchPayload,
      options?: PatchUserOptions,
    ): Promise<boolean> => {
      const snapshot = usersRef.current;
      const key = `patch:${userId}`;
      setSavingKey(key);
      setUsers((prev) =>
        prev.map((u) => {
          if (u.id !== userId) return u;
          const next: AdminUserAccount = {
            ...u,
            ...(partial.nickname !== undefined ? { nickname: partial.nickname.trim() } : {}),
            ...(partial.account !== undefined
              ? { account: partial.account.trim().toUpperCase() }
              : {}),
            ...(partial.jerseyNumber !== undefined
              ? { jerseyNumber: formatJerseyNumber(partial.jerseyNumber) }
              : {}),
            ...(partial.avatarBg !== undefined ? { avatarBg: partial.avatarBg } : {}),
            ...(partial.avatarPreset !== undefined ? { avatarPreset: partial.avatarPreset } : {}),
            ...(partial.role !== undefined ? { role: partial.role } : {}),
            ...(partial.canCreateDining !== undefined
              ? { canCreateDining: partial.canCreateDining }
              : {}),
            ...(partial.role === 'spectator'
              ? { canCreateDining: false, jerseyNumber: '--' }
              : {}),
            ...(options?.optimistic ?? {}),
          };
          return next;
        }),
      );

      try {
        const res = await api.adminUpdateUser(userId, partial);
        if (mountedRef.current) {
          setUsers(res.users);
        }
        onDataUpdateRef.current(res.bootstrap);
        if (options?.successToast === undefined) {
          onToastRef.current(`已更新账号：${res.user.nickname}`);
        } else if (options.successToast) {
          onToastRef.current(options.successToast);
        }
        return true;
      } catch (err) {
        if (mountedRef.current) {
          setUsers(snapshot);
        }
        onToastRef.current(err instanceof Error ? err.message : '保存修改失败');
        return false;
      } finally {
        if (mountedRef.current) {
          setSavingKey((curr) => (curr === key ? null : curr));
        }
      }
    },
    [],
  );

  const resetPassword = useCallback(
    async (
      userId: string,
      newPassword: string,
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!newPassword || newPassword.length < 4 || newPassword.length > 32) {
        return { ok: false, error: '新密码长度需为 4-32 位' };
      }
      const key = `password:${userId}`;
      setSavingKey(key);
      try {
        const res = await api.adminUpdateUser(userId, { password: newPassword });
        if (mountedRef.current) {
          setUsers(res.users);
        }
        onDataUpdateRef.current(res.bootstrap);
        onToastRef.current(`已重置 ${res.user.nickname} 的登录密码，对方旧登录已立即失效`);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : '重置密码失败',
        };
      } finally {
        if (mountedRef.current) {
          setSavingKey((curr) => (curr === key ? null : curr));
        }
      }
    },
    [],
  );

  const toggleUserAiAccess = useCallback(
    async (
      userId: string,
      nextEnabled: boolean,
      options?: { silent?: boolean },
    ): Promise<boolean> => {
      const prevIds = aiDisabledUserIdsRef.current;
      const nextSet = new Set(prevIds);
      if (nextEnabled) {
        nextSet.delete(userId);
      } else {
        nextSet.add(userId);
      }
      const nextIds = Array.from(nextSet);

      const key = `ai:${userId}`;
      setSavingKey(key);
      if (externalAiDisabledUserIdsRef.current === undefined) {
        setInternalAiDisabledUserIds(nextIds);
      }
      onAiDisabledUserIdsChangeRef.current?.(nextIds);

      try {
        const res = await api.adminSetUserAiAccess(userId, !nextEnabled);
        if (mountedRef.current && externalAiDisabledUserIdsRef.current === undefined) {
          setInternalAiDisabledUserIds(res.disabledUserIds);
        }
        onAiDisabledUserIdsChangeRef.current?.(res.disabledUserIds);
        if (!options?.silent) {
          onToastRef.current(
            nextEnabled
              ? '已开启该成员顶部 AI 入口并恢复其 AI 权限'
              : '已关闭该成员顶部 AI 入口并暂停其 AI 权限',
          );
        }
        return true;
      } catch (err) {
        if (mountedRef.current && externalAiDisabledUserIdsRef.current === undefined) {
          setInternalAiDisabledUserIds(prevIds);
        }
        onAiDisabledUserIdsChangeRef.current?.(prevIds);
        onToastRef.current(err instanceof Error ? err.message : '更新权限失败');
        return false;
      } finally {
        if (mountedRef.current) {
          setSavingKey((curr) => (curr === key ? null : curr));
        }
      }
    },
    [],
  );

  const batchSetUsersAiAccess = useCallback(
    async (userIds: string[], nextEnabled: boolean): Promise<boolean> => {
      const uniqueIds = Array.from(
        new Set(
          userIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0),
        ),
      );
      if (uniqueIds.length === 0) return false;

      const prevIds = aiDisabledUserIdsRef.current;
      const nextSet = new Set(prevIds);
      const userMap = new Map(usersRef.current.map((u) => [u.id, u]));

      for (const id of uniqueIds) {
        const target = userMap.get(id);
        if (nextEnabled) {
          nextSet.delete(id);
        } else if (target?.role !== 'super_admin' && !target?.hiddenFromRoster) {
          nextSet.add(id);
        }
      }
      const nextIds = Array.from(nextSet);

      const key = 'ai:batch';
      setSavingKey(key);
      if (externalAiDisabledUserIdsRef.current === undefined) {
        setInternalAiDisabledUserIds(nextIds);
      }
      onAiDisabledUserIdsChangeRef.current?.(nextIds);

      try {
        const res = await api.adminSetUsersAiAccessBatch(uniqueIds, !nextEnabled);
        if (mountedRef.current && externalAiDisabledUserIdsRef.current === undefined) {
          setInternalAiDisabledUserIds(res.disabledUserIds);
        }
        onAiDisabledUserIdsChangeRef.current?.(res.disabledUserIds);
        const countLabel = res.updatedCount > 0 ? `${res.updatedCount} 人` : '所选成员';
        onToastRef.current(
          nextEnabled
            ? `已为 ${countLabel}开启顶部 AI 入口并恢复 AI 权限`
            : `已为 ${countLabel}关闭顶部 AI 入口并暂停 AI 权限`,
        );
        return true;
      } catch (err) {
        if (mountedRef.current && externalAiDisabledUserIdsRef.current === undefined) {
          setInternalAiDisabledUserIds(prevIds);
        }
        onAiDisabledUserIdsChangeRef.current?.(prevIds);
        onToastRef.current(err instanceof Error ? err.message : '批量更新 AI 权限失败');
        return false;
      } finally {
        if (mountedRef.current) {
          setSavingKey((curr) => (curr === key ? null : curr));
        }
      }
    },
    [],
  );

  const deleteUser = useCallback(async (userId: string): Promise<boolean> => {
    const key = `delete:${userId}`;
    setSavingKey(key);
    try {
      const res = await api.adminDeleteUser(userId);
      if (mountedRef.current) {
        setUsers(res.users);
      }
      onDataUpdateRef.current(res.bootstrap);
      onToastRef.current(`已删除账号「${res.deletedNickname}」并完成数据脱敏清理`);
      return true;
    } catch (err) {
      onToastRef.current(err instanceof Error ? err.message : '删除账号失败');
      return false;
    } finally {
      if (mountedRef.current) {
        setSavingKey((curr) => (curr === key ? null : curr));
      }
    }
  }, []);

  const batchDeleteUsers = useCallback(
    async (
      userIds: string[],
    ): Promise<{ succeeded: number; failed: number; failedNames: string[] }> => {
      const uniqueIds = Array.from(
        new Set(
          userIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0),
        ),
      );
      if (uniqueIds.length === 0) {
        return { succeeded: 0, failed: 0, failedNames: [] };
      }

      type AdminDeleteResponse = Awaited<ReturnType<typeof api.adminDeleteUser>>;
      const nameById = new Map(
        usersRef.current.map((u) => [u.id, u.nickname || u.account || u.id]),
      );
      const key = 'delete:batch';
      setSavingKey(key);

      let cursor = 0;
      let succeeded = 0;
      let failed = 0;
      const failedNames: string[] = [];
      const successes: AdminDeleteResponse[] = [];

      const workerCount = Math.min(4, uniqueIds.length);
      const runWorker = async () => {
        while (cursor < uniqueIds.length) {
          const idx = cursor;
          cursor += 1;
          const targetId = uniqueIds[idx];
          try {
            const res = await api.adminDeleteUser(targetId);
            succeeded += 1;
            successes.push(res);
          } catch {
            failed += 1;
            failedNames.push(nameById.get(targetId) ?? targetId);
          }
        }
      };

      try {
        await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

        if (successes.length > 0) {
          const latestSuccess = successes.reduce((best, item) =>
            item.users.length <= best.users.length ? item : best,
          );
          if (mountedRef.current) {
            setUsers(latestSuccess.users);
          }
          onDataUpdateRef.current(latestSuccess.bootstrap);
        }

        if (failed > 0) {
          await reload();
          onToastRef.current(`批量删除完成：成功 ${succeeded} / 失败 ${failed}`);
        } else {
          onToastRef.current(`已成功删除 ${succeeded} 个账号`);
        }

        return { succeeded, failed, failedNames };
      } finally {
        if (mountedRef.current) {
          setSavingKey((curr) => (curr === key ? null : curr));
        }
      }
    },
    [reload],
  );

  return useMemo(
    () => ({
      users,
      loading,
      loadError,
      aiDisabledUserIds,
      savingKey,
      stats,
      reload,
      createUser,
      patchUser,
      resetPassword,
      toggleUserAiAccess,
      batchSetUsersAiAccess,
      deleteUser,
      batchDeleteUsers,
    }),
    [
      users,
      loading,
      loadError,
      aiDisabledUserIds,
      savingKey,
      stats,
      reload,
      createUser,
      patchUser,
      resetPassword,
      toggleUserAiAccess,
      batchSetUsersAiAccess,
      deleteUser,
      batchDeleteUsers,
    ],
  );
}

export interface AdminUsersContextValue extends UseAdminUsersResult {
  currentUser: PublicPlayer;
  onToast: (msg: string) => void;
  onSelectRoom?: (roomId: string) => void;
}

const AdminUsersContext = createContext<AdminUsersContextValue | null>(null);

export interface AdminUsersProviderProps extends UseAdminUsersOptions {
  onSelectRoom?: (roomId: string) => void;
  children: React.ReactNode;
}

export const AdminUsersProvider: React.FC<AdminUsersProviderProps> = ({
  currentUser,
  onDataUpdate,
  onToast,
  onSelectRoom,
  externalAiDisabledUserIds,
  onAiDisabledUserIdsChange,
  children,
}) => {
  const hookState = useAdminUsers({
    currentUser,
    onDataUpdate,
    onToast,
    externalAiDisabledUserIds,
    onAiDisabledUserIdsChange,
  });

  const value = useMemo<AdminUsersContextValue>(
    () => ({
      currentUser,
      onToast,
      onSelectRoom,
      ...hookState,
    }),
    [currentUser, onToast, onSelectRoom, hookState],
  );

  return React.createElement(AdminUsersContext.Provider, { value }, children);
};

export function useAdminUsersContext(): AdminUsersContextValue {
  const ctx = useContext(AdminUsersContext);
  if (!ctx) {
    throw new Error('useAdminUsersContext must be used within AdminUsersProvider');
  }
  return ctx;
}
