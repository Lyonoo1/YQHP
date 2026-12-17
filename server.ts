import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { createServer as createViteServer } from 'vite';
import OpenAI from 'openai';
import {
  LoginRateLimiter,
  RegisterRateLimiter,
  SESSION_TOKEN_HEADER,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  isSameOriginOrCustomHeader,
  parseCookieValue,
} from './server/session';
import { aiBannedPhrasesStore } from './server/aiBannedPhrases';
import { AiCommentAssistService } from './server/aiCommentAssist';
import { buildParkScoutSystemPrompt } from './server/aiContext';
import { AiLeaderboardDigestService } from './server/aiLeaderboardDigest';
import { aiStore as defaultAiStore, type AiStore } from './server/aiStore';
import { AiSuggestionService } from './server/aiSuggestions';
import { extractChunkWebSearchHit, shouldAllowChatWebSearch } from './server/aiWebSearch';
import { analyticsStore as defaultAnalyticsStore, AnalyticsStore } from './server/analyticsStore';
import { DailyCommentPromptService } from './server/dailyCommentPrompts';
import { store as defaultStore, ParkHupuStore } from './server/store';
import { AvatarUploadRateLimiter } from './server/avatarStore';
import { HighlightsMediaStore } from './server/highlightsMediaStore';
import { HighlightsStore } from './server/highlightsStore';
import { registerHighlightMediaRoutes, registerHighlightRoutes } from './server/routes/highlights';
import { registerSiteStorageRoutes } from './server/routes/siteStorage';
import { registerStickerRoutes } from './server/routes/stickers';
import { SiteStorageService } from './server/siteStorageService';
import { StickerStore } from './server/stickerStore';
import { TempPosterStore } from './server/tempPosterStore';
import { detectInstallEnvironment } from './src/lib/pwaInstall';
import { estimateTokenCount } from './src/shared/aiAnalytics';
import {
  AVATAR_ALLOWED_MIME_TYPES,
  AVATAR_MAX_BYTES,
  UPLOADED_AVATAR_FILENAME_RE,
  formatAvatarFileSize,
} from './src/shared/avatarRules';
import {
  COMMENT_IMAGE_ALLOWED_MIME_TYPES,
  COMMENT_IMAGE_MAX_BYTES,
  UPLOADED_COMMENT_IMAGE_FILENAME_RE,
  formatCommentImageSize,
} from './src/shared/commentImageRules';
import {
  isAdminRole,
  isStarterTeamSlot,
  normalizeAccount,
  type RoomRepositionTarget,
} from './src/shared/scoring';
import { isAdminPage } from './src/shared/trackEvents';
import {
  SITE_FEATURE_FLAG_KEYS,
  type AiCallStatus,
  type AiUsagePeriod,
  type AnalyticsMemberProfile,
  type CommentImageRecord,
  type DiningCostMode,
  type PublicPlayer,
  type RoomGroupingMode,
  type RoomMode,
  type RoomStatus,
  type RoomTeamSlot,
  type SiteFeatureFlagKey,
  type SiteFeatureFlags,
  type SummaryDigestKind,
  type TrackEnv,
  type TrackPeriod,
  type TrackRoleFilter,
  type UserRole,
  type WeeklyVoteCategory,
} from './src/shared/types';

interface AuthedRequest extends Request {
  user?: PublicPlayer | null;
  authToken?: string;
  authViaCookie?: boolean;
  clientId?: string;
}

const SKIP_SLIDING_REFRESH_PATHS = new Set([
  '/auth/logout',
  '/auth/login',
  '/auth/dev-quick-login',
  '/auth/register',
  '/presence/leave',
  '/track',
]);

const TRACK_HEADER_ID_RE = /^[A-Za-z0-9_.:-]{4,128}$/;
const TRACK_HEADER_PAGE_RE = /^[A-Za-z0-9_.:/-]{1,100}$/;

function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  return header.slice(7).trim() || undefined;
}

function readSingleHeader(req: Request, name: string): string | undefined {
  const raw = req.headers[name.toLowerCase()];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed || undefined;
  }
  if (Array.isArray(raw) && typeof raw[0] === 'string') {
    const trimmed = raw[0].trim();
    return trimmed || undefined;
  }
  return undefined;
}

function parseAnalyticsQueryParams(req: Request): {
  period: TrackPeriod;
  offset: number;
  role: TrackRoleFilter;
} {
  const rawPeriod = String(req.query.period ?? 'daily');
  const period: TrackPeriod =
    rawPeriod === 'weekly' || rawPeriod === 'monthly' ? rawPeriod : 'daily';

  const rawOffsetVal = req.query.offset;
  const parsedNum =
    typeof rawOffsetVal === 'string' && rawOffsetVal.trim() !== ''
      ? Number(rawOffsetVal)
      : Number.NaN;
  const intOffset = Number.isFinite(parsedNum) ? Math.trunc(parsedNum) : 0;
  const offset = Math.max(-120, Math.min(0, intOffset));

  const rawRole = String(req.query.role ?? 'all');
  const role: TrackRoleFilter =
    rawRole === 'player' ||
    rawRole === 'spectator' ||
    rawRole === 'admin' ||
    rawRole === 'anonymous'
      ? rawRole
      : 'all';

  return { period, offset, role };
}

function extractClientId(req: Request): string | undefined {
  const rawHeader = req.headers['x-client-id'];
  const headerVal = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const queryVal = typeof req.query.clientId === 'string' ? req.query.clientId : undefined;
  const bodyVal =
    req.body && typeof req.body === 'object' && typeof (req.body as { clientId?: unknown }).clientId === 'string'
      ? (req.body as { clientId: string }).clientId
      : undefined;
  const candidate = (headerVal ?? bodyVal ?? queryVal ?? '').trim();
  if (/^[A-Za-z0-9_-]{6,64}$/.test(candidate)) {
    return candidate;
  }
  return undefined;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return proto === 'https';
}

function createAttachUserMiddleware(store: ParkHupuStore) {
  return function attachUser(req: AuthedRequest, res: Response, next: NextFunction): void {
    const bearerToken = extractBearerToken(req);
    const cookieToken = parseCookieValue(req.headers.cookie);

    let resolved = bearerToken ? store.resolveSession(bearerToken) : null;
    let activeToken = resolved ? bearerToken : undefined;
    let authViaCookie = false;
    let fellBackToCookie = false;

    if (!resolved && cookieToken) {
      resolved = store.resolveSession(cookieToken);
      if (resolved) {
        activeToken = cookieToken;
        authViaCookie = true;
        fellBackToCookie = Boolean(bearerToken);
      }
    }

    req.authToken = activeToken ?? bearerToken ?? cookieToken;
    req.authViaCookie = resolved ? authViaCookie : Boolean(!bearerToken && cookieToken);
    req.user = resolved?.user ?? null;
    req.clientId = extractClientId(req) ?? (req.ip ? `ip_${req.ip}` : undefined);

    if (resolved && !SKIP_SLIDING_REFRESH_PATHS.has(req.path)) {
      if (resolved.refreshedToken) {
        res.setHeader(
          'Set-Cookie',
          buildSessionCookieHeader(resolved.refreshedToken, { isHttps: isHttpsRequest(req) }),
        );
        res.setHeader(SESSION_TOKEN_HEADER, resolved.refreshedToken);
        req.authToken = resolved.refreshedToken;
      } else if (fellBackToCookie && activeToken) {
        // Stale in-memory Bearer token fell back to a valid cookie; sync the valid token back to client
        res.setHeader(SESSION_TOKEN_HEADER, activeToken);
      }
    }

    if (req.path !== '/presence/leave' && req.path !== '/track') {
      store.touchPresence(req.user?.id, req.clientId);
    }
    next();
  };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: '登录状态已过期，请重新登录' });
    return;
  }
  const method = req.method.toUpperCase();
  if (
    req.authViaCookie &&
    (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE')
  ) {
    const validCsrf = isSameOriginOrCustomHeader({
      xRequestedWith:
        typeof req.headers['x-requested-with'] === 'string'
          ? req.headers['x-requested-with']
          : undefined,
      origin: typeof req.headers.origin === 'string' ? req.headers.origin : undefined,
      host: typeof req.headers.host === 'string' ? req.headers.host : undefined,
      forwardedHost:
        typeof req.headers['x-forwarded-host'] === 'string'
          ? req.headers['x-forwarded-host']
          : undefined,
    });
    if (!validCsrf) {
      res.status(403).json({ error: '请求来源校验失败，请刷新页面后重试' });
      return;
    }
  }
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || !isAdminRole(req.user.role)) {
    res.status(403).json({ error: '仅管理员可执行此操作' });
    return;
  }
  next();
}

function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'super_admin') {
    res.status(403).json({ error: '仅系统超级管理员可执行此操作' });
    return;
  }
  next();
}

function sanitizeAiErrorMessage(err: unknown): string {
  const status =
    err && typeof err === 'object' && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : undefined;
  const raw = err instanceof Error ? err.message : String(err ?? '模型服务调用异常');
  // Never echo potential bearer/API keys back to clients
  const redacted = raw.replace(/sk-[A-Za-z0-9._-]+/gi, 'sk-****');
  if (status === 401 || status === 403 || /401|403|unauthorized|invalid.*api.?key|authentication|incorrect api key/i.test(redacted)) {
    return '模型 API Key 无效或无权访问该模型，请联系超管在「AI 中心与监控」核对密钥';
  }
  if (status === 404 || /404|model.*not found|not_found/i.test(redacted)) {
    return '模型名称或接口地址不存在，请联系超管核对 Base URL 与模型名称';
  }
  if (status === 429 || /429|rate.?limit|quota|insufficient_quota|arrearage/i.test(redacted)) {
    return '模型接口调用频次或账户额度受限，请稍后再试';
  }
  if (/timeout|timed out|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|Connection error/i.test(redacted)) {
    return '连接模型接口超时或网络不可达，请检查接口地址配置';
  }
  return redacted.slice(0, 140) || '模型服务暂时不可用，请稍后重试';
}

function normalizeBasePath(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed === '/') return '';
  return `/${trimmed.replace(/^\/+|\/+$/g, '')}`;
}

export interface CreateAppServerOptions {
  store?: ParkHupuStore;
  analyticsStore?: AnalyticsStore;
  aiStore?: AiStore;
  highlightsMediaStore?: HighlightsMediaStore;
  enableBackgroundServices?: boolean;
  includeFrontendMiddleware?: boolean;
  basePath?: string;
}

