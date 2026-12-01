import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  LoginRateLimiter,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  isSameOriginOrCustomHeader,
  parseCookieValue,
} from './server/session';
import { store } from './server/store';
import { isAdminRole, normalizeAccount } from './src/shared/scoring';
import type {
  PublicPlayer,
  RoomMode,
  RoomStatus,
  RoomTeamSlot,
  UserRole,
} from './src/shared/types';

interface AuthedRequest extends Request {
  user?: PublicPlayer | null;
  authToken?: string;
  authViaCookie?: boolean;
  clientId?: string;
}

function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  return header.slice(7).trim() || undefined;
}

function extractClientId(req: Request): string | undefined {
  const rawHeader = req.headers['x-client-id'];
  const headerVal = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const queryVal = typeof req.query.clientId === 'string' ? req.query.clientId : undefined;
  const bodyVal =
    req.body && typeof req.body.clientId === 'string' ? req.body.clientId : undefined;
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

function attachUser(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const bearerToken = extractBearerToken(req);
  const cookieToken = bearerToken ? undefined : parseCookieValue(req.headers.cookie);
  const token = bearerToken ?? cookieToken;
  req.authToken = token;
  req.authViaCookie = Boolean(!bearerToken && cookieToken);
  req.user = store.getUserByToken(token);
  req.clientId = extractClientId(req) ?? (req.ip ? `ip_${req.ip}` : undefined);
  if (req.path !== '/presence/leave') {
    store.touchPresence(req.user?.id, req.clientId);
  }
  next();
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

function normalizeBasePath(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed === '/') return '';
  return `/${trimmed.replace(/^\/+|\/+$/g, '')}`;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const PORT = Number(process.env.PORT) || 3000;
  const BASE_PATH = normalizeBasePath(process.env.BASE_PATH);

  app.use(express.json({ limit: '100kb' }));

  const router = express.Router();
  router.use('/api', attachUser);

  // Bootstrap all daily data + current user
  router.get('/api/bootstrap', (req: AuthedRequest, res: Response) => {
    res.json(store.getBootstrap(req.user ?? null));
  });

  // Presence leave notification when closing tab
  router.post('/api/presence/leave', (req: AuthedRequest, res: Response) => {
    const onlineCount = store.leavePresence(req.user?.id, req.clientId);
    res.json({ ok: true, onlineCount });
  });

  const loginRateLimiter = new LoginRateLimiter();
  setInterval(() => {
    loginRateLimiter.prune();
  }, 5 * 60_000).unref();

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
    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(result.token, { isHttps: isHttpsRequest(req) }),
    );
    res.json({ token: result.token, user: result.user });
  });

  router.post('/api/auth/register', (req: AuthedRequest, res: Response) => {
    const { nickname, account, password } = req.body ?? {};
    const result = store.register({
      nickname: String(nickname ?? ''),
      account: String(account ?? ''),
      password: String(password ?? ''),
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    store.touchPresence(result.user.id, req.clientId);
    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(result.token, { isHttps: isHttpsRequest(req) }),
    );
    res.status(201).json({ token: result.token, user: result.user });
  });

  router.post('/api/auth/logout', (req: AuthedRequest, res: Response) => {
    if (req.user) {
      store.leavePresence(req.user.id, undefined);
      store.touchPresence(null, req.clientId);
    }
    store.deleteSession(req.authToken);
    res.setHeader('Set-Cookie', buildClearSessionCookieHeader(isHttpsRequest(req)));
    res.json({ ok: true });
  });

  router.patch('/api/auth/profile', requireAuth, (req: AuthedRequest, res: Response) => {
    const { nickname, account, currentPassword, password, jerseyNumber, avatarBg } = req.body ?? {};
    const result = store.updateProfile(req.user!, {
      nickname: typeof nickname === 'string' ? nickname : undefined,
      account: typeof account === 'string' ? account : undefined,
      currentPassword: typeof currentPassword === 'string' ? currentPassword : undefined,
      password: typeof password === 'string' ? password : undefined,
      jerseyNumber: typeof jerseyNumber === 'string' ? jerseyNumber : undefined,
      avatarBg: typeof avatarBg === 'string' ? avatarBg : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    const payload = store.getBootstrap(result.user);
    if (result.token) {
      res.setHeader(
        'Set-Cookie',
        buildSessionCookieHeader(result.token, { isHttps: isHttpsRequest(req) }),
      );
      res.json({ ...payload, token: result.token });
      return;
    }
    res.json(payload);
  });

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
    const { nickname, account, password, jerseyNumber, avatarBg, role } = req.body ?? {};
    const result = store.adminCreateUser(req.user!, {
      nickname: String(nickname ?? ''),
      account: String(account ?? ''),
      password: String(password ?? ''),
      jerseyNumber: typeof jerseyNumber === 'string' ? jerseyNumber : undefined,
      avatarBg: typeof avatarBg === 'string' ? avatarBg : undefined,
      role: typeof role === 'string' ? (role as UserRole) : undefined,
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
      const { nickname, account, password, jerseyNumber, avatarBg, role } = req.body ?? {};
      const result = store.adminUpdateUser(req.user!, String(req.params.userId), {
        nickname: typeof nickname === 'string' ? nickname : undefined,
        account: typeof account === 'string' ? account : undefined,
        password: typeof password === 'string' ? password : undefined,
        jerseyNumber: typeof jerseyNumber === 'string' ? jerseyNumber : undefined,
        avatarBg: typeof avatarBg === 'string' ? avatarBg : undefined,
        role: typeof role === 'string' ? (role as UserRole) : undefined,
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

  // Rating & comments routes (Auth required)
  router.post('/api/players/:playerId/rate', requireAuth, (req: AuthedRequest, res: Response) => {
    const { stars, comment, anonymous } = req.body ?? {};
    const result = store.ratePlayer(
      req.user!,
      String(req.params.playerId),
      Number(stars),
      typeof comment === 'string' ? comment : undefined,
      Boolean(anonymous),
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(store.getBootstrap(req.user!));
  });

  router.post('/api/players/:playerId/comments', requireAuth, (req: AuthedRequest, res: Response) => {
    const { content, anonymous } = req.body ?? {};
    const result = store.addComment(
      req.user!,
      String(req.params.playerId),
      String(content ?? ''),
      Boolean(anonymous),
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json(store.getBootstrap(req.user!));
  });

  router.post('/api/comments/:commentId/like', requireAuth, (req: AuthedRequest, res: Response) => {
    const result = store.toggleCommentLike(req.user!, String(req.params.commentId));
    if (!result.ok) {
      res.status(404).json({ error: result.error });
      return;
    }
    res.json(store.getBootstrap(req.user!));
  });

  router.post('/api/comments/:commentId/replies', requireAuth, (req: AuthedRequest, res: Response) => {
    const { content, replyToUserId, replyToNickname, anonymous } = req.body ?? {};
    const result = store.addReply(
      req.user!,
      String(req.params.commentId),
      String(content ?? ''),
      typeof replyToUserId === 'string' ? replyToUserId : undefined,
      typeof replyToNickname === 'string' ? replyToNickname : undefined,
      Boolean(anonymous),
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json(store.getBootstrap(req.user!));
  });

  router.post('/api/replies/:replyId/like', requireAuth, (req: AuthedRequest, res: Response) => {
    const result = store.toggleReplyLike(req.user!, String(req.params.replyId));
    if (!result.ok) {
      res.status(404).json({ error: result.error });
      return;
    }
    res.json(store.getBootstrap(req.user!));
  });

  // LoL-style Matchup Room routes (Auth required)
  router.post('/api/rooms', requireAuth, (req: AuthedRequest, res: Response) => {
    const { title, courtNote, mode, benchLimit, scheduledAt } = req.body ?? {};
    const result = store.createRoom(req.user!, {
      title: String(title ?? ''),
      courtNote: typeof courtNote === 'string' ? courtNote : undefined,
      mode: mode as RoomMode,
      benchLimit: typeof benchLimit === 'number' ? benchLimit : Number(benchLimit ?? 0),
      scheduledAt: typeof scheduledAt === 'string' ? scheduledAt : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json(store.getBootstrap(req.user!));
  });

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
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(store.getBootstrap(req.user!));
  });

  router.post('/api/rooms/:roomId/leave', requireAuth, (req: AuthedRequest, res: Response) => {
    const result = store.leaveRoom(req.user!, String(req.params.roomId));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(store.getBootstrap(req.user!));
  });

  router.patch('/api/rooms/:roomId', requireAuth, (req: AuthedRequest, res: Response) => {
    const { title, courtNote, scheduledAt, mode, benchLimit } = req.body ?? {};
    const result = store.updateRoom(req.user!, String(req.params.roomId), {
      title: typeof title === 'string' ? title : undefined,
      courtNote: typeof courtNote === 'string' ? courtNote : undefined,
      scheduledAt: typeof scheduledAt === 'string' ? scheduledAt : undefined,
      mode: typeof mode === 'string' ? (mode as RoomMode) : undefined,
      benchLimit:
        benchLimit === undefined || benchLimit === null ? undefined : Number(benchLimit),
    });
    if (!result.ok) {
      res.status(result.error.includes('仅房主') ? 403 : 400).json({ error: result.error });
      return;
    }
    res.json(store.getBootstrap(req.user!));
  });

  router.patch('/api/rooms/:roomId/status', requireAuth, (req: AuthedRequest, res: Response) => {
    const { status } = req.body ?? {};
    const result = store.updateRoomStatus(
      req.user!,
      String(req.params.roomId),
      status as RoomStatus,
    );
    if (!result.ok) {
      res.status(result.error.includes('仅房主') ? 403 : 400).json({ error: result.error });
      return;
    }
    res.json(store.getBootstrap(req.user!));
  });

  router.delete('/api/rooms/:roomId', requireAuth, (req: AuthedRequest, res: Response) => {
    const result = store.deleteRoom(req.user!, String(req.params.roomId));
    if (!result.ok) {
      res.status(result.error.includes('仅房主') ? 403 : 400).json({ error: result.error });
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
      res.status(400).json({ error: result.error });
      return;
    }
    res.status(201).json(store.getBootstrap(req.user!));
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
        res.status(400).json({ error: result.error });
        return;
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
        res.status(403).json({ error: result.error });
        return;
      }
      res.json(store.getBootstrap(req.user!));
    },
  );

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    router.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    router.use(express.static(distDir));
    router.get('*', (req, res) => {
      if (path.extname(req.path)) {
        res.status(404).end();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`园区虎扑 server listening on http://0.0.0.0:${PORT}${BASE_PATH || '/'}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
