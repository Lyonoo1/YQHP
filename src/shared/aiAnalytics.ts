import type {
  AiAnalyticsResponse,
  AiHealthAlertItem,
  AiTopPromptStat,
  AiUsageLogRecord,
  AiUsagePeriod,
  AiUsageSummary,
  AiUsageTrendPoint,
  AiUserPeriodStat,
  AiUserUsageRankItem,
} from './types';

export const DEFAULT_AI_BASE_URL = 'https://maas.qianwenaiapi.com/compatible-mode/v1';
export const BEIJING_AI_BASE_URL = 'https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1';
export const DEFAULT_AI_MODEL = 'qwen3.7-flash';

export const DEFAULT_INPUT_PRICE_PER_MILLION_CNY = 0.5;
export const DEFAULT_OUTPUT_PRICE_PER_MILLION_CNY = 2.0;

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ShanghaiDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  dayOfWeek: number; // 1 (Mon) - 7 (Sun)
  dateKey: string; // YYYY-MM-DD
  weekKey: string; // YYYY-Www (ISO week starting Monday in Shanghai time)
  weekStartDateKey: string; // Monday YYYY-MM-DD
  weekEndDateKey: string; // Sunday YYYY-MM-DD
  isoWeekYear: number;
  isoWeek: number;
  monthKey: string; // YYYY-MM
  yearKey: string; // YYYY
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function getShanghaiDateParts(input: string | number | Date = Date.now()): ShanghaiDateParts {
  const ms = input instanceof Date ? input.getTime() : typeof input === 'number' ? input : Date.parse(input);
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  const shanghai = new Date(safeMs + SHANGHAI_OFFSET_MS);

  const year = shanghai.getUTCFullYear();
  const month = shanghai.getUTCMonth() + 1;
  const day = shanghai.getUTCDate();
  const rawDow = shanghai.getUTCDay(); // 0=Sun..6=Sat
  const dayOfWeek = rawDow === 0 ? 7 : rawDow; // 1=Mon..7=Sun

  const dateKey = `${year}-${pad2(month)}-${pad2(day)}`;
  const monthKey = `${year}-${pad2(month)}`;
  const yearKey = String(year);

  // Compute Monday and Sunday of this week in Shanghai calendar
  const midnightUtcMs = Date.UTC(year, month - 1, day);
  const mondayMs = midnightUtcMs - (dayOfWeek - 1) * DAY_MS;
  const sundayMs = mondayMs + 6 * DAY_MS;
  const mondayDate = new Date(mondayMs);
  const sundayDate = new Date(sundayMs);
  const weekStartDateKey = `${mondayDate.getUTCFullYear()}-${pad2(mondayDate.getUTCMonth() + 1)}-${pad2(mondayDate.getUTCDate())}`;
  const weekEndDateKey = `${sundayDate.getUTCFullYear()}-${pad2(sundayDate.getUTCMonth() + 1)}-${pad2(sundayDate.getUTCDate())}`;

  // ISO week number (Thursday determines the ISO week-year)
  const thursdayDate = new Date(mondayMs + 3 * DAY_MS);
  const isoWeekYear = thursdayDate.getUTCFullYear();
  const jan4Ms = Date.UTC(isoWeekYear, 0, 4);
  const jan4RawDow = new Date(jan4Ms).getUTCDay();
  const jan4Dow = jan4RawDow === 0 ? 7 : jan4RawDow;
  const week1MondayMs = jan4Ms - (jan4Dow - 1) * DAY_MS;
  const isoWeek = Math.floor((mondayMs - week1MondayMs) / (7 * DAY_MS)) + 1;
  const weekKey = `${isoWeekYear}-W${pad2(isoWeek)}`;

  return {
    year,
    month,
    day,
    dayOfWeek,
    dateKey,
    weekKey,
    weekStartDateKey,
    weekEndDateKey,
    isoWeekYear,
    isoWeek,
    monthKey,
    yearKey,
  };
}

export function formatShanghaiDateTime(input: string | number | Date): string {
  const ms =
    input instanceof Date ? input.getTime() : typeof input === 'number' ? input : Date.parse(input);
  if (!Number.isFinite(ms)) return typeof input === 'string' ? input : '';
  const shanghai = new Date(ms + SHANGHAI_OFFSET_MS);
  const year = shanghai.getUTCFullYear();
  const month = pad2(shanghai.getUTCMonth() + 1);
  const day = pad2(shanghai.getUTCDate());
  const hour = pad2(shanghai.getUTCHours());
  const minute = pad2(shanghai.getUTCMinutes());
  const second = pad2(shanghai.getUTCSeconds());
  return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
}