export async function createAppServer(options: CreateAppServerOptions = {}) {
  const store = options.store ?? defaultStore;
  const analyticsStore = options.analyticsStore ?? defaultAnalyticsStore;
  const aiStore = options.aiStore ?? defaultAiStore;
  const highlightsMediaStore =
    options.highlightsMediaStore ??
    new HighlightsMediaStore(store.getSqliteDb(), store.getDataDir());
  const highlightsStore = new HighlightsStore(store, highlightsMediaStore);
  const stickerStore = new StickerStore(store.getSqliteDb(), store.getCommentImageStore());
  const siteStorageService = new SiteStorageService(
    store.getSqliteDb(),
    store.getDataDir(),
    highlightsMediaStore,
  );
  const enableBackgroundServices = options.enableBackgroundServices === true;
  const includeFrontendMiddleware = options.includeFrontendMiddleware === true;

  const app = express();
  app.set('trust proxy', 1);
  const BASE_PATH = normalizeBasePath(options.basePath ?? process.env.BASE_PATH);

  app.use(express.json({ limit: '100kb' }));

  const router = express.Router();
  const tempPosterStore = new TempPosterStore();
  const attachUser = createAttachUserMiddleware(store);

  const recordBusinessEvent = (
    req: AuthedRequest,
    event: string,
    props?: Record<string, string | number | boolean>,
    userOverride?: PublicPlayer | null,
  ): void => {
    try {
      const rawDeviceId = readSingleHeader(req, 'x-device-id');
      const rawSessionId = readSingleHeader(req, 'x-session-id');
      const rawPage = readSingleHeader(req, 'x-track-page');

      const deviceId =
        rawDeviceId && TRACK_HEADER_ID_RE.test(rawDeviceId) ? rawDeviceId : undefined;
      const sessionId =
        rawSessionId && TRACK_HEADER_ID_RE.test(rawSessionId) ? rawSessionId : undefined;
      const page = rawPage && TRACK_HEADER_PAGE_RE.test(rawPage) ? rawPage : undefined;

      const userAgent = readSingleHeader(req, 'user-agent') ?? '';
      const parsedEnv = detectInstallEnvironment({ userAgent, isStandalone: false });
      const env: TrackEnv = {
        standalone: parsedEnv.isStandalone,
        os: parsedEnv.platform,
        browser: parsedEnv.browser,
        in_wechat: parsedEnv.browser === 'wechat',
        viewport: '',
      };

      analyticsStore.recordServerEvent({
        event,
        user: userOverride !== undefined ? userOverride : (req.user ?? null),
        deviceId,
        sessionId,
        page,
        props,
        env,
      });
    } catch {
      // Never let analytics failure interrupt business requests
    }
  };

  // Temporary in-memory PNG poster hosting for WeChat native imagePreview forwarding.
  // Registered before attachUser so WeChat's image fetcher does not inflate online presence.
  router.post(
    '/api/posters/temp',
    express.raw({ type: 'image/png', limit: '4mb' }),
    (req: Request, res: Response) => {
      const validOrigin = isSameOriginOrCustomHeader({
        xRequestedWith:
          typeof req.headers['x-requested-with'] === 'string'
            ? req.headers['x-requested-with']
            : undefined,
        origin: typeof req.headers.origin === 'string' ? req.headers.origin : undefined,
        host: typeof req.headers.host === 'string' ? req.headers.host : undefined,
        forwardedHost:
          typeof req.headers['x-forwarded-host'] === 'string'
            ? req.headers['x-forwarded-host']
            : undefined,
      });
      if (!validOrigin) {
        res.status(403).json({ error: '请求来源校验失败' });
        return;
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: '请上传有效的 PNG 海报' });
        return;
      }
      try {
        const stored = tempPosterStore.save(req.body);
        res.status(201).json({
          id: stored.id,
          path: `/api/posters/temp/${stored.id}.png`,
          expiresInMs: stored.ttlMs,
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message || '海报上传失败' });
      }
    },
  );

  router.get('/api/posters/temp/:id.png', (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    const pngBuffer = tempPosterStore.get(id);
    if (!pngBuffer) {
      res.status(404).send('Not Found');
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(pngBuffer);
  });

  // Uploaded user avatar serving (registered before attachUser so <img> fetches do not inflate online presence)
  router.get('/api/avatars/:filename', (req: Request, res: Response) => {
    const filename = String(req.params.filename ?? '').trim().toLowerCase();
    if (!UPLOADED_AVATAR_FILENAME_RE.test(filename)) {
      res.status(404).send('Not Found');
      return;
    }
    const avatar = store.readUploadedAvatar(filename);
    if (!avatar) {
      res.status(404).send('Not Found');
      return;
    }
    res.setHeader('Content-Type', avatar.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(avatar.buffer);
  });

  // Uploaded comment/reply image & sticker streaming (before attachUser, with ETag/304 & zero readFileSync blocking)
  const handleCommentImageStream = (req: Request, res: Response) => {
    const filename = String(req.params.filename ?? '').trim().toLowerCase();
    if (!UPLOADED_COMMENT_IMAGE_FILENAME_RE.test(filename)) {
      res.status(404).send('Not Found');
      return;
    }
    store.getCommentImageStore().streamToResponse(filename, req, res);
  };
  router.get('/api/comment-images/:filename', handleCommentImageStream);
  router.head('/api/comment-images/:filename', handleCommentImageStream);

  // Highlights media streaming (registered before attachUser so Range/media requests do not inflate online presence)
  registerHighlightMediaRoutes(router, highlightsMediaStore);

  // Lightweight gzip compression for JSON API responses >= 1KB (preserves Express ETag / 304)
  router.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
    if (!/\bgzip\b/i.test(acceptEncoding)) {
      next();
      return;
    }
    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.headersSent || res.getHeader('Content-Encoding')) {
        return originalJson(body);
      }
      const serialized = JSON.stringify(body);
      if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') < 1024) {
        return originalJson(body);
      }
      const compressed = zlib.gzipSync(serialized, { level: 4 });
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.vary('Accept-Encoding');
      return res.send(compressed);
    }) as Response['json'];
    next();
  });
  router.use('/api', attachUser);

  // Bootstrap all daily data + current user (no-cache triggers If-None-Match 304 validation via Express weak ETag)
  router.get('/api/bootstrap', (req: AuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.json(store.getBootstrap(req.user ?? null));
  });

  // Weekly permanent archive routes
  router.get('/api/archives', (_req: AuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.json({ archives: store.listWeeklyArchives() });
  });

  router.get('/api/archives/:weekKey', (req: AuthedRequest, res: Response) => {
    const weekKey = String(req.params.weekKey ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekKey)) {
      res.status(400).json({ error: '无效的周榜日期格式' });
      return;
    }
    const archive = store.getWeeklyArchive(weekKey);
    if (!archive) {
      res.status(404).json({ error: '未找到该周历史榜单' });
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.json(archive);
  });

  // Presence leave notification when closing tab
  router.post('/api/presence/leave', (req: AuthedRequest, res: Response) => {
    const onlineCount = store.leavePresence(req.user?.id, req.clientId);
    res.json({ ok: true, onlineCount });
  });

  // Client batch analytics tracking (supports application/json and sendBeacon text/plain)
  const trackTextParser = express.text({
    type: 'text/plain',
    limit: '150kb',
  });

  router.post(
    '/api/track',
    (req: AuthedRequest, res: Response, next: NextFunction) => {
      trackTextParser(req, res, (err?: unknown) => {
        if (err) {
          const code =
            err && typeof err === 'object' && 'type' in err
              ? String((err as { type?: unknown }).type)
              : '';
          if (code === 'entity.too.large') {
            res.status(413).json({ error: '埋点上报数据体积过大' });
            return;
          }
          res.status(400).json({ error: '埋点请求体格式无效' });
          return;
        }
        next();
      });
    },
    (req: AuthedRequest, res: Response) => {
      const validOrigin = isSameOriginOrCustomHeader({
        xRequestedWith:
          typeof req.headers['x-requested-with'] === 'string'
            ? req.headers['x-requested-with']
            : undefined,
        origin: typeof req.headers.origin === 'string' ? req.headers.origin : undefined,
        host: typeof req.headers.host === 'string' ? req.headers.host : undefined,
        forwardedHost:
          typeof req.headers['x-forwarded-host'] === 'string'
            ? req.headers['x-forwarded-host']
            : undefined,
      });
      if (!validOrigin) {
        res.status(403).json({ error: '请求来源校验失败' });
        return;
      }

      let parsedBody: unknown = req.body;
      if (typeof parsedBody === 'string') {
        const trimmed = parsedBody.trim();
        if (!trimmed) {
          res.status(400).json({ error: '事件列表格式无效' });
          return;
        }
        try {
          parsedBody = JSON.parse(trimmed) as unknown;
        } catch {
          res.status(400).json({ error: '埋点请求体 JSON 格式无效' });
          return;
        }
      }

      const rawEvents =
        parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)
          ? (parsedBody as { events?: unknown }).events
          : undefined;

      const result = analyticsStore.ingestClientBatch(rawEvents, {
        user: req.user ?? null,
      });

      if (!result.ok) {
        res.status(result.status).json({
          error: result.error,
          ...(result.disabled ? { disabled: true } : {}),
        });
        return;
      }

      res.json({
        ok: true,
        accepted: result.accepted,
        dropped: result.dropped,
        rateLimited: result.rateLimited,
      });
    },
  );

  const loginRateLimiter = new LoginRateLimiter();
  const registerRateLimiter = new RegisterRateLimiter({ maxPerWindow: 10, windowMs: 60 * 60 * 1000 });
  const avatarUploadRateLimiter = new AvatarUploadRateLimiter({
    maxPerWindow: 15,
    windowMs: 10 * 60 * 1000,
  });
  const commentImageUploadRateLimiter = new AvatarUploadRateLimiter({
    maxPerWindow: 30,
    windowMs: 10 * 60 * 1000,
  });
  const highlightUploadRateLimiter = new AvatarUploadRateLimiter({
    maxPerWindow: 40,
    windowMs: 10 * 60 * 1000,
  });
  registerHighlightRoutes(router, {
    highlightsStore,
    mediaStore: highlightsMediaStore,
    requireAuth,
    requireAdmin,
    requireSuperAdmin,
    recordBusinessEvent,
    uploadRateLimiter: highlightUploadRateLimiter,
  });
  registerStickerRoutes(router, { stickerStore, requireAuth });
  registerSiteStorageRoutes(router, { siteStorageService, requireAuth, requireSuperAdmin });

  let rateLimiterPruneTimer: ReturnType<typeof setInterval> | null = null;
  let highlightOrphanCleanupTimer: ReturnType<typeof setInterval> | null = null;
  if (enableBackgroundServices) {
    rateLimiterPruneTimer = setInterval(() => {
      loginRateLimiter.prune();
      registerRateLimiter.prune();
      avatarUploadRateLimiter.prune();
      commentImageUploadRateLimiter.prune();
      highlightUploadRateLimiter.prune();
    }, 5 * 60_000);
    rateLimiterPruneTimer.unref?.();

    highlightsMediaStore.cleanupOrphans();
    highlightOrphanCleanupTimer = setInterval(() => {
      highlightsMediaStore.cleanupOrphans();
    }, 30 * 60_000);
    highlightOrphanCleanupTimer.unref?.();
  }

  // Auth routes
  router.post('/api/auth/login', (req: AuthedRequest, res: Response) => {
    const { account, password } = req.body ?? {};
    const rawAccount = String(account ?? '');
    const normalizedAcc = normalizeAccount(rawAccount);
    const rateKey = `${req.ip || 'unknown'}:${normalizedAcc || '_'}`;
    const limitStatus = loginRateLimiter.check(rateKey);
    if (!limitStatus.allowed) {
      res.status(429).json({
        error: `登录失败次数过多，请 ${limitStatus.retryAfterSeconds} 秒后再试`,
      });
      return;
    }

    const result = store.login(rawAccount, String(password ?? ''));
    if (!result.ok) {
      if (normalizedAcc && String(password ?? '')) {
        const failure = loginRateLimiter.recordFailure(rateKey);
        if (failure.locked) {
          res.status(429).json({
            error: `密码连续输错次数过多，已暂时锁定 ${Math.ceil(failure.retryAfterSeconds / 60)} 分钟`,
          });
          return;
        }
      }
      res.status(401).json({ error: result.error });
      return;
    }

    loginRateLimiter.clear(rateKey);
    store.touchPresence(result.user.id, req.clientId);
    recordBusinessEvent(req, 'auth_login', { method: 'password' }, result.user);
    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(result.token, { isHttps: isHttpsRequest(req) }),
    );
    res.json({ token: result.token, user: result.user });
  });

  if (process.env.NODE_ENV !== 'production') {
    router.post('/api/auth/dev-quick-login', (req: AuthedRequest, res: Response) => {
      const validOrigin = isSameOriginOrCustomHeader({
        xRequestedWith:
          typeof req.headers['x-requested-with'] === 'string'
            ? req.headers['x-requested-with']
            : undefined,
        origin: typeof req.headers.origin === 'string' ? req.headers.origin : undefined,
        host: typeof req.headers.host === 'string' ? req.headers.host : undefined,
        forwardedHost:
          typeof req.headers['x-forwarded-host'] === 'string'
            ? req.headers['x-forwarded-host']
            : undefined,
      });
      if (!validOrigin) {
        res.status(403).json({ error: '请求来源校验失败，请在开发预览页内使用一键登录' });
        return;
      }
      const rawRole = req.body?.role;
      const role = rawRole === 'super_admin' ? 'super_admin' : rawRole === 'player' ? 'player' : null;
      if (!role) {
        res.status(400).json({ error: '无效的测试角色（仅支持 super_admin / player）' });
        return;
      }
      const result = store.devQuickLogin(role);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      store.touchPresence(result.user.id, req.clientId);
      recordBusinessEvent(req, 'auth_login', { method: 'dev_quick_login', role }, result.user);
      res.setHeader(
        'Set-Cookie',
        buildSessionCookieHeader(result.token, { isHttps: isHttpsRequest(req) }),
      );
      res.json({
        token: result.token,
        user: result.user,
        bootstrap: store.getBootstrap(result.user),
      });
    });
  }

  router.post('/api/auth/register', (req: AuthedRequest, res: Response) => {
    const ip = req.ip || 'unknown';
    const limitCheck = registerRateLimiter.checkAndRecord(ip);
    if (!limitCheck.allowed) {
      res.setHeader('Retry-After', String(limitCheck.retryAfterSeconds));
      res.status(429).json({
        error: `当前网络注册过于频繁，请 ${Math.ceil(limitCheck.retryAfterSeconds / 60)} 分钟后再试`,
      });
      return;
    }
    const { nickname, account, password, registerAs, avatarBg, avatarPreset } = req.body ?? {};
    const result = store.register({
      nickname: String(nickname ?? ''),
      account: String(account ?? ''),
      password: String(password ?? ''),
      registerAs: registerAs === 'spectator' ? 'spectator' : 'player',
      avatarBg: typeof avatarBg === 'string' ? avatarBg : undefined,
      avatarPreset: typeof avatarPreset === 'string' ? avatarPreset : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    store.touchPresence(result.user.id, req.clientId);
    recordBusinessEvent(
      req,
      'auth_register',
      { role: result.user.role ?? 'player' },
      result.user,
    );
    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(result.token, { isHttps: isHttpsRequest(req) }),
    );
    res.status(201).json({ token: result.token, user: result.user });
  });

  router.post('/api/auth/switch-to-player', requireAuth, (req: AuthedRequest, res: Response) => {
    const result = store.switchToPlayer(req.user!);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(store.getBootstrap(result.user));
  });

  router.post('/api/auth/logout', (req: AuthedRequest, res: Response) => {
    if (req.user) {
      store.leavePresence(req.user.id, undefined);
      store.touchPresence(null, req.clientId);
      recordBusinessEvent(req, 'auth_logout', undefined, req.user);
    }
    store.deleteSession(req.authToken);
    res.setHeader('Set-Cookie', buildClearSessionCookieHeader(isHttpsRequest(req)));
    res.json({ ok: true });
  });

  router.patch('/api/auth/profile', requireAuth, (req: AuthedRequest, res: Response) => {
    const { nickname, account, currentPassword, password, jerseyNumber, avatarBg, avatarPreset } =
      req.body ?? {};
    const result = store.updateProfile(req.user!, {
      nickname: typeof nickname === 'string' ? nickname : undefined,
      account: typeof account === 'string' ? account : undefined,
      currentPassword: typeof currentPassword === 'string' ? currentPassword : undefined,
      password: typeof password === 'string' ? password : undefined,
      jerseyNumber: typeof jerseyNumber === 'string' ? jerseyNumber : undefined,
      avatarBg: typeof avatarBg === 'string' ? avatarBg : undefined,
      avatarPreset: typeof avatarPreset === 'string' ? avatarPreset : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    recordBusinessEvent(req, 'profile_edit', undefined, result.user);
    const payload = store.getBootstrap(result.user);
    if (result.token) {
      res.setHeader(
        'Set-Cookie',
        buildSessionCookieHeader(result.token, { isHttps: isHttpsRequest(req) }),
      );
      res.setHeader(SESSION_TOKEN_HEADER, result.token);
      res.json({ ...payload, token: result.token });
      return;
    }
    res.json(payload);
  });

  // Custom avatar upload (authenticated, rate-limited, strict magic-byte/size/dimension validation)
  const avatarRawParser = express.raw({
    type: [...AVATAR_ALLOWED_MIME_TYPES],
    limit: AVATAR_MAX_BYTES,
  });

  router.post(
    '/api/auth/avatar',
    requireAuth,
    (req: AuthedRequest, res: Response, next: NextFunction) => {
      avatarRawParser(req, res, (err?: unknown) => {
        if (err) {
          const code =
            err && typeof err === 'object' && 'type' in err
              ? String((err as { type?: unknown }).type)
              : '';
          if (code === 'entity.too.large') {
            res.status(413).json({
              error: `头像大小不能超过 ${formatAvatarFileSize(AVATAR_MAX_BYTES)}，请压缩或更换图片后重试`,
            });
            return;
          }
          res.status(400).json({ error: '头像文件读取失败，请重新选择有效图片' });
          return;
        }
        next();
      });
    },
    (req: AuthedRequest, res: Response) => {
      const rateKey = `avatar:${req.user!.id}`;
      const limitCheck = avatarUploadRateLimiter.checkAndRecord(rateKey);
      if (!limitCheck.allowed) {
        res.setHeader('Retry-After', String(limitCheck.retryAfterSeconds));
        res.status(429).json({
          error: `头像更换过于频繁，请 ${limitCheck.retryAfterSeconds} 秒后再试`,
        });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: '仅支持上传 JPG、PNG、WebP、GIF 格式的有效图片' });
        return;
      }

      const result = store.uploadUserAvatar(req.user!, req.body);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      recordBusinessEvent(req, 'avatar_upload', undefined, result.user);
      res.status(201).json(store.getBootstrap(result.user));
    },
  );

  // Admin account management routes (Auth + Admin RBAC required)
  router.get('/api/admin/users', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const result = store.listUsersForAdmin(req.user!);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ users: result.users });
  });

  router.get(
    '/api/admin/users/:userId/activity',
    requireAuth,
    requireAdmin,
    (req: AuthedRequest, res: Response) => {
      const result = store.getUserActivityForAdmin(req.user!, String(req.params.userId));
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result.activity);
    },
  );

  router.post('/api/admin/users', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const {
      nickname,
      account,
      password,
      jerseyNumber,
      avatarBg,
      avatarPreset,
      role,
      canCreateDining,
    } = req.body ?? {};
    const result = store.adminCreateUser(req.user!, {
      nickname: String(nickname ?? ''),
      account: String(account ?? ''),
      password: String(password ?? ''),
      jerseyNumber: typeof jerseyNumber === 'string' ? jerseyNumber : undefined,
      avatarBg: typeof avatarBg === 'string' ? avatarBg : undefined,
      avatarPreset: typeof avatarPreset === 'string' ? avatarPreset : undefined,
      role: typeof role === 'string' ? (role as UserRole) : undefined,
      canCreateDining: typeof canCreateDining === 'boolean' ? canCreateDining : undefined,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const listResult = store.listUsersForAdmin(req.user!);
    res.status(201).json({
      user: result.user,
      users: listResult.ok ? listResult.users : [],
      bootstrap: store.getBootstrap(req.user!),
    });
  });

  router.patch(
    '/api/admin/users/:userId',
    requireAuth,
    requireAdmin,
    (req: AuthedRequest, res: Response) => {
      const {
        nickname,
        account,
        password,
        jerseyNumber,
        avatarBg,
        avatarPreset,
        role,
        canCreateDining,
      } = req.body ?? {};
      const result = store.adminUpdateUser(req.user!, String(req.params.userId), {
        nickname: typeof nickname === 'string' ? nickname : undefined,
        account: typeof account === 'string' ? account : undefined,
        password: typeof password === 'string' ? password : undefined,
        jerseyNumber: typeof jerseyNumber === 'string' ? jerseyNumber : undefined,
        avatarBg: typeof avatarBg === 'string' ? avatarBg : undefined,
        avatarPreset: typeof avatarPreset === 'string' ? avatarPreset : undefined,
        role: typeof role === 'string' ? (role as UserRole) : undefined,
        canCreateDining: typeof canCreateDining === 'boolean' ? canCreateDining : undefined,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      const nextActor = result.user.id === req.user!.id ? result.user : req.user!;
      const listResult = store.listUsersForAdmin(nextActor);
      if (result.token) {
        res.setHeader(
          'Set-Cookie',
          buildSessionCookieHeader(result.token, { isHttps: isHttpsRequest(req) }),
        );
        res.setHeader(SESSION_TOKEN_HEADER, result.token);
      }
      res.json({
        user: result.user,
        passwordReset: result.passwordReset,
        token: result.token,
        users: listResult.ok ? listResult.users : [],
        bootstrap: store.getBootstrap(nextActor),
      });
    },
  );

  router.delete(
    '/api/admin/users/:userId',
    requireAuth,
    requireAdmin,
    (req: AuthedRequest, res: Response) => {
      const result = store.adminDeleteUser(req.user!, String(req.params.userId));
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      const listResult = store.listUsersForAdmin(req.user!);
      res.json({
        ok: true,
        deletedUserId: result.deletedUserId,
        deletedNickname: result.deletedNickname,
        users: listResult.ok ? listResult.users : [],
        bootstrap: store.getBootstrap(req.user!),
      });
    },
  );

  // Public player personal activity record (redacts login account, role, online status, and anonymous authored comments/replies)
  router.get('/api/players/:playerId/activity', (req: AuthedRequest, res: Response) => {
    const result = store.getPublicPlayerActivity(String(req.params.playerId));
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.activity);
  });

  const respondWithPlayerMutation = (
    req: AuthedRequest,
    res: Response,
    playerId: string,
    statusCode = 200,
  ): void => {
    if (req.query.compact === '1') {
      const patch = store.getPlayerPatch(req.user!, playerId);
      if (patch) {
        res.status(statusCode).json(patch);
        return;
      }
    }
    res.status(statusCode).json(store.getBootstrap(req.user!));
  };

  // Comment/reply image upload (authenticated, rate-limited, strict magic-byte/size/dimension validation)
  const commentImageRawParser = express.raw({
    type: [...COMMENT_IMAGE_ALLOWED_MIME_TYPES],
    limit: COMMENT_IMAGE_MAX_BYTES,
  });

  router.post(
    '/api/comments/images',
    requireAuth,
    (req: AuthedRequest, res: Response, next: NextFunction) => {
      commentImageRawParser(req, res, (err?: unknown) => {
        if (err) {
          const code =
            err && typeof err === 'object' && 'type' in err
              ? String((err as { type?: unknown }).type)
              : '';
          if (code === 'entity.too.large') {
            res.status(413).json({
              error: `图片大小不能超过 ${formatCommentImageSize(COMMENT_IMAGE_MAX_BYTES)}，请压缩后重试`,
            });
            return;
          }
          res.status(400).json({ error: '图片读取失败，请重新选择有效图片' });
          return;
        }
        next();
      });
    },
    (req: AuthedRequest, res: Response) => {
      const rateKey = `cmtimg:${req.user!.id}`;
      const limitCheck = commentImageUploadRateLimiter.checkAndRecord(rateKey);
      if (!limitCheck.allowed) {
        res.setHeader('Retry-After', String(limitCheck.retryAfterSeconds));
        res.status(429).json({
          error: `图片上传过于频繁，请 ${limitCheck.retryAfterSeconds} 秒后再试`,
        });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: '仅支持上传 JPG、PNG、WebP、GIF 格式的有效图片' });
        return;
      }

      const result = store.uploadCommentImage(req.user!, req.body);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json({ image: result.image });
    },
  );

  // Rating & comments routes (Auth required)
  router.post('/api/players/:playerId/rate', requireAuth, (req: AuthedRequest, res: Response) => {
    const { stars, comment, anonymous, roomId, images } = req.body ?? {};
    const targetPlayerId = String(req.params.playerId);
    const cleanRoomId = typeof roomId === 'string' && roomId.trim() ? roomId.trim() : undefined;
    const cleanComment = typeof comment === 'string' ? comment.trim() : '';
    const incomingImages = Array.isArray(images) ? (images as CommentImageRecord[]) : undefined;
    const result = store.ratePlayer(
      req.user!,
      targetPlayerId,
      Number(stars),
      typeof comment === 'string' ? comment : undefined,
      Boolean(anonymous),
      undefined,
      cleanRoomId,
      incomingImages,
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    recordBusinessEvent(req, 'rating_star_submit', {
      player_id: targetPlayerId,
      stars: Number(stars),
      anonymous: Boolean(anonymous),
      ...(cleanRoomId ? { room_id: cleanRoomId } : {}),
    });
    if (cleanRoomId) {
      recordBusinessEvent(req, 'room_postmatch_rate', {
        room_id: cleanRoomId,
        player_id: targetPlayerId,
      });
    }
    if (cleanComment.length > 0 || (incomingImages && incomingImages.length > 0)) {
      recordBusinessEvent(req, 'rating_comment_submit', {
        player_id: targetPlayerId,
        anonymous: Boolean(anonymous),
        from_rate: true,
        image_count: incomingImages?.length ?? 0,
      });
    }
    respondWithPlayerMutation(req, res, targetPlayerId);
  });

  router.delete('/api/players/:playerId/rate', requireAuth, (req: AuthedRequest, res: Response) => {
    const targetPlayerId = String(req.params.playerId);
    const roomId =
      typeof req.query.roomId === 'string' && req.query.roomId.trim()
        ? req.query.roomId.trim()
        : undefined;
    const result = store.deletePlayerRating(req.user!, targetPlayerId, undefined, roomId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    if (result.deleted) {
      recordBusinessEvent(req, 'rating_star_revoke', {
        player_id: targetPlayerId,
        ...(roomId ? { room_id: roomId } : {}),
      });
    }
    respondWithPlayerMutation(req, res, targetPlayerId);
  });

  router.post('/api/players/:playerId/comments', requireAuth, (req: AuthedRequest, res: Response) => {
    const { content, anonymous, images } = req.body ?? {};
    const targetPlayerId = String(req.params.playerId);
    const incomingImages = Array.isArray(images) ? (images as CommentImageRecord[]) : undefined;
    const result = store.addComment(
      req.user!,
      targetPlayerId,
      String(content ?? ''),
      Boolean(anonymous),
      new Date(),
      incomingImages,
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    recordBusinessEvent(req, 'rating_comment_submit', {
      player_id: targetPlayerId,
      anonymous: Boolean(anonymous),
      image_count: incomingImages?.length ?? 0,
    });
    respondWithPlayerMutation(req, res, targetPlayerId, 201);
  });

  router.post('/api/comments/:commentId/like', requireAuth, (req: AuthedRequest, res: Response) => {
    const result = store.toggleCommentLike(req.user!, String(req.params.commentId));
    if (!result.ok) {
      res.status(404).json({ error: result.error });
      return;
    }
    const rawSurface =
      req.body && typeof req.body === 'object'
        ? (req.body as { surface?: unknown }).surface
        : undefined;
    const surface =
      rawSurface === 'feed' || rawSurface === 'detail' || rawSurface === 'detail_dbltap'
        ? rawSurface
        : 'detail';
    recordBusinessEvent(req, 'rating_comment_like', {
      target_type: 'comment',
      liked: result.liked,
      player_id: result.playerId,
      surface,
    });
    respondWithPlayerMutation(req, res, result.playerId);
  });

  router.post('/api/comments/:commentId/replies', requireAuth, (req: AuthedRequest, res: Response) => {
    const { content, replyToUserId, replyToNickname, anonymous, markNotificationId, images } =
      req.body ?? {};
    const incomingImages = Array.isArray(images) ? (images as CommentImageRecord[]) : undefined;
    const result = store.addReply(
      req.user!,
      String(req.params.commentId),
      String(content ?? ''),
      typeof replyToUserId === 'string' ? replyToUserId : undefined,
      typeof replyToNickname === 'string' ? replyToNickname : undefined,
      Boolean(anonymous),
      incomingImages,
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    recordBusinessEvent(req, 'rating_reply_submit', {
      player_id: result.reply.playerId,
      anonymous: Boolean(anonymous),
    });
    let readNotificationId: string | undefined;
    if (typeof markNotificationId === 'string' && markNotificationId.trim()) {
      const readRes = store.markNotificationsRead(req.user!, {
        notificationId: markNotificationId.trim(),
      });
      if (readRes.ok) {
        readNotificationId = markNotificationId.trim();
      }
    }
    if (req.query.compact === '1') {
      const patch = store.getPlayerPatch(req.user!, result.reply.playerId);
      if (patch) {
        res.status(201).json(readNotificationId ? { ...patch, readNotificationId } : patch);
        return;
      }
    }
    res.status(201).json(store.getBootstrap(req.user!));
  });

  router.post('/api/replies/:replyId/like', requireAuth, (req: AuthedRequest, res: Response) => {
    const result = store.toggleReplyLike(req.user!, String(req.params.replyId));
    if (!result.ok) {
      res.status(404).json({ error: result.error });
      return;
    }
    recordBusinessEvent(req, 'rating_comment_like', {
      target_type: 'reply',
      liked: result.liked,
      player_id: result.playerId,
      surface: 'detail',
    });
    respondWithPlayerMutation(req, res, result.playerId);
  });

  router.post('/api/notifications/read', requireAuth, (req: AuthedRequest, res: Response) => {
    const { notificationId, notificationIds, all } = req.body ?? {};
    const result = store.markNotificationsRead(req.user!, {
      notificationId: typeof notificationId === 'string' ? notificationId : undefined,
      notificationIds: Array.isArray(notificationIds)
        ? notificationIds.filter((id): id is string => typeof id === 'string')
        : undefined,
      all: Boolean(all),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if (req.query.compact === '1') {
      res.json({
        ok: true,
        markedIds: result.markedIds,
        unreadNotificationCount: result.unreadNotificationCount,
      });
      return;
    }
    res.json(store.getBootstrap(req.user!));
  });

  if (process.env.NODE_ENV !== 'production') {
    router.post('/api/notifications/simulate', requireAuth, (req: AuthedRequest, res: Response) => {
      const result = store.simulateNotifications(req.user!);
      if (!result.ok) {
        res.status(403).json({ error: result.error });
        return;
      }
      res.status(201).json(store.getBootstrap(req.user!));
    });

    router.delete('/api/notifications/simulate', requireAuth, (req: AuthedRequest, res: Response) => {
      store.clearSimulatedNotifications(req.user!);
      res.json(store.getBootstrap(req.user!));
    });
  }

  router.delete(
    '/api/comments/:commentId',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.deleteComment(req.user!, String(req.params.commentId));
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      respondWithPlayerMutation(req, res, result.playerId);
    },
  );

  router.delete(
    '/api/replies/:replyId',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.deleteReply(req.user!, String(req.params.replyId));
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      respondWithPlayerMutation(req, res, result.playerId);
    },
  );

  // LoL-style Matchup & Dining Room routes (Auth required)
  router.post('/api/rooms', requireAuth, (req: AuthedRequest, res: Response) => {
    const {
      title,
      courtNote,
      mode,
      teamCount,
      benchLimit,
      scheduledAt,
      diningCapacity,
      diningCostMode,
      groupingMode,
    } = req.body ?? {};
    const result = store.createRoom(req.user!, {
      title: String(title ?? ''),
      courtNote: typeof courtNote === 'string' ? courtNote : undefined,
      mode: mode as RoomMode,
      teamCount:
        teamCount === undefined || teamCount === null ? undefined : Number(teamCount),
      benchLimit: typeof benchLimit === 'number' ? benchLimit : Number(benchLimit ?? 0),
      scheduledAt: typeof scheduledAt === 'string' ? scheduledAt : undefined,
      diningCapacity:
        diningCapacity === undefined || diningCapacity === null
          ? undefined
          : Number(diningCapacity),
      diningCostMode:
        typeof diningCostMode === 'string' ? (diningCostMode as DiningCostMode) : undefined,
      groupingMode:
        groupingMode === 'spin' || groupingMode === 'manual'
          ? (groupingMode as RoomGroupingMode)
          : undefined,
    });
    if (!result.ok) {
      res.status(result.status ?? 400).json({ error: result.error });
      return;
    }
    recordBusinessEvent(
      req,
      result.room.mode === 'dining' ? 'dining_create' : 'room_create',
      { room_id: result.room.id, mode: result.room.mode },
    );
    res.status(201).json(store.getBootstrap(req.user!));
  });

  // Half-court online ball-spin team grouping routes (strictly half-court, no captains)
  router.post(
    '/api/rooms/:roomId/ball-spin/join',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.joinBallSpinPool(req.user!, String(req.params.roomId));
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      recordBusinessEvent(req, 'room_join', {
        room_id: result.room.id,
        mode: result.room.mode,
        via: 'ball_spin_pool',
      });
      res.json(store.getBootstrap(req.user!));
    },
  );

  router.post(
    '/api/rooms/:roomId/ball-spin/collect',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.enterBallSpinCollecting(req.user!, String(req.params.roomId));
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      res.json(store.getBootstrap(req.user!));
    },
  );

  router.post(
    '/api/rooms/:roomId/ball-spin/spin-all',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.executeBallSpinAll(req.user!, String(req.params.roomId));
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      res.json({
        ...store.getBootstrap(req.user!),
        reveals: result.reveals,
      });
    },
  );

  router.post(
    '/api/rooms/:roomId/ball-spin/start-self',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.startBallSpinSelf(req.user!, String(req.params.roomId));
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      res.json(store.getBootstrap(req.user!));
    },
  );

  router.post(
    '/api/rooms/:roomId/ball-spin/claim-self',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.claimBallSpinSelf(req.user!, String(req.params.roomId));
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      res.json({
        ...store.getBootstrap(req.user!),
        reveal: result.reveal,
      });
    },
  );

  router.post(
    '/api/rooms/:roomId/ball-spin/auto-assign',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.autoAssignRemainingBallSpin(req.user!, String(req.params.roomId));
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      res.json({
        ...store.getBootstrap(req.user!),
        reveals: result.reveals,
      });
    },
  );

  // Weekly MVP & Weekly Darkest Voting routes
  router.get('/api/weekly-votes', (req: AuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.json(store.getWeeklyVoteSummary(req.user ?? null));
  });

  router.post('/api/weekly-votes', requireAuth, (req: AuthedRequest, res: Response) => {
    const { category, targetPlayerId } = req.body ?? {};
    if (category !== 'mvp' && category !== 'darkest') {
      res.status(400).json({ error: '无效的票选榜单类型' });
      return;
    }
    const cleanTarget =
      targetPlayerId === null || targetPlayerId === undefined || targetPlayerId === ''
        ? null
        : String(targetPlayerId);
    const result = store.castWeeklyVote(req.user!, category as WeeklyVoteCategory, cleanTarget);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      action: result.action,
      weeklyVotes: result.summary,
      bootstrap: store.getBootstrap(req.user!),
    });
  });

  // 06:00 AM Daily & Weekly Summary Digest routes
  router.get('/api/summary-digests/latest', (req: AuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.json({ digest: store.getLatestSummaryDigest(req.user ?? null) });
  });

  router.get('/api/summary-digests/:digestId', (req: AuthedRequest, res: Response) => {
    const digest = store.getSummaryDigestById(String(req.params.digestId ?? ''), req.user ?? null);
    if (!digest) {
      res.status(404).json({ error: '未找到该期评分早报/周报' });
      return;
    }
    res.json({ digest });
  });

  router.post(
    '/api/admin/summary-digests/trigger',
    requireAuth,
    requireSuperAdmin,
    async (req: AuthedRequest, res: Response) => {
      const rawKind = req.body?.kind;
      const forceKind: SummaryDigestKind | undefined =
        rawKind === 'daily' || rawKind === 'weekly' ? rawKind : undefined;
      try {
        const result = await store.runScheduledSummaryDigest({
          forceKind,
          aiStoreRef: aiStore,
        });
        res.json({
          ...result,
          bootstrap: store.getBootstrap(req.user!),
        });
      } catch (err) {
        res.status(500).json({ error: (err as Error).message || '生成总结失败' });
      }
    },
  );

  router.post('/api/rooms/:roomId/join', requireAuth, (req: AuthedRequest, res: Response) => {
    const { team, slotIndex } = req.body ?? {};
    const parsedSlot =
      slotIndex === undefined || slotIndex === null ? undefined : Number(slotIndex);
    const result = store.joinRoom(
      req.user!,
      String(req.params.roomId),
      team as RoomTeamSlot,
      parsedSlot,
    );
    if (!result.ok) {
      res.status(result.status ?? 400).json({ error: result.error });
      return;
    }
    recordBusinessEvent(
      req,
      result.room.mode === 'dining' ? 'dining_join' : 'room_join',
      {
        room_id: result.room.id,
        mode: result.room.mode,
        ...(typeof team === 'string' ? { team } : {}),
      },
    );
    res.json(store.getBootstrap(req.user!));
  });

  router.post('/api/rooms/:roomId/leave', requireAuth, (req: AuthedRequest, res: Response) => {
    const result = store.leaveRoom(req.user!, String(req.params.roomId));
    if (!result.ok) {
      res.status(result.status ?? 400).json({ error: result.error });
      return;
    }
    recordBusinessEvent(req, 'room_leave', {
      room_id: String(req.params.roomId),
      dissolved: result.dissolved,
    });
    res.json(store.getBootstrap(req.user!));
  });

  router.delete(
    '/api/rooms/:roomId/members/:userId',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.kickRoomMember(
        req.user!,
        String(req.params.roomId),
        String(req.params.userId),
      );
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      res.json(store.getBootstrap(req.user!));
    },
  );

  router.patch('/api/rooms/:roomId/captain', requireAuth, (req: AuthedRequest, res: Response) => {
    const { side, userId } = req.body ?? {};
    if (side !== 'red' && side !== 'blue') {
      res.status(400).json({ error: '无效的队伍参数' });
      return;
    }
    if (userId !== null && typeof userId !== 'string') {
      res.status(400).json({ error: '无效的球手参数' });
      return;
    }
    const result = store.setRoomCaptain(
      req.user!,
      String(req.params.roomId),
      side,
      userId,
    );
    if (!result.ok) {
      res.status(result.status ?? 400).json({ error: result.error });
      return;
    }
    recordBusinessEvent(req, 'room_captain_set', {
      room_id: result.room.id,
      side,
      assigned: Boolean(result.assignedUserId),
    });
    res.json(store.getBootstrap(req.user!));
  });

  router.post(
    '/api/rooms/:roomId/reposition',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const { sourceUserId, target } = req.body ?? {};
      if (typeof sourceUserId !== 'string' || !sourceUserId.trim()) {
        res.status(400).json({ error: '缺少要调整位置的球手参数' });
        return;
      }
      if (!target || typeof target !== 'object') {
        res.status(400).json({ error: '无效的目标位置参数' });
        return;
      }
      let parsedTarget: RoomRepositionTarget | null = null;
      if (
        target.kind === 'starter' &&
        typeof target.team === 'string' &&
        isStarterTeamSlot(target.team as RoomTeamSlot) &&
        typeof target.slotIndex === 'number' &&
        Number.isInteger(target.slotIndex)
      ) {
        parsedTarget = {
          kind: 'starter',
          team: target.team,
          slotIndex: target.slotIndex,
        };
      } else if (
        target.kind === 'bench_member' &&
        typeof target.targetUserId === 'string' &&
        target.targetUserId.trim()
      ) {
        parsedTarget = {
          kind: 'bench_member',
          targetUserId: target.targetUserId.trim(),
        };
      } else if (
        target.kind === 'bench_zone' &&
        (target.side === 'red' || target.side === 'blue')
      ) {
        parsedTarget = {
          kind: 'bench_zone',
          side: target.side,
        };
      }
      if (!parsedTarget) {
        res.status(400).json({ error: '无效的目标位置参数' });
        return;
      }

      const result = store.repositionRoomMember(
        req.user!,
        String(req.params.roomId),
        sourceUserId.trim(),
        parsedTarget,
      );
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      res.json(store.getBootstrap(req.user!));
    },
  );

  router.patch('/api/rooms/:roomId', requireAuth, (req: AuthedRequest, res: Response) => {
    const {
      title,
      courtNote,
      scheduledAt,
      mode,
      teamCount,
      benchLimit,
      diningCapacity,
      diningCostMode,
      diningJoinLocked,
    } = req.body ?? {};
    const result = store.updateRoom(req.user!, String(req.params.roomId), {
      title: typeof title === 'string' ? title : undefined,
      courtNote: typeof courtNote === 'string' ? courtNote : undefined,
      scheduledAt: typeof scheduledAt === 'string' ? scheduledAt : undefined,
      mode: typeof mode === 'string' ? (mode as RoomMode) : undefined,
      teamCount:
        teamCount === undefined || teamCount === null ? undefined : Number(teamCount),
      benchLimit:
        benchLimit === undefined || benchLimit === null ? undefined : Number(benchLimit),
      diningCapacity:
        diningCapacity === undefined || diningCapacity === null
          ? undefined
          : Number(diningCapacity),
      diningCostMode:
        typeof diningCostMode === 'string' ? (diningCostMode as DiningCostMode) : undefined,
      diningJoinLocked: typeof diningJoinLocked === 'boolean' ? diningJoinLocked : undefined,
    });
    if (!result.ok) {
      res
        .status(result.status ?? (result.error.includes('仅房主') ? 403 : 400))
        .json({ error: result.error });
      return;
    }
    res.json(store.getBootstrap(req.user!));
  });

  router.patch('/api/rooms/:roomId/status', requireAuth, (req: AuthedRequest, res: Response) => {
    const { status, scoreRed, scoreBlue } = req.body ?? {};
    const hasScore = scoreRed !== undefined || scoreBlue !== undefined;
    const parseNullableNum = (val: unknown): number | null | undefined => {
      if (val === undefined) return undefined;
      if (val === null || val === '') return null;
      return Number(val);
    };
    const result = store.updateRoomStatus(
      req.user!,
      String(req.params.roomId),
      status as RoomStatus,
      hasScore
        ? {
            scoreRed: parseNullableNum(scoreRed),
            scoreBlue: parseNullableNum(scoreBlue),
          }
        : undefined,
    );
    if (!result.ok) {
      res
        .status(result.status ?? (result.error.includes('仅房主') ? 403 : 400))
        .json({ error: result.error });
      return;
    }
    if (
      status === 'ended' &&
      hasScore &&
      result.room.mode === 'full_5v5' &&
      typeof result.room.scoreRed === 'number' &&
      typeof result.room.scoreBlue === 'number'
    ) {
      recordBusinessEvent(req, 'room_score_update', {
        room_id: result.room.id,
        score_red: result.room.scoreRed,
        score_blue: result.room.scoreBlue,
        via: 'status_end',
      });
    }
    res.json(store.getBootstrap(req.user!));
  });

  router.patch('/api/rooms/:roomId/score', requireAuth, (req: AuthedRequest, res: Response) => {
    const { scoreRed, scoreBlue } = req.body ?? {};
    const parseVal = (val: unknown): number | null => {
      if (val === null || val === undefined || val === '') return null;
      return Number(val);
    };
    const result = store.updateRoomScore(
      req.user!,
      String(req.params.roomId),
      parseVal(scoreRed),
      parseVal(scoreBlue),
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    recordBusinessEvent(req, 'room_score_update', {
      room_id: result.room.id,
      ...(typeof result.room.scoreRed === 'number' && typeof result.room.scoreBlue === 'number'
        ? { score_red: result.room.scoreRed, score_blue: result.room.scoreBlue }
        : { cleared: true }),
    });
    res.json(store.getBootstrap(req.user!));
  });

  router.delete(
    '/api/rooms/history/:roomId',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.deleteRoomHistory(req.user!, String(req.params.roomId));
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(store.getBootstrap(req.user!));
    },
  );

  router.delete('/api/rooms/:roomId', requireAuth, (req: AuthedRequest, res: Response) => {
    const result = store.deleteRoom(req.user!, String(req.params.roomId));
    if (!result.ok) {
      res
        .status(result.status ?? (result.error.includes('仅房主') ? 403 : 400))
        .json({ error: result.error });
      return;
    }
    res.json(store.getBootstrap(req.user!));
  });

  router.post('/api/rooms/:roomId/invite', requireAuth, (req: AuthedRequest, res: Response) => {
    const { targetPlayerId, team, mode } = req.body ?? {};
    if (mode === 'direct') {
      res.status(400).json({ error: '不允许直接拉人进房，请发送邀请由本人确认加入' });
      return;
    }
    const result = store.inviteToRoom(
      req.user!,
      String(req.params.roomId),
      String(targetPlayerId ?? ''),
      team as RoomTeamSlot,
    );
    if (!result.ok) {
      res.status(result.status ?? 400).json({ error: result.error });
      return;
    }
    recordBusinessEvent(req, 'room_invite_send', {
      room_id: result.room.id,
      mode: result.room.mode,
      ...(typeof team === 'string' ? { team } : {}),
    });
    res.status(201).json({
      ...store.getBootstrap(req.user!),
      inviteId: result.inviteId,
    });
  });

  router.post(
    '/api/rooms/:roomId/invites/:inviteId/respond',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const { action } = req.body ?? {};
      if (action !== 'accept' && action !== 'decline') {
        res.status(400).json({ error: '操作类型无效' });
        return;
      }
      const result = store.respondToRoomInvite(
        req.user!,
        String(req.params.roomId),
        String(req.params.inviteId),
        action,
      );
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      if (action === 'accept') {
        recordBusinessEvent(
          req,
          result.room.mode === 'dining' ? 'dining_join' : 'room_join',
          {
            room_id: result.room.id,
            mode: result.room.mode,
            via: 'invite',
          },
        );
      }
      res.json(store.getBootstrap(req.user!));
    },
  );

  router.delete(
    '/api/rooms/:roomId/invites/:inviteId',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.cancelRoomInvite(
        req.user!,
        String(req.params.roomId),
        String(req.params.inviteId),
      );
      if (!result.ok) {
        res.status(result.status ?? 403).json({ error: result.error });
        return;
      }
      res.json(store.getBootstrap(req.user!));
    },
  );

  // Dining exclusive anti-tamper invite link (host-only)
  router.get(
    '/api/rooms/:roomId/invites/:inviteId/link',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.getDiningInviteToken(
        req.user!,
        String(req.params.roomId),
        String(req.params.inviteId),
      );
      if (!result.ok) {
        res.status(result.status ?? 403).json({ error: result.error });
        return;
      }
      res.json({
        token: result.token,
        invite: result.invite,
        roomId: result.room.id,
      });
    },
  );

  // Dining open anyone-can-join invite link (host-only generation)
  router.get(
    '/api/rooms/:roomId/dining-open-link',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.getDiningOpenInviteToken(req.user!, String(req.params.roomId));
      if (!result.ok) {
        res.status(result.status ?? 403).json({ error: result.error });
        return;
      }
      res.json({
        token: result.token,
        roomId: result.room.id,
      });
    },
  );

  // Dining join application routes (applicant submit/withdraw, host approve/reject)
  router.post(
    '/api/rooms/:roomId/join-requests',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
      const result = store.requestJoinDining(req.user!, String(req.params.roomId), note);
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      res.status(201).json(store.getBootstrap(req.user!));
    },
  );

  router.delete(
    '/api/rooms/:roomId/join-requests/me',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const result = store.withdrawDiningJoinRequest(req.user!, String(req.params.roomId));
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      res.json(store.getBootstrap(req.user!));
    },
  );

  router.post(
    '/api/rooms/:roomId/join-requests/:requestId/respond',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const { action } = req.body ?? {};
      if (action !== 'approve' && action !== 'reject') {
        res.status(400).json({ error: '审批操作无效' });
        return;
      }
      const result = store.respondDiningJoinRequest(
        req.user!,
        String(req.params.roomId),
        String(req.params.requestId),
        action,
      );
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      if (action === 'approve') {
        recordBusinessEvent(req, 'dining_join', {
          room_id: result.room.id,
          via: 'join_request_approve',
        });
      }
      res.json(store.getBootstrap(req.user!));
    },
  );

  // Dining anti-tamper single-recipient invite verification & consumption
  router.get('/api/dining-invites/resolve', (req: AuthedRequest, res: Response) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const result = store.resolveDiningInviteByToken(req.user ?? null, token);
    res.json(result);
  });

  router.post(
    '/api/dining-invites/respond',
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const token = typeof req.body?.token === 'string' ? req.body.token : '';
      const { action } = req.body ?? {};
      if (action !== 'accept' && action !== 'decline') {
        res.status(400).json({ error: '操作类型无效' });
        return;
      }
      const result = store.respondDiningInviteByToken(req.user!, token, action);
      if (!result.ok) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      if (action === 'accept') {
        recordBusinessEvent(req, 'dining_join', {
          room_id: result.room.id,
          via: 'invite_link',
        });
      }
      res.json(store.getBootstrap(req.user!));
    },
  );

  // =====================================================================
  // AI Basketball Scout Streaming Chat (Logged-in Users Only + Key Gated)
  // =====================================================================
  router.post('/api/ai/chat', requireAuth, async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const gate = aiStore.checkUserCanChat(user);
    if (!gate.ok) {
      res.status(gate.status).json({ error: gate.error });
      return;
    }

    const creds = aiStore.getRuntimeCredentials();
    if (!creds) {
      res.status(503).json({ error: '系统超管尚未配置 AI 模型密钥，AI 助手暂未启用' });
      return;
    }

    const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const enableThinking = req.body?.enableThinking === true;
    const presetTag =
      typeof req.body?.presetTag === 'string' ? req.body.presetTag.trim().slice(0, 24) : undefined;

    const validMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    for (const item of rawMessages) {
      if (!item || (item.role !== 'user' && item.role !== 'assistant')) continue;
      const content = typeof item.content === 'string' ? item.content.trim() : '';
      if (!content) continue;
      validMessages.push({ role: item.role, content });
    }
    const recentMessages = validMessages.slice(-8);
    const cleanMessages = recentMessages.map((msg, idx) => {
      const isOlderAssistant = msg.role === 'assistant' && idx < recentMessages.length - 2;
      if (isOlderAssistant) {
        return {
          role: msg.role,
          content: msg.content.length > 420 ? `${msg.content.slice(0, 420)}…` : msg.content,
        };
      }
      return {
        role: msg.role,
        content: msg.content.slice(0, msg.role === 'user' ? 1200 : 3000),
      };
    });

    if (cleanMessages.length === 0 || cleanMessages[cleanMessages.length - 1].role !== 'user') {
      res.status(400).json({ error: '请输入要咨询的问题' });
      return;
    }

    const bootstrapSnapshot = store.getBootstrap(user);
    const rawFocusPlayerId =
      typeof req.body?.focusPlayerId === 'string'
        ? req.body.focusPlayerId.trim().slice(0, 64)
        : '';
    const focusPlayerId =
      rawFocusPlayerId && bootstrapSnapshot.players.some((p) => p.id === rawFocusPlayerId)
        ? rawFocusPlayerId
        : undefined;
    const systemPrompt = buildParkScoutSystemPrompt(
      bootstrapSnapshot,
      user,
      focusPlayerId
        ? {
            focusPlayerId,
            focusPlayerComments: bootstrapSnapshot.commentsByPlayer?.[focusPlayerId] ?? [],
            focusPlayerHistoricalComments: store.getRecentComments({
              days: 30,
              playerId: focusPlayerId,
              limit: 30,
            }),
            previousArchive: store.getPreviousWeeklyArchive(),
          }
        : undefined,
    );

    const requestMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemPrompt },
      ...cleanMessages,
    ];

    const estimatedPromptTokens = requestMessages.reduce(
      (sum, m) => sum + estimateTokenCount(m.content) + 4,
      0,
    );

    res.socket?.setNoDelay(true);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (event: string, payload: unknown) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const abortController = new AbortController();
    let clientClosed = false;
    // IMPORTANT: In Node.js 16+, req 'close' fires immediately once express.json() finishes
    // consuming the POST body. Watch res 'close' (while !res.writableEnded) & req 'aborted'
    // to detect real client disconnects mid-SSE stream.
    const handleClientDisconnect = () => {
      if (!res.writableEnded) {
        clientClosed = true;
        abortController.abort();
      }
    };
    req.on('aborted', handleClientDisconnect);
    res.on('close', handleClientDisconnect);

    const rawSourcePage =
      typeof req.body?.sourcePage === 'string' ? req.body.sourcePage.trim().slice(0, 100) : '';
    const cleanSourcePage =
      rawSourcePage && rawSourcePage !== 'sheet_ai_chat' && !isAdminPage(rawSourcePage)
        ? rawSourcePage
        : undefined;

    recordBusinessEvent(req, 'ai_message_send', {
      ...(presetTag ? { preset_tag: presetTag } : {}),
      ...(cleanSourcePage ? { source_page: cleanSourcePage } : {}),
      enable_thinking: enableThinking,
    });
    aiStore.beginStream(user.id);
    const startedAtMs = Date.now();
    let ttftMs = 0;
    let reasoningAcc = '';
    let contentAcc = '';
    let exactPromptTokens: number | null = null;
    let exactCompletionTokens: number | null = null;
    let exactReasoningTokens: number | null = null;
    let exactTotalTokens: number | null = null;
    let callStatus: AiCallStatus = 'completed';
    let callError: string | undefined;

    try {
      const openai = new OpenAI({
        apiKey: creds.apiKey,
        baseURL: creds.baseUrl,
        timeout: 90_000,
        maxRetries: 0,
      });

      writeEvent('meta', { model: creds.model, enableThinking });

      const latestUserMessage = cleanMessages[cleanMessages.length - 1]?.content ?? '';
      const isParkInternalContext =
        Boolean(focusPlayerId) || presetTag === '球员球探' || presetTag === '榜单锐评';
      const webSearchDecision = isParkInternalContext
        ? { allowSearch: false as const, reason: 'internal_preset' as const }
        : shouldAllowChatWebSearch({
            userMessage: latestUserMessage,
            presetTag,
            bootstrap: bootstrapSnapshot,
          });

      let activeParams: Record<string, unknown> = {
        model: creds.model,
        messages: requestMessages,
        stream: true,
        stream_options: { include_usage: true },
        enable_thinking: enableThinking,
        ...(webSearchDecision.allowSearch
          ? {
              enable_search: true,
              search_options: {
                forced_search: webSearchDecision.reason === 'external_intent',
                search_strategy: 'turbo',
                enable_source: true,
              },
            }
          : {}),
      };

      type AiStreamChunk = {
        choices?: Array<{
          delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
          };
        }>;
        search_info?: {
          search_results?: unknown[];
        } | null;
        web_search?: unknown;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
          completion_tokens_details?: { reasoning_tokens?: number };
        } | null;
      };

      const stripUnsupportedChatParams = (
        params: Record<string, unknown>,
        errMsg: string,
      ): Record<string, unknown> | null => {
        const next = { ...params };
        let changed = false;
        if (/stream_options|include_usage/i.test(errMsg) && 'stream_options' in next) {
          delete next.stream_options;
          changed = true;
        }
        if (
          /search_options|forced_search|search_strategy|enable_source/i.test(errMsg) &&
          'search_options' in next
        ) {
          delete next.search_options;
          changed = true;
        }
        if (/enable_search/i.test(errMsg) && ('enable_search' in next || 'search_options' in next)) {
          delete next.enable_search;
          delete next.search_options;
          changed = true;
        }
        if (/enable_thinking/i.test(errMsg) && 'enable_thinking' in next) {
          delete next.enable_thinking;
          changed = true;
        }
        if (
          !changed &&
          /unsupported|invalid|unknown|not allowed|not support|unrecognized|extra_forbidden|conflict|search|stream_options|thinking/i.test(
            errMsg,
          )
        ) {
          if ('search_options' in next) {
            delete next.search_options;
            changed = true;
          } else if ('enable_search' in next) {
            delete next.enable_search;
            changed = true;
          } else if ('stream_options' in next) {
            delete next.stream_options;
            changed = true;
          } else if ('enable_thinking' in next) {
            delete next.enable_thinking;
            changed = true;
          }
        }
        return changed ? next : null;
      };

      let stream: AsyncIterable<AiStreamChunk> | null = null;
      const maxCompatRetries = 2;
      for (let attempt = 0; attempt <= maxCompatRetries; attempt += 1) {
        try {
          stream = (await openai.chat.completions.create(
            activeParams as unknown as Parameters<typeof openai.chat.completions.create>[0],
            { signal: abortController.signal },
          )) as unknown as AsyncIterable<AiStreamChunk>;
          break;
        } catch (compatErr) {
          const status =
            compatErr && typeof compatErr === 'object' && 'status' in compatErr
              ? (compatErr as { status?: unknown }).status
              : undefined;
          const msg = compatErr instanceof Error ? compatErr.message : String(compatErr ?? '');
          if (status === 400 && attempt < maxCompatRetries && !clientClosed) {
            const degraded = stripUnsupportedChatParams(activeParams, msg);
            if (degraded) {
              activeParams = degraded;
              continue;
            }
          }
          throw compatErr;
        }
      }

      if (!stream) {
        throw new Error('模型流式通道初始化失败');
      }

      const webSearchEnabled = Boolean(activeParams.enable_search);
      let webSearchHit = false;
      let webSearchSourceCount: number | undefined;

      // DashScope OpenAI-compatible mode performs live web search when enable_search=true
      // without emitting search_info in SSE chunks. Notify the client as soon as the upstream
      // stream accepts enable_search so the UI can show the subtle online badge accurately.
      if (webSearchEnabled) {
        writeEvent('web_search', {
          used: true,
          mode: webSearchDecision.reason === 'external_intent' ? 'forced' : 'auto',
        });
      }

      for await (const chunk of stream) {
        if (clientClosed || abortController.signal.aborted) {
          callStatus = 'aborted';
          break;
        }

        if (!webSearchHit) {
          const searchHit = extractChunkWebSearchHit(chunk);
          if (searchHit.hit) {
            webSearchHit = true;
            if (typeof searchHit.sourceCount === 'number' && searchHit.sourceCount > 0) {
              webSearchSourceCount = searchHit.sourceCount;
            }
            writeEvent('web_search', {
              used: true,
              mode: 'hit',
              ...(typeof webSearchSourceCount === 'number'
                ? { sourceCount: webSearchSourceCount }
                : {}),
            });
          }
        }

        if (chunk.usage) {
          if (typeof chunk.usage.prompt_tokens === 'number') {
            exactPromptTokens = chunk.usage.prompt_tokens;
          }
          if (typeof chunk.usage.completion_tokens === 'number') {
            exactCompletionTokens = chunk.usage.completion_tokens;
          }
          if (typeof chunk.usage.total_tokens === 'number') {
            exactTotalTokens = chunk.usage.total_tokens;
          }
          if (typeof chunk.usage.completion_tokens_details?.reasoning_tokens === 'number') {
            exactReasoningTokens = chunk.usage.completion_tokens_details.reasoning_tokens;
          }
        }

        const delta = chunk.choices?.[0]?.delta;
        if (!delta) continue;

        const reasoningPiece =
          typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0
            ? delta.reasoning_content
            : typeof delta.reasoning === 'string' && delta.reasoning.length > 0
              ? delta.reasoning
              : '';
        if (reasoningPiece) {
          if (ttftMs === 0) ttftMs = Date.now() - startedAtMs;
          reasoningAcc += reasoningPiece;
          writeEvent('thinking', { text: reasoningPiece });
        }

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          if (ttftMs === 0) ttftMs = Date.now() - startedAtMs;
          contentAcc += delta.content;
          writeEvent('content', { text: delta.content });
        }
      }

      if (!clientClosed) {
        if (callStatus === 'completed' && !contentAcc.trim() && !reasoningAcc.trim()) {
          callStatus = 'error';
          callError = '模型未返回回复内容，请超管检查模型名称或接口配置是否正确';
          writeEvent('error', { error: callError });
        } else {
          writeEvent('done', {
            status: callStatus,
            durationMs: Date.now() - startedAtMs,
            ttftMs,
            webSearched: webSearchHit || webSearchEnabled,
            ...(typeof webSearchSourceCount === 'number'
              ? { webSearchSourceCount }
              : {}),
          });
        }
      }
    } catch (err) {
      if (clientClosed || abortController.signal.aborted) {
        callStatus = 'aborted';
      } else {
        callStatus = 'error';
        callError = sanitizeAiErrorMessage(err);
        writeEvent('error', { error: callError });
      }
    } finally {
      req.off('aborted', handleClientDisconnect);
      res.off('close', handleClientDisconnect);
      aiStore.endStream(user.id);
      const durationMs = Date.now() - startedAtMs;
      const estReasoningTokens = reasoningAcc ? estimateTokenCount(reasoningAcc) : 0;
      const estAnswerTokens = contentAcc ? estimateTokenCount(contentAcc) : 0;
      const estCompletionTotal = estReasoningTokens + estAnswerTokens;

      const hasExact =
        exactPromptTokens !== null &&
        exactCompletionTokens !== null &&
        (exactTotalTokens !== null || exactPromptTokens + exactCompletionTokens > 0);

      const finalPromptTokens = hasExact
        ? exactPromptTokens!
        : callStatus === 'error' && !contentAcc && !reasoningAcc
          ? 0
          : estimatedPromptTokens;
      const finalCompletionTokens = hasExact ? exactCompletionTokens! : estCompletionTotal;
      const finalReasoningTokens =
        exactReasoningTokens !== null ? exactReasoningTokens : estReasoningTokens;
      const finalTotalTokens =
        hasExact && exactTotalTokens !== null
          ? exactTotalTokens
          : finalPromptTokens + finalCompletionTokens;

      aiStore.recordUsage({
        user,
        model: creds.model,
        enableThinking,
        promptTokens: finalPromptTokens,
        completionTokens: finalCompletionTokens,
        reasoningTokens: finalReasoningTokens,
        totalTokens: finalTotalTokens,
        usageSource: hasExact ? 'exact' : 'estimated',
        ttftMs,
        durationMs,
        status: callStatus,
        errorMessage: callError,
        presetTag,
      });

      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  const aiSuggestionService = new AiSuggestionService({ aiStore });
  const dailyCommentPromptService = new DailyCommentPromptService({
    aiStore,
    bannedPhrasesStore: aiBannedPhrasesStore,
    getRecentComments: () => store.getRecentComments({ days: 14, limit: 300 }),
  });
  const aiLeaderboardDigestService = new AiLeaderboardDigestService({
    aiStore,
    bannedPhrasesStore: aiBannedPhrasesStore,
  });
  const aiCommentAssistService = new AiCommentAssistService({
    aiStore,
    bannedPhrasesStore: aiBannedPhrasesStore,
  });
  if (enableBackgroundServices) {
    dailyCommentPromptService.startScheduler(() => store.getBootstrap(null));
    analyticsStore.startScheduler();
  }

  // Public daily AI comment hot tags & unrated card prompts (ETag-cached, zero auth required)
  router.get('/api/comment-prompts', (_req: AuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.json(dailyCommentPromptService.getPublicPack());
  });

  // Record quick-tag usage hit count (lightweight, fire-and-forget)
  router.post('/api/comment-prompts/hit', (req: AuthedRequest, res: Response) => {
    const tag = typeof req.body?.tag === 'string' ? req.body.tag.trim().slice(0, 32) : '';
    if (!tag) {
      res.status(400).json({ error: '缺少词条内容' });
      return;
    }
    const recorded = dailyCommentPromptService.recordTagHit(tag);
    res.json({ ok: true, recorded });
  });

  // Public 0ms cached AI leaderboard weekly digest (zero auth required; hard-gated by feature flag + global AI switch)
  router.get('/api/ai/leaderboard-digest', (_req: AuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache');
    const flags = store.getFeatureFlags();
    if (!flags.aiLeaderboardDigest || !aiStore.getPublicStatus().bubbleEnabled) {
      res.status(403).json({ error: 'AI 园区锐评功能已关闭', disabled: true });
      return;
    }
    res.json(aiLeaderboardDigestService.getDigest(store.getBootstrap(null)));
  });

  // Logged-in player detail "AI 帮写" short comment assistant (rate & quota guarded, role-gated hints)
  router.post('/api/ai/comment-assist', requireAuth, async (req: AuthedRequest, res: Response) => {
    const flags = store.getFeatureFlags();
    if (!flags.aiCommentAssist || !aiStore.getPublicStatus().bubbleEnabled) {
      res.status(403).json({ error: 'AI 帮写功能已关闭', disabled: true });
      return;
    }
    const body = req.body ?? {};
    const playerId = typeof body.playerId === 'string' ? body.playerId.trim().slice(0, 64) : '';
    if (!playerId) {
      res.status(400).json({ error: '缺少目标球手 ID' });
      return;
    }
    const rawStars = body.stars;
    const stars =
      typeof rawStars === 'number' && Number.isFinite(rawStars)
        ? Math.max(0, Math.min(5, rawStars))
        : null;
    const refresh = body.refresh === true;
    const hint = typeof body.hint === 'string' ? body.hint : undefined;

    const result = await aiCommentAssistService.generateForPlayer({
      user: req.user!,
      bootstrap: store.getBootstrap(req.user!),
      playerId,
      stars,
      hint,
      refresh,
      historicalComments: store.getRecentComments({ days: 30, playerId, limit: 40 }),
      previousArchive: store.getPreviousWeeklyArchive(),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.data);
  });

  // =====================================================================
  // AI "猜你想问" Bounded Suggestion Enrichment (Hard Cap 30, Single-Flight)
  // =====================================================================
  router.post('/api/ai/suggestions', requireAuth, async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const body = req.body ?? {};
    const mode = body.mode === 'followup' ? 'followup' : body.mode === 'opening' ? 'opening' : null;
    if (!mode) {
      res.status(400).json({ error: '无效的推荐问题模式' });
      return;
    }

    const bootstrapSnapshot = store.getBootstrap(user);
    if (mode === 'opening') {
      const result = await aiSuggestionService.getOpeningSuggestions({
        user,
        bootstrap: bootstrapSnapshot,
      });
      res.json(result);
      return;
    }

    const lastUserText = typeof body.lastUserText === 'string' ? body.lastUserText : '';
    const lastAssistantText =
      typeof body.lastAssistantText === 'string' ? body.lastAssistantText : '';
    const presetTag = typeof body.presetTag === 'string' ? body.presetTag : undefined;
    const askedPrompts = Array.isArray(body.askedPrompts)
      ? body.askedPrompts.filter((p: unknown): p is string => typeof p === 'string')
      : [];

    const result = await aiSuggestionService.getFollowUpSuggestions({
      user,
      bootstrap: bootstrapSnapshot,
      lastUserText,
      lastAssistantText,
      presetTag,
      askedPrompts,
    });
    res.json(result);
  });

  // =====================================================================
  // Super Admin Exclusive AI Configuration & 5-Dimension Usage Analytics
  // =====================================================================
  router.get('/api/admin/ai/config', requireAuth, requireSuperAdmin, (_req: AuthedRequest, res: Response) => {
    res.json(aiStore.getAdminConfig());
  });

  router.patch('/api/admin/ai/config', requireAuth, requireSuperAdmin, (req: AuthedRequest, res: Response) => {
    const body = req.body ?? {};
    const result = aiStore.updateAdminConfig({
      bubbleEnabled: typeof body.bubbleEnabled === 'boolean' ? body.bubbleEnabled : undefined,
      dailyCommentPromptsEnabled:
        typeof body.dailyCommentPromptsEnabled === 'boolean'
          ? body.dailyCommentPromptsEnabled
          : undefined,
      apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
      clearApiKey: body.clearApiKey === true,
      baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
      model: typeof body.model === 'string' ? body.model : undefined,
      dailyRequestLimitPerUser:
        body.dailyRequestLimitPerUser !== undefined ? Number(body.dailyRequestLimitPerUser) : undefined,
      dailyTokenLimitPerUser:
        body.dailyTokenLimitPerUser !== undefined ? Number(body.dailyTokenLimitPerUser) : undefined,
      inputPricePerMillionCny:
        body.inputPricePerMillionCny !== undefined ? Number(body.inputPricePerMillionCny) : undefined,
      outputPricePerMillionCny:
        body.outputPricePerMillionCny !== undefined ? Number(body.outputPricePerMillionCny) : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    if (
      body.clearApiKey === true ||
      typeof body.apiKey === 'string' ||
      typeof body.baseUrl === 'string' ||
      typeof body.model === 'string'
    ) {
      aiSuggestionService.invalidateCache();
      aiLeaderboardDigestService.invalidateCache();
      aiCommentAssistService.invalidateCache();
    }
    // If API key was just configured or daily prompts were just enabled, catch up once if today hasn't run yet
    if (
      result.config.configured &&
      result.config.dailyCommentPromptsEnabled &&
      (typeof body.apiKey === 'string' || body.dailyCommentPromptsEnabled === true)
    ) {
      void dailyCommentPromptService
        .checkAndRefreshIfDue(() => store.getBootstrap(null))
        .catch(() => {});
    }
    res.json({
      config: result.config,
      bootstrap: store.getBootstrap(req.user!),
    });
  });

  router.get(
    '/api/admin/ai/comment-prompts',
    requireAuth,
    requireSuperAdmin,
    (_req: AuthedRequest, res: Response) => {
      res.json(dailyCommentPromptService.getAdminStatus());
    },
  );

  router.post(
    '/api/admin/ai/comment-prompts/refresh',
    requireAuth,
    requireSuperAdmin,
    async (req: AuthedRequest, res: Response) => {
      const wantsAsync =
        req.query?.async === '1' ||
        req.query?.async === 'true' ||
        (req.body && typeof req.body === 'object' && (req.body as { async?: unknown }).async === true);

      if (wantsAsync) {
        const result = dailyCommentPromptService.startForceRefreshNow(() =>
          store.getBootstrap(null),
        );
        if (!result.ok) {
          res.status(result.statusCode).json({ error: result.error });
          return;
        }
        res.status(202).json(result.status);
        return;
      }

      const result = await dailyCommentPromptService.forceRefreshNow(() =>
        store.getBootstrap(null),
      );
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json(result.status);
    },
  );

  router.delete(
    '/api/admin/ai/comment-prompts/tag',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      const body = req.body ?? {};
      const rawBucket = typeof body.bucket === 'string' ? body.bucket.trim() : '';
      const bucket =
        rawBucket === 'praise' || rawBucket === 'roast' || rawBucket === 'neutral'
          ? rawBucket
          : null;
      const tag = typeof body.tag === 'string' ? body.tag.trim() : '';
      if (!bucket || !tag) {
        res.status(400).json({ error: '请提供有效的词库分类与词条内容' });
        return;
      }
      const result = dailyCommentPromptService.removeTag(bucket, tag);
      if (!result.ok) {
        res.status(404).json({ error: result.error });
        return;
      }
      res.json(result.status);
    },
  );

  router.get(
    '/api/admin/ai/leaderboard-digest',
    requireAuth,
    requireSuperAdmin,
    (_req: AuthedRequest, res: Response) => {
      res.json(aiLeaderboardDigestService.getAdminStatus(store.getBootstrap(null)));
    },
  );

  router.delete(
    '/api/admin/ai/leaderboard-digest',
    requireAuth,
    requireSuperAdmin,
    (_req: AuthedRequest, res: Response) => {
      res.json(aiLeaderboardDigestService.takedownDigest(store.getBootstrap(null)));
    },
  );

  router.post(
    '/api/admin/ai/leaderboard-digest/refresh',
    requireAuth,
    requireSuperAdmin,
    async (_req: AuthedRequest, res: Response) => {
      const result = await aiLeaderboardDigestService.forceRefresh(store.getBootstrap(null));
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error });
        return;
      }
      res.json({ ...result.digest, status: result.status });
    },
  );

  router.get(
    '/api/admin/ai/banned-phrases',
    requireAuth,
    requireSuperAdmin,
    (_req: AuthedRequest, res: Response) => {
      res.json(aiBannedPhrasesStore.getState());
    },
  );

  router.put(
    '/api/admin/ai/banned-phrases',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      const body = req.body ?? {};
      const action = typeof body.action === 'string' ? body.action : '';
      if (action === 'add') {
        const resAdd = aiBannedPhrasesStore.addPhrase(String(body.phrase ?? ''));
        if (!resAdd.ok) {
          res.status(400).json({ error: resAdd.error });
          return;
        }
        aiCommentAssistService.invalidateCache();
        res.json(aiBannedPhrasesStore.getState());
        return;
      }
      if (action === 'remove') {
        aiBannedPhrasesStore.removePhrase(String(body.phrase ?? ''));
        aiCommentAssistService.invalidateCache();
        res.json(aiBannedPhrasesStore.getState());
        return;
      }
      if (action === 'reset') {
        aiBannedPhrasesStore.resetDefaults();
        aiCommentAssistService.invalidateCache();
        res.json(aiBannedPhrasesStore.getState());
        return;
      }
      if (Array.isArray(body.phrases)) {
        aiBannedPhrasesStore.setPhrases(
          body.phrases.filter((x: unknown): x is string => typeof x === 'string'),
        );
        aiCommentAssistService.invalidateCache();
        res.json(aiBannedPhrasesStore.getState());
        return;
      }
      res.status(400).json({ error: '无效的禁用词更新请求' });
    },
  );

  router.get(
    '/api/admin/ai/comment-assist/metrics',
    requireAuth,
    requireSuperAdmin,
    (_req: AuthedRequest, res: Response) => {
      res.json(aiCommentAssistService.getMetrics());
    },
  );

  router.post('/api/admin/ai/test', requireAuth, requireSuperAdmin, async (_req: AuthedRequest, res: Response) => {
    const creds = aiStore.getRuntimeCredentials();
    if (!creds) {
      res.status(400).json({ error: '请先保存 API Key 后再测试连通性' });
      return;
    }
    const startedAt = Date.now();
    try {
      const openai = new OpenAI({
        apiKey: creds.apiKey,
        baseURL: creds.baseUrl,
        timeout: 20_000,
        maxRetries: 0,
      });
      const response = await openai.chat.completions.create({
        model: creds.model,
        messages: [{ role: 'user', content: '请只回复“连通正常”四个字。' }],
        max_tokens: 24,
      });
      const reply = response.choices?.[0]?.message?.content?.trim() || '连接成功';
      res.json({
        ok: true,
        latencyMs: Date.now() - startedAt,
        model: creds.model,
        reply: reply.slice(0, 80),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: sanitizeAiErrorMessage(err),
      });
    }
  });

  router.get('/api/admin/ai/analytics', requireAuth, requireSuperAdmin, (req: AuthedRequest, res: Response) => {
    const rawPeriod = String(req.query.period ?? 'daily');
    const period: AiUsagePeriod =
      rawPeriod === 'weekly' || rawPeriod === 'monthly' || rawPeriod === 'yearly'
        ? rawPeriod
        : 'daily';
    const offset = Number.isFinite(Number(req.query.offset)) ? Number(req.query.offset) : 0;
    const rawSort = String(req.query.sortBy ?? 'tokens');
    const sortBy = rawSort === 'calls' || rawSort === 'recent' ? rawSort : 'tokens';
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const includeMock = req.query.includeMock !== 'false';

    res.json(
      aiStore.getAnalytics({
        period,
        offset,
        sortBy,
        search,
        includeMock,
      }),
    );
  });

  router.get('/api/admin/ai/logs', requireAuth, requireSuperAdmin, (req: AuthedRequest, res: Response) => {
    const page = Number.isFinite(Number(req.query.page)) ? Number(req.query.page) : 1;
    const pageSize = Number.isFinite(Number(req.query.pageSize)) ? Number(req.query.pageSize) : 25;
    const userId = typeof req.query.userId === 'string' && req.query.userId ? req.query.userId : undefined;
    const rawStatus = String(req.query.status ?? 'all');
    const status =
      rawStatus === 'completed' || rawStatus === 'aborted' || rawStatus === 'error'
        ? rawStatus
        : 'all';
    const rawThinking = String(req.query.thinking ?? 'all');
    const thinking = rawThinking === 'on' || rawThinking === 'off' ? rawThinking : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const includeMock = req.query.includeMock !== 'false';

    res.json(
      aiStore.getLogs({
        page,
        pageSize,
        userId,
        status,
        thinking,
        search,
        includeMock,
      }),
    );
  });

  router.get(
    '/api/admin/ai/users/:userId',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      const targetId = String(req.params.userId);
      const includeMock = req.query.includeMock !== 'false';
      const fallback = store.getUserPublicById(targetId);
      const detail = aiStore.getUserDetail(targetId, fallback, includeMock);
      if (!detail) {
        res.status(404).json({ error: '未找到该用户的 AI 使用记录' });
        return;
      }
      res.json(detail);
    },
  );

  router.patch(
    '/api/admin/ai/users/access',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      const rawUserIds = req.body?.userIds;
      const disabled = Boolean(req.body?.disabled);
      if (!Array.isArray(rawUserIds)) {
        res.status(400).json({ error: '缺少有效的目标用户列表' });
        return;
      }
      const uniqueIds = Array.from(
        new Set(
          rawUserIds
            .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
            .map((id) => id.trim()),
        ),
      );
      const targets = uniqueIds.map((userId) => {
        const target = store.getUserPublicById(userId);
        return { userId, role: target?.role };
      });
      const result = aiStore.setUsersAiDisabledBatch(targets, disabled);
      res.json(result);
    },
  );

  router.patch(
    '/api/admin/ai/users/:userId/access',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      const targetId = String(req.params.userId);
      const disabled = Boolean(req.body?.disabled);
      const target = store.getUserPublicById(targetId);
      const result = aiStore.setUserAiDisabled(targetId, target?.role, disabled);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({
        ok: true,
        userId: targetId,
        disabled: result.disabled,
        disabledUserIds: result.disabledUserIds,
      });
    },
  );

  router.delete(
    '/api/admin/ai/mock-logs',
    requireAuth,
    requireSuperAdmin,
    (_req: AuthedRequest, res: Response) => {
      const result = aiStore.clearMockLogs();
      res.json({ ok: true, removedCount: result.removedCount });
    },
  );

  // =====================================================================
  // Super Admin Exclusive Analytics Config & 5-Dimension Dashboard APIs
  // =====================================================================
  router.get(
    '/api/admin/analytics/config',
    requireAuth,
    requireSuperAdmin,
    (_req: AuthedRequest, res: Response) => {
      res.json(analyticsStore.getConfig());
    },
  );

  router.patch(
    '/api/admin/analytics/config',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      const trackingEnabled = req.body?.trackingEnabled;
      if (typeof trackingEnabled !== 'boolean') {
        res.status(400).json({ error: 'trackingEnabled 必须为布尔值' });
        return;
      }
      const config = analyticsStore.setTrackingEnabled(trackingEnabled);
      res.json({
        config,
        bootstrap: store.getBootstrap(req.user!),
      });
    },
  );

  // =====================================================================
  // Super Admin Exclusive Site Feature Config (AI Entry Icons, Cards, Install Banner)
  // =====================================================================
  router.get(
    '/api/admin/site-config',
    requireAuth,
    requireSuperAdmin,
    (_req: AuthedRequest, res: Response) => {
      const featureFlags = store.getFeatureFlags();
      res.json({
        installBannerEnabled: featureFlags.installBannerEnabled,
        featureFlags,
      });
    },
  );

  router.patch(
    '/api/admin/site-config',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
      const nested =
        body.featureFlags && typeof body.featureFlags === 'object' && !Array.isArray(body.featureFlags)
          ? (body.featureFlags as Record<string, unknown>)
          : {};
      const merged: Record<string, unknown> = { ...nested, ...body };
      delete merged.featureFlags;

      const patch: Partial<SiteFeatureFlags> = {};
      for (const key of SITE_FEATURE_FLAG_KEYS) {
        if (Object.prototype.hasOwnProperty.call(merged, key)) {
          const val = merged[key as SiteFeatureFlagKey];
          if (typeof val !== 'boolean') {
            res.status(400).json({ error: `${key} 必须为布尔值` });
            return;
          }
          patch[key] = val;
        }
      }

      if (Object.keys(patch).length === 0) {
        res.status(400).json({ error: '请至少提供一个有效的布尔功能开关字段' });
        return;
      }

      const result = store.updateFeatureFlags(req.user!, patch);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({
        installBannerEnabled: result.installBannerEnabled,
        featureFlags: result.featureFlags,
        bootstrap: store.getBootstrap(req.user!),
      });
    },
  );

  router.get(
    '/api/admin/analytics/overview',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      res.json(analyticsStore.getOverview(parseAnalyticsQueryParams(req)));
    },
  );

  router.get(
    '/api/admin/analytics/pages',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      res.json(analyticsStore.getPages(parseAnalyticsQueryParams(req)));
    },
  );

  const buildAnalyticsMemberProfiles = (
    actor: PublicPlayer,
  ): Record<string, AnalyticsMemberProfile> => {
    const profiles: Record<string, AnalyticsMemberProfile> = {};
    const listResult = store.listUsersForAdmin(actor);
    if (!listResult.ok) return profiles;
    const aiDisabledSet = new Set(aiStore.getAdminConfig().governance.disabledUserIds ?? []);
    for (const u of listResult.users) {
      profiles[u.id] = {
        userId: u.id,
        nickname: u.nickname,
        account: u.account,
        jerseyNumber: u.jerseyNumber,
        ...(u.avatarBg ? { avatarBg: u.avatarBg } : {}),
        ...(u.avatarPreset ? { avatarPreset: u.avatarPreset } : {}),
        role: u.role,
        ...(aiDisabledSet.has(u.id) ? { disabled: true } : {}),
      };
    }
    return profiles;
  };

  router.get(
    '/api/admin/analytics/features',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      res.json(
        analyticsStore.getFeatures({
          ...parseAnalyticsQueryParams(req),
          memberProfiles: buildAnalyticsMemberProfiles(req.user!),
        }),
      );
    },
  );

  router.get(
    '/api/admin/analytics/members',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      res.json(
        analyticsStore.getMembers({
          ...parseAnalyticsQueryParams(req),
          memberProfiles: buildAnalyticsMemberProfiles(req.user!),
        }),
      );
    },
  );

  router.get(
    '/api/admin/analytics/retention',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      res.json(analyticsStore.getRetention(parseAnalyticsQueryParams(req)));
    },
  );

  router.get(
    '/api/admin/analytics/env',
    requireAuth,
    requireSuperAdmin,
    (req: AuthedRequest, res: Response) => {
      res.json(analyticsStore.getEnv(parseAnalyticsQueryParams(req)));
    },
  );

  router.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: '接口不存在' });
  });

  const httpServer = http.createServer(app);

  if (includeFrontendMiddleware) {
    if (process.env.NODE_ENV !== 'production') {
      const disableHmr = process.env.DISABLE_HMR === 'true';
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: !disableHmr,
          ws: disableHmr ? false : { server: httpServer },
        },
        plugins: disableHmr
          ? [
              {
                name: 'disable-hmr-client-ws',
                enforce: 'post',
                transform(code, id) {
                  const cleanId = id.split('?')[0].replace(/\\/g, '/');
                  if (cleanId.endsWith('/vite/dist/client/client.mjs')) {
                    return {
                      code: code.replace(
                        /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\}\)\(\)\);/,
                        'const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, send() {} });',
                      ),
                      map: null,
                    };
                  }
                  return null;
                },
              },
            ]
          : [],
        appType: 'spa',
      });
      router.use(vite.middlewares);
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      const assetsDir = path.join(distDir, 'assets');
      const sendIndexHtml = (_req: Request, res: Response) => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.sendFile(path.join(distDir, 'index.html'));
      };

      router.get(['/', '/index.html'], sendIndexHtml);
      router.use(
        '/assets',
        express.static(assetsDir, {
          maxAge: '365d',
          immutable: true,
        }),
      );
      router.use(express.static(distDir, { index: false }));
      router.get('*', (req, res) => {
        if (path.extname(req.path)) {
          res.status(404).end();
          return;
        }
        sendIndexHtml(req, res);
      });
    }
  }

  if (BASE_PATH) {
    app.use(
      BASE_PATH,
      (req, res, next) => {
        if (req.originalUrl === BASE_PATH) {
          res.redirect(301, `${BASE_PATH}/`);
          return;
        }
        next();
      },
      router,
    );
  } else {
    app.use(router);
  }

  const stopBackgroundServices = () => {
    if (rateLimiterPruneTimer) {
      clearInterval(rateLimiterPruneTimer);
      rateLimiterPruneTimer = null;
    }
    if (highlightOrphanCleanupTimer) {
      clearInterval(highlightOrphanCleanupTimer);
      highlightOrphanCleanupTimer = null;
    }
    dailyCommentPromptService.stopScheduler();
    analyticsStore.stopScheduler();
  };

  let storesClosed = false;
  const closeAllStores = () => {
    if (storesClosed) return;
    storesClosed = true;
    stopBackgroundServices();
    const safeRun = (fn: () => void) => {
      try {
        fn();
      } catch {
        // Ignore flush/close error on shutdown
      }
    };
    safeRun(() => analyticsStore.flushSync());
    safeRun(() => analyticsStore.close());
    safeRun(() => dailyCommentPromptService.close());
    safeRun(() => aiStore.flushSync());
    safeRun(() => aiStore.close());
    safeRun(() => store.flushSync());
    safeRun(() => store.close());
  };

  return {
    app,
    router,
    httpServer,
    store,
    analyticsStore,
    aiStore,
    highlightsMediaStore,
    highlightsStore,
    dailyCommentPromptService,
    stopBackgroundServices,
    closeAllStores,
  };
}

