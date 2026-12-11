import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AI_BASE_URL,
  buildAiAnalytics,
  buildUsageLogsCsv,
  buildUserPeriodStats,
  computeEstimatedCostCny,
  escapeCsvCell,
  estimateTokenCount,
  formatShanghaiDateTime,
  getShanghaiDateParts,
  maskApiKey,
  validateAiBaseUrl,
} from './aiAnalytics';
import { parseStructuredText } from './aiPrompts';
import type { AiUsageLogRecord } from './types';

test('getShanghaiDateParts computes accurate Shanghai calendar keys across UTC midnight', () => {
  // 2026-12-01T16:30:00Z is 2026-12-02 00:30:00 in Asia/Shanghai (Wednesday)
  const parts = getShanghaiDateParts('2026-12-01T16:30:00.000Z');
  assert.equal(parts.dateKey, '2026-12-02');
  assert.equal(parts.monthKey, '2026-12');
  assert.equal(parts.yearKey, '2026');
  assert.equal(parts.dayOfWeek, 3);
  assert.equal(parts.weekStartDateKey, '2026-11-30');
  assert.equal(parts.weekEndDateKey, '2026-12-06');
  assert.equal(formatShanghaiDateTime('2026-12-01T16:30:05.000Z'), '2026-12-02 00:30:05');
});

test('estimateTokenCount handles empty, Chinese, English, and mixed text', () => {
  assert.equal(estimateTokenCount(''), 0);
  assert.equal(estimateTokenCount('   '), 0);
  assert.ok(estimateTokenCount('分析今日园区热度榜与MVP竞争') >= 10);
  assert.ok(estimateTokenCount('qwen3.7-flash stream') >= 4);
});

test('computeEstimatedCostCny calculates per-million token costs accurately', () => {
  const cost = computeEstimatedCostCny(100_000, 50_000, {
    inputPricePerMillionCny: 0.5,
    outputPricePerMillionCny: 2.0,
  });
  // 0.05 + 0.10 = 0.15
  assert.equal(cost, 0.15);
});

test('maskApiKey redacts middle characters while preserving short prefix/suffix', () => {
  assert.equal(maskApiKey('sk-ws-H.XHLHHRD123456DRtNNZAjLy0x1Dg'), 'sk-ws-H****x1Dg');
  assert.equal(maskApiKey('123456'), '12****56');
});