export function getPeriodKeyForLog(isoTime: string, period: AiUsagePeriod): string {
  const p = getShanghaiDateParts(isoTime);
  switch (period) {
    case 'daily':
      return p.dateKey;
    case 'weekly':
      return p.weekKey;
    case 'monthly':
      return p.monthKey;
    case 'yearly':
      return p.yearKey;
  }
}

export function shiftShanghaiPeriod(
  period: AiUsagePeriod,
  offset: number,
  nowMs: number = Date.now(),
): { key: string; label: string; anchorMs: number; parts: ShanghaiDateParts } {
  const safeOffset = Math.max(-120, Math.min(0, Math.trunc(offset || 0)));
  const nowParts = getShanghaiDateParts(nowMs);

  if (period === 'daily') {
    const anchorMs = nowMs + safeOffset * DAY_MS;
    const parts = getShanghaiDateParts(anchorMs);
    const label =
      safeOffset === 0
        ? `${parts.dateKey}（今日）`
        : safeOffset === -1
          ? `${parts.dateKey}（昨日）`
          : parts.dateKey;
    return { key: parts.dateKey, label, anchorMs, parts };
  }

  if (period === 'weekly') {
    const anchorMs = nowMs + safeOffset * 7 * DAY_MS;
    const parts = getShanghaiDateParts(anchorMs);
    const rangeStr = `${parts.weekStartDateKey.slice(5)} ~ ${parts.weekEndDateKey.slice(5)}`;
    const label =
      safeOffset === 0
        ? `本周 · ${rangeStr}`
        : `${parts.isoWeekYear}年第${parts.isoWeek}周 · ${rangeStr}`;
    return { key: parts.weekKey, label, anchorMs, parts };
  }

  if (period === 'monthly') {
    const targetUtc = new Date(Date.UTC(nowParts.year, nowParts.month - 1 + safeOffset, 15));
    const anchorMs = targetUtc.getTime() - SHANGHAI_OFFSET_MS;
    const parts = getShanghaiDateParts(anchorMs);
    const label =
      safeOffset === 0
        ? `${parts.year}年${parts.month}月（本月）`
        : `${parts.year}年${parts.month}月`;
    return { key: parts.monthKey, label, anchorMs, parts };
  }

  const targetYear = nowParts.year + safeOffset;
  const targetUtc = new Date(Date.UTC(targetYear, 5, 15));
  const anchorMs = targetUtc.getTime() - SHANGHAI_OFFSET_MS;
  const parts = getShanghaiDateParts(anchorMs);
  const label = safeOffset === 0 ? `${parts.year}年（本年）` : `${parts.year}年`;
  return { key: parts.yearKey, label, anchorMs, parts };
}

/**
 * Estimate token count for mixed Chinese/English text when upstream usage is omitted or aborted mid-stream.
 */
export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  let cjkCount = 0;
  let otherCount = 0;
  for (const ch of trimmed) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjkCount += 1;
    } else {
      otherCount += 1;
    }
  }
  return Math.max(1, Math.ceil(cjkCount * 0.72 + otherCount * 0.28));
}

export function computeEstimatedCostCny(
  promptTokens: number,
  completionTokens: number,
  pricing: { inputPricePerMillionCny: number; outputPricePerMillionCny: number },
): number {
  const inCost = (Math.max(0, promptTokens) / 1_000_000) * Math.max(0, pricing.inputPricePerMillionCny);
  const outCost =
    (Math.max(0, completionTokens) / 1_000_000) * Math.max(0, pricing.outputPricePerMillionCny);
  return Math.round((inCost + outCost) * 10_000) / 10_000;
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}****${trimmed.slice(-2)}`;
  }
  const prefix = trimmed.slice(0, Math.min(7, Math.floor(trimmed.length / 3)));
  const suffix = trimmed.slice(-4);
  return `${prefix}****${suffix}`;
}

/**
 * Validate Super Admin configured AI Base URL strictly to prevent SSRF or invalid schemes.
 */
export function validateAiBaseUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: true, url: DEFAULT_AI_BASE_URL };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '接口地址格式不正确，请输入完整的 HTTPS 地址' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: '出于安全要求，模型接口地址必须使用 https:// 协议' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: '接口地址中不能包含账号密码凭据' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^(fc|fd|fe80)/i.test(host.replace(/^\[|\]$/g, ''))
  ) {
    return { ok: false, error: '禁止配置本地回环或内网地址作为模型接口地址' };
  }

  return { ok: true, url: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}` };
}

