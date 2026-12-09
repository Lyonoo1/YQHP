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
import type {
  AnalyticsConfigResponse,
  AnalyticsEnvResponse,
  AnalyticsFeaturesResponse,
  AnalyticsMembersResponse,
  AnalyticsOverviewResponse,
  AnalyticsPagesResponse,
  AnalyticsRetentionResponse,
  BootstrapResponse,
  TrackPeriod,
  TrackRoleFilter,
} from '../../../shared/types';

export type AnalyticsSectionKey =
  | 'overview'
  | 'pages'
  | 'features'
  | 'members'
  | 'retention'
  | 'env';

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSec = Math.round(ms / 1000);
  if (totalSec === 0) return '<1s';
  if (totalSec < 60) return `${totalSec}s`;
  if (totalSec < 3600) {
    const minutes = Math.floor(totalSec / 60);
    const seconds = totalSec % 60;
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

export function formatPercent(rate0to1: number | null | undefined): string {
  if (rate0to1 === null || rate0to1 === undefined || !Number.isFinite(rate0to1)) {
    return '—';
  }
  const clamped = Math.min(1, Math.max(0, rate0to1));
  const pct = Math.round(clamped * 1000) / 10;
  return `${pct.toFixed(1)}%`;
}

export function formatCount(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '0';
  const rounded = Math.round(n);
  if (Math.abs(rounded) >= 1_000_000) {
    return `${(rounded / 1_000_000).toFixed(2)}M`;
  }
  if (Math.abs(rounded) >= 10_000) {
    return `${(rounded / 1_000).toFixed(1)}k`;
  }
  return rounded.toLocaleString('zh-CN');
}

export interface UseAnalyticsAdminOptions {
  enabled?: boolean;
  onDataUpdate?: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
  onTrackingEnabledChange?: (enabled: boolean) => void;
}

export interface UseAnalyticsAdminResult {
  config: AnalyticsConfigResponse | null;
  configLoading: boolean;
  togglingTracking: boolean;

  period: TrackPeriod;
  setPeriod: React.Dispatch<React.SetStateAction<TrackPeriod>>;
  offset: number;
  setOffset: React.Dispatch<React.SetStateAction<number>>;
  role: TrackRoleFilter;
  setRole: React.Dispatch<React.SetStateAction<TrackRoleFilter>>;

  overview: AnalyticsOverviewResponse | null;
  overviewLoading: boolean;
  overviewError: string | null;

  pages: AnalyticsPagesResponse | null;
  pagesLoading: boolean;
  pagesError: string | null;

  features: AnalyticsFeaturesResponse | null;
  featuresLoading: boolean;
  featuresError: string | null;

  members: AnalyticsMembersResponse | null;
  membersLoading: boolean;
  membersError: string | null;

  retention: AnalyticsRetentionResponse | null;
  retentionLoading: boolean;
  retentionError: string | null;

  env: AnalyticsEnvResponse | null;
  envLoading: boolean;
  envError: string | null;

  fetchConfig: () => Promise<AnalyticsConfigResponse | null>;
  toggleTrackingEnabled: () => Promise<boolean>;
  fetchOverview: () => Promise<AnalyticsOverviewResponse | null>;
  fetchPages: () => Promise<AnalyticsPagesResponse | null>;
  fetchFeatures: () => Promise<AnalyticsFeaturesResponse | null>;
  fetchMembers: () => Promise<AnalyticsMembersResponse | null>;
  fetchRetention: () => Promise<AnalyticsRetentionResponse | null>;
  fetchEnv: () => Promise<AnalyticsEnvResponse | null>;
  refreshCurrent: (section: AnalyticsSectionKey) => Promise<void>;
}

export function useAnalyticsAdmin({
  enabled = true,
  onDataUpdate,
  onToast,
  onTrackingEnabledChange,
}: UseAnalyticsAdminOptions): UseAnalyticsAdminResult {
  const [config, setConfig] = useState<AnalyticsConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(enabled);
  const [togglingTracking, setTogglingTracking] = useState(false);

  const [period, setPeriod] = useState<TrackPeriod>('daily');
  const [offset, setOffset] = useState(0);
  const [role, setRole] = useState<TrackRoleFilter>('all');

  const [overview, setOverview] = useState<AnalyticsOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [pages, setPages] = useState<AnalyticsPagesResponse | null>(null);
  const [pagesLoading, setPagesLoading] = useState(false);
  const [pagesError, setPagesError] = useState<string | null>(null);

  const [features, setFeatures] = useState<AnalyticsFeaturesResponse | null>(null);
  const [featuresLoading, setFeaturesLoading] = useState(false);
  const [featuresError, setFeaturesError] = useState<string | null>(null);

  const [members, setMembers] = useState<AnalyticsMembersResponse | null>(null);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);

  const [retention, setRetention] = useState<AnalyticsRetentionResponse | null>(null);
  const [retentionLoading, setRetentionLoading] = useState(false);
  const [retentionError, setRetentionError] = useState<string | null>(null);

  const [env, setEnv] = useState<AnalyticsEnvResponse | null>(null);
  const [envLoading, setEnvLoading] = useState(false);
  const [envError, setEnvError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const configSeqRef = useRef(0);
  const overviewSeqRef = useRef(0);
  const pagesSeqRef = useRef(0);
  const featuresSeqRef = useRef(0);
  const membersSeqRef = useRef(0);
  const retentionSeqRef = useRef(0);
  const envSeqRef = useRef(0);

  const configRef = useRef(config);
  configRef.current = config;
  const togglingTrackingRef = useRef(togglingTracking);
  togglingTrackingRef.current = togglingTracking;

  const onDataUpdateRef = useRef(onDataUpdate);
  onDataUpdateRef.current = onDataUpdate;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const onTrackingEnabledChangeRef = useRef(onTrackingEnabledChange);
  onTrackingEnabledChangeRef.current = onTrackingEnabledChange;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncTrackingFlagAcrossReports = useCallback((trackingEnabled: boolean) => {
    setOverview((prev) => (prev ? { ...prev, trackingEnabled } : prev));
    setPages((prev) => (prev ? { ...prev, trackingEnabled } : prev));
    setFeatures((prev) => (prev ? { ...prev, trackingEnabled } : prev));
    setMembers((prev) => (prev ? { ...prev, trackingEnabled } : prev));
    setRetention((prev) => (prev ? { ...prev, trackingEnabled } : prev));
    setEnv((prev) => (prev ? { ...prev, trackingEnabled } : prev));
  }, []);

  const fetchConfig = useCallback(async (): Promise<AnalyticsConfigResponse | null> => {
    const seq = ++configSeqRef.current;
    if (!enabled) {
      setConfigLoading(false);
      return null;
    }
    try {
      setConfigLoading(true);
      const res = await api.adminGetAnalyticsConfig();
      if (!mountedRef.current || seq !== configSeqRef.current) return null;
      setConfig(res);
      onTrackingEnabledChangeRef.current?.(res.trackingEnabled);
      syncTrackingFlagAcrossReports(res.trackingEnabled);
      return res;
    } catch (err) {
      if (mountedRef.current && seq === configSeqRef.current) {
        onToastRef.current(err instanceof Error ? err.message : '读取埋点采集配置失败');
      }
      return null;
    } finally {
      if (mountedRef.current && seq === configSeqRef.current) {
        setConfigLoading(false);
      }
    }
  }, [enabled, syncTrackingFlagAcrossReports]);

  const toggleTrackingEnabled = useCallback(async (): Promise<boolean> => {
    const prevConfig = configRef.current;
    if (!prevConfig || togglingTrackingRef.current) return false;
    const nextEnabled = !prevConfig.trackingEnabled;

    setTogglingTracking(true);
    setConfig((prev) => (prev ? { ...prev, trackingEnabled: nextEnabled } : prev));
    syncTrackingFlagAcrossReports(nextEnabled);

    try {
      const res = await api.adminUpdateAnalyticsConfig({ trackingEnabled: nextEnabled });
      if (mountedRef.current) {
        setConfig(res.config);
        syncTrackingFlagAcrossReports(res.config.trackingEnabled);
      }
      onDataUpdateRef.current?.(res.bootstrap);
      onTrackingEnabledChangeRef.current?.(res.config.trackingEnabled);
      onToastRef.current(
        res.config.trackingEnabled
          ? '已开启全站行为埋点采集'
          : '已暂停全站埋点采集（仅保留历史留存查询）',
      );
      return true;
    } catch (err) {
      if (mountedRef.current) {
        setConfig(prevConfig);
        syncTrackingFlagAcrossReports(prevConfig.trackingEnabled);
      }
      onToastRef.current(err instanceof Error ? err.message : '更新埋点采集开关失败');
      return false;
    } finally {
      if (mountedRef.current) {
        setTogglingTracking(false);
      }
    }
  }, [syncTrackingFlagAcrossReports]);

  const fetchOverview = useCallback(async (): Promise<AnalyticsOverviewResponse | null> => {
    if (!enabled) {
      setOverviewLoading(false);
      return null;
    }
    const seq = ++overviewSeqRef.current;
    try {
      setOverviewLoading(true);
      setOverviewError(null);
      const res = await api.adminGetAnalyticsOverview({ period, offset, role });
      if (!mountedRef.current || seq !== overviewSeqRef.current) return null;
      setOverview(res);
      return res;
    } catch (err) {
      if (mountedRef.current && seq === overviewSeqRef.current) {
        const msg = err instanceof Error ? err.message : '加载数据概览失败';
        setOverviewError(msg);
        onToastRef.current(msg);
      }
      return null;
    } finally {
      if (mountedRef.current && seq === overviewSeqRef.current) {
        setOverviewLoading(false);
      }
    }
  }, [enabled, offset, period, role]);

  const fetchPages = useCallback(async (): Promise<AnalyticsPagesResponse | null> => {
    if (!enabled) {
      setPagesLoading(false);
      return null;
    }
    const seq = ++pagesSeqRef.current;
    try {
      setPagesLoading(true);
      setPagesError(null);
      const res = await api.adminGetAnalyticsPages({ period, offset, role });
      if (!mountedRef.current || seq !== pagesSeqRef.current) return null;
      setPages(res);
      return res;
    } catch (err) {
      if (mountedRef.current && seq === pagesSeqRef.current) {
        const msg = err instanceof Error ? err.message : '加载页面分析失败';
        setPagesError(msg);
        onToastRef.current(msg);
      }
      return null;
    } finally {
      if (mountedRef.current && seq === pagesSeqRef.current) {
        setPagesLoading(false);
      }
    }
  }, [enabled, offset, period, role]);

  const fetchFeatures = useCallback(async (): Promise<AnalyticsFeaturesResponse | null> => {
    if (!enabled) {
      setFeaturesLoading(false);
      return null;
    }
    const seq = ++featuresSeqRef.current;
    try {
      setFeaturesLoading(true);
      setFeaturesError(null);
      const res = await api.adminGetAnalyticsFeatures({ period, offset, role });
      if (!mountedRef.current || seq !== featuresSeqRef.current) return null;
      setFeatures(res);
      return res;
    } catch (err) {
      if (mountedRef.current && seq === featuresSeqRef.current) {
        const msg = err instanceof Error ? err.message : '加载点击与功能统计失败';
        setFeaturesError(msg);
        onToastRef.current(msg);
      }
      return null;
    } finally {
      if (mountedRef.current && seq === featuresSeqRef.current) {
        setFeaturesLoading(false);
      }
    }
  }, [enabled, offset, period, role]);

  const fetchMembers = useCallback(async (): Promise<AnalyticsMembersResponse | null> => {
    if (!enabled) {
      setMembersLoading(false);
      return null;
    }
    const seq = ++membersSeqRef.current;
    try {
      setMembersLoading(true);
      setMembersError(null);
      const res = await api.adminGetAnalyticsMembers({ period, offset, role });
      if (!mountedRef.current || seq !== membersSeqRef.current) return null;
      setMembers(res);
      return res;
    } catch (err) {
      if (mountedRef.current && seq === membersSeqRef.current) {
        const msg = err instanceof Error ? err.message : '加载人员维度统计失败';
        setMembersError(msg);
        onToastRef.current(msg);
      }
      return null;
    } finally {
      if (mountedRef.current && seq === membersSeqRef.current) {
        setMembersLoading(false);
      }
    }
  }, [enabled, offset, period, role]);

  const fetchRetention = useCallback(async (): Promise<AnalyticsRetentionResponse | null> => {
    if (!enabled) {
      setRetentionLoading(false);
      return null;
    }
    const seq = ++retentionSeqRef.current;
    try {
      setRetentionLoading(true);
      setRetentionError(null);
      const res = await api.adminGetAnalyticsRetention({ period, offset, role });
      if (!mountedRef.current || seq !== retentionSeqRef.current) return null;
      setRetention(res);
      return res;
    } catch (err) {
      if (mountedRef.current && seq === retentionSeqRef.current) {
        const msg = err instanceof Error ? err.message : '加载用户留存数据失败';
        setRetentionError(msg);
        onToastRef.current(msg);
      }
      return null;
    } finally {
      if (mountedRef.current && seq === retentionSeqRef.current) {
        setRetentionLoading(false);
      }
    }
  }, [enabled, offset, period, role]);

  const fetchEnv = useCallback(async (): Promise<AnalyticsEnvResponse | null> => {
    if (!enabled) {
      setEnvLoading(false);
      return null;
    }
    const seq = ++envSeqRef.current;
    try {
      setEnvLoading(true);
      setEnvError(null);
      const res = await api.adminGetAnalyticsEnv({ period, offset, role });
      if (!mountedRef.current || seq !== envSeqRef.current) return null;
      setEnv(res);
      return res;
    } catch (err) {
      if (mountedRef.current && seq === envSeqRef.current) {
        const msg = err instanceof Error ? err.message : '加载运行环境统计失败';
        setEnvError(msg);
        onToastRef.current(msg);
      }
      return null;
    } finally {
      if (mountedRef.current && seq === envSeqRef.current) {
        setEnvLoading(false);
      }
    }
  }, [enabled, offset, period, role]);

  const refreshCurrent = useCallback(
    async (section: AnalyticsSectionKey): Promise<void> => {
      switch (section) {
        case 'overview':
          await Promise.all([fetchConfig(), fetchOverview()]);
          break;
        case 'pages':
          await Promise.all([fetchConfig(), fetchPages()]);
          break;
        case 'features':
          await Promise.all([fetchConfig(), fetchFeatures()]);
          break;
        case 'members':
          await Promise.all([fetchConfig(), fetchMembers()]);
          break;
        case 'retention':
          await Promise.all([fetchConfig(), fetchRetention()]);
          break;
        case 'env':
          await Promise.all([fetchConfig(), fetchEnv()]);
          break;
      }
    },
    [
      fetchConfig,
      fetchEnv,
      fetchFeatures,
      fetchMembers,
      fetchOverview,
      fetchPages,
      fetchRetention,
    ],
  );

  useEffect(() => {
    void fetchConfig();
  }, [fetchConfig]);

  return useMemo(
    () => ({
      config,
      configLoading,
      togglingTracking,

      period,
      setPeriod,
      offset,
      setOffset,
      role,
      setRole,

      overview,
      overviewLoading,
      overviewError,

      pages,
      pagesLoading,
      pagesError,

      features,
      featuresLoading,
      featuresError,

      members,
      membersLoading,
      membersError,

      retention,
      retentionLoading,
      retentionError,

      env,
      envLoading,
      envError,

      fetchConfig,
      toggleTrackingEnabled,
      fetchOverview,
      fetchPages,
      fetchFeatures,
      fetchMembers,
      fetchRetention,
      fetchEnv,
      refreshCurrent,
    }),
    [
      config,
      configLoading,
      togglingTracking,
      period,
      offset,
      role,
      overview,
      overviewLoading,
      overviewError,
      pages,
      pagesLoading,
      pagesError,
      features,
      featuresLoading,
      featuresError,
      members,
      membersLoading,
      membersError,
      retention,
      retentionLoading,
      retentionError,
      env,
      envLoading,
      envError,
      fetchConfig,
      toggleTrackingEnabled,
      fetchOverview,
      fetchPages,
      fetchFeatures,
      fetchMembers,
      fetchRetention,
      fetchEnv,
      refreshCurrent,
    ],
  );
}

export type AnalyticsAdminContextValue = UseAnalyticsAdminResult;

const AnalyticsAdminContext = createContext<AnalyticsAdminContextValue | null>(null);

export interface AnalyticsAdminProviderProps extends UseAnalyticsAdminOptions {
  children: React.ReactNode;
}

export const AnalyticsAdminProvider: React.FC<AnalyticsAdminProviderProps> = ({
  enabled = true,
  onDataUpdate,
  onToast,
  onTrackingEnabledChange,
  children,
}) => {
  const value = useAnalyticsAdmin({
    enabled,
    onDataUpdate,
    onToast,
    onTrackingEnabledChange,
  });

  return React.createElement(AnalyticsAdminContext.Provider, { value }, children);
};

export function useAnalyticsAdminContext(): AnalyticsAdminContextValue {
  const ctx = useContext(AnalyticsAdminContext);
  if (!ctx) {
    throw new Error('useAnalyticsAdminContext must be used within AnalyticsAdminProvider');
  }
  return ctx;
}