test('validateAiBaseUrl accepts valid HTTPS endpoints and blocks SSRF/HTTP targets', () => {
  const defaultOk = validateAiBaseUrl('');
  assert.equal(defaultOk.ok, true);
  if (defaultOk.ok) assert.equal(defaultOk.url, DEFAULT_AI_BASE_URL);

  const maasOk = validateAiBaseUrl('https://maas.qianwenaiapi.com/compatible-mode/v1/');
  assert.equal(maasOk.ok, true);
  if (maasOk.ok) assert.equal(maasOk.url, 'https://maas.qianwenaiapi.com/compatible-mode/v1');

  const bjOk = validateAiBaseUrl('https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1');
  assert.equal(bjOk.ok, true);

  assert.equal(validateAiBaseUrl('http://maas.qianwenaiapi.com/v1').ok, false);
  assert.equal(validateAiBaseUrl('https://localhost:3000/v1').ok, false);
  assert.equal(validateAiBaseUrl('https://127.0.0.1/v1').ok, false);
  assert.equal(validateAiBaseUrl('https://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(validateAiBaseUrl('https://10.0.0.5/v1').ok, false);
  assert.equal(validateAiBaseUrl('https://192.168.1.10/v1').ok, false);
  assert.equal(validateAiBaseUrl('https://user:pass@maas.qianwenaiapi.com/v1').ok, false);
});

test('buildAiAnalytics aggregates daily, weekly, monthly, and yearly dimensions accurately', () => {
  const anchorMs = Date.parse('2026-12-02T06:00:00.000Z'); // 2026-12-02 14:00 CST (Wed)
  const makeLog = (overrides: Partial<AiUsageLogRecord>): AiUsageLogRecord => ({
    id: 'l1',
    userId: 'u1',
    nickname: '科比',
    account: 'YY08',
    jerseyNumber: '08',
    role: 'player',
    model: 'qwen3.7-flash',
    enableThinking: true,
    promptTokens: 500,
    completionTokens: 500,
    reasoningTokens: 200,
    totalTokens: 1000,
    usageSource: 'exact',
    ttftMs: 400,
    durationMs: 2500,
    status: 'completed',
    presetTag: '榜单分析',
    estimatedCostCny: 0.0012,
    createdAt: '2026-12-02T04:00:00.000Z',
    ...overrides,
  });

  const logs: AiUsageLogRecord[] = [
    makeLog({ id: 'today_1', userId: 'u1', totalTokens: 1000, createdAt: '2026-12-02T04:00:00.000Z' }),
    makeLog({
      id: 'today_2',
      userId: 'u2',
      nickname: '老詹',
      account: 'YY15',
      totalTokens: 2000,
      presetTag: '个人球探',
      createdAt: '2026-12-02T05:00:00.000Z',
    }),
    makeLog({ id: 'same_week', userId: 'u1', totalTokens: 1500, createdAt: '2026-11-30T08:00:00.000Z' }), // Mon of same week (Nov!)
    makeLog({ id: 'prev_month', userId: 'u1', totalTokens: 3000, createdAt: '2026-11-10T08:00:00.000Z' }),
    makeLog({ id: 'prev_year', userId: 'u1', totalTokens: 4000, createdAt: '2025-08-10T08:00:00.000Z' }),
  ];

  const daily = buildAiAnalytics({ logs, period: 'daily', offset: 0, disabledUserIds: ['u2'], nowMs: anchorMs });
  assert.equal(daily.summary.totalCalls, 2);
  assert.equal(daily.summary.totalTokens, 3000);
  assert.equal(daily.users[0].userId, 'u2');
  assert.equal(daily.users[0].disabled, true);
  assert.equal(daily.trend.length, 14);

  const weekly = buildAiAnalytics({ logs, period: 'weekly', offset: 0, disabledUserIds: [], nowMs: anchorMs });
  assert.equal(weekly.summary.totalCalls, 3);
  assert.equal(weekly.summary.totalTokens, 4500);
  assert.equal(weekly.trend.length, 8);

  const monthly = buildAiAnalytics({ logs, period: 'monthly', offset: 0, disabledUserIds: [], nowMs: anchorMs });
  assert.equal(monthly.summary.totalCalls, 2);
  assert.equal(monthly.trend.length, 12);

  const prevMonth = buildAiAnalytics({ logs, period: 'monthly', offset: -1, disabledUserIds: [], nowMs: anchorMs });
  assert.equal(prevMonth.summary.totalCalls, 2); // Nov 30 + Nov 10
  assert.equal(prevMonth.summary.totalTokens, 4500);

  const yearly = buildAiAnalytics({ logs, period: 'yearly', offset: 0, disabledUserIds: [], nowMs: anchorMs });
  assert.equal(yearly.summary.totalCalls, 4);
  assert.equal(yearly.summary.totalTokens, 7500);

  const prevYear = buildAiAnalytics({ logs, period: 'yearly', offset: -1, disabledUserIds: [], nowMs: anchorMs });
  assert.equal(prevYear.summary.totalCalls, 1);
  assert.equal(prevYear.summary.totalTokens, 4000);

  const u1Periods = buildUserPeriodStats(
    logs.filter((l) => l.userId === 'u1'),
    anchorMs,
  );
  assert.equal(u1Periods.daily.calls, 1);
  assert.equal(u1Periods.weekly.calls, 2);
  assert.equal(u1Periods.yearly.calls, 3);
});

test('CSV export neutralizes spreadsheet formula injection and includes UTF-8 BOM', () => {
  assert.equal(escapeCsvCell('=CMD()'), "'=CMD()");
  assert.equal(escapeCsvCell('+1+1'), "'+1+1");
  assert.equal(escapeCsvCell('-2'), "'-2");
  assert.equal(escapeCsvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(escapeCsvCell('a, "b"'), '"a, ""b"""');

  const csv = buildUsageLogsCsv([
    {
      id: '1',
      userId: 'u1',
      nickname: '=HYPERLINK("evil")',
      account: 'YY01',
      jerseyNumber: '01',
      role: 'player',
      model: 'qwen3.7-flash',
      enableThinking: true,
      promptTokens: 100,
      completionTokens: 200,
      reasoningTokens: 50,
      totalTokens: 300,
      usageSource: 'exact',
      ttftMs: 300,
      durationMs: 1200,
      status: 'completed',
      presetTag: '榜单分析,周报',
      estimatedCostCny: 0.0005,
      createdAt: '2026-12-01T10:00:00.000Z',
    },
  ]);
  assert.ok(csv.startsWith('\uFEFF'));
  const [headerLine, dataLine] = csv.slice(1).split('\r\n');
  assert.ok(headerLine.startsWith('调用时间(北京时间),'));
  assert.equal(headerLine.includes('提问摘要'), false);
  assert.ok(headerLine.includes('输入Token'));
  assert.ok(headerLine.includes('输出Token'));
  assert.ok(headerLine.includes('思考Token'));
  assert.ok(headerLine.includes('总Token'));
  assert.ok(headerLine.includes('计量来源'));
  assert.ok(headerLine.includes('预估费用(元)'));
  assert.ok(dataLine.startsWith('2026-12-01 18:00:00,'));
  assert.ok(dataLine.includes(`"'=HYPERLINK(""evil"")"`));
  assert.ok(dataLine.includes('"榜单分析,周报"'));
  assert.ok(dataLine.includes('100,200,50,300,接口精准'));
});

test('parseStructuredText safely parses headings, bullets, ordered lists, bold, and code', () => {
  const blocks = parseStructuredText('# 今日总结\n- **科比** 状态火热 `9.6分`\n1. 推荐加入 5v5 局');
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[1].type, 'bullet');
  assert.equal(blocks[2].type, 'ordered');
  if (blocks[1].type === 'bullet') {
    assert.equal(blocks[1].runs.some((r) => r.bold && r.text === '科比'), true);
    assert.equal(blocks[1].runs.some((r) => r.code && r.text === '9.6分'), true);
  }
});

test('buildAiAnalytics computes healthAlerts for high-error preset tags and overall error spikes', () => {
  const anchorMs = Date.parse('2026-12-02T08:00:00.000Z');
  const makeLog = (overrides: Partial<AiUsageLogRecord>): AiUsageLogRecord => ({
    id: 'h1',
    userId: 'u1',
    nickname: '科比',
    account: 'YY08',
    jerseyNumber: '08',
    role: 'player',
    model: 'qwen3.7-flash',
    enableThinking: false,
    promptTokens: 200,
    completionTokens: 100,
    reasoningTokens: 0,
    totalTokens: 300,
    usageSource: 'exact',
    ttftMs: 400,
    durationMs: 1200,
    status: 'completed',
    presetTag: '追问推荐',
    estimatedCostCny: 0.0003,
    createdAt: '2026-12-02T04:00:00.000Z',
    ...overrides,
  });

  // Per-tag alerts: 追问推荐 3/3 error (100%), 每日词库 1/4 error (25%), 榜单分析 0/4 error (0%), 自由提问 1/2 error (below min calls 3)
  const logs: AiUsageLogRecord[] = [
    makeLog({ id: 'a1', presetTag: '追问推荐', status: 'error', errorMessage: '旧错误', createdAt: '2026-12-02T04:00:00.000Z' }),
    makeLog({ id: 'a2', presetTag: '追问推荐', status: 'error', errorMessage: 'JSON解析为空', createdAt: '2026-12-02T05:00:00.000Z' }),
    makeLog({ id: 'a3', presetTag: '追问推荐', status: 'error', errorMessage: '追问截断失败', createdAt: '2026-12-02T06:00:00.000Z' }),
    makeLog({ id: 'b1', presetTag: '每日词库与称号', status: 'completed' }),
    makeLog({ id: 'b2', presetTag: '每日词库与称号', status: 'completed' }),
    makeLog({ id: 'b3', presetTag: '每日词库与称号', status: 'completed' }),
    makeLog({ id: 'b4', presetTag: '每日词库与称号', status: 'error', errorMessage: '模型接口响应超时' }),
    makeLog({ id: 'c1', presetTag: '榜单分析', status: 'completed' }),
    makeLog({ id: 'c2', presetTag: '榜单分析', status: 'completed' }),
    makeLog({ id: 'c3', presetTag: '榜单分析', status: 'completed' }),
    makeLog({ id: 'c4', presetTag: '榜单分析', status: 'completed' }),
    makeLog({ id: 'd1', presetTag: '自由提问', status: 'completed' }),
    makeLog({ id: 'd2', presetTag: '自由提问', status: 'error', errorMessage: '单次抖动' }),
  ];

  const res = buildAiAnalytics({ logs, period: 'daily', offset: 0, disabledUserIds: [], nowMs: anchorMs });
  assert.ok(Array.isArray(res.healthAlerts));
  assert.equal(res.healthAlerts!.length, 2);
  assert.equal(res.healthAlerts![0].tag, '追问推荐');
  assert.equal(res.healthAlerts![0].calls, 3);
  assert.equal(res.healthAlerts![0].errorCalls, 3);
  assert.equal(res.healthAlerts![0].errorRate, 1);
  assert.equal(res.healthAlerts![0].latestError, '追问截断失败');
  assert.equal(res.healthAlerts![1].tag, '每日词库与称号');
  assert.equal(res.healthAlerts![1].errorRate, 0.25);

  // Spread across small tags (<3 calls each) -> triggers overall alert when total >= 3 and overall >= 15%
  const spreadLogs: AiUsageLogRecord[] = [
    makeLog({ id: 's1', presetTag: '标签A', status: 'error', errorMessage: '上游502', createdAt: '2026-12-02T05:00:00.000Z' }),
    makeLog({ id: 's2', presetTag: '标签B', status: 'completed' }),
    makeLog({ id: 's3', presetTag: '标签C', status: 'completed' }),
    makeLog({ id: 's4', presetTag: '标签D', status: 'completed' }),
  ];
  const spreadRes = buildAiAnalytics({
    logs: spreadLogs,
    period: 'daily',
    offset: 0,
    disabledUserIds: [],
    nowMs: anchorMs,
  });
  assert.equal(spreadRes.healthAlerts?.length, 1);
  assert.equal(spreadRes.healthAlerts?.[0].tag, '整体调用');
  assert.equal(spreadRes.healthAlerts?.[0].errorRate, 0.25);
  assert.equal(spreadRes.healthAlerts?.[0].latestError, '上游502');

  // Healthy logs -> empty healthAlerts
  const healthyRes = buildAiAnalytics({
    logs: [
      makeLog({ id: 'ok1', status: 'completed' }),
      makeLog({ id: 'ok2', status: 'completed' }),
      makeLog({ id: 'ok3', status: 'completed' }),
    ],
    period: 'daily',
    offset: 0,
    disabledUserIds: [],
    nowMs: anchorMs,
  });
  assert.deepEqual(healthyRes.healthAlerts, []);
});