export function summarizeUsageLogs(logs: AiUsageLogRecord[]): AiUsageSummary {
  let completedCalls = 0;
  let abortedCalls = 0;
  let errorCalls = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let totalTokens = 0;
  let estimatedCostCny = 0;
  let thinkingCalls = 0;
  let durationSum = 0;
  let ttftSum = 0;
  let ttftCount = 0;
  const userSet = new Set<string>();

  for (const log of logs) {
    userSet.add(log.userId);
    if (log.status === 'completed') completedCalls += 1;
    else if (log.status === 'aborted') abortedCalls += 1;
    else errorCalls += 1;

    promptTokens += log.promptTokens;
    completionTokens += log.completionTokens;
    reasoningTokens += log.reasoningTokens;
    totalTokens += log.totalTokens;
    estimatedCostCny += log.estimatedCostCny;
    if (log.enableThinking) thinkingCalls += 1;
    durationSum += log.durationMs;
    if (log.ttftMs > 0) {
      ttftSum += log.ttftMs;
      ttftCount += 1;
    }
  }

  return {
    totalCalls: logs.length,
    completedCalls,
    abortedCalls,
    errorCalls,
    promptTokens,
    completionTokens,
    reasoningTokens,
    totalTokens,
    estimatedCostCny: Math.round(estimatedCostCny * 10_000) / 10_000,
    activeUsers: userSet.size,
    thinkingCalls,
    avgDurationMs: logs.length > 0 ? Math.round(durationSum / logs.length) : 0,
    avgTtftMs: ttftCount > 0 ? Math.round(ttftSum / ttftCount) : 0,
  };
}

