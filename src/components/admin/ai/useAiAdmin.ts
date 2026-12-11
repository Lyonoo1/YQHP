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
import { buildUsageLogsCsv, getShanghaiDateParts } from '../../../shared/aiAnalytics';
import type {
  AiAdminConfigResponse,
  AiAnalyticsResponse,
  AiCallStatus,
  AiUsageLogRecord,
  AiUsagePeriod,
  AiUsageTrendPoint,
  AiUserDetailResponse,
  BootstrapResponse,
  DailyCommentPromptsAdminStatus,
  DailyCommentTagBucket,
} from '../../../shared/types';

export const PRESET_AI_MODELS = [
  'qwen3.8-flash',
  'qwen3.7-flash',
  'qwen-plus',
  'qwen-max',
  'qwen-turbo',
  'qwen3-235b-a22b',
] as const;

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

export function formatTimeShort(iso: string): string {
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

export interface AiModelConfigPatch {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}

export interface AiGovernancePatch {
  dailyRequestLimitPerUser?: number;
  dailyTokenLimitPerUser?: number;
  inputPricePerMillionCny?: number;
  outputPricePerMillionCny?: number;
}

export interface UseAiAdminOptions {
  enabled?: boolean;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
  onDisabledUserIdsChange?: (ids: string[]) => void;
}

export interface UseAiAdminResult {
  config: AiAdminConfigResponse | null;
  configLoading: boolean;
  savingConfig: boolean;
  togglingBubble: boolean;
  testingConn: boolean;
  savingGov: boolean;
  disabledUserIds: string[];

  dailyPromptsStatus: DailyCommentPromptsAdminStatus | null;
  dailyPromptsLoading: boolean;
  togglingDailyPrompts: boolean;
  refreshingDailyPrompts: boolean;
  refreshElapsedSec: number;
  removingDailyTag: string | null;

  todayCalls: number | null;
  analytics: AiAnalyticsResponse | null;
  analyticsLoading: boolean;
  period: AiUsagePeriod;
  setPeriod: React.Dispatch<React.SetStateAction<AiUsagePeriod>>;
  offset: number;
  setOffset: React.Dispatch<React.SetStateAction<number>>;
  sortBy: 'tokens' | 'calls' | 'recent';
  setSortBy: React.Dispatch<React.SetStateAction<'tokens' | 'calls' | 'recent'>>;
  userSearch: string;
  setUserSearch: React.Dispatch<React.SetStateAction<string>>;
  includeMock: boolean;
  setIncludeMock: React.Dispatch<React.SetStateAction<boolean>>;
  chartMetric: 'tokens' | 'calls';
  setChartMetric: React.Dispatch<React.SetStateAction<'tokens' | 'calls'>>;
  selectedTrendKey: string | null;
  setSelectedTrendKey: React.Dispatch<React.SetStateAction<string | null>>;
  selectedTrendPoint: AiUsageTrendPoint | null;
  maxTrendVal: number;

  selectedUserId: string | null;
  setSelectedUserId: React.Dispatch<React.SetStateAction<string | null>>;
  userDetail: AiUserDetailResponse | null;
  userDetailLoading: boolean;
  togglingUserId: string | null;

  logs: AiUsageLogRecord[];
  logsTotal: number;
  logsPage: number;
  logsPageSize: number;
  logsLoading: boolean;
  logsLoadingMore: boolean;
  logStatusFilter: AiCallStatus | 'all';
  setLogStatusFilter: React.Dispatch<React.SetStateAction<AiCallStatus | 'all'>>;
  logThinkingFilter: 'all' | 'on' | 'off';
  setLogThinkingFilter: React.Dispatch<React.SetStateAction<'all' | 'on' | 'off'>>;
  logSearch: string;
  setLogSearch: React.Dispatch<React.SetStateAction<string>>;
  hasMoreLogs: boolean;

  fetchConfig: () => Promise<AiAdminConfigResponse | null>;
  toggleGlobalBubble: () => Promise<boolean>;
  updateModelConfig: (patch: AiModelConfigPatch) => Promise<boolean>;
  clearApiKey: () => Promise<boolean>;
  testConnectivity: () => Promise<boolean>;
  fetchDailyPromptsStatus: () => Promise<DailyCommentPromptsAdminStatus | null>;
  toggleDailyPrompts: () => Promise<boolean>;
  refreshDailyPrompts: () => Promise<void>;
  removeDailyTag: (bucket: DailyCommentTagBucket, tag: string) => Promise<boolean>;
  notify: (msg: string) => void;
  fetchAnalytics: () => Promise<AiAnalyticsResponse | null>;
  fetchLogs: (reset?: boolean) => Promise<void>;
  loadMoreLogs: () => Promise<void>;
  clearMockLogs: () => Promise<boolean>;
  exportCsv: (searchOverride?: string) => Promise<boolean>;
  toggleUserAiAccess: (userId: string, nextDisabled: boolean) => Promise<boolean>;
  saveGovernance: (patch: AiGovernancePatch) => Promise<boolean>;
  syncDisabledUserIds: (ids: string[]) => void;
}

const LOGS_PAGE_SIZE = 20;

export function useAiAdmin({
  enabled = true,
  onDataUpdate,
  onToast,
  onDisabledUserIdsChange,
}: UseAiAdminOptions): UseAiAdminResult {
  const [config, setConfig] = useState<AiAdminConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(enabled);
  const [savingConfig, setSavingConfig] = useState(false);
  const [togglingBubble, setTogglingBubble] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [savingGov, setSavingGov] = useState(false);

  // Analytics state
  const [todayCalls, setTodayCalls] = useState<number | null>(null);
  const [period, setPeriod] = useState<AiUsagePeriod>('daily');
  const [offset, setOffset] = useState(0);
  const [sortBy, setSortBy] = useState<'tokens' | 'calls' | 'recent'>('tokens');
  const [userSearch, setUserSearch] = useState('');
  const [includeMock, setIncludeMock] = useState(true);
  const [chartMetric, setChartMetric] = useState<'tokens' | 'calls'>('tokens');
  const [selectedTrendKey, setSelectedTrendKey] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<AiAnalyticsResponse | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  // Per-call logs state (append-style pagination)
  const [logs, setLogs] = useState<AiUsageLogRecord[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [logsPage, setLogsPage] = useState(1);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsLoadingMore, setLogsLoadingMore] = useState(false);
  const [logStatusFilter, setLogStatusFilter] = useState<AiCallStatus | 'all'>('all');
  const [logThinkingFilter, setLogThinkingFilter] = useState<'all' | 'on' | 'off'>('all');
  const [logSearch, setLogSearch] = useState('');

  // Per-user drill-down state
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [userDetail, setUserDetail] = useState<AiUserDetailResponse | null>(null);
  const [userDetailLoading, setUserDetailLoading] = useState(false);
  const [togglingUserId, setTogglingUserId] = useState<string | null>(null);

  // Daily 00:00 AI comment hot-tags & prompts state
  const [dailyPromptsStatus, setDailyPromptsStatus] =
    useState<DailyCommentPromptsAdminStatus | null>(null);
  const [dailyPromptsLoading, setDailyPromptsLoading] = useState(enabled);
  const [togglingDailyPrompts, setTogglingDailyPrompts] = useState(false);
  const [refreshingDailyPrompts, setRefreshingDailyPrompts] = useState(false);
  const [refreshElapsedSec, setRefreshElapsedSec] = useState(0);
  const [removingDailyTag, setRemovingDailyTag] = useState<string | null>(null);

  const dailyPollTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const analyticsSeqRef = useRef(0);
  const logsSeqRef = useRef(0);

  // Refs for stable callbacks & avoiding stale closures
  const configRef = useRef(config);
  configRef.current = config;
  const togglingBubbleRef = useRef(togglingBubble);
  togglingBubbleRef.current = togglingBubble;
  const togglingDailyPromptsRef = useRef(togglingDailyPrompts);
  togglingDailyPromptsRef.current = togglingDailyPrompts;
  const refreshingDailyPromptsRef = useRef(refreshingDailyPrompts);
  refreshingDailyPromptsRef.current = refreshingDailyPrompts;
  const dailyPromptsStatusRef = useRef(dailyPromptsStatus);
  dailyPromptsStatusRef.current = dailyPromptsStatus;
  const periodRef = useRef(period);
  periodRef.current = period;
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const userSearchRef = useRef(userSearch);
  userSearchRef.current = userSearch;
  const includeMockRef = useRef(includeMock);
  includeMockRef.current = includeMock;
  const logStatusFilterRef = useRef(logStatusFilter);
  logStatusFilterRef.current = logStatusFilter;
  const logThinkingFilterRef = useRef(logThinkingFilter);
  logThinkingFilterRef.current = logThinkingFilter;
  const logSearchRef = useRef(logSearch);
  logSearchRef.current = logSearch;
  const logsRef = useRef(logs);
  logsRef.current = logs;
  const logsTotalRef = useRef(logsTotal);
  logsTotalRef.current = logsTotal;
  const logsPageRef = useRef(logsPage);
  logsPageRef.current = logsPage;
  const logsLoadingRef = useRef(logsLoading);
  logsLoadingRef.current = logsLoading;
  const logsLoadingMoreRef = useRef(logsLoadingMore);
  logsLoadingMoreRef.current = logsLoadingMore;
  const selectedUserIdRef = useRef(selectedUserId);
  selectedUserIdRef.current = selectedUserId;
  const userDetailRef = useRef(userDetail);
  userDetailRef.current = userDetail;

  const onDataUpdateRef = useRef(onDataUpdate);
  onDataUpdateRef.current = onDataUpdate;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const onDisabledUserIdsChangeRef = useRef(onDisabledUserIdsChange);
  onDisabledUserIdsChangeRef.current = onDisabledUserIdsChange;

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

  const fetchConfig = useCallback(async (): Promise<AiAdminConfigResponse | null> => {
    if (!enabled) {
      setConfigLoading(false);
      return null;
    }
    try {
      setConfigLoading(true);
      const res = await api.adminGetAiConfig();
      if (!mountedRef.current) return null;
      setConfig(res);
      onDisabledUserIdsChangeRef.current?.(res.governance.disabledUserIds ?? []);
      return res;
    } catch (err) {
      if (mountedRef.current) {
        onToastRef.current(err instanceof Error ? err.message : '读取 AI 配置失败');
      }
      return null;
    } finally {
      if (mountedRef.current) {
        setConfigLoading(false);
      }
    }
  }, [enabled]);

  const fetchDailyPromptsStatus =
    useCallback(async (): Promise<DailyCommentPromptsAdminStatus | null> => {
      if (!enabled) {
        setDailyPromptsLoading(false);
        return null;
      }
      try {
        setDailyPromptsLoading(true);
        const res = await api.adminGetDailyCommentPrompts();
        if (!mountedRef.current) return null;
        setDailyPromptsStatus(res);
        if (res.inFlight) {
          setRefreshingDailyPrompts(true);
        }
        return res;
      } catch (err) {
        if (mountedRef.current) {
          onToastRef.current(err instanceof Error ? err.message : '读取每日评论词库状态失败');
        }
        return null;
      } finally {
        if (mountedRef.current) {
          setDailyPromptsLoading(false);
        }
      }
    }, [enabled]);

  const fetchAnalytics = useCallback(async (): Promise<AiAnalyticsResponse | null> => {
    if (!enabled) return null;
    const seq = ++analyticsSeqRef.current;
    try {
      setAnalyticsLoading(true);
      const res = await api.adminGetAiAnalytics({
        period,
        offset,
        sortBy,
        search: userSearch,
        includeMock,
      });
      if (!mountedRef.current || seq !== analyticsSeqRef.current) return null;
      setAnalytics(res);
      setSelectedTrendKey(res.periodKey);
      if (res.period === 'daily' && res.offset === 0) {
        setTodayCalls(res.summary.totalCalls);
      }
      return res;
    } catch (err) {
      if (mountedRef.current && seq === analyticsSeqRef.current) {
        onToastRef.current(err instanceof Error ? err.message : '加载 AI 统计数据失败');
      }
      return null;
    } finally {
      if (mountedRef.current && seq === analyticsSeqRef.current) {
        setAnalyticsLoading(false);
      }
    }
  }, [enabled, includeMock, offset, period, sortBy, userSearch]);

  const loadMoreLogs = useCallback(async (): Promise<void> => {
    if (!enabled) return;
    if (logsLoadingRef.current || logsLoadingMoreRef.current) return;
    if (logsRef.current.length >= logsTotalRef.current) return;

    const seq = ++logsSeqRef.current;
    const nextPage = logsPageRef.current + 1;
    try {
      setLogsLoadingMore(true);
      const res = await api.adminGetAiLogs({
        page: nextPage,
        pageSize: LOGS_PAGE_SIZE,
        status: logStatusFilterRef.current,
        thinking: logThinkingFilterRef.current,
        search: logSearchRef.current,
        includeMock: includeMockRef.current,
      });
      if (!mountedRef.current || seq !== logsSeqRef.current) return;
      setLogs((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const appended = res.logs.filter((item) => !seen.has(item.id));
        return [...prev, ...appended];
      });
      setLogsTotal(res.total);
      setLogsPage(res.page);
    } catch (err) {
      if (mountedRef.current && seq === logsSeqRef.current) {
        onToastRef.current(err instanceof Error ? err.message : '加载更多调用明细失败');
      }
    } finally {
      if (mountedRef.current && seq === logsSeqRef.current) {
        setLogsLoadingMore(false);
      }
    }
  }, [enabled]);

  const fetchLogs = useCallback(
    async (reset = true): Promise<void> => {
      if (!enabled) return;
      if (!reset && logsRef.current.length > 0) {
        await loadMoreLogs();
        return;
      }

      const seq = ++logsSeqRef.current;
      try {
        setLogsLoading(true);
        setLogsLoadingMore(false);
        const res = await api.adminGetAiLogs({
          page: 1,
          pageSize: LOGS_PAGE_SIZE,
          status: logStatusFilter,
          thinking: logThinkingFilter,
          search: logSearch,
          includeMock,
        });
        if (!mountedRef.current || seq !== logsSeqRef.current) return;
        setLogs(res.logs);
        setLogsTotal(res.total);
        setLogsPage(res.page);
      } catch (err) {
        if (mountedRef.current && seq === logsSeqRef.current) {
          onToastRef.current(err instanceof Error ? err.message : '加载调用明细失败');
        }
      } finally {
        if (mountedRef.current && seq === logsSeqRef.current) {
          setLogsLoading(false);
        }
      }
    },
    [enabled, includeMock, loadMoreLogs, logSearch, logStatusFilter, logThinkingFilter],
  );

  useEffect(() => {
    void fetchConfig();
  }, [fetchConfig]);

  useEffect(() => {
    void fetchDailyPromptsStatus();
  }, [fetchDailyPromptsStatus]);

  useEffect(() => {
    void fetchAnalytics();
  }, [fetchAnalytics]);

  useEffect(() => {
    void fetchLogs(true);
  }, [fetchLogs]);

  // Ensure todayCalls is populated immediately on mount even if period/offset starts non-daily
  useEffect(() => {
    if (!enabled) return;
    if (periodRef.current === 'daily' && offsetRef.current === 0) return;
    let cancelled = false;
    api
      .adminGetAiAnalytics({
        period: 'daily',
        offset: 0,
        includeMock: includeMockRef.current,
      })
      .then((res) => {
        if (!cancelled && mountedRef.current) {
          setTodayCalls(res.summary.totalCalls);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !selectedUserId) {
      setUserDetail(null);
      setUserDetailLoading(false);
      return;
    }
    let cancelled = false;
    setUserDetailLoading(true);
    api
      .adminGetAiUserDetail(selectedUserId, includeMock)
      .then((res) => {
        if (!cancelled && mountedRef.current) setUserDetail(res);
      })
      .catch((err) => {
        if (!cancelled && mountedRef.current) {
          onToastRef.current(err instanceof Error ? err.message : '加载个人 AI 明细失败');
          setSelectedUserId(null);
        }
      })
      .finally(() => {
        if (!cancelled && mountedRef.current) setUserDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, includeMock, selectedUserId]);

  const finishDailyPromptsRefresh = useCallback(
    (status: DailyCommentPromptsAdminStatus) => {
      setDailyPromptsStatus(status);
      setRefreshingDailyPrompts(false);
      window.dispatchEvent(
        new CustomEvent('yqhp:comment-prompts-updated', { detail: status.pack }),
      );
      void fetchAnalytics();
      void fetchLogs(true);
      if (periodRef.current !== 'daily' || offsetRef.current !== 0) {
        api
          .adminGetAiAnalytics({
            period: 'daily',
            offset: 0,
            includeMock: includeMockRef.current,
          })
          .then((res) => {
            if (mountedRef.current) setTodayCalls(res.summary.totalCalls);
          })
          .catch(() => {});
      }

      if (status.lastStatus === 'completed') {
        const totalTags =
          status.pack.praise.length + status.pack.roast.length + status.pack.neutral.length;
        const totalTitles =
          (status.pack.styleTitles?.elite?.length ?? 0) +
          (status.pack.styleTitles?.roast?.length ?? 0) +
          (status.pack.styleTitles?.hype?.length ?? 0);
        const tok = status.tokenUsage ? `（${status.tokenUsage.totalTokens} tokens）` : '';
        onToastRef.current(
          `已更新 ${totalTags} 条热词 + ${status.pack.unratedPrompts.length} 条引导语 + ${totalTitles} 个称号${tok}`,
        );
      } else {
        onToastRef.current(status.lastError || '更新失败，已保留原词库兜底');
      }
    },
    [fetchAnalytics, fetchLogs],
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
            onToastRef.current('后台仍在生成中，请稍后刷新查看最新词库状态');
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
          onToastRef.current(err instanceof Error ? err.message : '轮询词库更新状态失败');
        }
      }, 1500);
    },
    [finishDailyPromptsRefresh, stopDailyPromptsPolling],
  );

  useEffect(() => {
    if (dailyPromptsStatus?.inFlight && dailyPollTimerRef.current === null) {
      setRefreshingDailyPrompts(true);
      pollDailyPromptsUntilDone(0, 0);
    }
  }, [dailyPromptsStatus?.inFlight, pollDailyPromptsUntilDone]);

  const toggleGlobalBubble = useCallback(async (): Promise<boolean> => {
    const prevConfig = configRef.current;
    if (!prevConfig || togglingBubbleRef.current) return false;
    const nextEnabled = !prevConfig.bubbleEnabled;

    setTogglingBubble(true);
    setConfig((prev) => (prev ? { ...prev, bubbleEnabled: nextEnabled } : prev));
    try {
      const res = await api.adminUpdateAiConfig({ bubbleEnabled: nextEnabled });
      if (mountedRef.current) {
        setConfig(res.config);
      }
      onDataUpdateRef.current(res.bootstrap);
      onToastRef.current(
        nextEnabled ? '已对所有登录用户开启顶部 AI 入口' : '已全局关闭全站顶部 AI 入口',
      );
      return true;
    } catch (err) {
      if (mountedRef.current) {
        setConfig(prevConfig);
      }
      onToastRef.current(err instanceof Error ? err.message : '更新 AI 入口开关失败');
      return false;
    } finally {
      if (mountedRef.current) {
        setTogglingBubble(false);
      }
    }
  }, []);

  const updateModelConfig = useCallback(
    async (patch: AiModelConfigPatch): Promise<boolean> => {
      const trimmedKey = patch.apiKey?.trim();
      if (
        !configRef.current?.configured &&
        !trimmedKey &&
        (patch.apiKey !== undefined ||
          (patch.baseUrl === undefined && patch.model === undefined))
      ) {
        onToastRef.current('请输入 API Key 后保存');
        return false;
      }

      const payload: { apiKey?: string; baseUrl?: string; model?: string } = {};
      if (trimmedKey) {
        payload.apiKey = trimmedKey;
      }
      if (patch.baseUrl !== undefined) {
        payload.baseUrl = patch.baseUrl.trim();
      }
      if (patch.model !== undefined) {
        payload.model = patch.model.trim();
      }

      try {
        setSavingConfig(true);
        const res = await api.adminUpdateAiConfig(payload);
        if (mountedRef.current) {
          setConfig(res.config);
        }
        onDataUpdateRef.current(res.bootstrap);
        onToastRef.current(res.config.configured ? 'AI 模型配置已保存并启用' : '配置已保存');
        void fetchDailyPromptsStatus();
        return true;
      } catch (err) {
        onToastRef.current(err instanceof Error ? err.message : '保存配置失败');
        return false;
      } finally {
        if (mountedRef.current) {
          setSavingConfig(false);
        }
      }
    },
    [fetchDailyPromptsStatus],
  );

  const clearApiKey = useCallback(async (): Promise<boolean> => {
    try {
      setSavingConfig(true);
      const res = await api.adminUpdateAiConfig({ clearApiKey: true });
      if (mountedRef.current) {
        setConfig(res.config);
      }
      onDataUpdateRef.current(res.bootstrap);
      onToastRef.current('已清空 API Key');
      void fetchDailyPromptsStatus();
      return true;
    } catch (err) {
      onToastRef.current(err instanceof Error ? err.message : '清空密钥失败');
      return false;
    } finally {
      if (mountedRef.current) {
        setSavingConfig(false);
      }
    }
  }, [fetchDailyPromptsStatus]);

  const testConnectivity = useCallback(async (): Promise<boolean> => {
    try {
      setTestingConn(true);
      const res = await api.adminTestAiConfig();
      onToastRef.current(`连通正常（${res.latencyMs}ms · ${res.model}）`);
      return true;
    } catch (err) {
      onToastRef.current(err instanceof Error ? err.message : '连通测试失败');
      return false;
    } finally {
      if (mountedRef.current) {
        setTestingConn(false);
      }
    }
  }, []);

  const toggleDailyPrompts = useCallback(async (): Promise<boolean> => {
    const prevConfig = configRef.current;
    const prevStatus = dailyPromptsStatusRef.current;
    if (!prevConfig || togglingDailyPromptsRef.current) return false;

    const nextEnabled = !prevConfig.dailyCommentPromptsEnabled;
    setTogglingDailyPrompts(true);
    setConfig((prev) =>
      prev ? { ...prev, dailyCommentPromptsEnabled: nextEnabled } : prev,
    );
    setDailyPromptsStatus((prev) => (prev ? { ...prev, enabled: nextEnabled } : prev));

    try {
      const res = await api.adminUpdateAiConfig({ dailyCommentPromptsEnabled: nextEnabled });
      if (!mountedRef.current) return true;
      setConfig(res.config);
      onDataUpdateRef.current(res.bootstrap);
      const status = await api.adminGetDailyCommentPrompts();
      if (!mountedRef.current) return true;
      setDailyPromptsStatus(status);
      window.dispatchEvent(
        new CustomEvent('yqhp:comment-prompts-updated', { detail: status.pack }),
      );
      onToastRef.current(
        nextEnabled
          ? '已开启每日 0 点联网热词与热门称号更新'
          : '已关闭每日联网词库更新（已切回本地静态词库）',
      );
      return true;
    } catch (err) {
      if (mountedRef.current) {
        setConfig(prevConfig);
        setDailyPromptsStatus(prevStatus);
      }
      onToastRef.current(err instanceof Error ? err.message : '更新每日评论词库开关失败');
      return false;
    } finally {
      if (mountedRef.current) {
        setTogglingDailyPrompts(false);
      }
    }
  }, []);

  const refreshDailyPrompts = useCallback(async (): Promise<void> => {
    if (refreshingDailyPromptsRef.current) return;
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
      onToastRef.current(err instanceof Error ? err.message : '手动更新每日词库失败');
    }
  }, [finishDailyPromptsRefresh, pollDailyPromptsUntilDone, stopDailyPromptsPolling]);

  const removeDailyTag = useCallback(
    async (bucket: DailyCommentTagBucket, tag: string): Promise<boolean> => {
      const key = `${bucket}:${tag}`;
      setRemovingDailyTag(key);
      try {
        const nextStatus = await api.adminRemoveDailyCommentTag(bucket, tag);
        if (!mountedRef.current) return true;
        setDailyPromptsStatus(nextStatus);
        window.dispatchEvent(
          new CustomEvent('yqhp:comment-prompts-updated', { detail: nextStatus.pack }),
        );
        onToastRef.current(`已下架热词「${tag}」`);
        return true;
      } catch (err) {
        if (mountedRef.current) {
          onToastRef.current(err instanceof Error ? err.message : '下架热词失败');
        }
        return false;
      } finally {
        if (mountedRef.current) {
          setRemovingDailyTag((curr) => (curr === key ? null : curr));
        }
      }
    },
    [],
  );

  const notify = useCallback((msg: string) => {
    onToastRef.current(msg);
  }, []);

  const clearMockLogs = useCallback(async (): Promise<boolean> => {
    try {
      const res = await api.adminClearAiMockLogs();
      onToastRef.current(`已清理 ${res.removedCount} 条演示流水`);
      await Promise.all([fetchConfig(), fetchAnalytics(), fetchLogs(true)]);
      if (periodRef.current !== 'daily' || offsetRef.current !== 0) {
        api
          .adminGetAiAnalytics({
            period: 'daily',
            offset: 0,
            includeMock: includeMockRef.current,
          })
          .then((dailyRes) => {
            if (mountedRef.current) setTodayCalls(dailyRes.summary.totalCalls);
          })
          .catch(() => {});
      }
      return true;
    } catch (err) {
      onToastRef.current(err instanceof Error ? err.message : '清理演示数据失败');
      return false;
    }
  }, [fetchAnalytics, fetchConfig, fetchLogs]);

  const exportCsv = useCallback(async (searchOverride?: string): Promise<boolean> => {
    try {
      const res = await api.adminGetAiLogs({
        page: 1,
        pageSize: 1000,
        status: logStatusFilterRef.current,
        thinking: logThinkingFilterRef.current,
        search: searchOverride !== undefined ? searchOverride : userSearchRef.current,
        includeMock: includeMockRef.current,
      });
      if (res.logs.length === 0) {
        onToastRef.current('当前筛选条件下暂无可导出的记录');
        return false;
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
      onToastRef.current(`已导出 ${res.logs.length} 条 Token 用量明细`);
      return true;
    } catch (err) {
      onToastRef.current(err instanceof Error ? err.message : '导出失败');
      return false;
    }
  }, []);

  const syncDisabledUserIds = useCallback((ids: string[]) => {
    const copy = [...ids];
    const idSet = new Set(copy);
    setConfig((prev) =>
      prev
        ? {
            ...prev,
            governance: {
              ...prev.governance,
              disabledUserIds: copy,
            },
          }
        : prev,
    );
    setAnalytics((prev) =>
      prev
        ? {
            ...prev,
            users: prev.users.map((u) => ({
              ...u,
              disabled: idSet.has(u.userId),
            })),
          }
        : prev,
    );
    setUserDetail((prev) =>
      prev
        ? {
            ...prev,
            user: {
              ...prev.user,
              disabled: idSet.has(prev.user.userId),
            },
          }
        : prev,
    );
  }, []);

  const toggleUserAiAccess = useCallback(
    async (userId: string, nextDisabled: boolean): Promise<boolean> => {
      const prevIds = configRef.current?.governance.disabledUserIds ?? [];
      const prevDetailDisabled =
        userDetailRef.current?.user.userId === userId ? userDetailRef.current.user.disabled : null;

      const optimisticSet = new Set(prevIds);
      if (nextDisabled) {
        optimisticSet.add(userId);
      } else {
        optimisticSet.delete(userId);
      }
      const optimisticIds = Array.from(optimisticSet);

      setTogglingUserId(userId);
      syncDisabledUserIds(optimisticIds);
      onDisabledUserIdsChangeRef.current?.(optimisticIds);

      try {
        const res = await api.adminSetUserAiAccess(userId, nextDisabled);
        if (mountedRef.current) {
          syncDisabledUserIds(res.disabledUserIds);
        }
        onDisabledUserIdsChangeRef.current?.(res.disabledUserIds);
        onToastRef.current(
          nextDisabled
            ? '已关闭该成员顶部 AI 入口并暂停其 AI 权限'
            : '已开启该成员顶部 AI 入口并恢复其 AI 权限',
        );
        void fetchAnalytics();
        if (selectedUserIdRef.current === userId) {
          const refreshed = await api.adminGetAiUserDetail(userId, includeMockRef.current);
          if (mountedRef.current && selectedUserIdRef.current === userId) {
            setUserDetail(refreshed);
          }
        }
        return true;
      } catch (err) {
        if (mountedRef.current) {
          syncDisabledUserIds(prevIds);
          if (prevDetailDisabled !== null) {
            setUserDetail((prev) =>
              prev && prev.user.userId === userId
                ? { ...prev, user: { ...prev.user, disabled: prevDetailDisabled } }
                : prev,
            );
          }
        }
        onDisabledUserIdsChangeRef.current?.(prevIds);
        onToastRef.current(err instanceof Error ? err.message : '更新权限失败');
        return false;
      } finally {
        if (mountedRef.current) {
          setTogglingUserId((curr) => (curr === userId ? null : curr));
        }
      }
    },
    [fetchAnalytics, syncDisabledUserIds],
  );

  const saveGovernance = useCallback(
    async (patch: AiGovernancePatch): Promise<boolean> => {
      const sanitized: AiGovernancePatch = {};

      if (patch.dailyRequestLimitPerUser !== undefined) {
        const n = Number(patch.dailyRequestLimitPerUser);
        if (!Number.isFinite(n) || n < 0 || n > 10_000) {
          onToastRef.current('单人每日次数上限需在 0 - 10000 之间（0 表示不限）');
          return false;
        }
        sanitized.dailyRequestLimitPerUser = Math.trunc(n);
      }

      if (patch.dailyTokenLimitPerUser !== undefined) {
        const n = Number(patch.dailyTokenLimitPerUser);
        if (!Number.isFinite(n) || n < 0 || n > 50_000_000) {
          onToastRef.current('单人每日 Token 上限需在 0 - 50000000 之间（0 表示不限）');
          return false;
        }
        sanitized.dailyTokenLimitPerUser = Math.trunc(n);
      }

      if (patch.inputPricePerMillionCny !== undefined) {
        const n = Number(patch.inputPricePerMillionCny);
        if (!Number.isFinite(n) || n < 0 || n > 1000) {
          onToastRef.current('输入单价需在 0 - 1000 元/百万Token 之间');
          return false;
        }
        sanitized.inputPricePerMillionCny = Math.round(n * 1000) / 1000;
      }

      if (patch.outputPricePerMillionCny !== undefined) {
        const n = Number(patch.outputPricePerMillionCny);
        if (!Number.isFinite(n) || n < 0 || n > 1000) {
          onToastRef.current('输出单价需在 0 - 1000 元/百万Token 之间');
          return false;
        }
        sanitized.outputPricePerMillionCny = Math.round(n * 1000) / 1000;
      }

      const prevConfig = configRef.current;
      setSavingGov(true);
      if (prevConfig) {
        setConfig((prev) =>
          prev
            ? {
                ...prev,
                governance: {
                  ...prev.governance,
                  ...sanitized,
                },
              }
            : prev,
        );
      }

      try {
        const res = await api.adminUpdateAiConfig(sanitized);
        if (mountedRef.current) {
          setConfig(res.config);
        }
        onDataUpdateRef.current(res.bootstrap);
        onToastRef.current('配额与费用单价已更新');
        void fetchAnalytics();
        return true;
      } catch (err) {
        if (mountedRef.current) {
          setConfig(prevConfig);
        }
        onToastRef.current(err instanceof Error ? err.message : '保存配额配置失败');
        return false;
      } finally {
        if (mountedRef.current) {
          setSavingGov(false);
        }
      }
    },
    [fetchAnalytics],
  );

  const disabledUserIds = useMemo(
    () => config?.governance.disabledUserIds ?? [],
    [config?.governance.disabledUserIds],
  );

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

  const hasMoreLogs = logs.length < logsTotal;

  return useMemo(
    () => ({
      config,
      configLoading,
      savingConfig,
      togglingBubble,
      testingConn,
      savingGov,
      disabledUserIds,

      dailyPromptsStatus,
      dailyPromptsLoading,
      togglingDailyPrompts,
      refreshingDailyPrompts,
      refreshElapsedSec,
      removingDailyTag,

      todayCalls,
      analytics,
      analyticsLoading,
      period,
      setPeriod,
      offset,
      setOffset,
      sortBy,
      setSortBy,
      userSearch,
      setUserSearch,
      includeMock,
      setIncludeMock,
      chartMetric,
      setChartMetric,
      selectedTrendKey,
      setSelectedTrendKey,
      selectedTrendPoint,
      maxTrendVal,

      selectedUserId,
      setSelectedUserId,
      userDetail,
      userDetailLoading,
      togglingUserId,

      logs,
      logsTotal,
      logsPage,
      logsPageSize: LOGS_PAGE_SIZE,
      logsLoading,
      logsLoadingMore,
      logStatusFilter,
      setLogStatusFilter,
      logThinkingFilter,
      setLogThinkingFilter,
      logSearch,
      setLogSearch,
      hasMoreLogs,

      fetchConfig,
      toggleGlobalBubble,
      updateModelConfig,
      clearApiKey,
      testConnectivity,
      fetchDailyPromptsStatus,
      toggleDailyPrompts,
      refreshDailyPrompts,
      removeDailyTag,
      notify,
      fetchAnalytics,
      fetchLogs,
      loadMoreLogs,
      clearMockLogs,
      exportCsv,
      toggleUserAiAccess,
      saveGovernance,
      syncDisabledUserIds,
    }),
    [
      config,
      configLoading,
      savingConfig,
      togglingBubble,
      testingConn,
      savingGov,
      disabledUserIds,
      dailyPromptsStatus,
      dailyPromptsLoading,
      togglingDailyPrompts,
      refreshingDailyPrompts,
      refreshElapsedSec,
      removingDailyTag,
      todayCalls,
      analytics,
      analyticsLoading,
      period,
      offset,
      sortBy,
      userSearch,
      includeMock,
      chartMetric,
      selectedTrendKey,
      selectedTrendPoint,
      maxTrendVal,
      selectedUserId,
      userDetail,
      userDetailLoading,
      togglingUserId,
      logs,
      logsTotal,
      logsPage,
      logsLoading,
      logsLoadingMore,
      logStatusFilter,
      logThinkingFilter,
      logSearch,
      hasMoreLogs,
      fetchConfig,
      toggleGlobalBubble,
      updateModelConfig,
      clearApiKey,
      testConnectivity,
      fetchDailyPromptsStatus,
      toggleDailyPrompts,
      refreshDailyPrompts,
      removeDailyTag,
      notify,
      fetchAnalytics,
      fetchLogs,
      loadMoreLogs,
      clearMockLogs,
      exportCsv,
      toggleUserAiAccess,
      saveGovernance,
      syncDisabledUserIds,
    ],
  );
}

export type AiAdminContextValue = UseAiAdminResult;

const AiAdminContext = createContext<AiAdminContextValue | null>(null);

export interface AiAdminProviderProps extends UseAiAdminOptions {
  children: React.ReactNode;
}

export const AiAdminProvider: React.FC<AiAdminProviderProps> = ({
  enabled = true,
  onDataUpdate,
  onToast,
  onDisabledUserIdsChange,
  children,
}) => {
  const value = useAiAdmin({
    enabled,
    onDataUpdate,
    onToast,
    onDisabledUserIdsChange,
  });

  return React.createElement(AiAdminContext.Provider, { value }, children);
};

export function useAiAdminContext(): AiAdminContextValue {
  const ctx = useContext(AiAdminContext);
  if (!ctx) {
    throw new Error('useAiAdminContext must be used within AiAdminProvider');
  }
  return ctx;
}
