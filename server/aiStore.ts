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
  summarizeUsageLogs,
  validateAiBaseUrl,
} from '../src/shared/aiAnalytics';
import { DEFAULT_PLAYER_SEEDS } from '../src/shared/scoring';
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

interface EncryptedSecret {
  iv: string;
  authTag: string;
  ciphertext: string;
}

interface AiStoreSchema {
  version: number;
  mockSeedVersion: number;
  bubbleEnabled: boolean;
  dailyCommentPromptsEnabled: boolean;
  encryptedApiKey: EncryptedSecret | null;
  apiKeyMask: string | null;
  baseUrl: string;
  model: string;
  updatedAt: string | null;
  governance: AiGovernanceConfig;
  logs: AiUsageLogRecord[];
}

const AI_STORE_VERSION = 1;
const MOCK_SEED_VERSION = 1;
const MAX_STORED_LOGS = 5000;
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
    const ts = daysAgo === 0
      ? nowMs - ((idx + 1) * 23 * 60 * 1000)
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

export class AiStore {
  private readonly dataDir: string;
  private readonly storeFile: string;
  private readonly keyFile: string;
  private readonly masterKey: Buffer;
  private state: AiStoreSchema;
  private rateBuckets = new Map<string, number[]>();
  private activeStreams = new Map<string, number>();