export function buildAiAnalytics(params: {
  logs: AiUsageLogRecord[];
  period: AiUsagePeriod;
  offset: number;
  disabledUserIds: string[];
  sortBy?: 'tokens' | 'calls' | 'recent';
  search?: string;
  nowMs?: number;
  totalMockCount?: number;
}): AiAnalyticsResponse {
  const {
    logs,
    period,
    offset,
    disabledUserIds,
    sortBy = 'tokens',
    search = '',
    nowMs = Date.now(),
    totalMockCount = 0,
  } = params;

  const target = shiftShanghaiPeriod(period, offset, nowMs);
  const periodLogs = logs.filter((log) => getPeriodKeyForLog(log.createdAt, period) === target.key);
  const summary = summarizeUsageLogs(periodLogs);

  // Build trend buckets ending at selected period
  const trendCount = period === 'daily' ? 14 : period === 'weekly' ? 8 : period === 'monthly' ? 12 : 5;
  const bucketDescriptors: Array<{ key: string; label: string; shortLabel: string }> = [];
  for (let i = trendCount - 1; i >= 0; i -= 1) {
    const shifted = shiftShanghaiPeriod(period, offset - i, nowMs);
    let shortLabel = shifted.key;
    if (period === 'daily') {
      shortLabel = `${shifted.parts.month}/${shifted.parts.day}`;
    } else if (period === 'weekly') {
      shortLabel = `W${shifted.parts.isoWeek}`;
    } else if (period === 'monthly') {
      shortLabel = `${shifted.parts.month}月`;
    } else {
      shortLabel = `${shifted.parts.year}`;
    }
    bucketDescriptors.push({
      key: shifted.key,
      label: shifted.label,
      shortLabel,
    });
  }

  const bucketMap = new Map<string, AiUsageTrendPoint>();
  for (const desc of bucketDescriptors) {
    bucketMap.set(desc.key, {
      bucketKey: desc.key,
      label: desc.label,
      shortLabel: desc.shortLabel,
      calls: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCostCny: 0,
    });
  }

  for (const log of logs) {
    const key = getPeriodKeyForLog(log.createdAt, period);
    const point = bucketMap.get(key);
    if (!point) continue;
    point.calls += 1;
    point.promptTokens += log.promptTokens;
    point.completionTokens += log.completionTokens;
    point.totalTokens += log.totalTokens;
    point.estimatedCostCny = Math.round((point.estimatedCostCny + log.estimatedCostCny) * 10_000) / 10_000;
  }

  const trend = bucketDescriptors.map((d) => bucketMap.get(d.key)!);

  // Per-user ranking for the selected period
  const disabledSet = new Set(disabledUserIds);
  const userMap = new Map<string, AiUserUsageRankItem & { durationSum: number }>();

  for (const log of periodLogs) {
    const existing = userMap.get(log.userId);
    if (!existing) {
      userMap.set(log.userId, {
        userId: log.userId,
        nickname: log.nickname,
        account: log.account,
        jerseyNumber: log.jerseyNumber,
        avatarBg: log.avatarBg,
        avatarPreset: log.avatarPreset,
        role: log.role,
        disabled: disabledSet.has(log.userId),
        calls: 1,
        completedCalls: log.status === 'completed' ? 1 : 0,
        promptTokens: log.promptTokens,
        completionTokens: log.completionTokens,
        reasoningTokens: log.reasoningTokens,
        totalTokens: log.totalTokens,
        thinkingCalls: log.enableThinking ? 1 : 0,
        estimatedCostCny: log.estimatedCostCny,
        avgDurationMs: log.durationMs,
        durationSum: log.durationMs,
        lastUsedAt: log.createdAt,
      });
    } else {
      existing.calls += 1;
      if (log.status === 'completed') existing.completedCalls += 1;
      existing.promptTokens += log.promptTokens;
      existing.completionTokens += log.completionTokens;
      existing.reasoningTokens += log.reasoningTokens;
      existing.totalTokens += log.totalTokens;
      if (log.enableThinking) existing.thinkingCalls += 1;
      existing.estimatedCostCny =
        Math.round((existing.estimatedCostCny + log.estimatedCostCny) * 10_000) / 10_000;
      existing.durationSum += log.durationMs;
      existing.avgDurationMs = Math.round(existing.durationSum / existing.calls);
      if (log.createdAt > existing.lastUsedAt) {
        existing.lastUsedAt = log.createdAt;
        existing.nickname = log.nickname;
        existing.account = log.account;
        existing.jerseyNumber = log.jerseyNumber;
        existing.avatarBg = log.avatarBg;
        existing.avatarPreset = log.avatarPreset;
      }
    }
  }

  const keyword = search.trim().toLowerCase();
  const users: AiUserUsageRankItem[] = Array.from(userMap.values())
    .map(({ durationSum: _unused, ...item }) => item)
    .filter((u) => {
      if (!keyword) return true;
      return (
        u.nickname.toLowerCase().includes(keyword) ||
        u.account.toLowerCase().includes(keyword) ||
        u.jerseyNumber.includes(keyword)
      );
    })
    .sort((a, b) => {
      if (sortBy === 'calls') {
        return b.calls - a.calls || b.totalTokens - a.totalTokens;
      }
      if (sortBy === 'recent') {
        return b.lastUsedAt.localeCompare(a.lastUsedAt);
      }
      return b.totalTokens - a.totalTokens || b.calls - a.calls;
    });

  // Top prompt tags & per-tag health alerts
  const promptMap = new Map<string, AiTopPromptStat>();
  const tagHealthMap = new Map<
    string,
    { calls: number; errorCalls: number; latestError?: string; latestErrorAt: string }
  >();
  let latestOverallError: string | undefined;
  let latestOverallErrorAt = '';

  for (const log of periodLogs) {
    const tag = log.presetTag?.trim() || '自由提问';
    const current = promptMap.get(tag);
    if (!current) {
      promptMap.set(tag, { tag, calls: 1, totalTokens: log.totalTokens });
    } else {
      current.calls += 1;
      current.totalTokens += log.totalTokens;
    }

    const health = tagHealthMap.get(tag) ?? {
      calls: 0,
      errorCalls: 0,
      latestError: undefined,
      latestErrorAt: '',
    };
    health.calls += 1;
    if (log.status === 'error') {
      health.errorCalls += 1;
      const errMsg = log.errorMessage?.trim();
      if (errMsg && (!health.latestErrorAt || log.createdAt >= health.latestErrorAt)) {
        health.latestError = errMsg;
        health.latestErrorAt = log.createdAt;
      }
      if (errMsg && (!latestOverallErrorAt || log.createdAt >= latestOverallErrorAt)) {
        latestOverallError = errMsg;
        latestOverallErrorAt = log.createdAt;
      }
    }
    tagHealthMap.set(tag, health);
  }
  const topPrompts = Array.from(promptMap.values())
    .sort((a, b) => b.calls - a.calls || b.totalTokens - a.totalTokens)
    .slice(0, 6);

  const HEALTH_ALERT_MIN_CALLS = 3;
  const HEALTH_ALERT_ERROR_RATE_THRESHOLD = 0.15;
  const roundRate = (num: number, den: number): number =>
    den > 0 ? Math.round((num / den) * 10_000) / 10_000 : 0;

  const healthAlerts: AiHealthAlertItem[] = [];
  for (const [tag, stat] of tagHealthMap.entries()) {
    if (stat.calls < HEALTH_ALERT_MIN_CALLS || stat.errorCalls <= 0) continue;
    const errorRate = roundRate(stat.errorCalls, stat.calls);
    if (errorRate >= HEALTH_ALERT_ERROR_RATE_THRESHOLD) {
      healthAlerts.push({
        tag,
        calls: stat.calls,
        errorCalls: stat.errorCalls,
        errorRate,
        ...(stat.latestError ? { latestError: stat.latestError } : {}),
      });
    }
  }
  healthAlerts.sort(
    (a, b) => b.errorRate - a.errorRate || b.errorCalls - a.errorCalls || b.calls - a.calls,
  );

  if (healthAlerts.length === 0 && summary.totalCalls >= HEALTH_ALERT_MIN_CALLS && summary.errorCalls > 0) {
    const overallErrorRate = roundRate(summary.errorCalls, summary.totalCalls);
    if (overallErrorRate >= HEALTH_ALERT_ERROR_RATE_THRESHOLD) {
      healthAlerts.push({
        tag: '整体调用',
        calls: summary.totalCalls,
        errorCalls: summary.errorCalls,
        errorRate: overallErrorRate,
        ...(latestOverallError ? { latestError: latestOverallError } : {}),
      });
    }
  }

  return {
    period,
    offset,
    periodKey: target.key,
    periodLabel: target.label,
    summary,
    trend,
    users,
    topPrompts,
    healthAlerts,
    mockLogCount: totalMockCount,
  };
}

