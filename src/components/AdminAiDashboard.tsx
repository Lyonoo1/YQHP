import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  BEIJING_AI_BASE_URL,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  buildUsageLogsCsv,
  getShanghaiDateParts,
} from '../shared/aiAnalytics';
import type {
  AdminUserAccount,
  AiAdminConfigResponse,
  AiAnalyticsResponse,
  AiCallStatus,
  AiLogsResponse,
  AiUsagePeriod,
  AiUserDetailResponse,
  BootstrapResponse,
  DailyCommentPromptsAdminStatus,
} from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
import { PlayerAvatar } from './PlayerAvatar';

interface AdminAiDashboardProps {
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
}

type AnalyticsTab = AiUsagePeriod | 'per_call';

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export const AdminAiDashboard: React.FC<AdminAiDashboardProps> = ({
  onDataUpdate,
  onToast,
}) => {
  const [config, setConfig] = useState<AiAdminConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [configOpen, setConfigOpen] = useState(false);

  // Key & endpoint edit state
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKeyText, setShowKeyText] = useState(false);
  const [baseUrlInput, setBaseUrlInput] = useState(DEFAULT_AI_BASE_URL);
  const [modelInput, setModelInput] = useState(DEFAULT_AI_MODEL);
  const [savingConfig, setSavingConfig] = useState(false);
  const [togglingBubble, setTogglingBubble] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [confirmClearKey, setConfirmClearKey] = useState(false);

  // Governance modal state
  const [govModalOpen, setGovModalOpen] = useState(false);
  const [dailyReqInput, setDailyReqInput] = useState('50');
  const [dailyTokInput, setDailyTokInput] = useState('0');
  const [inPriceInput, setInPriceInput] = useState('0.5');
  const [outPriceInput, setOutPriceInput] = useState('2.0');
  const [savingGov, setSavingGov] = useState(false);

  // 5-dimension analytics state
  const [activeTab, setActiveTab] = useState<AnalyticsTab>('daily');
  const [offset, setOffset] = useState(0);
  const [sortBy, setSortBy] = useState<'tokens' | 'calls' | 'recent'>('tokens');
  const [userSearch, setUserSearch] = useState('');
  const [includeMock, setIncludeMock] = useState(true);
  const [chartMetric, setChartMetric] = useState<'tokens' | 'calls'>('tokens');
  const [selectedTrendKey, setSelectedTrendKey] = useState<string | null>(null);

  const [analytics, setAnalytics] = useState<AiAnalyticsResponse | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  // Per-call logs state
  const [logsData, setLogsData] = useState<AiLogsResponse | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsPage, setLogsPage] = useState(1);
  const [logStatusFilter, setLogStatusFilter] = useState<AiCallStatus | 'all'>('all');
  const [logThinkingFilter, setLogThinkingFilter] = useState<'all' | 'on' | 'off'>('all');
  const [logSearch, setLogSearch] = useState('');

  // Per-user drill-down & member bubble dropdown state
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [userDetail, setUserDetail] = useState<AiUserDetailResponse | null>(null);
  const [userDetailLoading, setUserDetailLoading] = useState(false);
  const [togglingUserId, setTogglingUserId] = useState<string | null>(null);
  const [confirmClearMock, setConfirmClearMock] = useState(false);
  const [managedUsers, setManagedUsers] = useState<AdminUserAccount[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [memberDropdownOpen, setMemberDropdownOpen] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [batchUpdating, setBatchUpdating] = useState(false);

  // Daily 00:00 AI comment hot-tags & prompts state
  const [dailyPromptsStatus, setDailyPromptsStatus] =
    useState<DailyCommentPromptsAdminStatus | null>(null);
  const [dailyPromptsLoading, setDailyPromptsLoading] = useState(true);
  const [togglingDailyPrompts, setTogglingDailyPrompts] = useState(false);
  const [refreshingDailyPrompts, setRefreshingDailyPrompts] = useState(false);
  const [refreshElapsedSec, setRefreshElapsedSec] = useState(0);
  const [dailyPromptsPreviewOpen, setDailyPromptsPreviewOpen] = useState(false);
  const dailyPollTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const stopDailyPromptsPolling = useCallback(() => {
    if (dailyPollTimerRef.current !== null) {
      window.clearTimeout(dailyPollTimerRef.current);
      dailyPollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopDailyPromptsPolling();
    };
  }, [stopDailyPromptsPolling]);

  useEffect(() => {
    if (!refreshingDailyPrompts) {
      setRefreshElapsedSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setRefreshElapsedSec(Math.max(1, Math.floor((Date.now() - started) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [refreshingDailyPrompts]);

  const fetchConfig = useCallback(async () => {
    try {
      setConfigLoading(true);
      const res = await api.adminGetAiConfig();
      setConfig(res);
      setBaseUrlInput(res.baseUrl || DEFAULT_AI_BASE_URL);
      setModelInput(res.model || DEFAULT_AI_MODEL);
      setDailyReqInput(String(res.governance.dailyRequestLimitPerUser));
      setDailyTokInput(String(res.governance.dailyTokenLimitPerUser));
      setInPriceInput(String(res.governance.inputPricePerMillionCny));
      setOutPriceInput(String(res.governance.outputPricePerMillionCny));
      if (!res.configured) {
        setConfigOpen(true);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '读取 AI 配置失败');
    } finally {
      setConfigLoading(false);
    }
  }, [onToast]);

  const fetchDailyPromptsStatus = useCallback(async () => {
    try {
      setDailyPromptsLoading(true);
      const res = await api.adminGetDailyCommentPrompts();
      setDailyPromptsStatus(res);
      if (res.inFlight) {
        setRefreshingDailyPrompts(true);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '读取每日评论词库状态失败');
    } finally {
      setDailyPromptsLoading(false);
    }
  }, [onToast]);

  const fetchManagedUsers = useCallback(async () => {
    try {
      setUsersLoading(true);
      const res = await api.adminListUsers();
      setManagedUsers(res.users.filter((u) => !u.hiddenFromRoster && u.role !== 'super_admin'));
    } catch (err) {
      onToast(err instanceof Error ? err.message : '读取成员账号列表失败');
    } finally {
      setUsersLoading(false);
    }
  }, [onToast]);

  const fetchAnalytics = useCallback(async () => {
    if (activeTab === 'per_call') return;
    try {
      setAnalyticsLoading(true);
      const res = await api.adminGetAiAnalytics({
        period: activeTab,
        offset,
        sortBy,
        search: userSearch,
        includeMock,
      });
      setAnalytics(res);
      setSelectedTrendKey(res.periodKey);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载 AI 统计数据失败');
    } finally {
      setAnalyticsLoading(false);
    }
  }, [activeTab, includeMock, offset, onToast, sortBy, userSearch]);

  const fetchLogs = useCallback(async () => {
    if (activeTab !== 'per_call') return;
    try {
      setLogsLoading(true);
      const res = await api.adminGetAiLogs({
        page: logsPage,
        pageSize: 20,
        status: logStatusFilter,
        thinking: logThinkingFilter,
        search: logSearch,
        includeMock,
      });
      setLogsData(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载调用明细失败');
    } finally {
      setLogsLoading(false);
    }
  }, [activeTab, includeMock, logSearch, logStatusFilter, logThinkingFilter, logsPage, onToast]);

  useEffect(() => {
    void fetchConfig();
  }, [fetchConfig]);

  useEffect(() => {
    void fetchDailyPromptsStatus();
  }, [fetchDailyPromptsStatus]);

  useEffect(() => {
    void fetchManagedUsers();
  }, [fetchManagedUsers]);

  useEffect(() => {
    void fetchAnalytics();
  }, [fetchAnalytics]);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs]);

  useEffect(() => {
    if (!selectedUserId) {
      setUserDetail(null);
      return;
    }
    let cancelled = false;
    setUserDetailLoading(true);
    api
      .adminGetAiUserDetail(selectedUserId, includeMock)
      .then((res) => {
        if (!cancelled) setUserDetail(res);
      })
      .catch((err) => {
        if (!cancelled) {
          onToast(err instanceof Error ? err.message : '加载个人 AI 明细失败');
          setSelectedUserId(null);
        }
      })
      .finally(() => {
        if (!cancelled) setUserDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [includeMock, onToast, selectedUserId]);

  const handleSaveModelConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config?.configured && !apiKeyInput.trim()) {
      onToast('请输入 API Key 后保存');
      return;
    }
    try {
      setSavingConfig(true);
      const res = await api.adminUpdateAiConfig({
        apiKey: apiKeyInput.trim() || undefined,
        baseUrl: baseUrlInput.trim(),
        model: modelInput.trim(),
      });
      setConfig(res.config);
      onDataUpdate(res.bootstrap);
      setApiKeyInput('');
      setShowKeyText(false);
      setConfigOpen(false);
      onToast(res.config.configured ? 'AI 模型配置已保存并启用' : '配置已保存');
      void fetchDailyPromptsStatus();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存配置失败');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleClearApiKey = async () => {
    try {
      setSavingConfig(true);
      const res = await api.adminUpdateAiConfig({ clearApiKey: true });
      setConfig(res.config);
      onDataUpdate(res.bootstrap);
      setApiKeyInput('');
      setConfirmClearKey(false);
      onToast('已清空 API Key');
      void fetchDailyPromptsStatus();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '清空密钥失败');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleToggleDailyPrompts = async () => {
    if (!config || togglingDailyPrompts) return;
    const nextEnabled = !config.dailyCommentPromptsEnabled;
    try {
      setTogglingDailyPrompts(true);
      const res = await api.adminUpdateAiConfig({ dailyCommentPromptsEnabled: nextEnabled });
      setConfig(res.config);
      onDataUpdate(res.bootstrap);
      const status = await api.adminGetDailyCommentPrompts();
      setDailyPromptsStatus(status);
      window.dispatchEvent(
        new CustomEvent('yqhp:comment-prompts-updated', { detail: status.pack }),
      );
      onToast(
        nextEnabled
          ? '已开启每日 0 点联网热词与热门称号更新'
          : '已关闭每日联网词库更新（已切回本地静态词库）',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新每日评论词库开关失败');
    } finally {
      setTogglingDailyPrompts(false);
    }
  };

  const finishDailyPromptsRefresh = useCallback(
    (status: DailyCommentPromptsAdminStatus) => {
      setDailyPromptsStatus(status);
      setRefreshingDailyPrompts(false);
      window.dispatchEvent(
        new CustomEvent('yqhp:comment-prompts-updated', { detail: status.pack }),
      );
      if (activeTab === 'per_call') {
        void fetchLogs();
      } else {
        void fetchAnalytics();
      }
      if (status.lastStatus === 'completed') {
        const totalTags =
          status.pack.praise.length + status.pack.roast.length + status.pack.neutral.length;
        const totalTitles =
          (status.pack.styleTitles?.elite?.length ?? 0) +
          (status.pack.styleTitles?.roast?.length ?? 0) +
          (status.pack.styleTitles?.hype?.length ?? 0);
        const tok = status.tokenUsage ? `（${status.tokenUsage.totalTokens} tokens）` : '';
        onToast(
          `已更新 ${totalTags} 条热词 + ${status.pack.unratedPrompts.length} 条引导语 + ${totalTitles} 个称号${tok}`,
        );
      } else {
        onToast(status.lastError || '更新失败，已保留原词库兜底');
      }
    },
    [activeTab, fetchAnalytics, fetchLogs, onToast],
  );

  const pollDailyPromptsUntilDone = useCallback(
    (attempt = 0, consecutiveErrors = 0) => {
      stopDailyPromptsPolling();
      dailyPollTimerRef.current = window.setTimeout(async () => {
        if (!mountedRef.current) return;
        try {
          const latest = await api.adminGetDailyCommentPrompts();
          if (!mountedRef.current) return;
          setDailyPromptsStatus(latest);
          if (!latest.inFlight) {
            stopDailyPromptsPolling();
            finishDailyPromptsRefresh(latest);
            return;
          }
          if (attempt >= 75) {
            stopDailyPromptsPolling();
            setRefreshingDailyPrompts(false);
            onToast('后台仍在生成中，请稍后刷新查看最新词库状态');
            return;
          }
          pollDailyPromptsUntilDone(attempt + 1, 0);
        } catch (err) {
          if (!mountedRef.current) return;
          if (consecutiveErrors < 3 && attempt < 75) {
            pollDailyPromptsUntilDone(attempt + 1, consecutiveErrors + 1);
            return;
          }
          stopDailyPromptsPolling();
          setRefreshingDailyPrompts(false);
          onToast(err instanceof Error ? err.message : '轮询词库更新状态失败');
        }
      }, 1500);
    },
    [finishDailyPromptsRefresh, onToast, stopDailyPromptsPolling],
  );

  useEffect(() => {
    if (dailyPromptsStatus?.inFlight && dailyPollTimerRef.current === null) {
      setRefreshingDailyPrompts(true);
      pollDailyPromptsUntilDone(0, 0);
    }
  }, [dailyPromptsStatus?.inFlight, pollDailyPromptsUntilDone]);

  const handleManualRefreshDailyPrompts = async () => {
    if (refreshingDailyPrompts) return;
    try {
      setRefreshingDailyPrompts(true);
      setRefreshElapsedSec(0);
      const status = await api.adminRefreshDailyCommentPrompts({ async: true });
      if (!mountedRef.current) return;
      setDailyPromptsStatus(status);
      if (status.inFlight) {
        pollDailyPromptsUntilDone(0, 0);
      } else {
        finishDailyPromptsRefresh(status);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      stopDailyPromptsPolling();
      setRefreshingDailyPrompts(false);
      onToast(err instanceof Error ? err.message : '手动更新每日词库失败');
    }
  };

  const handleToggleGlobalBubble = async () => {
    if (!config || togglingBubble) return;
    const nextEnabled = !config.bubbleEnabled;
    try {
      setTogglingBubble(true);
      const res = await api.adminUpdateAiConfig({ bubbleEnabled: nextEnabled });
      setConfig(res.config);
      onDataUpdate(res.bootstrap);
      onToast(nextEnabled ? '已对所有登录用户开启顶部 AI 入口' : '已全局关闭全站顶部 AI 入口');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新 AI 入口开关失败');
    } finally {
      setTogglingBubble(false);
    }
  };

  const handleTestConnectivity = async () => {
    try {
      setTestingConn(true);
      const res = await api.adminTestAiConfig();
      onToast(`连通正常（${res.latencyMs}ms · ${res.model}）`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '连通测试失败');
    } finally {
      setTestingConn(false);
    }
  };

  const handleSaveGovernance = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSavingGov(true);
      const res = await api.adminUpdateAiConfig({
        dailyRequestLimitPerUser: Number(dailyReqInput),
        dailyTokenLimitPerUser: Number(dailyTokInput),
        inputPricePerMillionCny: Number(inPriceInput),
        outputPricePerMillionCny: Number(outPriceInput),
      });
      setConfig(res.config);
      onDataUpdate(res.bootstrap);
      setGovModalOpen(false);
      onToast('配额与费用单价已更新');
      void fetchAnalytics();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存配额配置失败');
    } finally {
      setSavingGov(false);
    }
  };

  const handleToggleUserAccess = async (userId: string, nextDisabled: boolean) => {
    try {
      setTogglingUserId(userId);
      const res = await api.adminSetUserAiAccess(userId, nextDisabled);
      setConfig((prev) =>
        prev
          ? {
              ...prev,
              governance: {
                ...prev.governance,
                disabledUserIds: res.disabledUserIds,
              },
            }
          : prev,
      );
      onToast(
        nextDisabled
          ? '已关闭该成员顶部 AI 入口并暂停其 AI 权限'
          : '已开启该成员顶部 AI 入口并恢复其 AI 权限',
      );
      void fetchAnalytics();
      if (selectedUserId === userId) {
        const refreshed = await api.adminGetAiUserDetail(userId, includeMock);
        setUserDetail(refreshed);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新权限失败');
    } finally {
      setTogglingUserId(null);
    }
  };

  const handleBatchUserAccess = async (nextDisabled: boolean) => {
    if (batchUpdating || managedUsers.length === 0) return;
    try {
      setBatchUpdating(true);
      const ids = managedUsers.map((u) => u.id);
      const res = await api.adminSetUsersAiAccessBatch(ids, nextDisabled);
      setConfig((prev) =>
        prev
          ? {
              ...prev,
              governance: {
                ...prev.governance,
                disabledUserIds: res.disabledUserIds,
              },
            }
          : prev,
      );
      onToast(
        nextDisabled
          ? `已关闭全部 ${managedUsers.length} 位成员的顶部 AI 入口`
          : `已为全部 ${managedUsers.length} 位成员开启顶部 AI 入口`,
      );
      void fetchAnalytics();
      if (selectedUserId) {
        const refreshed = await api.adminGetAiUserDetail(selectedUserId, includeMock);
        setUserDetail(refreshed);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '批量更新成员 AI 入口失败');
    } finally {
      setBatchUpdating(false);
    }
  };

  const handleClearMockLogs = async () => {
    try {
      const res = await api.adminClearAiMockLogs();
      setConfirmClearMock(false);
      onToast(`已清理 ${res.removedCount} 条演示流水`);
      void fetchConfig();
      void fetchAnalytics();
      void fetchLogs();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '清理演示数据失败');
    }
  };

  const handleExportCsv = async () => {
    try {
      const res = await api.adminGetAiLogs({
        page: 1,
        pageSize: 1000,
        status: logStatusFilter,
        thinking: logThinkingFilter,
        search: activeTab === 'per_call' ? logSearch : userSearch,
        includeMock,
      });
      if (res.logs.length === 0) {
        onToast('当前筛选条件下暂无可导出的记录');
        return;
      }
      const csv = buildUsageLogsCsv(res.logs);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `yqhp-ai-token-usage-${getShanghaiDateParts(Date.now()).dateKey}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onToast(`已导出 ${res.logs.length} 条 Token 用量明细`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导出失败');
    }
  };

  const disabledUserIdSet = useMemo(
    () => new Set(config?.governance.disabledUserIds ?? []),
    [config?.governance.disabledUserIds],
  );

  const enabledMemberCount = useMemo(
    () => managedUsers.filter((u) => !disabledUserIdSet.has(u.id)).length,
    [managedUsers, disabledUserIdSet],
  );

  const filteredManagedUsers = useMemo(() => {
    const keyword = memberSearch.trim().toLowerCase();
    if (!keyword) return managedUsers;
    return managedUsers.filter(
      (u) =>
        u.nickname.toLowerCase().includes(keyword) ||
        u.account.toLowerCase().includes(keyword) ||
        u.jerseyNumber.includes(keyword),
    );
  }, [managedUsers, memberSearch]);

  const selectedTrendPoint = useMemo(() => {
    if (!analytics || analytics.trend.length === 0) return null;
    return (
      analytics.trend.find((t) => t.bucketKey === selectedTrendKey) ??
      analytics.trend[analytics.trend.length - 1]
    );
  }, [analytics, selectedTrendKey]);

  const maxTrendVal = useMemo(() => {
    if (!analytics || analytics.trend.length === 0) return 1;
    const max = Math.max(
      ...analytics.trend.map((t) => (chartMetric === 'tokens' ? t.totalTokens : t.calls)),
    );
    return Math.max(1, max);
  }, [analytics, chartMetric]);

  const periodTabs: Array<{ key: AnalyticsTab; label: string }> = [
    { key: 'daily', label: '每日' },
    { key: 'weekly', label: '每周' },
    { key: 'monthly', label: '每月' },
    { key: 'yearly', label: '每年' },
    { key: 'per_call', label: '每次' },
  ];

  return (
    <div className="space-y-3">
      {/* 0. Super-Admin Global & Per-User Top AI Entry Controls */}
      <section className="bg-white rounded-2xl border border-[#E6E8EC] overflow-hidden">
        <div className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#141518]">全站顶部 AI 入口开关</p>
            <p className="text-xs text-[#6B7280] mt-0.5 leading-relaxed">
              {configLoading
                ? '正在读取全站开关状态...'
                : config?.bubbleEnabled
                  ? '全站已开启 · 可在下方单独配置每位成员的顶部 AI 入口开启或关闭'
                  : '已全局关闭 · 所有用户均隐藏顶部 AI 入口'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(config?.bubbleEnabled)}
            aria-label="全站统一展示顶部 AI 入口"
            disabled={configLoading || togglingBubble || !config}
            onClick={() => void handleToggleGlobalBubble()}
            className={`relative w-12 h-7 rounded-full transition-colors shrink-0 disabled:opacity-50 ${
              config?.bubbleEnabled ? 'bg-[#C60100]' : 'bg-[#D1D5DB]'
            }`}
          >
            <span
              className={`block w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                config?.bubbleEnabled ? 'translate-x-[24px]' : 'translate-x-[4px]'
              }`}
            />
          </button>
        </div>

        {/* Collapsible Per-Member Top AI Entry Control Dropdown */}
        <div className="border-t border-[#F0F2F5]">
          <button
            type="button"
            aria-expanded={memberDropdownOpen}
            aria-controls="admin-ai-member-dropdown-panel"
            onClick={() => {
              const nextOpen = !memberDropdownOpen;
              setMemberDropdownOpen(nextOpen);
              if (nextOpen && managedUsers.length === 0 && !usersLoading) {
                void fetchManagedUsers();
              }
            }}
            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-[#FAFBFD] active:bg-[#F3F4F6] transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Users className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
              <span className="text-xs font-bold text-[#141518] truncate">
                成员个人 AI 入口管控
              </span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold tabular-nums shrink-0 ${
                  usersLoading || configLoading
                    ? 'bg-[#F3F4F6] text-[#6B7280]'
                    : enabledMemberCount === managedUsers.length
                      ? 'bg-[#F0FDF4] text-[#15803D]'
                      : 'bg-[#FEF2F2] text-[#C60100]'
                }`}
              >
                {usersLoading || configLoading
                  ? '加载中...'
                  : `已开 ${enabledMemberCount}/${managedUsers.length}`}
              </span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-[#6B7280] shrink-0 transition-transform duration-200 ${
                memberDropdownOpen ? 'rotate-180 text-[#141518]' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {memberDropdownOpen && (
            <div
              id="admin-ai-member-dropdown-panel"
              data-testid="admin-ai-member-dropdown"
              className="px-4 pb-3.5 pt-1 space-y-2.5 bg-[#FAFBFD] border-t border-[#F0F2F5]"
            >
              {!configLoading && config && !config.bubbleEnabled && (
                <p className="text-[11px] text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-xl px-2.5 py-1.5 leading-relaxed">
                  当前全站总开关已关闭，以下成员设置会保存并在开启全站开关后生效。
                </p>
              )}

              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <Search
                    className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="搜索球手昵称、账号或球号..."
                    aria-label="搜索成员 AI 入口权限"
                    className="w-full h-9 pl-8 pr-2.5 rounded-xl border border-[#E6E8EC] bg-white focus:border-[#C60100] focus:outline-none text-xs text-[#141518]"
                  />
                </div>

                <button
                  type="button"
                  disabled={
                    batchUpdating ||
                    usersLoading ||
                    managedUsers.length === 0 ||
                    enabledMemberCount === managedUsers.length
                  }
                  onClick={() => void handleBatchUserAccess(false)}
                  className="h-9 px-2.5 rounded-xl border border-[#E6E8EC] bg-white hover:bg-[#F3F4F6] disabled:opacity-40 text-[11px] font-semibold text-[#141518] whitespace-nowrap shrink-0"
                >
                  全部开启
                </button>
                <button
                  type="button"
                  disabled={
                    batchUpdating ||
                    usersLoading ||
                    managedUsers.length === 0 ||
                    enabledMemberCount === 0
                  }
                  onClick={() => void handleBatchUserAccess(true)}
                  className="h-9 px-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] disabled:opacity-40 text-[11px] font-semibold text-[#C60100] whitespace-nowrap shrink-0"
                >
                  全部关闭
                </button>
              </div>

              {usersLoading && managedUsers.length === 0 ? (
                <p className="text-xs text-[#9CA3AF] text-center py-4">正在加载成员列表...</p>
              ) : filteredManagedUsers.length === 0 ? (
                <p className="text-xs text-[#9CA3AF] text-center py-4">未找到匹配的成员账号</p>
              ) : (
                <div className="max-h-[280px] overflow-y-auto overscroll-y-contain rounded-xl border border-[#ECEEF2] bg-white divide-y divide-[#F0F2F5]">
                  {filteredManagedUsers.map((u) => {
                    const isDisabled = disabledUserIdSet.has(u.id);
                    const busy = batchUpdating || togglingUserId === u.id;
                    return (
                      <div
                        key={u.id}
                        className="px-3 py-2.5 flex items-center justify-between gap-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <PlayerAvatar
                            nickname={u.nickname}
                            jerseyNumber={u.jerseyNumber}
                            avatarBg={u.avatarBg}
                            avatarPreset={u.avatarPreset}
                            role={u.role}
                            isSystemAdmin={Boolean(u.hiddenFromRoster && u.role === 'super_admin')}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-[#141518] truncate max-w-[120px]">
                                {u.nickname}
                              </span>
                              {u.role === 'admin' && (
                                <span className="px-1 py-0.5 rounded bg-[#FEF2F2] border border-[#FECACA] text-[#C60100] text-[9px] font-semibold leading-none shrink-0">
                                  管理
                                </span>
                              )}
                              {u.role === 'spectator' && (
                                <span className="px-1 py-0.5 rounded bg-[#EEF2FF] border border-[#C7D2FE] text-[#3730A3] text-[9px] font-semibold leading-none shrink-0">
                                  游客
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-[#6B7280] tabular-nums truncate mt-0.5">
                              {u.account}
                              {u.role !== 'spectator' && u.jerseyNumber !== '--'
                                ? ` · #${u.jerseyNumber}`
                                : ''}{' '}
                              ·{' '}
                              <span className={isDisabled ? 'text-[#C60100] font-medium' : 'text-[#15803D]'}>
                                {isDisabled ? '已关闭入口' : '已开启'}
                              </span>
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={!isDisabled}
                          aria-label={`${isDisabled ? '开启' : '关闭'} ${u.nickname} 的顶部 AI 入口`}
                          disabled={busy}
                          onClick={() => void handleToggleUserAccess(u.id, !isDisabled)}
                          className={`relative w-11 h-6 rounded-full transition-colors shrink-0 disabled:opacity-50 ${
                            !isDisabled ? 'bg-[#C60100]' : 'bg-[#D1D5DB]'
                          }`}
                        >
                          <span
                            className={`block w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                              !isDisabled ? 'translate-x-[22px]' : 'translate-x-[2px]'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 1. Super-Admin Exclusive Model & API Key Configuration Card */}
      <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[#141518]">超管 AI 模型密钥配置</h2>
            </div>
            {configLoading ? (
              <p className="text-xs text-[#9CA3AF] mt-1">正在读取配置...</p>
            ) : config?.configured ? (
              <p className="text-xs text-[#16A34A] font-medium mt-1 flex items-center gap-1 flex-wrap">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>已配置</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[#141518]">{config.apiKeyMask}</span>
                <span aria-hidden="true">·</span>
                <span className="text-[#6B7280]">{config.model}</span>
              </p>
            ) : (
              <p className="text-xs text-[#C60100] font-medium mt-1 flex items-center gap-1">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>未配置 API Key · 配置后即可正常调用模型回答</span>
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => setConfigOpen((v) => !v)}
            className="min-h-[36px] px-2.5 rounded-xl border border-[#E6E8EC] bg-[#F7F8FA] text-xs font-semibold text-[#141518] hover:bg-[#EFF1F5] whitespace-nowrap shrink-0"
          >
            {configOpen ? '收起' : config?.configured ? '修改密钥' : '立即配置'}
          </button>
        </div>

        {configOpen && (
          <form onSubmit={handleSaveModelConfig} className="pt-2 border-t border-[#F0F2F5] space-y-2.5">
            <div>
              <label htmlFor="super-admin-ai-key" className="block text-xs font-semibold text-[#374151] mb-1">
                模型 API Key（仅加密保存于服务端，永不回传明文）
              </label>
              <div className="relative">
                <input
                  id="super-admin-ai-key"
                  type={showKeyText ? 'text' : 'password'}
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  autoComplete="off"
                  placeholder={
                    config?.configured
                      ? `留空保持原密钥（${config.apiKeyMask}），输入新密钥将覆盖`
                      : '请输入按量付费 API Key（例如 sk-ws-...）'
                  }
                  className="w-full min-h-[42px] pl-3 pr-10 rounded-xl border border-[#DCE0E6] bg-[#FAFAFB] focus:bg-white focus:border-[#C60100] focus:outline-none text-xs font-mono text-[#141518]"
                />
                <button
                  type="button"
                  onClick={() => setShowKeyText((v) => !v)}
                  aria-label={showKeyText ? '隐藏密钥明文' : '显示密钥明文'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-[#6B7280] hover:text-[#141518]"
                >
                  {showKeyText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="super-admin-ai-url" className="text-xs font-semibold text-[#374151]">
                  OpenAI 兼容接口地址
                </label>
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setBaseUrlInput(DEFAULT_AI_BASE_URL)}
                    className={`font-medium ${
                      baseUrlInput === DEFAULT_AI_BASE_URL
                        ? 'text-[#C60100] underline'
                        : 'text-[#6B7280] hover:text-[#141518]'
                    }`}
                  >
                    按量通用
                  </button>
                  <span className="text-[#D1D5DB]">/</span>
                  <button
                    type="button"
                    onClick={() => setBaseUrlInput(BEIJING_AI_BASE_URL)}
                    className={`font-medium ${
                      baseUrlInput === BEIJING_AI_BASE_URL
                        ? 'text-[#C60100] underline'
                        : 'text-[#6B7280] hover:text-[#141518]'
                    }`}
                  >
                    北京节点
                  </button>
                </div>
              </div>
              <input
                id="super-admin-ai-url"
                type="url"
                value={baseUrlInput}
                onChange={(e) => setBaseUrlInput(e.target.value)}
                placeholder={DEFAULT_AI_BASE_URL}
                className="w-full min-h-[40px] px-3 rounded-xl border border-[#DCE0E6] bg-[#FAFAFB] focus:bg-white focus:border-[#C60100] focus:outline-none text-xs font-mono text-[#141518]"
              />
            </div>

            <div>
              <label htmlFor="super-admin-ai-model" className="block text-xs font-semibold text-[#374151] mb-1">
                模型名称
              </label>
              <input
                id="super-admin-ai-model"
                type="text"
                value={modelInput}
                onChange={(e) => setModelInput(e.target.value)}
                placeholder={DEFAULT_AI_MODEL}
                className="w-full min-h-[40px] px-3 rounded-xl border border-[#DCE0E6] bg-[#FAFAFB] focus:bg-white focus:border-[#C60100] focus:outline-none text-xs font-mono text-[#141518]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={savingConfig}
                className="min-h-[40px] px-4 rounded-xl bg-[#C60100] hover:bg-[#A80100] disabled:opacity-50 text-white text-xs font-semibold"
              >
                {savingConfig ? '保存中...' : '保存并启用'}
              </button>

              {config?.configured && (
                <>
                  <button
                    type="button"
                    disabled={testingConn}
                    onClick={() => void handleTestConnectivity()}
                    className="min-h-[40px] px-3 rounded-xl border border-[#DCE0E6] bg-white hover:bg-[#F7F8FA] text-xs font-semibold text-[#141518] disabled:opacity-50"
                  >
                    {testingConn ? '测试中...' : '测试连通'}
                  </button>

                  {!confirmClearKey ? (
                    <button
                      type="button"
                      onClick={() => setConfirmClearKey(true)}
                      className="min-h-[40px] px-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#C60100]"
                    >
                      清空密钥
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={savingConfig}
                        onClick={() => void handleClearApiKey()}
                        className="min-h-[36px] px-2.5 rounded-lg bg-[#C60100] text-white text-xs font-semibold"
                      >
                        确认清空
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearKey(false)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-[#E6E8EC] text-xs text-[#6B7280]"
                      >
                        取消
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </form>
        )}
      </section>

      {/* 1.5 Daily 00:00 AI Web-Search Hot Tags, Guidance Prompts & Style Titles Card */}
      <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[#141518]">每日 0 点联网热词与热门称号</h2>
            </div>
            <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">
              北京时间每日 00:00 仅调用 1 次轻量联网 AI（关闭思考，极省 Token），同步刷新评论热词、无评引导语与虎扑/NBA/CBA 热门称号。
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-label="开启或关闭每日 0 点联网热词与热门称号更新"
            aria-checked={Boolean(config?.dailyCommentPromptsEnabled)}
            disabled={configLoading || togglingDailyPrompts || !config}
            onClick={() => void handleToggleDailyPrompts()}
            className={`relative w-12 h-7 rounded-full transition-colors shrink-0 disabled:opacity-50 ${
              config?.dailyCommentPromptsEnabled ? 'bg-[#C60100]' : 'bg-[#D1D5DB]'
            }`}
          >
            <span
              className={`block w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                config?.dailyCommentPromptsEnabled ? 'translate-x-[24px]' : 'translate-x-[4px]'
              }`}
            />
          </button>
        </div>

        <div className="pt-2 border-t border-[#F0F2F5] space-y-2.5">
          {dailyPromptsLoading ? (
            <p className="text-xs text-[#9CA3AF]">正在读取每日词库状态...</p>
          ) : dailyPromptsStatus ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs space-y-1 min-w-0">
                  {dailyPromptsStatus.pack.source === 'ai' ? (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="text-[#16A34A] font-medium flex items-center gap-1 flex-wrap">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {dailyPromptsStatus.generatedDateKey === dailyPromptsStatus.todayDateKey
                            ? '今日已更新'
                            : `沿用 ${dailyPromptsStatus.generatedDateKey} 词库`}
                        </span>
                      </p>
                      <span
                        className={`inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded text-[10.5px] font-medium ${
                          dailyPromptsStatus.webSearchUsed
                            ? 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#DBEAFE]'
                            : 'bg-[#F3F4F6] text-[#6B7280] border border-[#E5E7EB]'
                        }`}
                      >
                        {dailyPromptsStatus.webSearchUsed && (
                          <Globe className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                        )}
                        <span>{dailyPromptsStatus.webSearchUsed ? '联网实时' : '纯模型降级'}</span>
                      </span>
                      <span className="text-[#374151] tabular-nums">
                        热词{' '}
                        {dailyPromptsStatus.pack.praise.length +
                          dailyPromptsStatus.pack.roast.length +
                          dailyPromptsStatus.pack.neutral.length}{' '}
                        条 / 引导语 {dailyPromptsStatus.pack.unratedPrompts.length} 条 / 称号{' '}
                        {(dailyPromptsStatus.pack.styleTitles?.elite?.length ?? 0) +
                          (dailyPromptsStatus.pack.styleTitles?.roast?.length ?? 0) +
                          (dailyPromptsStatus.pack.styleTitles?.hype?.length ?? 0)}{' '}
                        条
                      </span>
                    </div>
                  ) : (
                    <p className="text-[#6B7280] font-medium">
                      {!dailyPromptsStatus.enabled
                        ? '已关闭（当前使用本地 1,000+ 静态词库）'
                        : !dailyPromptsStatus.configured
                          ? '未配置 API Key（当前使用本地静态词库）'
                          : '尚未生成 AI 词库（当前使用本地静态词库兜底）'}
                    </p>
                  )}

                  <p className="text-[11px] text-[#9CA3AF] tabular-nums flex items-center gap-1.5 flex-wrap">
                    {dailyPromptsStatus.pack.generatedAt && (
                      <span>更新于 {formatTimeShort(dailyPromptsStatus.pack.generatedAt)}</span>
                    )}
                    {dailyPromptsStatus.tokenUsage && (
                      <>
                        {dailyPromptsStatus.pack.generatedAt && <span aria-hidden="true">·</span>}
                        <span>
                          上次消耗 {formatTokens(dailyPromptsStatus.tokenUsage.totalTokens)} tokens
                        </span>
                      </>
                    )}
                    {dailyPromptsStatus.model && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{dailyPromptsStatus.model}</span>
                      </>
                    )}
                  </p>

                  {dailyPromptsStatus.lastStatus === 'error' && dailyPromptsStatus.lastError && (
                    <p className="text-[11px] text-[#C60100] pt-0.5">
                      上次失败：{dailyPromptsStatus.lastError}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {dailyPromptsStatus.pack.source === 'ai' && (
                    <button
                      type="button"
                      onClick={() => setDailyPromptsPreviewOpen((v) => !v)}
                      className="min-h-[34px] px-2.5 rounded-xl border border-[#E6E8EC] bg-[#F7F8FA] hover:bg-[#EFF1F5] text-xs font-semibold text-[#374151] inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <span>{dailyPromptsPreviewOpen ? '收起词库' : '预览词库'}</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          dailyPromptsPreviewOpen ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!dailyPromptsStatus.configured || refreshingDailyPrompts}
                    onClick={() => void handleManualRefreshDailyPrompts()}
                    className="min-h-[34px] px-3 rounded-xl bg-[#FEF2F2] hover:bg-[#FEE2E2] disabled:opacity-50 text-xs font-semibold text-[#C60100] inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${refreshingDailyPrompts ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>
                      {refreshingDailyPrompts
                        ? refreshElapsedSec > 0
                          ? `生成中 ${refreshElapsedSec}s...`
                          : '生成中...'
                        : '立即更新'}
                    </span>
                  </button>
                </div>
              </div>

              {dailyPromptsPreviewOpen && dailyPromptsStatus.pack.source === 'ai' && (
                <div className="pt-2 border-t border-[#F0F2F5] space-y-2.5 text-xs">
                  {(
                    [
                      {
                        label: '高分封神称号',
                        items: dailyPromptsStatus.pack.styleTitles?.elite ?? [],
                        chipClass: 'bg-[#FDF0F0] text-[#D13438]',
                      },
                      {
                        label: '低分玩梗称号',
                        items: dailyPromptsStatus.pack.styleTitles?.roast ?? [],
                        chipClass: 'bg-[#F3F4F6] text-[#5B6270]',
                      },
                      {
                        label: '话题热议称号',
                        items: dailyPromptsStatus.pack.styleTitles?.hype ?? [],
                        chipClass: 'bg-[#FFF3E8] text-[#C85A17]',
                      },
                    ] as const
                  ).map((group) => (
                    <div key={group.label} className="space-y-1">
                      <p className="text-[11px] font-semibold text-[#6B7280] tabular-nums">
                        {group.label}（{group.items.length}）
                      </p>
                      <div
                        className={`flex flex-wrap gap-1.5 ${
                          group.items.length > 24
                            ? 'max-h-40 overflow-y-auto p-2 rounded-lg bg-[#FAFBFD] border border-[#F0F2F5]'
                            : ''
                        }`}
                      >
                        {group.items.length > 0 ? (
                          group.items.map((title) => (
                            <span
                              key={title}
                              className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium ${group.chipClass}`}
                            >
                              {title}
                            </span>
                          ))
                        ) : (
                          <span className="text-[11px] text-[#9CA3AF]">暂无（使用本地静态库）</span>
                        )}
                      </div>
                    </div>
                  ))}

                  {(
                    [
                      {
                        label: '夸赞热词',
                        items: dailyPromptsStatus.pack.praise,
                        chipClass: 'bg-[#FEF2F2] text-[#B91C1C]',
                      },
                      {
                        label: '吐槽玩梗',
                        items: dailyPromptsStatus.pack.roast,
                        chipClass: 'bg-[#FFF7ED] text-[#C2410C]',
                      },
                      {
                        label: '中立球风',
                        items: dailyPromptsStatus.pack.neutral,
                        chipClass: 'bg-[#F3F4F6] text-[#374151]',
                      },
                    ] as const
                  ).map((group) => (
                    <div key={group.label} className="space-y-1">
                      <p className="text-[11px] font-semibold text-[#6B7280] tabular-nums">
                        {group.label}（{group.items.length}）
                      </p>
                      <div
                        className={`flex flex-wrap gap-1.5 ${
                          group.items.length > 24
                            ? 'max-h-40 overflow-y-auto p-2 rounded-lg bg-[#FAFBFD] border border-[#F0F2F5]'
                            : ''
                        }`}
                      >
                        {group.items.map((tag) => (
                          <span
                            key={tag}
                            className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${group.chipClass}`}
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}

                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold text-[#6B7280] tabular-nums">
                      卡片与输入框引导语（{dailyPromptsStatus.pack.unratedPrompts.length}）
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {dailyPromptsStatus.pack.unratedPrompts.map((prompt) => (
                        <span
                          key={prompt}
                          className="px-2 py-0.5 rounded-md bg-[#F8F9FB] border border-[#E6E8EC] text-[11px] text-[#4B5563]"
                        >
                          {prompt}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </section>

      {/* 2. Super-Admin 5-Dimension AI Usage & Analytics Center */}
      <section className="bg-white rounded-2xl border border-[#E6E8EC] p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Activity className="w-4 h-4 text-[#C60100] shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-bold text-[#141518] truncate">AI 用量五维监控</h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setGovModalOpen(true)}
              aria-label="配置配额与费用单价"
              className="h-8 px-2 rounded-lg border border-[#E6E8EC] bg-[#F7F8FA] hover:bg-[#EFF1F5] text-[11px] font-semibold text-[#374151] inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>配额单价</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportCsv()}
              aria-label="导出 CSV 用量报表"
              className="h-8 px-2 rounded-lg border border-[#E6E8EC] bg-[#F7F8FA] hover:bg-[#EFF1F5] text-[11px] font-semibold text-[#374151] inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>导出</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (activeTab === 'per_call') void fetchLogs();
                else void fetchAnalytics();
              }}
              aria-label="刷新 AI 用量统计"
              className="w-8 h-8 rounded-lg border border-[#E6E8EC] bg-white hover:bg-[#F7F8FA] text-[#6B7280] flex items-center justify-center"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${analyticsLoading || logsLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {/* 5-Dimension Segmented Tabs */}
        <div
          role="tablist"
          aria-label="AI 统计周期维度"
          className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#F4F5F7]"
        >
          {periodTabs.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveTab(tab.key);
                  setOffset(0);
                  setLogsPage(1);
                }}
                className={`min-h-[34px] rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                  active
                    ? 'bg-white text-[#141518] shadow-sm'
                    : 'text-[#6B7280] hover:text-[#141518]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Mock data filter strip */}
        {(config?.mockLogCount ?? 0) > 0 && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-[#6B7280] px-1">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeMock}
                onChange={(e) => {
                  setIncludeMock(e.target.checked);
                  setLogsPage(1);
                }}
                className="accent-[#C60100] rounded"
              />
              <span>包含预置演示流水（{config?.mockLogCount}条）</span>
            </label>

            {!confirmClearMock ? (
              <button
                type="button"
                onClick={() => setConfirmClearMock(true)}
                className="text-[#C60100] font-medium hover:underline inline-flex items-center gap-0.5"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                <span>清空演示</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleClearMockLogs()}
                  className="text-[#C60100] font-bold"
                >
                  确认清空
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearMock(false)}
                  className="text-[#6B7280]"
                >
                  取消
                </button>
              </span>
            )}
          </div>
        )}

        {/* Periodic View (Daily / Weekly / Monthly / Yearly) */}
        {activeTab !== 'per_call' ? (
          <>
            {/* Period Stepper */}
            <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl bg-[#F8F9FB] border border-[#ECEEF2]">
              <button
                type="button"
                onClick={() => setOffset((o) => o - 1)}
                aria-label="查看上一周期"
                className="w-8 h-8 rounded-lg hover:bg-white text-[#374151] flex items-center justify-center"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <span className="text-xs font-bold text-[#141518] tabular-nums">
                {analytics?.periodLabel ?? '加载中...'}
              </span>
              <button
                type="button"
                disabled={offset >= 0}
                onClick={() => setOffset((o) => Math.min(0, o + 1))}
                aria-label="查看下一周期"
                className="w-8 h-8 rounded-lg hover:bg-white disabled:opacity-30 text-[#374151] flex items-center justify-center"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* 4 Core KPI Cards */}
            {analytics && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-[#F8F9FB] border border-[#ECEEF2] p-3">
                    <p className="text-[11px] text-[#6B7280]">对话总次数</p>
                    <p className="font-score text-2xl font-extrabold text-[#141518] tabular-nums mt-0.5 leading-none">
                      {analytics.summary.totalCalls}
                    </p>
                    <p className="text-[11px] text-[#6B7280] mt-1.5 tabular-nums truncate">
                      成功 {analytics.summary.completedCalls} · 中断 {analytics.summary.abortedCalls} · 失败 {analytics.summary.errorCalls}
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#F8F9FB] border border-[#ECEEF2] p-3">
                    <p className="text-[11px] text-[#6B7280]">Token 消耗总量</p>
                    <p className="font-score text-2xl font-extrabold text-[#C60100] tabular-nums mt-0.5 leading-none">
                      {formatTokens(analytics.summary.totalTokens)}
                    </p>
                    <p className="text-[11px] text-[#6B7280] mt-1.5 tabular-nums truncate">
                      入 {formatTokens(analytics.summary.promptTokens)} · 出 {formatTokens(analytics.summary.completionTokens)}
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#F8F9FB] border border-[#ECEEF2] p-3">
                    <p className="text-[11px] text-[#6B7280]">预估按量费用</p>
                    <p className="font-score text-2xl font-extrabold text-[#141518] tabular-nums mt-0.5 leading-none">
                      ¥{analytics.summary.estimatedCostCny.toFixed(4)}
                    </p>
                    <p className="text-[11px] text-[#6B7280] mt-1.5 tabular-nums truncate">
                      深度思考{' '}
                      {analytics.summary.totalCalls > 0
                        ? `${Math.round((analytics.summary.thinkingCalls / analytics.summary.totalCalls) * 100)}%`
                        : '0%'}
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#F8F9FB] border border-[#ECEEF2] p-3">
                    <p className="text-[11px] text-[#6B7280]">活跃使用球手</p>
                    <p className="font-score text-2xl font-extrabold text-[#141518] tabular-nums mt-0.5 leading-none">
                      {analytics.summary.activeUsers}
                    </p>
                    <p className="text-[11px] text-[#6B7280] mt-1.5 tabular-nums truncate">
                      均耗 {(analytics.summary.avgDurationMs / 1000).toFixed(1)}s · 首字 {analytics.summary.avgTtftMs}ms
                    </p>
                  </div>
                </div>

                {/* Pure SVG Trend Chart */}
                <div className="rounded-xl border border-[#ECEEF2] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#141518]">消耗趋势</p>
                      {selectedTrendPoint && (
                        <p className="text-[11px] text-[#6B7280] tabular-nums truncate mt-0.5">
                          {selectedTrendPoint.label} · {selectedTrendPoint.calls}次 ·{' '}
                          {formatTokens(selectedTrendPoint.totalTokens)} Token
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#F4F5F7] shrink-0">
                      <button
                        type="button"
                        onClick={() => setChartMetric('tokens')}
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold ${
                          chartMetric === 'tokens'
                            ? 'bg-white text-[#141518] shadow-xs'
                            : 'text-[#6B7280]'
                        }`}
                      >
                        Token
                      </button>
                      <button
                        type="button"
                        onClick={() => setChartMetric('calls')}
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold ${
                          chartMetric === 'calls'
                            ? 'bg-white text-[#141518] shadow-xs'
                            : 'text-[#6B7280]'
                        }`}
                      >
                        次数
                      </button>
                    </div>
                  </div>

                  <div className="w-full pt-1">
                    <div className="flex items-end justify-between gap-1 h-28">
                      {analytics.trend.map((pt) => {
                        const val = chartMetric === 'tokens' ? pt.totalTokens : pt.calls;
                        const pct = Math.max(val > 0 ? 10 : 3, Math.round((val / maxTrendVal) * 100));
                        const isSelected = selectedTrendPoint?.bucketKey === pt.bucketKey;
                        const isCurrent = pt.bucketKey === analytics.periodKey;
                        return (
                          <button
                            key={pt.bucketKey}
                            type="button"
                            onClick={() => setSelectedTrendKey(pt.bucketKey)}
                            aria-label={`${pt.label}：${pt.calls}次，${pt.totalTokens} Token`}
                            className="flex-1 h-full flex flex-col items-center justify-end gap-1 group min-w-0"
                          >
                            <div className="w-full flex-1 flex items-end justify-center">
                              <div
                                style={{ height: `${pct}%` }}
                                className={`w-full max-w-[20px] rounded-t-md transition-all ${
                                  isSelected
                                    ? 'bg-[#C60100]'
                                    : isCurrent
                                      ? 'bg-[#141518]'
                                      : 'bg-[#D1D5DB] group-hover:bg-[#9CA3AF]'
                                }`}
                              />
                            </div>
                            <span
                              className={`text-[9px] tabular-nums leading-none truncate max-w-full ${
                                isSelected ? 'text-[#C60100] font-bold' : 'text-[#9CA3AF]'
                              }`}
                            >
                              {pt.shortLabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Top Prompt Categories */}
                {analytics.topPrompts.length > 0 && (
                  <div className="px-1 space-y-1">
                    <p className="text-[11px] font-semibold text-[#6B7280]">周期热门提问方向</p>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#374151] tabular-nums">
                      {analytics.topPrompts.map((tp, idx) => (
                        <React.Fragment key={tp.tag}>
                          {idx > 0 && (
                            <span className="text-[#D1D5DB]" aria-hidden="true">
                              ·
                            </span>
                          )}
                          <span>
                            {tp.tag}{' '}
                            <strong className="font-semibold text-[#141518]">{tp.calls}次</strong>
                          </span>
                        </React.Fragment>
                      ))}
                    </div>
                  </div>
                )}

                {/* Per-User Consumption Ranking */}
                <div className="pt-2 border-t border-[#F0F2F5] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-[#141518] tabular-nums">
                      球手使用排行（{analytics.users.length}）
                    </h3>
                    <div className="flex items-center gap-1 text-[11px]">
                      {(
                        [
                          ['tokens', 'Token'],
                          ['calls', '次数'],
                          ['recent', '最近'],
                        ] as const
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setSortBy(k)}
                          className={`px-2 py-1 rounded-md font-semibold ${
                            sortBy === k
                              ? 'bg-[#141518] text-white'
                              : 'bg-[#F4F5F7] text-[#6B7280] hover:text-[#141518]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="relative">
                    <Search
                      className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="按球手昵称或账号筛选..."
                      aria-label="筛选球手 AI 用量"
                      className="w-full min-h-[38px] pl-8 pr-3 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB] focus:bg-white focus:border-[#C60100] focus:outline-none text-xs text-[#141518]"
                    />
                  </div>

                  {analytics.users.length === 0 ? (
                    <p className="text-xs text-[#9CA3AF] text-center py-6">
                      当前周期内暂无 AI 使用记录
                    </p>
                  ) : (
                    <div className="divide-y divide-[#F0F2F5]">
                      {analytics.users.map((u, idx) => (
                        <div key={u.userId} className="py-2.5 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedUserId(u.userId)}
                            className="flex-1 min-w-0 flex items-center gap-2.5 text-left active:opacity-80"
                          >
                            <span className="w-4 text-[11px] font-bold text-[#9CA3AF] tabular-nums shrink-0 text-center">
                              {idx + 1}
                            </span>
                            <PlayerAvatar
                              nickname={u.nickname}
                              jerseyNumber={u.jerseyNumber}
                              avatarBg={u.avatarBg}
                              avatarPreset={u.avatarPreset}
                              role={u.role}
                              isSystemAdmin={u.role === 'super_admin' && u.jerseyNumber === '--'}
                              size="sm"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[13px] font-bold text-[#141518] truncate">
                                  {u.nickname}
                                </span>
                                <span className="text-[11px] text-[#9CA3AF] tabular-nums shrink-0">
                                  {u.account}
                                </span>
                                {u.disabled && (
                                  <span className="text-[10px] font-semibold text-[#C60100] shrink-0">
                                    已停用
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-[#6B7280] tabular-nums truncate mt-0.5">
                                {u.calls}次 · 入{formatTokens(u.promptTokens)} / 出
                                {formatTokens(u.completionTokens)} · ¥{u.estimatedCostCny.toFixed(4)}
                              </p>
                            </div>
                          </button>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setSelectedUserId(u.userId)}
                              className="text-right"
                              aria-label={`查看 ${u.nickname} 个人五维用量明细`}
                            >
                              <p className="font-score text-base font-extrabold text-[#C60100] tabular-nums leading-none">
                                {formatTokens(u.totalTokens)}
                              </p>
                              <p className="text-[10px] text-[#9CA3AF] mt-0.5">Token</p>
                            </button>

                            {u.role !== 'super_admin' && (
                              <button
                                type="button"
                                disabled={togglingUserId === u.userId}
                                onClick={() => void handleToggleUserAccess(u.userId, !u.disabled)}
                                aria-label={
                                  u.disabled
                                    ? `恢复 ${u.nickname} 的 AI 权限`
                                    : `暂停 ${u.nickname} 的 AI 权限`
                                }
                                title={u.disabled ? '恢复 AI 权限' : '暂停 AI 权限'}
                                className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors ${
                                  u.disabled
                                    ? 'border-[#FECACA] bg-[#FEF2F2] text-[#C60100]'
                                    : 'border-[#E6E8EC] bg-white text-[#6B7280] hover:text-[#C60100]'
                                }`}
                              >
                                <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        ) : (
          /* Per-Call Audit Log View ("每次") */
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search
                  className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={logSearch}
                  onChange={(e) => {
                    setLogSearch(e.target.value);
                    setLogsPage(1);
                  }}
                  placeholder="搜球手昵称、账号或分类..."
                  aria-label="搜索每次调用明细"
                  className="w-full min-h-[38px] pl-8 pr-2.5 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB] focus:bg-white focus:border-[#C60100] focus:outline-none text-xs text-[#141518]"
                />
              </div>

              <select
                value={logStatusFilter}
                onChange={(e) => {
                  setLogStatusFilter(e.target.value as AiCallStatus | 'all');
                  setLogsPage(1);
                }}
                aria-label="按状态筛选"
                className="min-h-[38px] px-2 rounded-xl border border-[#E6E8EC] bg-white text-xs text-[#374151]"
              >
                <option value="all">全部状态</option>
                <option value="completed">成功</option>
                <option value="aborted">已中断</option>
                <option value="error">失败</option>
              </select>

              <select
                value={logThinkingFilter}
                onChange={(e) => {
                  setLogThinkingFilter(e.target.value as 'all' | 'on' | 'off');
                  setLogsPage(1);
                }}
                aria-label="按思考模式筛选"
                className="min-h-[38px] px-2 rounded-xl border border-[#E6E8EC] bg-white text-xs text-[#374151]"
              >
                <option value="all">全部模式</option>
                <option value="on">深度思考</option>
                <option value="off">极速直答</option>
              </select>
            </div>

            {logsLoading && !logsData ? (
              <p className="text-xs text-[#9CA3AF] text-center py-6">加载明细中...</p>
            ) : !logsData || logsData.logs.length === 0 ? (
              <p className="text-xs text-[#9CA3AF] text-center py-6">暂无符合条件的调用明细</p>
            ) : (
              <>
                <div className="divide-y divide-[#F0F2F5]">
                  {logsData.logs.map((log) => (
                    <div key={log.id} className="py-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => setSelectedUserId(log.userId)}
                          className="font-bold text-[#141518] hover:text-[#C60100] truncate text-left"
                        >
                          {log.nickname}{' '}
                          <span className="font-normal text-[#9CA3AF] tabular-nums">
                            {log.account}
                          </span>
                          <span className="font-normal text-[#6B7280] ml-1.5">
                            · {log.presetTag || '自由提问'}
                          </span>
                        </button>
                        <span className="text-[11px] text-[#9CA3AF] tabular-nums shrink-0">
                          {formatTimeShort(log.createdAt)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#6B7280] tabular-nums">
                        <span className="font-semibold text-[#C60100]">
                          总 {log.totalTokens.toLocaleString()} Token
                        </span>
                        <span>
                          (入 {log.promptTokens.toLocaleString()} / 出 {log.completionTokens.toLocaleString()}
                          {log.reasoningTokens > 0
                            ? ` / 思 ${log.reasoningTokens.toLocaleString()}`
                            : ''}
                          )
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>¥{log.estimatedCostCny.toFixed(4)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{(log.durationMs / 1000).toFixed(1)}s</span>
                        <span aria-hidden="true">·</span>
                        <span>{log.enableThinking ? '深度思考' : '极速'}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            log.status === 'completed'
                              ? 'text-[#16A34A]'
                              : log.status === 'aborted'
                                ? 'text-[#D97706]'
                                : 'text-[#C60100]'
                          }
                        >
                          {log.status === 'completed'
                            ? '成功'
                            : log.status === 'aborted'
                              ? '已中断'
                              : '失败'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{log.usageSource === 'exact' ? '精准' : '估算'}</span>
                        {log.isMock && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#9CA3AF]">演示</span>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Pagination */}
                <div className="flex items-center justify-between pt-2 border-t border-[#F0F2F5] text-xs text-[#6B7280] tabular-nums">
                  <span>共 {logsData.total} 条</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={logsPage <= 1}
                      onClick={() => setLogsPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded-lg border border-[#E6E8EC] disabled:opacity-40 text-[#141518]"
                    >
                      上一页
                    </button>
                    <span>
                      {logsPage} / {Math.max(1, Math.ceil(logsData.total / logsData.pageSize))}
                    </span>
                    <button
                      type="button"
                      disabled={logsPage * logsData.pageSize >= logsData.total}
                      onClick={() => setLogsPage((p) => p + 1)}
                      className="px-2.5 py-1 rounded-lg border border-[#E6E8EC] disabled:opacity-40 text-[#141518]"
                    >
                      下一页
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </section>

      {/* Per-User 5-Dimension Drill-Down Bottom Sheet */}
      {selectedUserId && (
        <BottomSheetModal
          ariaLabel="球手个人 AI 用量明细"
          onClose={() => setSelectedUserId(null)}
          panelClassName="w-full max-w-[460px] h-[82dvh] max-h-[680px] bg-white rounded-t-3xl sm:rounded-2xl px-4 pt-2 pb-5 shadow-2xl flex flex-col overflow-hidden"
        >
          <div
            data-sheet-drag-zone="true"
            className="flex items-center justify-between gap-2 pb-3 border-b border-[#F0F2F5] shrink-0"
          >
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#141518] truncate">
                {userDetail ? `${userDetail.user.nickname} · 个人 AI 用量` : '加载个人用量...'}
              </h3>
              {userDetail && (
                <p className="text-[11px] text-[#6B7280] tabular-nums mt-0.5">
                  账号 {userDetail.user.account}
                  {userDetail.user.role !== 'spectator' &&
                  userDetail.user.jerseyNumber !== '--'
                    ? ` · #${userDetail.user.jerseyNumber}`
                    : userDetail.user.role === 'spectator'
                      ? ' · 游客'
                      : ''}{' '}
                  · 累计 {userDetail.allTime.totalCalls}次 /{' '}
                  {formatTokens(userDetail.allTime.totalTokens)} Token
                </p>
              )}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto sheet-scroll-layer pt-3 space-y-3">
            {userDetailLoading || !userDetail ? (
              <p className="text-xs text-[#9CA3AF] text-center py-8">正在加载该成员五维数据...</p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['daily', '今日'],
                      ['weekly', '本周'],
                      ['monthly', '本月'],
                      ['yearly', '本年'],
                    ] as const
                  ).map(([periodKey, label]) => {
                    const stat = userDetail.periods[periodKey];
                    return (
                      <div
                        key={periodKey}
                        className="rounded-xl bg-[#F8F9FB] border border-[#ECEEF2] p-2.5"
                      >
                        <p className="text-[11px] font-semibold text-[#6B7280]">{label}</p>
                        <p className="font-score text-xl font-extrabold text-[#141518] tabular-nums mt-0.5 leading-none">
                          {formatTokens(stat.totalTokens)}
                          <span className="text-[11px] font-normal text-[#6B7280] ml-1">Token</span>
                        </p>
                        <p className="text-[11px] text-[#6B7280] tabular-nums mt-1">
                          {stat.calls}次 · ¥{stat.estimatedCostCny.toFixed(4)}
                        </p>
                      </div>
                    );
                  })}
                </div>

                {userDetail.user.role !== 'super_admin' && (
                  <div className="flex items-center justify-between px-3 py-2.5 rounded-xl border border-[#ECEEF2] bg-[#FAFAFB]">
                    <span className="text-xs font-semibold text-[#141518]">
                      AI 对话权限状态：{userDetail.user.disabled ? '已暂停' : '正常可用'}
                    </span>
                    <button
                      type="button"
                      disabled={togglingUserId === userDetail.user.userId}
                      onClick={() =>
                        void handleToggleUserAccess(userDetail.user.userId, !userDetail.user.disabled)
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                        userDetail.user.disabled
                          ? 'bg-[#141518] text-white'
                          : 'bg-[#FEF2F2] text-[#C60100] border border-[#FECACA]'
                      }`}
                    >
                      {userDetail.user.disabled ? '恢复权限' : '暂停使用'}
                    </button>
                  </div>
                )}

                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold text-[#141518] tabular-nums">
                    每次调用记录（最近 {userDetail.recentLogs.length} 条）
                  </h4>
                  {userDetail.recentLogs.length === 0 ? (
                    <p className="text-xs text-[#9CA3AF] py-4 text-center">暂无调用记录</p>
                  ) : (
                    <div className="divide-y divide-[#F0F2F5]">
                      {userDetail.recentLogs.map((log) => (
                        <div key={log.id} className="py-2 space-y-1">
                          <div className="flex items-center justify-between text-[11px] text-[#9CA3AF] tabular-nums">
                            <span>
                              {formatTimeShort(log.createdAt)} · {log.presetTag || '自由提问'}
                            </span>
                            <span className="font-semibold text-[#C60100]">
                              {log.totalTokens.toLocaleString()} Token · ¥
                              {log.estimatedCostCny.toFixed(4)}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#6B7280] tabular-nums">
                            入 {log.promptTokens.toLocaleString()} · 出{' '}
                            {log.completionTokens.toLocaleString()}
                            {log.reasoningTokens > 0
                              ? ` · 思 ${log.reasoningTokens.toLocaleString()}`
                              : ''}{' '}
                            · {log.enableThinking ? '深度思考' : '极速'} ·{' '}
                            {(log.durationMs / 1000).toFixed(1)}s ·{' '}
                            {log.usageSource === 'exact' ? '精准' : '估算'}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </BottomSheetModal>
      )}

      {/* Quota & Pricing Governance Sheet */}
      {govModalOpen && (
        <BottomSheetModal
          ariaLabel="配额与费用单价设置"
          onClose={() => setGovModalOpen(false)}
          panelClassName="w-full max-w-[440px] max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-6 shadow-2xl flex flex-col overflow-hidden"
        >
          <div
            data-sheet-drag-zone="true"
            className="flex items-center justify-between pb-3 border-b border-[#F0F2F5] shrink-0"
          >
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-4 h-4 text-[#C60100]" aria-hidden="true" />
              <h3 className="text-sm font-bold text-[#141518]">配额与按量费用单价设置</h3>
            </div>
          </div>

          <form
            onSubmit={handleSaveGovernance}
            className="pt-3.5 space-y-3 flex-1 min-h-0 overflow-y-auto overscroll-y-contain sheet-scroll-layer pr-0.5"
          >
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="gov-daily-req" className="block text-xs font-semibold text-[#374151] mb-1">
                  单人每日次数上限
                </label>
                <input
                  id="gov-daily-req"
                  type="number"
                  min={0}
                  max={10000}
                  value={dailyReqInput}
                  onChange={(e) => setDailyReqInput(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-[#DCE0E6] text-xs tabular-nums"
                />
                <p className="text-[10px] text-[#9CA3AF] mt-0.5">填 0 表示不限制次数</p>
              </div>
              <div>
                <label htmlFor="gov-daily-tok" className="block text-xs font-semibold text-[#374151] mb-1">
                  单人每日 Token 上限
                </label>
                <input
                  id="gov-daily-tok"
                  type="number"
                  min={0}
                  max={50000000}
                  step={1000}
                  value={dailyTokInput}
                  onChange={(e) => setDailyTokInput(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-[#DCE0E6] text-xs tabular-nums"
                />
                <p className="text-[10px] text-[#9CA3AF] mt-0.5">填 0 表示不限制总量</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="gov-in-price" className="block text-xs font-semibold text-[#374151] mb-1">
                  输入参考价（元/百万）
                </label>
                <input
                  id="gov-in-price"
                  type="number"
                  min={0}
                  max={1000}
                  step="0.01"
                  value={inPriceInput}
                  onChange={(e) => setInPriceInput(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-[#DCE0E6] text-xs tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="gov-out-price" className="block text-xs font-semibold text-[#374151] mb-1">
                  输出参考价（元/百万）
                </label>
                <input
                  id="gov-out-price"
                  type="number"
                  min={0}
                  max={1000}
                  step="0.01"
                  value={outPriceInput}
                  onChange={(e) => setOutPriceInput(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-[#DCE0E6] text-xs tabular-nums"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={savingGov}
              className="w-full min-h-[44px] rounded-xl bg-[#C60100] text-white text-sm font-semibold disabled:opacity-50"
            >
              {savingGov ? '保存中...' : '保存治理配置'}
            </button>
          </form>
        </BottomSheetModal>
      )}
    </div>
  );
};
