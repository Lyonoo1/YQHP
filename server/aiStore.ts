import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  DEFAULT_INPUT_PRICE_PER_MILLION_CNY,
  DEFAULT_OUTPUT_PRICE_PER_MILLION_CNY,
  buildAiAnalytics,
  buildUserPeriodStats,
  computeEstimatedCostCny,
  getShanghaiDateParts,
  maskApiKey,
  shiftShanghaiPeriod,
  summarizeUsageLogs,
  validateAiBaseUrl,
} from '../src/shared/aiAnalytics';
import { DEFAULT_PLAYER_SEEDS } from '../src/shared/scoring';
import { addDaysToDateKey } from '../src/shared/trackAnalytics';
import type {
  AiAdminConfigResponse,
  AiAnalyticsResponse,
  AiCallStatus,
  AiGovernanceConfig,
  AiLogsResponse,
  AiPublicStatus,
  AiUsageLogRecord,
  AiUsagePeriod,
  AiUsageSource,
  AiUserDetailResponse,
  PublicPlayer,
  UserRole,
} from '../src/shared/types';
import { migrateAiJsonToSqlite } from './db/legacyMigration';
import { getAppMeta, getMainDbPath, initMainSchema, setAppMeta } from './db/mainSchema';
import {
  checkpointAndClose,
  checkpointPassive,
  openSqliteDatabase,
  toPlainRow,
  toPlainRows,
  withImmediateTransaction,
  type SqliteDb,
} from './db/sqlite';

interface EncryptedSecret {
  iv: string;
  authTag: string;
  ciphertext: string;
}

interface AiConfigRow {
  id: number;
  version: number;
  mock_seed_version: number;
  bubble_enabled: number;
  daily_comment_prompts_enabled: number;
  encrypted_api_key_json: string | null;
  api_key_mask: string | null;
  base_url: string;
  model: string;
  daily_request_limit_per_user: number;
  daily_token_limit_per_user: number;
  input_price_per_million_cny: number;
  output_price_per_million_cny: number;
  updated_at: string | null;
}

interface AiUsageLogDbRow {
  id: string;
  user_id: string;
  nickname: string;
  account: string;
  jersey_number: string;
  avatar_bg: string | null;
  avatar_preset: string | null;
  role: string;
  model: string;
  enable_thinking: number;
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  usage_source: string;
  ttft_ms: number;
  duration_ms: number;
  status: string;
  error_message: string | null;
  preset_tag: string | null;
  estimated_cost_cny: number;
  is_mock: number;
  created_at: string;
  created_date_key: string;
}

const AI_STORE_VERSION = 1;
const MOCK_SEED_VERSION = 1;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_PER_WINDOW = 12;

const DEFAULT_DATA_DIR = process.env.DATA_DIR?.trim()
  ? path.resolve(process.env.DATA_DIR.trim())
  : path.resolve(process.cwd(), 'data');

const ENV_DEFAULT_BASE_URL = (() => {
  const candidate = process.env.AI_DEFAULT_BASE_URL?.trim();
  if (!candidate) return DEFAULT_AI_BASE_URL;
  const check = validateAiBaseUrl(candidate);
  return check.ok ? check.url : DEFAULT_AI_BASE_URL;
})();

const ENV_DEFAULT_MODEL = process.env.AI_DEFAULT_MODEL?.trim() || DEFAULT_AI_MODEL;

