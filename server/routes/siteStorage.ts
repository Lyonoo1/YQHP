import type { NextFunction, Request, Response, Router } from 'express';
import type { PublicPlayer } from '../../src/shared/types';
import type { SiteStorageService } from '../siteStorageService';

export interface SiteStorageAuthedRequest extends Request {
  user?: PublicPlayer | null;
}

export interface RegisterSiteStorageRoutesDeps {
  siteStorageService: SiteStorageService;
  requireAuth: (req: SiteStorageAuthedRequest, res: Response, next: NextFunction) => void;
  requireSuperAdmin: (req: SiteStorageAuthedRequest, res: Response, next: NextFunction) => void;
}

export function registerSiteStorageRoutes(
  router: Router,
  deps: RegisterSiteStorageRoutesDeps,
): void {
  const { siteStorageService, requireAuth, requireSuperAdmin } = deps;

  router.get(
    '/api/admin/storage/overview',
    requireAuth,
    requireSuperAdmin,
    (_req: SiteStorageAuthedRequest, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.json(siteStorageService.getOverview());
    },
  );

  router.post(
    '/api/admin/storage/cleanup',
    requireAuth,
    requireSuperAdmin,
    (req: SiteStorageAuthedRequest, res: Response) => {
      const body = (req.body ?? {}) as { forceAll?: boolean };
      const result = siteStorageService.cleanupAllOrphans({
        forceAll: body.forceAll !== false,
      });
      res.json(result);
    },
  );
}