  constructor(options?: { dataDir?: string; seedMockLogs?: boolean }) {
    this.dataDir = options?.dataDir ? path.resolve(options.dataDir) : DEFAULT_DATA_DIR;
    this.storeFile = path.join(this.dataDir, 'ai-store.json');
    this.keyFile = path.join(this.dataDir, '.ai-master.key');
    this.masterKey = this.loadOrCreateMasterKey();
    this.state = this.loadFromDisk(options?.seedMockLogs !== false);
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

  private createInitialState(seedMockLogs: boolean): AiStoreSchema {
    const governance: AiGovernanceConfig = {
      dailyRequestLimitPerUser: 50,
      dailyTokenLimitPerUser: 0,
      inputPricePerMillionCny: DEFAULT_INPUT_PRICE_PER_MILLION_CNY,
      outputPricePerMillionCny: DEFAULT_OUTPUT_PRICE_PER_MILLION_CNY,
      disabledUserIds: [],
    };
    return {
      version: AI_STORE_VERSION,
      mockSeedVersion: seedMockLogs ? MOCK_SEED_VERSION : 0,
      bubbleEnabled: true,
      dailyCommentPromptsEnabled: true,
      encryptedApiKey: null,
      apiKeyMask: null,
      baseUrl: ENV_DEFAULT_BASE_URL,
      model: ENV_DEFAULT_MODEL,
      updatedAt: null,
      governance,
      logs: seedMockLogs ? createSeedMockLogs(governance) : [],
    };
  }

  private loadFromDisk(seedMockLogs: boolean): AiStoreSchema {
    try {
      if (fs.existsSync(this.storeFile)) {
        const raw = fs.readFileSync(this.storeFile, 'utf8');
        const parsed = JSON.parse(raw) as Partial<AiStoreSchema>;
        const defaults = this.createInitialState(false);
        const governance: AiGovernanceConfig = {
          dailyRequestLimitPerUser:
            typeof parsed.governance?.dailyRequestLimitPerUser === 'number'
              ? Math.max(0, Math.trunc(parsed.governance.dailyRequestLimitPerUser))
              : defaults.governance.dailyRequestLimitPerUser,
          dailyTokenLimitPerUser:
            typeof parsed.governance?.dailyTokenLimitPerUser === 'number'
              ? Math.max(0, Math.trunc(parsed.governance.dailyTokenLimitPerUser))
              : defaults.governance.dailyTokenLimitPerUser,
          inputPricePerMillionCny:
            typeof parsed.governance?.inputPricePerMillionCny === 'number' &&
            parsed.governance.inputPricePerMillionCny >= 0
              ? parsed.governance.inputPricePerMillionCny
              : defaults.governance.inputPricePerMillionCny,
          outputPricePerMillionCny:
            typeof parsed.governance?.outputPricePerMillionCny === 'number' &&
            parsed.governance.outputPricePerMillionCny >= 0
              ? parsed.governance.outputPricePerMillionCny
              : defaults.governance.outputPricePerMillionCny,
          disabledUserIds: Array.isArray(parsed.governance?.disabledUserIds)
            ? Array.from(new Set(parsed.governance.disabledUserIds.filter((id) => typeof id === 'string')))
            : [],
        };

        let scrubbedLegacyContent = false;
        const sanitizedLogs: AiUsageLogRecord[] = Array.isArray(parsed.logs)
          ? parsed.logs.map((entry) => {
              const record = { ...(entry as unknown as Record<string, unknown>) };
              if ('promptPreview' in record) {
                delete record.promptPreview;
                scrubbedLegacyContent = true;
              }
              return record as unknown as AiUsageLogRecord;
            })
          : [];

        const loaded: AiStoreSchema = {
          version: AI_STORE_VERSION,
          mockSeedVersion:
            typeof parsed.mockSeedVersion === 'number' ? parsed.mockSeedVersion : 0,
          bubbleEnabled:
            typeof parsed.bubbleEnabled === 'boolean' ? parsed.bubbleEnabled : true,
          dailyCommentPromptsEnabled:
            typeof parsed.dailyCommentPromptsEnabled === 'boolean'
              ? parsed.dailyCommentPromptsEnabled
              : true,
          encryptedApiKey: parsed.encryptedApiKey ?? null,
          apiKeyMask: typeof parsed.apiKeyMask === 'string' ? parsed.apiKeyMask : null,
          baseUrl:
            typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
              ? parsed.baseUrl.trim()
              : defaults.baseUrl,
          model:
            typeof parsed.model === 'string' && parsed.model.trim()
              ? parsed.model.trim()
              : defaults.model,
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
          governance,
          logs: sanitizedLogs,
        };

        // Ensure API key can still be decrypted; otherwise clear corrupted entry safely
        if (loaded.encryptedApiKey && !this.decryptSecret(loaded.encryptedApiKey)) {
          loaded.encryptedApiKey = null;
          loaded.apiKeyMask = null;
        }
        if (scrubbedLegacyContent) {
          this.state = loaded;
          this.saveToDisk();
        }
        return loaded;
      }
    } catch (err) {
      console.error('Failed to load AI store, recreating clean store:', err);
    }

    const fresh = this.createInitialState(seedMockLogs);
    this.state = fresh;
    this.saveToDisk();
    return fresh;
  }

  private saveToDisk(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmpFile = `${this.storeFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(this.state, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    fs.renameSync(tmpFile, this.storeFile);
  }

  public getDataDir(): string {
    return this.dataDir;
  }

  public isDailyCommentPromptsEnabled(): boolean {
    return this.state.dailyCommentPromptsEnabled;
  }

  public isConfigured(): boolean {
    // loadFromDisk() validates decryptability and updateConfig() only writes valid encrypted non-empty keys
    return Boolean(this.state.encryptedApiKey);
  }

  public getRuntimeCredentials(): { apiKey: string; baseUrl: string; model: string } | null {
    const apiKey = this.decryptSecret(this.state.encryptedApiKey);
    if (!apiKey) return null;
    return {
      apiKey,
      baseUrl: this.state.baseUrl || ENV_DEFAULT_BASE_URL,
      model: this.state.model || ENV_DEFAULT_MODEL,
    };
  }

  public getPublicStatus(userId?: string | null): AiPublicStatus {
    const configured = this.isConfigured();
    const userDisabled = Boolean(
      userId && this.state.governance.disabledUserIds.includes(userId),
    );
    return {
      configured,
      bubbleEnabled: this.state.bubbleEnabled,
      userDisabled,
      model: this.state.model || ENV_DEFAULT_MODEL,
    };
  }

  public getAdminConfig(): AiAdminConfigResponse {
    const configured = this.isConfigured();
    return {
      configured,
      bubbleEnabled: this.state.bubbleEnabled,
      dailyCommentPromptsEnabled: this.state.dailyCommentPromptsEnabled,
      apiKeyMask: configured ? this.state.apiKeyMask : null,
      baseUrl: this.state.baseUrl || ENV_DEFAULT_BASE_URL,
      model: this.state.model || ENV_DEFAULT_MODEL,
      updatedAt: this.state.updatedAt,
      mockLogCount: this.state.logs.filter((l) => l.isMock).length,
      governance: {
        ...this.state.governance,
        disabledUserIds: [...this.state.governance.disabledUserIds],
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
    if (typeof input.bubbleEnabled === 'boolean') {
      this.state.bubbleEnabled = input.bubbleEnabled;
    }
    if (typeof input.dailyCommentPromptsEnabled === 'boolean') {
      this.state.dailyCommentPromptsEnabled = input.dailyCommentPromptsEnabled;
    }
    if (input.baseUrl !== undefined) {
      const check = validateAiBaseUrl(input.baseUrl);
      if (!check.ok) {
        return { ok: false, error: check.error };
      }
      this.state.baseUrl = check.url;
    }

    if (input.model !== undefined) {
      const cleanModel = input.model.trim();
      if (!cleanModel || cleanModel.length > 80 || !/^[A-Za-z0-9._:/-]+$/.test(cleanModel)) {
        return { ok: false, error: '模型名称格式无效（仅支持字母、数字及 . _ - / :）' };
      }
      this.state.model = cleanModel;
    }

    if (input.clearApiKey) {
      this.state.encryptedApiKey = null;
      this.state.apiKeyMask = null;
    } else if (input.apiKey !== undefined) {
      const cleanKey = input.apiKey.trim();
      if (cleanKey.length > 0) {
        if (cleanKey.length < 8 || cleanKey.length > 256 || /\s/.test(cleanKey)) {
          return { ok: false, error: 'API Key 格式无效（长度需在 8-256 字符且不能含空格）' };
        }
        this.state.encryptedApiKey = this.encryptSecret(cleanKey);
        this.state.apiKeyMask = maskApiKey(cleanKey);
      }
    }

    if (input.dailyRequestLimitPerUser !== undefined) {
      const n = Number(input.dailyRequestLimitPerUser);
      if (!Number.isFinite(n) || n < 0 || n > 10_000) {
        return { ok: false, error: '单人每日次数上限需在 0 - 10000 之间（0 表示不限）' };
      }
      this.state.governance.dailyRequestLimitPerUser = Math.trunc(n);
    }

    if (input.dailyTokenLimitPerUser !== undefined) {
      const n = Number(input.dailyTokenLimitPerUser);
      if (!Number.isFinite(n) || n < 0 || n > 50_000_000) {
        return { ok: false, error: '单人每日 Token 上限数值无效（0 表示不限）' };
      }
      this.state.governance.dailyTokenLimitPerUser = Math.trunc(n);
    }

    if (input.inputPricePerMillionCny !== undefined) {
      const n = Number(input.inputPricePerMillionCny);
      if (!Number.isFinite(n) || n < 0 || n > 1000) {
        return { ok: false, error: '输入单价需在 0 - 1000 元/百万Token 之间' };
      }
      this.state.governance.inputPricePerMillionCny = Math.round(n * 1000) / 1000;
    }

    if (input.outputPricePerMillionCny !== undefined) {
      const n = Number(input.outputPricePerMillionCny);
      if (!Number.isFinite(n) || n < 0 || n > 1000) {
        return { ok: false, error: '输出单价需在 0 - 1000 元/百万Token 之间' };
      }
      this.state.governance.outputPricePerMillionCny = Math.round(n * 1000) / 1000;
    }

    this.state.updatedAt = new Date().toISOString();
    this.saveToDisk();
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
    const set = new Set(this.state.governance.disabledUserIds);
    if (disabled) {
      set.add(targetUserId);
    } else {
      set.delete(targetUserId);
    }
    this.state.governance.disabledUserIds = Array.from(set);
    this.saveToDisk();
    return {
      ok: true,
      disabled,
      disabledUserIds: [...this.state.governance.disabledUserIds],
    };
  }

  public setUsersAiDisabledBatch(
    targets: Array<{ userId: string; role?: UserRole }>,
    disabled: boolean,
  ): { ok: true; disabled: boolean; updatedCount: number; disabledUserIds: string[] } {
    const set = new Set(this.state.governance.disabledUserIds);
    let updatedCount = 0;

    for (const target of targets) {
      if (!target.userId) continue;
      if (target.role === 'super_admin' && disabled) continue;
      if (disabled) {
        if (!set.has(target.userId)) {
          set.add(target.userId);
          updatedCount += 1;
        }
      } else if (set.delete(target.userId)) {
        updatedCount += 1;
      }
    }

    this.state.governance.disabledUserIds = Array.from(set);
    this.saveToDisk();
    return {
      ok: true,
      disabled,
      updatedCount,
      disabledUserIds: [...this.state.governance.disabledUserIds],
    };
  }

  public checkUserCanAccessAi(
    user: PublicPlayer,
  ): { ok: true } | { ok: false; status: number; error: string } {
    if (!this.state.bubbleEnabled && user.role !== 'super_admin') {
      return { ok: false, status: 403, error: '系统超管已暂时关闭全站 AI 助手入口' };
    }

    if (!this.isConfigured()) {
      return { ok: false, status: 503, error: '系统超管尚未配置 AI 模型密钥，AI 助手暂未启用' };
    }

    if (
      user.role !== 'super_admin' &&
      this.state.governance.disabledUserIds.includes(user.id)
    ) {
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
      const todayKey = getShanghaiDateParts(nowMs).dateKey;
      const todayRealLogs = this.state.logs.filter(
        (l) =>
          !l.isMock &&
          l.userId === user.id &&
          l.status !== 'error' &&
          getShanghaiDateParts(l.createdAt).dateKey === todayKey,
      );

      if (
        this.state.governance.dailyRequestLimitPerUser > 0 &&
        todayRealLogs.length >= this.state.governance.dailyRequestLimitPerUser
      ) {
        return {
          ok: false,
          status: 429,
          error: `您今日 AI 对话次数已达上限（${this.state.governance.dailyRequestLimitPerUser} 次/日），明天零点恢复`,
        };
      }

      if (this.state.governance.dailyTokenLimitPerUser > 0) {
        const usedTokens = todayRealLogs.reduce((sum, l) => sum + l.totalTokens, 0);
        if (usedTokens >= this.state.governance.dailyTokenLimitPerUser) {
          return {
            ok: false,
            status: 429,
            error: `您今日 AI Token 用量已达上限（${this.state.governance.dailyTokenLimitPerUser.toLocaleString()}），明天零点恢复`,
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
    const promptTokens = Math.max(0, Math.trunc(input.promptTokens));
    const completionTokens = Math.max(0, Math.trunc(input.completionTokens));
    const reasoningTokens = Math.max(0, Math.trunc(input.reasoningTokens));
    const totalTokens =
      input.totalTokens !== undefined && input.totalTokens >= 0
        ? Math.trunc(input.totalTokens)
        : promptTokens + completionTokens;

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
      estimatedCostCny: computeEstimatedCostCny(promptTokens, completionTokens, this.state.governance),
      isMock: false,
      createdAt: input.createdAt ?? new Date().toISOString(),
    };

    this.state.logs.unshift(record);
    if (this.state.logs.length > MAX_STORED_LOGS) {
      this.state.logs = this.state.logs.slice(0, MAX_STORED_LOGS);
    }
    this.saveToDisk();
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
    const filteredLogs = includeMock
      ? this.state.logs
      : this.state.logs.filter((l) => !l.isMock);

    return buildAiAnalytics({
      logs: filteredLogs,
      period: params.period,
      offset: params.offset,
      disabledUserIds: this.state.governance.disabledUserIds,
      sortBy: params.sortBy,
      search: params.search,
      nowMs: params.nowMs,
      totalMockCount: this.state.logs.filter((l) => l.isMock).length,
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

    const filtered = this.state.logs.filter((log) => {
      if (!includeMock && log.isMock) return false;
      if (params.userId && log.userId !== params.userId) return false;
      if (params.status && params.status !== 'all' && log.status !== params.status) return false;
      if (params.thinking === 'on' && !log.enableThinking) return false;
      if (params.thinking === 'off' && log.enableThinking) return false;
      if (keyword) {
        const hay = `${log.nickname} ${log.account} ${log.model} ${log.presetTag ?? '自由提问'}`.toLowerCase();
        if (!hay.includes(keyword)) return false;
      }
      return true;
    });

    const start = (page - 1) * pageSize;
    return {
      total: filtered.length,
      page,
      pageSize,
      logs: filtered.slice(start, start + pageSize),
    };
  }

  public getUserDetail(
    userId: string,
    fallbackUser?: PublicPlayer | null,
    includeMock = true,
    nowMs: number = Date.now(),
  ): AiUserDetailResponse | null {
    const userLogs = this.state.logs.filter(
      (l) => l.userId === userId && (includeMock || !l.isMock),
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
      disabled: this.state.governance.disabledUserIds.includes(userId),
    };

    return {
      user: userInfo,
      allTime: summarizeUsageLogs(userLogs),
      periods: buildUserPeriodStats(userLogs, nowMs),
      recentLogs: userLogs.slice(0, 60),
    };
  }

  public clearMockLogs(): { removedCount: number } {
    const before = this.state.logs.length;
    this.state.logs = this.state.logs.filter((l) => !l.isMock);
    const removedCount = before - this.state.logs.length;
    if (removedCount > 0) {
      this.saveToDisk();
    }
    return { removedCount };
  }
}

export const aiStore = new AiStore();