function createSeedMockLogs(
  pricing: { inputPricePerMillionCny: number; outputPricePerMillionCny: number },
  nowMs: number = Date.now(),
): AiUsageLogRecord[] {
  const roster = DEFAULT_PLAYER_SEEDS.slice(0, 10).map((s) => ({
    userId: `player_${s.account.toLowerCase()}`,
    nickname: s.nickname,
    account: s.account,
    jerseyNumber: s.jerseyNumber,
    role: 'player' as UserRole,
  }));

  const templates: Array<{
    tag: string;
    promptTokens: number;
    completionTokens: number;
    reasoningTokens: number;
    thinking: boolean;
  }> = [
    {
      tag: '榜单分析',
      promptTokens: 780,
      completionTokens: 640,
      reasoningTokens: 420,
      thinking: true,
    },
    {
      tag: '个人球探',
      promptTokens: 740,
      completionTokens: 590,
      reasoningTokens: 360,
      thinking: true,
    },
    {
      tag: '约球推荐',
      promptTokens: 710,
      completionTokens: 430,
      reasoningTokens: 210,
      thinking: true,
    },
    {
      tag: '均衡分队',
      promptTokens: 860,
      completionTokens: 720,
      reasoningTokens: 510,
      thinking: true,
    },
    {
      tag: '热身恢复',
      promptTokens: 520,
      completionTokens: 480,
      reasoningTokens: 0,
      thinking: false,
    },
    {
      tag: '虎扑神评',
      promptTokens: 490,
      completionTokens: 350,
      reasoningTokens: 0,
      thinking: false,
    },
    {
      tag: '自由提问',
      promptTokens: 640,
      completionTokens: 610,
      reasoningTokens: 380,
      thinking: true,
    },
    {
      tag: '球手点评',
      promptTokens: 760,
      completionTokens: 540,
      reasoningTokens: 290,
      thinking: true,
    },
  ];

  // Deterministic offsets across today, recent 14 days, recent 8 weeks, recent 10 months, and previous year
  const dayOffsets = [
    0, 0, 0, 0, 0, 0, 0,
    1, 1, 1, 1,
    2, 2, 2,
    3, 3,
    4, 4, 4,
    5, 5,
    6,
    8, 9, 10, 12,
    16, 19, 23, 27,
    36, 44, 55,
    72, 95, 128, 162, 205, 248,
    385, 420,
  ];

  const logs: AiUsageLogRecord[] = [];
  const DAY_MS = 24 * 60 * 60 * 1000;

  dayOffsets.forEach((daysAgo, idx) => {
    const player = roster[(idx * 3 + (daysAgo % 5)) % roster.length];
    const tpl = templates[(idx * 5 + daysAgo) % templates.length];
    const hourOffsetMs = ((idx * 37) % 10) * 60 * 60 * 1000 + ((idx * 17) % 50) * 60 * 1000;
    const ts =
      daysAgo === 0
        ? nowMs - (idx + 1) * 23 * 60 * 1000
        : nowMs - daysAgo * DAY_MS - hourOffsetMs;

    const jitter = 0.85 + ((idx * 19) % 35) / 100;
    const promptTokens = Math.round(tpl.promptTokens * jitter);
    const completionTokens = Math.round(tpl.completionTokens * jitter);
    const reasoningTokens = tpl.thinking ? Math.round(tpl.reasoningTokens * jitter) : 0;
    const isAborted = idx === 11 || idx === 28;
    const status: AiCallStatus = isAborted ? 'aborted' : 'completed';
    const finalCompletion = isAborted ? Math.round(completionTokens * 0.4) : completionTokens;
    const finalReasoning = isAborted ? Math.round(reasoningTokens * 0.5) : reasoningTokens;
    const finalTotal = promptTokens + finalCompletion;
    const usageSource: AiUsageSource = isAborted ? 'estimated' : 'exact';

    logs.push({
      id: `mock_ai_${idx + 1}`,
      userId: player.userId,
      nickname: player.nickname,
      account: player.account,
      jerseyNumber: player.jerseyNumber,
      role: player.role,
      model: ENV_DEFAULT_MODEL,
      enableThinking: tpl.thinking,
      promptTokens,
      completionTokens: finalCompletion,
      reasoningTokens: finalReasoning,
      totalTokens: finalTotal,
      usageSource,
      ttftMs: tpl.thinking ? 420 + (idx % 6) * 65 : 290 + (idx % 5) * 45,
      durationMs: tpl.thinking ? 3400 + (idx % 7) * 520 : 1900 + (idx % 5) * 310,
      status,
      presetTag: tpl.tag,
      estimatedCostCny: computeEstimatedCostCny(promptTokens, finalCompletion, pricing),
      isMock: true,
      createdAt: new Date(ts).toISOString(),
    });
  });

  return logs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function mapRowToUsageLog(row: AiUsageLogDbRow): AiUsageLogRecord {
  return {
    id: row.id,
    userId: row.user_id,
    nickname: row.nickname,
    account: row.account,
    jerseyNumber: row.jersey_number,
    ...(row.avatar_bg ? { avatarBg: row.avatar_bg } : {}),
    ...(row.avatar_preset ? { avatarPreset: row.avatar_preset } : {}),
    role: (row.role || 'player') as UserRole,
    model: row.model,
    enableThinking: Boolean(row.enable_thinking),
    promptTokens: Number(row.prompt_tokens),
    completionTokens: Number(row.completion_tokens),
    reasoningTokens: Number(row.reasoning_tokens),
    totalTokens: Number(row.total_tokens),
    usageSource: row.usage_source === 'exact' ? 'exact' : 'estimated',
    ttftMs: Number(row.ttft_ms),
    durationMs: Number(row.duration_ms),
    status: row.status as AiCallStatus,
    ...(row.error_message ? { errorMessage: row.error_message } : {}),
    ...(row.preset_tag ? { presetTag: row.preset_tag } : {}),
    estimatedCostCny: Number(row.estimated_cost_cny),
    isMock: Boolean(row.is_mock),
    createdAt: row.created_at,
  };
}

function getAnalyticsQueryDateBounds(
  period: AiUsagePeriod,
  offset: number,
  nowMs: number,
): { startDateKey: string; endDateKey: string } {
  const trendCount = period === 'daily' ? 14 : period === 'weekly' ? 8 : period === 'monthly' ? 12 : 5;
  const oldest = shiftShanghaiPeriod(period, offset - (trendCount - 1), nowMs);
  const newest = shiftShanghaiPeriod(period, offset, nowMs);

  let rawStart: string;
  let rawEnd: string;
  if (period === 'daily') {
    rawStart = oldest.parts.dateKey;
    rawEnd = newest.parts.dateKey;
  } else if (period === 'weekly') {
    rawStart = oldest.parts.weekStartDateKey;
    rawEnd = newest.parts.weekEndDateKey;
  } else if (period === 'monthly') {
    rawStart = `${oldest.parts.monthKey}-01`;
    rawEnd = `${newest.parts.monthKey}-31`;
  } else {
    rawStart = `${oldest.parts.yearKey}-01-01`;
    rawEnd = `${newest.parts.yearKey}-12-31`;
  }

  return {
    startDateKey: addDaysToDateKey(rawStart, -1),
    endDateKey: rawEnd.endsWith('-31') ? rawEnd : addDaysToDateKey(rawEnd, 1),
  };
}

export class AiStore {
  private readonly dataDir: string;
  private readonly keyFile: string;
  private readonly masterKey: Buffer;
  private readonly db: SqliteDb;
  private rateBuckets = new Map<string, number[]>();
  private activeStreams = new Map<string, number>();

  constructor(options?: { dataDir?: string; seedMockLogs?: boolean }) {
    this.dataDir = options?.dataDir ? path.resolve(options.dataDir) : DEFAULT_DATA_DIR;
    this.keyFile = path.join(this.dataDir, '.ai-master.key');
    this.masterKey = this.loadOrCreateMasterKey();
    this.db = openSqliteDatabase(getMainDbPath(this.dataDir));
    initMainSchema(this.db);
    this.initializeState(options?.seedMockLogs !== false);
  }

  private loadOrCreateMasterKey(): Buffer {
    fs.mkdirSync(this.dataDir, { recursive: true });
    try {
      if (fs.existsSync(this.keyFile)) {
        const hex = fs.readFileSync(this.keyFile, 'utf8').trim();
        if (/^[0-9a-fA-F]{64}$/.test(hex)) {
          return Buffer.from(hex, 'hex');
        }
      }
    } catch {
      // Fall through to generate a fresh key
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(this.keyFile, generated.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    return generated;
  }

  private encryptSecret(plaintext: string): EncryptedSecret {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      iv: iv.toString('hex'),
      authTag: authTag.toString('hex'),
      ciphertext: encrypted.toString('hex'),
    };
  }

  private decryptSecret(secret: EncryptedSecret | null): string | null {
    if (!secret) return null;
    try {
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        this.masterKey,
        Buffer.from(secret.iv, 'hex'),
      );
      decipher.setAuthTag(Buffer.from(secret.authTag, 'hex'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(secret.ciphertext, 'hex')),
        decipher.final(),
      ]);
      const value = decrypted.toString('utf8').trim();
      return value || null;
    } catch {
      return null;
    }
  }

  private parseEncryptedSecret(json: string | null): EncryptedSecret | null {
    if (!json) return null;
    try {
      const parsed = JSON.parse(json) as Partial<EncryptedSecret>;
      if (
        parsed &&
        typeof parsed.iv === 'string' &&
        typeof parsed.authTag === 'string' &&
        typeof parsed.ciphertext === 'string'
      ) {
        return {
          iv: parsed.iv,
          authTag: parsed.authTag,
          ciphertext: parsed.ciphertext,
        };
      }
    } catch {
      // Invalid ciphertext payload
    }
    return null;
  }

  private initializeState(seedMockLogs: boolean): void {
    // Auto-migrate legacy ai-store.json if present and not yet migrated
    try {
      migrateAiJsonToSqlite(this.db, this.dataDir);
    } catch (err) {
      console.error('Failed to migrate legacy ai-store.json, continuing with clean AI state:', err);
    }

    const existing = toPlainRow<AiConfigRow>(
      this.db.prepare('SELECT * FROM ai_config WHERE id = 1').get(),
    );

    if (!existing) {
      const governance: AiGovernanceConfig = {
        dailyRequestLimitPerUser: 50,
        dailyTokenLimitPerUser: 0,
        inputPricePerMillionCny: DEFAULT_INPUT_PRICE_PER_MILLION_CNY,
        outputPricePerMillionCny: DEFAULT_OUTPUT_PRICE_PER_MILLION_CNY,
        disabledUserIds: [],
      };
      const seedLogs = seedMockLogs ? createSeedMockLogs(governance) : [];

      withImmediateTransaction(this.db, () => {
        this.db
          .prepare(
            `INSERT OR IGNORE INTO ai_config (
              id, version, mock_seed_version, bubble_enabled, daily_comment_prompts_enabled,
              encrypted_api_key_json, api_key_mask, base_url, model,
              daily_request_limit_per_user, daily_token_limit_per_user,
              input_price_per_million_cny, output_price_per_million_cny, updated_at
            ) VALUES (1, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, NULL)`,
          )
          .run(
            AI_STORE_VERSION,
            seedMockLogs ? MOCK_SEED_VERSION : 0,
            1,
            1,
            ENV_DEFAULT_BASE_URL,
            ENV_DEFAULT_MODEL,
            governance.dailyRequestLimitPerUser,
            governance.dailyTokenLimitPerUser,
            governance.inputPricePerMillionCny,
            governance.outputPricePerMillionCny,
          );

        if (seedLogs.length > 0) {
          const insertLog = this.db.prepare(
            `INSERT OR IGNORE INTO ai_usage_logs (
              id, user_id, nickname, account, jersey_number, avatar_bg, avatar_preset, role,
              model, enable_thinking, prompt_tokens, completion_tokens, reasoning_tokens, total_tokens,
              usage_source, ttft_ms, duration_ms, status, error_message, preset_tag,
              estimated_cost_cny, is_mock, created_at, created_date_key
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          );
          for (let i = seedLogs.length - 1; i >= 0; i -= 1) {
            const log = seedLogs[i];
            insertLog.run(
              log.id,
              log.userId,
              log.nickname,
              log.account,
              log.jerseyNumber,
              log.avatarBg ?? null,
              log.avatarPreset ?? null,
              log.role,
              log.model,
              log.enableThinking ? 1 : 0,
              log.promptTokens,
              log.completionTokens,
              log.reasoningTokens,
              log.totalTokens,
              log.usageSource,
              log.ttftMs,
              log.durationMs,
              log.status,
              log.errorMessage ?? null,
              log.presetTag ?? null,
              log.estimatedCostCny,
              1,
              log.createdAt,
              getShanghaiDateParts(log.createdAt).dateKey,
            );
          }
        }
        setAppMeta(this.db, 'migrated_ai_json', '1');
      });
      return;
    }

    if (getAppMeta(this.db, 'migrated_ai_json') !== '1') {
      withImmediateTransaction(this.db, () => {
        setAppMeta(this.db, 'migrated_ai_json', '1');
      });
    }

    // Ensure API key can still be decrypted; otherwise clear corrupted entry safely
    if (existing.encrypted_api_key_json) {
      const secret = this.parseEncryptedSecret(existing.encrypted_api_key_json);
      if (!this.decryptSecret(secret)) {
        this.db
          .prepare(
            'UPDATE ai_config SET encrypted_api_key_json = NULL, api_key_mask = NULL WHERE id = 1',
          )
          .run();
      }
    }
  }

  private getConfigRow(): AiConfigRow {
    const row = toPlainRow<AiConfigRow>(
      this.db.prepare('SELECT * FROM ai_config WHERE id = 1').get(),
    );
    if (!row) {
      throw new Error('[AiStore] Missing ai_config row');
    }
    return row;
  }

  private getDisabledUserIds(): string[] {
    return toPlainRows<{ user_id: string }>(
      this.db.prepare('SELECT user_id FROM ai_disabled_users ORDER BY rowid ASC').all(),
    ).map((r) => r.user_id);
  }

  private isUserDisabled(userId: string): boolean {
    const row = toPlainRow<{ user_id?: string }>(
      this.db.prepare('SELECT user_id FROM ai_disabled_users WHERE user_id = ?').get(userId),
    );
    return Boolean(row?.user_id);
  }

  private countMockLogs(): number {
    const row = toPlainRow<{ cnt?: number }>(
      this.db.prepare('SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE is_mock = 1').get(),
    );
    return Number(row?.cnt ?? 0);
  }

  public getDataDir(): string {
    return this.dataDir;
  }

  public flushSync(): void {
    checkpointPassive(this.db);
  }

  public close(): void {
    checkpointAndClose(this.db);
  }

  public isDailyCommentPromptsEnabled(): boolean {
    return Boolean(this.getConfigRow().daily_comment_prompts_enabled);
  }

  public isConfigured(): boolean {
    return Boolean(this.getConfigRow().encrypted_api_key_json);
  }

  public getRuntimeCredentials(): { apiKey: string; baseUrl: string; model: string } | null {
    const cfg = this.getConfigRow();
    const apiKey = this.decryptSecret(this.parseEncryptedSecret(cfg.encrypted_api_key_json));
    if (!apiKey) return null;
    return {
      apiKey,
      baseUrl: cfg.base_url || ENV_DEFAULT_BASE_URL,
      model: cfg.model || ENV_DEFAULT_MODEL,
    };
  }

  public getPublicStatus(userId?: string | null): AiPublicStatus {
    const cfg = this.getConfigRow();
    const configured = Boolean(cfg.encrypted_api_key_json);
    const userDisabled = Boolean(userId && this.isUserDisabled(userId));
    return {
      configured,
      bubbleEnabled: Boolean(cfg.bubble_enabled),
      userDisabled,
      model: cfg.model || ENV_DEFAULT_MODEL,
    };
  }

  public getAdminConfig(): AiAdminConfigResponse {
    const cfg = this.getConfigRow();
    const configured = Boolean(cfg.encrypted_api_key_json);
    return {
      configured,
      bubbleEnabled: Boolean(cfg.bubble_enabled),
      dailyCommentPromptsEnabled: Boolean(cfg.daily_comment_prompts_enabled),
      apiKeyMask: configured ? cfg.api_key_mask : null,
      baseUrl: cfg.base_url || ENV_DEFAULT_BASE_URL,
      model: cfg.model || ENV_DEFAULT_MODEL,
      updatedAt: cfg.updated_at,
      mockLogCount: this.countMockLogs(),
      governance: {
        dailyRequestLimitPerUser: Number(cfg.daily_request_limit_per_user),
        dailyTokenLimitPerUser: Number(cfg.daily_token_limit_per_user),
        inputPricePerMillionCny: Number(cfg.input_price_per_million_cny),
        outputPricePerMillionCny: Number(cfg.output_price_per_million_cny),
        disabledUserIds: this.getDisabledUserIds(),
      },
    };
  }

  public updateAdminConfig(input: {
    bubbleEnabled?: boolean;
    dailyCommentPromptsEnabled?: boolean;
    apiKey?: string;
    clearApiKey?: boolean;
    baseUrl?: string;
    model?: string;
    dailyRequestLimitPerUser?: number;
    dailyTokenLimitPerUser?: number;
    inputPricePerMillionCny?: number;
    outputPricePerMillionCny?: number;
  }): { ok: true; config: AiAdminConfigResponse } | { ok: false; error: string } {
    const cfg = this.getConfigRow();
    let bubbleEnabled = Boolean(cfg.bubble_enabled);
    let dailyCommentPromptsEnabled = Boolean(cfg.daily_comment_prompts_enabled);
    let baseUrl = cfg.base_url;
    let model = cfg.model;
    let encryptedApiKeyJson = cfg.encrypted_api_key_json;
    let apiKeyMask = cfg.api_key_mask;
    let dailyRequestLimitPerUser = Number(cfg.daily_request_limit_per_user);
    let dailyTokenLimitPerUser = Number(cfg.daily_token_limit_per_user);
    let inputPricePerMillionCny = Number(cfg.input_price_per_million_cny);
    let outputPricePerMillionCny = Number(cfg.output_price_per_million_cny);

    if (typeof input.bubbleEnabled === 'boolean') {
      bubbleEnabled = input.bubbleEnabled;
    }
    if (typeof input.dailyCommentPromptsEnabled === 'boolean') {
      dailyCommentPromptsEnabled = input.dailyCommentPromptsEnabled;
    }
    if (input.baseUrl !== undefined) {
      const check = validateAiBaseUrl(input.baseUrl);
      if (!check.ok) {
        return { ok: false, error: check.error };
      }
      baseUrl = check.url;
    }

    if (input.model !== undefined) {
      const cleanModel = input.model.trim();
      if (!cleanModel || cleanModel.length > 80 || !/^[A-Za-z0-9._:/-]+$/.test(cleanModel)) {
        return { ok: false, error: '模型名称格式无效（仅支持字母、数字及 . _ - / :）' };
      }
      model = cleanModel;
    }

    if (input.clearApiKey) {
      encryptedApiKeyJson = null;
      apiKeyMask = null;
    } else if (input.apiKey !== undefined) {
      const cleanKey = input.apiKey.trim();
      if (cleanKey.length > 0) {
        if (cleanKey.length < 8 || cleanKey.length > 256 || /\s/.test(cleanKey)) {
          return { ok: false, error: 'API Key 格式无效（长度需在 8-256 字符且不能含空格）' };
        }
        encryptedApiKeyJson = JSON.stringify(this.encryptSecret(cleanKey));
        apiKeyMask = maskApiKey(cleanKey);
      }
    }

    if (input.dailyRequestLimitPerUser !== undefined) {
      const n = Number(input.dailyRequestLimitPerUser);
      if (!Number.isFinite(n) || n < 0 || n > 10_000) {
        return { ok: false, error: '单人每日次数上限需在 0 - 10000 之间（0 表示不限）' };
      }
      dailyRequestLimitPerUser = Math.trunc(n);
    }

    if (input.dailyTokenLimitPerUser !== undefined) {
      const n = Number(input.dailyTokenLimitPerUser);
      if (!Number.isFinite(n) || n < 0 || n > 50_000_000) {
        return { ok: false, error: '单人每日 Token 上限数值无效（0 表示不限）' };
      }
      dailyTokenLimitPerUser = Math.trunc(n);
    }

    if (input.inputPricePerMillionCny !== undefined) {
      const n = Number(input.inputPricePerMillionCny);
      if (!Number.isFinite(n) || n < 0 || n > 1000) {
        return { ok: false, error: '输入单价需在 0 - 1000 元/百万Token 之间' };
      }
      inputPricePerMillionCny = Math.round(n * 1000) / 1000;
    }

    if (input.outputPricePerMillionCny !== undefined) {
      const n = Number(input.outputPricePerMillionCny);
      if (!Number.isFinite(n) || n < 0 || n > 1000) {
        return { ok: false, error: '输出单价需在 0 - 1000 元/百万Token 之间' };
      }
      outputPricePerMillionCny = Math.round(n * 1000) / 1000;
    }

    const updatedAt = new Date().toISOString();
    withImmediateTransaction(this.db, () => {
      this.db
        .prepare(
          `UPDATE ai_config SET
            bubble_enabled = ?,
            daily_comment_prompts_enabled = ?,
            encrypted_api_key_json = ?,
            api_key_mask = ?,
            base_url = ?,
            model = ?,
            daily_request_limit_per_user = ?,
            daily_token_limit_per_user = ?,
            input_price_per_million_cny = ?,
            output_price_per_million_cny = ?,
            updated_at = ?
           WHERE id = 1`,
        )
        .run(
          bubbleEnabled ? 1 : 0,
          dailyCommentPromptsEnabled ? 1 : 0,
          encryptedApiKeyJson,
          apiKeyMask,
          baseUrl,
          model,
          dailyRequestLimitPerUser,
          dailyTokenLimitPerUser,
          inputPricePerMillionCny,
          outputPricePerMillionCny,
          updatedAt,
        );
    });

    return { ok: true, config: this.getAdminConfig() };
  }

  public setUserAiDisabled(
    targetUserId: string,
    targetRole: UserRole | undefined,
    disabled: boolean,
  ):
    | { ok: true; disabled: boolean; disabledUserIds: string[] }
    | { ok: false; error: string } {
    if (targetRole === 'super_admin' && disabled) {
      return { ok: false, error: '不能禁用系统超级管理员自身的 AI 使用权限' };
    }
    withImmediateTransaction(this.db, () => {
      if (disabled) {
        this.db
          .prepare('INSERT OR IGNORE INTO ai_disabled_users (user_id) VALUES (?)')
          .run(targetUserId);
      } else {
        this.db.prepare('DELETE FROM ai_disabled_users WHERE user_id = ?').run(targetUserId);
      }
    });
    return {
      ok: true,
      disabled,
      disabledUserIds: this.getDisabledUserIds(),
    };
  }

  public setUsersAiDisabledBatch(
    targets: Array<{ userId: string; role?: UserRole }>,
    disabled: boolean,
  ): { ok: true; disabled: boolean; updatedCount: number; disabledUserIds: string[] } {
    let updatedCount = 0;

    withImmediateTransaction(this.db, () => {
      const insertStmt = this.db.prepare(
        'INSERT OR IGNORE INTO ai_disabled_users (user_id) VALUES (?)',
      );
      const deleteStmt = this.db.prepare('DELETE FROM ai_disabled_users WHERE user_id = ?');

      for (const target of targets) {
        if (!target.userId) continue;
        if (target.role === 'super_admin' && disabled) continue;
        const res = disabled ? insertStmt.run(target.userId) : deleteStmt.run(target.userId);
        updatedCount += Number(res.changes);
      }
    });

    return {
      ok: true,
      disabled,
      updatedCount,
      disabledUserIds: this.getDisabledUserIds(),
    };
  }

  public checkUserCanAccessAi(
    user: PublicPlayer,
  ): { ok: true } | { ok: false; status: number; error: string } {
    const cfg = this.getConfigRow();
    if (!cfg.bubble_enabled && user.role !== 'super_admin') {
      return { ok: false, status: 403, error: '系统超管已暂时关闭全站 AI 助手入口' };
    }

    if (!cfg.encrypted_api_key_json) {
      return { ok: false, status: 503, error: '系统超管尚未配置 AI 模型密钥，AI 助手暂未启用' };
    }

    if (user.role !== 'super_admin' && this.isUserDisabled(user.id)) {
      return { ok: false, status: 403, error: '您的 AI 球探使用权限已被系统超管暂停' };
    }

    return { ok: true };
  }

  public checkUserCanChat(
    user: PublicPlayer,
    nowMs: number = Date.now(),
    options?: { checkActiveStream?: boolean },
  ): { ok: true } | { ok: false; status: number; error: string } {
    const access = this.checkUserCanAccessAi(user);
    if (!access.ok) {
      return access;
    }

    if (options?.checkActiveStream !== false && (this.activeStreams.get(user.id) ?? 0) >= 1) {
      return { ok: false, status: 429, error: '您当前已有正在生成的对话，请等待完成或先点击停止' };
    }

    // Sliding-window rate limit
    const timestamps = (this.rateBuckets.get(user.id) ?? []).filter(
      (t) => nowMs - t < RATE_WINDOW_MS,
    );
    if (timestamps.length >= RATE_LIMIT_MAX_PER_WINDOW) {
      return { ok: false, status: 429, error: '提问过于频繁，请稍等片刻后再试' };
    }

    // Daily quota checks (exempt super_admin so they can always verify/test)
    if (user.role !== 'super_admin') {
      const cfg = this.getConfigRow();
      const dailyReqLimit = Number(cfg.daily_request_limit_per_user);
      const dailyTokenLimit = Number(cfg.daily_token_limit_per_user);

      if (dailyReqLimit > 0 || dailyTokenLimit > 0) {
        const todayKey = getShanghaiDateParts(nowMs).dateKey;
        const usageRow = toPlainRow<{ cnt?: number; tokens?: number }>(
          this.db
            .prepare(
              `SELECT COUNT(*) AS cnt, COALESCE(SUM(total_tokens), 0) AS tokens
               FROM ai_usage_logs
               WHERE user_id = ? AND created_date_key = ? AND is_mock = 0 AND status != 'error'`,
            )
            .get(user.id, todayKey),
        );
        const todayCalls = Number(usageRow?.cnt ?? 0);
        const usedTokens = Number(usageRow?.tokens ?? 0);

        if (dailyReqLimit > 0 && todayCalls >= dailyReqLimit) {
          return {
            ok: false,
            status: 429,
            error: `您今日 AI 对话次数已达上限（${dailyReqLimit} 次/日），明天零点恢复`,
          };
        }

        if (dailyTokenLimit > 0 && usedTokens >= dailyTokenLimit) {
          return {
            ok: false,
            status: 429,
            error: `您今日 AI Token 用量已达上限（${dailyTokenLimit.toLocaleString()}），明天零点恢复`,
          };
        }
      }
    }

    timestamps.push(nowMs);
    this.rateBuckets.set(user.id, timestamps);
    return { ok: true };
  }

  public beginStream(userId: string): void {
    this.activeStreams.set(userId, (this.activeStreams.get(userId) ?? 0) + 1);
  }

  public endStream(userId: string): void {
    const next = (this.activeStreams.get(userId) ?? 1) - 1;
    if (next <= 0) {
      this.activeStreams.delete(userId);
    } else {
      this.activeStreams.set(userId, next);
    }
  }

  public recordUsage(input: {
    user: PublicPlayer;
    model: string;
    enableThinking: boolean;
    promptTokens: number;
    completionTokens: number;
    reasoningTokens: number;
    totalTokens?: number;
    usageSource: AiUsageSource;
    ttftMs: number;
    durationMs: number;
    status: AiCallStatus;
    errorMessage?: string;
    presetTag?: string;
    createdAt?: string;
  }): AiUsageLogRecord {
    const cfg = this.getConfigRow();
    const promptTokens = Math.max(0, Math.trunc(input.promptTokens));
    const completionTokens = Math.max(0, Math.trunc(input.completionTokens));
    const reasoningTokens = Math.max(0, Math.trunc(input.reasoningTokens));
    const totalTokens =
      input.totalTokens !== undefined && input.totalTokens >= 0
        ? Math.trunc(input.totalTokens)
        : promptTokens + completionTokens;
    const createdAt = input.createdAt ?? new Date().toISOString();
    const createdDateKey = getShanghaiDateParts(createdAt).dateKey;

    const record: AiUsageLogRecord = {
      id: `ai_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      userId: input.user.id,
      nickname: input.user.nickname,
      account: input.user.account,
      jerseyNumber: input.user.jerseyNumber,
      avatarBg: input.user.avatarBg,
      avatarPreset: input.user.avatarPreset,
      role: input.user.role ?? 'player',
      model: input.model,
      enableThinking: input.enableThinking,
      promptTokens,
      completionTokens,
      reasoningTokens,
      totalTokens,
      usageSource: input.usageSource,
      ttftMs: Math.max(0, Math.trunc(input.ttftMs)),
      durationMs: Math.max(0, Math.trunc(input.durationMs)),
      status: input.status,
      errorMessage: input.errorMessage ? input.errorMessage.slice(0, 160) : undefined,
      presetTag: input.presetTag?.trim() || undefined,
      estimatedCostCny: computeEstimatedCostCny(promptTokens, completionTokens, {
        inputPricePerMillionCny: Number(cfg.input_price_per_million_cny),
        outputPricePerMillionCny: Number(cfg.output_price_per_million_cny),
      }),
      isMock: false,
      createdAt,
    };

    withImmediateTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO ai_usage_logs (
            id, user_id, nickname, account, jersey_number, avatar_bg, avatar_preset, role,
            model, enable_thinking, prompt_tokens, completion_tokens, reasoning_tokens, total_tokens,
            usage_source, ttft_ms, duration_ms, status, error_message, preset_tag,
            estimated_cost_cny, is_mock, created_at, created_date_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          record.id,
          record.userId,
          record.nickname,
          record.account,
          record.jerseyNumber,
          record.avatarBg ?? null,
          record.avatarPreset ?? null,
          record.role,
          record.model,
          record.enableThinking ? 1 : 0,
          record.promptTokens,
          record.completionTokens,
          record.reasoningTokens,
          record.totalTokens,
          record.usageSource,
          record.ttftMs,
          record.durationMs,
          record.status,
          record.errorMessage ?? null,
          record.presetTag ?? null,
          record.estimatedCostCny,
          0,
          record.createdAt,
          createdDateKey,
        );
    });

    return record;
  }

  public getAnalytics(params: {
    period: AiUsagePeriod;
    offset: number;
    sortBy?: 'tokens' | 'calls' | 'recent';
    search?: string;
    includeMock?: boolean;
    nowMs?: number;
  }): AiAnalyticsResponse {
    const includeMock = params.includeMock !== false;
    const nowMs = params.nowMs ?? Date.now();
    const { startDateKey, endDateKey } = getAnalyticsQueryDateBounds(
      params.period,
      params.offset,
      nowMs,
    );

    const sql = includeMock
      ? `SELECT * FROM ai_usage_logs
         WHERE created_date_key >= ? AND created_date_key <= ?
         ORDER BY created_at DESC, rowid DESC`
      : `SELECT * FROM ai_usage_logs
         WHERE created_date_key >= ? AND created_date_key <= ? AND is_mock = 0
         ORDER BY created_at DESC, rowid DESC`;

    const rows = toPlainRows<AiUsageLogDbRow>(this.db.prepare(sql).all(startDateKey, endDateKey));
    const filteredLogs = rows.map(mapRowToUsageLog);

    return buildAiAnalytics({
      logs: filteredLogs,
      period: params.period,
      offset: params.offset,
      disabledUserIds: this.getDisabledUserIds(),
      sortBy: params.sortBy,
      search: params.search,
      nowMs,
      totalMockCount: this.countMockLogs(),
    });
  }

  public getLogs(params: {
    page?: number;
    pageSize?: number;
    userId?: string;
    status?: AiCallStatus | 'all';
    thinking?: 'all' | 'on' | 'off';
    search?: string;
    includeMock?: boolean;
  }): AiLogsResponse {
    const page = Math.max(1, Math.trunc(params.page ?? 1));
    const pageSize = Math.max(1, Math.min(2000, Math.trunc(params.pageSize ?? 25)));
    const includeMock = params.includeMock !== false;
    const keyword = (params.search ?? '').trim().toLowerCase();

    const conditions: string[] = [];
    const bindParams: Array<string | number> = [];

    if (!includeMock) {
      conditions.push('is_mock = 0');
    }
    if (params.userId) {
      conditions.push('user_id = ?');
      bindParams.push(params.userId);
    }
    if (params.status && params.status !== 'all') {
      conditions.push('status = ?');
      bindParams.push(params.status);
    }
    if (params.thinking === 'on') {
      conditions.push('enable_thinking = 1');
    } else if (params.thinking === 'off') {
      conditions.push('enable_thinking = 0');
    }
    if (keyword) {
      conditions.push(
        "INSTR(LOWER(nickname || ' ' || account || ' ' || model || ' ' || COALESCE(NULLIF(TRIM(preset_tag), ''), '自由提问')), ?) > 0",
      );
      bindParams.push(keyword);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const totalRow = toPlainRow<{ cnt?: number }>(
      this.db.prepare(`SELECT COUNT(*) AS cnt FROM ai_usage_logs ${whereClause}`).get(...bindParams),
    );
    const total = Number(totalRow?.cnt ?? 0);

    const offset = (page - 1) * pageSize;
    const rows = toPlainRows<AiUsageLogDbRow>(
      this.db
        .prepare(
          `SELECT * FROM ai_usage_logs ${whereClause}
           ORDER BY created_at DESC, rowid DESC
           LIMIT ? OFFSET ?`,
        )
        .all(...bindParams, pageSize, offset),
    );

    return {
      total,
      page,
      pageSize,
      logs: rows.map(mapRowToUsageLog),
    };
  }

  public getUserDetail(
    userId: string,
    fallbackUser?: PublicPlayer | null,
    includeMock = true,
    nowMs: number = Date.now(),
  ): AiUserDetailResponse | null {
    const sql = includeMock
      ? 'SELECT * FROM ai_usage_logs WHERE user_id = ? ORDER BY created_at DESC, rowid DESC'
      : 'SELECT * FROM ai_usage_logs WHERE user_id = ? AND is_mock = 0 ORDER BY created_at DESC, rowid DESC';
    const userLogs = toPlainRows<AiUsageLogDbRow>(this.db.prepare(sql).all(userId)).map(
      mapRowToUsageLog,
    );

    const latest = userLogs[0];
    if (!latest && !fallbackUser) return null;

    const userInfo = {
      userId,
      nickname: fallbackUser?.nickname ?? latest!.nickname,
      account: fallbackUser?.account ?? latest!.account,
      jerseyNumber: fallbackUser?.jerseyNumber ?? latest!.jerseyNumber,
      avatarBg: fallbackUser?.avatarBg ?? latest!.avatarBg,
      avatarPreset: fallbackUser?.avatarPreset ?? latest!.avatarPreset,
      role: (fallbackUser?.role ?? latest!.role) as UserRole,
      disabled: this.isUserDisabled(userId),
    };

    return {
      user: userInfo,
      allTime: summarizeUsageLogs(userLogs),
      periods: buildUserPeriodStats(userLogs, nowMs),
      recentLogs: userLogs.slice(0, 60),
    };
  }

  public clearMockLogs(): { removedCount: number } {
    const removedCount = withImmediateTransaction(this.db, () => {
      const res = this.db.prepare('DELETE FROM ai_usage_logs WHERE is_mock = 1').run();
      return Number(res.changes);
    });
    return { removedCount };
  }
}

export const aiStore = new AiStore();