export function buildUserPeriodStats(
  userLogs: AiUsageLogRecord[],
  nowMs: number = Date.now(),
): Record<AiUsagePeriod, AiUserPeriodStat> {
  const periods: AiUsagePeriod[] = ['daily', 'weekly', 'monthly', 'yearly'];
  const result = {} as Record<AiUsagePeriod, AiUserPeriodStat>;

  for (const period of periods) {
    const shifted = shiftShanghaiPeriod(period, 0, nowMs);
    const filtered = userLogs.filter((l) => getPeriodKeyForLog(l.createdAt, period) === shifted.key);
    const s = summarizeUsageLogs(filtered);
    result[period] = {
      period,
      periodLabel: shifted.label,
      calls: s.totalCalls,
      promptTokens: s.promptTokens,
      completionTokens: s.completionTokens,
      totalTokens: s.totalTokens,
      estimatedCostCny: s.estimatedCostCny,
    };
  }
  return result;
}

/**
 * Neutralize spreadsheet formula injection and properly quote CSV fields.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildUsageLogsCsv(logs: AiUsageLogRecord[]): string {
  const header = [
    '调用时间(北京时间)',
    '球手昵称',
    '登录账号',
    '模型',
    '深度思考',
    '状态',
    '提问分类',
    '输入Token',
    '输出Token',
    '思考Token',
    '总Token',
    '计量来源',
    '首字耗时(ms)',
    '总耗时(ms)',
    '预估费用(元)',
    '数据类型',
  ];

  const rows = logs.map((log) =>
    [
      formatShanghaiDateTime(log.createdAt),
      log.nickname,
      log.account,
      log.model,
      log.enableThinking ? '开启' : '关闭',
      log.status === 'completed' ? '成功' : log.status === 'aborted' ? '已中断' : '失败',
      log.presetTag || '自由提问',
      log.promptTokens,
      log.completionTokens,
      log.reasoningTokens,
      log.totalTokens,
      log.usageSource === 'exact' ? '接口精准' : '估算',
      log.ttftMs,
      log.durationMs,
      log.estimatedCostCny.toFixed(4),
      log.isMock ? '演示数据' : '真实调用',
    ]
      .map(escapeCsvCell)
      .join(','),
  );

  // Prefix UTF-8 BOM so Excel opens Chinese characters cleanly
  return `\uFEFF${[header.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
}