export async function startServer(options?: CreateAppServerOptions) {
  const isProd = process.env.NODE_ENV === 'production';
  const PORT = isProd
    ? Number(process.env.PORT) || 3000
    : Number(process.env.DEV_PORT) || 3000;
  const BASE_PATH = normalizeBasePath(options?.basePath ?? process.env.BASE_PATH);

  const serverCtx = await createAppServer({
    ...options,
    enableBackgroundServices: options?.enableBackgroundServices ?? true,
    includeFrontendMiddleware: options?.includeFrontendMiddleware ?? true,
    basePath: BASE_PATH,
  });

  const { httpServer, closeAllStores } = serverCtx;

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`园区虎扑 server listening on http://0.0.0.0:${PORT}${BASE_PATH || '/'}`);
  });

  const flushAndExit = () => {
    closeAllStores();
    process.exit(0);
  };
  process.once('SIGINT', flushAndExit);
  process.once('SIGTERM', flushAndExit);
  process.once('beforeExit', () => {
    closeAllStores();
  });

  return serverCtx;
}

function isDirectServerEntry(): boolean {
  if (process.env.NODE_ENV === 'test' || process.env.YQHP_DISABLE_AUTO_START === '1') {
    return false;
  }
  if (
    process.env.NODE_TEST_CONTEXT ||
    process.execArgv.includes('--test') ||
    process.argv.includes('--test')
  ) {
    return false;
  }
  const meta = import.meta as { main?: boolean; url?: string };
  if (meta.main === false) {
    return false;
  }
  if (meta.main === true) {
    return true;
  }
  const entryPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
  const pmExecPath = process.env.pm_exec_path ? path.resolve(process.env.pm_exec_path) : '';
  let selfPath = '';
  try {
    if (meta.url) {
      selfPath = fileURLToPath(meta.url);
    }
  } catch {
    selfPath = '';
  }
  if (selfPath && (entryPath === selfPath || pmExecPath === selfPath)) {
    return true;
  }
  if (!entryPath && !pmExecPath) {
    return false;
  }
  return /(?:^|[\\/])server\.(?:ts|js|mjs|cjs)$/.test(pmExecPath || entryPath);
}

if (isDirectServerEntry()) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
