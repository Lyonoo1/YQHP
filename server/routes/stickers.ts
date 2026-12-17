import type { NextFunction, Request, Response, Router } from 'express';
import {
  TRENDING_STICKER_DEFAULT_LIMIT,
  TRENDING_STICKER_WINDOW_DAYS,
  USER_FAVORITE_STICKER_LIMIT,
} from '../../src/shared/stickerTypes';
import type { PublicPlayer } from '../../src/shared/types';
import type { StickerStore } from '../stickerStore';

export interface StickerAuthedRequest extends Request {
  user?: PublicPlayer | null;
}

export interface RegisterStickerRoutesDeps {
  stickerStore: StickerStore;
  requireAuth: (req: StickerAuthedRequest, res: Response, next: NextFunction) => void;
}

export function registerStickerRoutes(router: Router, deps: RegisterStickerRoutesDeps): void {
  const { stickerStore, requireAuth } = deps;

  router.get(
    '/api/stickers/favorites',
    requireAuth,
    (req: StickerAuthedRequest, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
      const stickers = stickerStore.listFavorites(req.user!.id);
      res.json({ stickers, limit: USER_FAVORITE_STICKER_LIMIT });
    },
  );

  router.post(
    '/api/stickers/favorites',
    requireAuth,
    (req: StickerAuthedRequest, res: Response) => {
      const body = (req.body ?? {}) as {
        filename?: string;
        width?: number;
        height?: number;
        mimeType?: string;
        bytes?: number;
      };
      const result = stickerStore.addFavorite(req.user!.id, body);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(result.alreadyExisted ? 200 : 201).json({
        sticker: result.sticker,
        alreadyExisted: result.alreadyExisted,
      });
    },
  );

  router.delete(
    '/api/stickers/favorites/:filename',
    requireAuth,
    (req: StickerAuthedRequest, res: Response) => {
      const filename = String(req.params.filename ?? '').trim();
      const result = stickerStore.removeFavorite(req.user!.id, filename);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ ok: true, removed: result.removed });
    },
  );

  router.get('/api/stickers/trending', (req: StickerAuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache');
    const rawLimit =
      typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : undefined;
    const limit =
      typeof rawLimit === 'number' && Number.isFinite(rawLimit)
        ? rawLimit
        : TRENDING_STICKER_DEFAULT_LIMIT;
    const stickers = stickerStore.listTrendingStickers(req.user?.id ?? null, {
      windowDays: TRENDING_STICKER_WINDOW_DAYS,
      limit,
    });
    res.json({ stickers, windowDays: TRENDING_STICKER_WINDOW_DAYS });
  });
}
