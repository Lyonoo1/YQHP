import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { HIGHLIGHT_POSTER_MAX_BYTES } from '../../src/shared/highlightsRules';
import type { HighlightMediaKind, HighlightSortMode, PublicPlayer } from '../../src/shared/types';
import { AvatarUploadRateLimiter } from '../avatarStore';
import type { HighlightsMediaStore } from '../highlightsMediaStore';
import type { HighlightsStore } from '../highlightsStore';

export interface HighlightAuthedRequest extends Request {
  user?: PublicPlayer | null;
}

export interface RegisterHighlightRoutesDeps {
  highlightsStore: HighlightsStore;
  mediaStore: HighlightsMediaStore;
  requireAuth: (req: HighlightAuthedRequest, res: Response, next: NextFunction) => void;
  requireAdmin: (req: HighlightAuthedRequest, res: Response, next: NextFunction) => void;
  requireSuperAdmin: (req: HighlightAuthedRequest, res: Response, next: NextFunction) => void;
  recordBusinessEvent: (
    req: HighlightAuthedRequest,
    event: string,
    props?: Record<string, string | number | boolean>,
  ) => void;
  uploadRateLimiter?: AvatarUploadRateLimiter;
}

/**
 * Public media streaming route. MUST be registered BEFORE `attachUser` middleware
 * so media/Range requests do not inflate online presence count or trigger session refreshes.
 */
export function registerHighlightMediaRoutes(
  router: Router,
  mediaStore: HighlightsMediaStore,
): void {
  const handleMedia = (req: Request, res: Response) => {
    const filename = String(req.params.filename ?? '').trim().toLowerCase();
    mediaStore.streamMediaFile(filename, req, res);
  };
  router.get('/api/highlights/media/:filename', handleMedia);
  router.head('/api/highlights/media/:filename', handleMedia);
}

/**
 * Authenticated & public API routes for the Highlights community.
 * Registered AFTER `attachUser` middleware.
 */
export function registerHighlightRoutes(
  router: Router,
  deps: RegisterHighlightRoutesDeps,
): void {
  const {
    highlightsStore,
    mediaStore,
    requireAuth,
    requireAdmin,
    requireSuperAdmin,
    recordBusinessEvent,
  } = deps;
  const uploadLimiter =
    deps.uploadRateLimiter ??
    new AvatarUploadRateLimiter({ maxPerWindow: 40, windowMs: 10 * 60 * 1000 });

  // 1. Chunked upload init
  router.post(
    '/api/highlights/uploads/init',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const user = req.user!;
      const rate = uploadLimiter.checkAndRecord(`hl_upload_${user.id}`);
      if (!rate.allowed) {
        res.status(429).json({
          error: `上传操作过于频繁，请 ${rate.retryAfterSeconds} 秒后再试`,
        });
        return;
      }

      const body = (req.body ?? {}) as {
        kind?: HighlightMediaKind;
        totalBytes?: number;
        width?: number | null;
        height?: number | null;
        durationSec?: number | null;
      };
      const result = mediaStore.initUpload(user.id, {
        kind: body.kind as HighlightMediaKind,
        totalBytes: Number(body.totalBytes),
        width: body.width ?? null,
        height: body.height ?? null,
        durationSec: body.durationSec ?? null,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json(result.data);
    },
  );

  // 2. Chunked upload stream write (ZERO express.raw buffering — pipes req directly to disk)
  router.put(
    '/api/highlights/uploads/:uploadId/chunks/:index',
    requireAuth,
    async (req: HighlightAuthedRequest, res: Response) => {
      const user = req.user!;
      const uploadId = String(req.params.uploadId ?? '').trim();
      const chunkIndex = Number.parseInt(String(req.params.index ?? ''), 10);
      const result = await mediaStore.writeChunkStream(uploadId, user.id, chunkIndex, req);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result.data);
    },
  );

  // 3. Chunked upload complete (64KB header magic check + atomic rename)
  router.post(
    '/api/highlights/uploads/:uploadId/complete',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const user = req.user!;
      const uploadId = String(req.params.uploadId ?? '').trim();
      const result = mediaStore.completeUpload(uploadId, user.id);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json({ media: result.media });
    },
  );

  // 4. Chunked upload cancel
  router.delete(
    '/api/highlights/uploads/:uploadId',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const user = req.user!;
      const uploadId = String(req.params.uploadId ?? '').trim();
      mediaStore.cancelUpload(uploadId, user.id);
      res.json({ ok: true });
    },
  );

  // 5. Video poster upload (small <= 1MB JPEG/PNG/WebP extracted client-side)
  router.post(
    '/api/highlights/media/:mediaId/poster',
    requireAuth,
    express.raw({
      type: ['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'],
      limit: HIGHLIGHT_POSTER_MAX_BYTES + 16 * 1024,
    }),
    (req: HighlightAuthedRequest, res: Response) => {
      const user = req.user!;
      const mediaId = String(req.params.mediaId ?? '').trim();
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const result = mediaStore.saveVideoPoster(mediaId, user.id, buffer);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ media: result.media });
    },
  );

  // 6. Posts feed (public)
  router.get('/api/highlights/posts', (req: HighlightAuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache');
    const sort = req.query.sort === 'hot' ? ('hot' as HighlightSortMode) : ('latest' as HighlightSortMode);
    const limit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 20;
    const offset = typeof req.query.offset === 'string' ? Number.parseInt(req.query.offset, 10) : 0;
    const feed = highlightsStore.listPosts({
      currentUser: req.user ?? null,
      sort,
      limit: Number.isFinite(limit) ? limit : 20,
      offset: Number.isFinite(offset) ? offset : 0,
    });
    res.json(feed);
  });

  // 7. Single post detail (public, used by ?post=<id> deep-link)
  router.get('/api/highlights/posts/:postId', (req: HighlightAuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache');
    const postId = String(req.params.postId ?? '').trim();
    const detail = highlightsStore.getPostDetail(postId, req.user ?? null);
    if (!detail) {
      res.status(404).json({ error: '帖子不存在或已被删除' });
      return;
    }
    res.json(detail);
  });

  // 8. Create post
  router.post(
    '/api/highlights/posts',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const user = req.user!;
      const result = highlightsStore.createPost(user, (req.body ?? {}) as Record<string, unknown>);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      highlightsStore.markSeen(user.id, result.post.createdAt);
      recordBusinessEvent(req, 'highlight_post_create', {
        post_id: result.post.id,
        media_count: result.post.media.length,
        has_video: result.post.media.some((m) => m.kind === 'video'),
        anonymous: Boolean(result.post.anonymous),
      });
      res.status(201).json({ post: result.post });
    },
  );

  // 8b. Update post (author only)
  router.patch(
    '/api/highlights/posts/:postId',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const postId = String(req.params.postId ?? '').trim();
      const result = highlightsStore.updatePost(
        req.user!,
        postId,
        (req.body ?? {}) as Record<string, unknown>,
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      recordBusinessEvent(req, 'highlight_post_edit', {
        post_id: result.post.id,
        media_count: result.post.media.length,
      });
      res.json({ post: result.post });
    },
  );

  // 9. Delete post
  router.delete(
    '/api/highlights/posts/:postId',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const postId = String(req.params.postId ?? '').trim();
      const result = highlightsStore.deletePost(req.user!, postId);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ ok: true });
    },
  );

  // 10. Toggle pin (admin only)
  router.post(
    '/api/highlights/posts/:postId/pin',
    requireAuth,
    requireAdmin,
    (req: HighlightAuthedRequest, res: Response) => {
      const postId = String(req.params.postId ?? '').trim();
      const result = highlightsStore.togglePinPost(req.user!, postId);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      recordBusinessEvent(req, 'highlight_pin_toggle', {
        post_id: postId,
        pinned: result.pinned,
      });
      res.json(result);
    },
  );

  // 11. Toggle post like
  router.post(
    '/api/highlights/posts/:postId/like',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const postId = String(req.params.postId ?? '').trim();
      const result = highlightsStore.togglePostLike(req.user!, postId);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      recordBusinessEvent(req, 'highlight_post_like', {
        post_id: postId,
        liked: result.liked,
      });
      res.json(result);
    },
  );

  // 12. Share count increment (public or logged in)
  router.post(
    '/api/highlights/posts/:postId/share',
    (req: HighlightAuthedRequest, res: Response) => {
      const postId = String(req.params.postId ?? '').trim();
      const result = highlightsStore.incrementShareCount(postId);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      recordBusinessEvent(req, 'highlight_share', { post_id: postId });
      res.json(result);
    },
  );

  // 13. Add comment
  router.post(
    '/api/highlights/posts/:postId/comments',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const postId = String(req.params.postId ?? '').trim();
      const result = highlightsStore.addComment(
        req.user!,
        postId,
        (req.body ?? {}) as Record<string, unknown>,
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      recordBusinessEvent(req, 'highlight_comment_create', {
        post_id: postId,
        has_images: Boolean(result.comment.images && result.comment.images.length > 0),
      });
      res.status(201).json({ comment: result.comment, commentCount: result.commentCount });
    },
  );

  // 14. Delete comment
  router.delete(
    '/api/highlights/comments/:commentId',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const commentId = String(req.params.commentId ?? '').trim();
      const result = highlightsStore.deleteComment(req.user!, commentId);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    },
  );

  // 15. Toggle comment like
  router.post(
    '/api/highlights/comments/:commentId/like',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const commentId = String(req.params.commentId ?? '').trim();
      const result = highlightsStore.toggleCommentLike(req.user!, commentId);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    },
  );

  // 16. Add reply
  router.post(
    '/api/highlights/comments/:commentId/replies',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const commentId = String(req.params.commentId ?? '').trim();
      const result = highlightsStore.addReply(
        req.user!,
        commentId,
        (req.body ?? {}) as Record<string, unknown>,
      );
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      recordBusinessEvent(req, 'highlight_reply_create', {
        post_id: result.reply.postId,
        comment_id: commentId,
      });
      res.status(201).json({ reply: result.reply, commentCount: result.commentCount });
    },
  );

  // 17. Delete reply
  router.delete(
    '/api/highlights/replies/:replyId',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const replyId = String(req.params.replyId ?? '').trim();
      const result = highlightsStore.deleteReply(req.user!, replyId);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    },
  );

  // 18. Toggle reply like
  router.post(
    '/api/highlights/replies/:replyId/like',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const replyId = String(req.params.replyId ?? '').trim();
      const result = highlightsStore.toggleReplyLike(req.user!, replyId);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    },
  );

  // 18b. Mark highlights seen cursor for current authenticated user
  router.post(
    '/api/highlights/seen',
    requireAuth,
    (req: HighlightAuthedRequest, res: Response) => {
      const body = (req.body ?? {}) as { seenAt?: unknown };
      const requested = typeof body.seenAt === 'string' ? body.seenAt : null;
      const lastSeenAt = highlightsStore.markSeen(req.user!.id, requested);
      res.json({ ok: true, lastSeenAt });
    },
  );

  // 19. Super-admin highlight media storage stats
  router.get(
    '/api/admin/highlights/storage',
    requireAuth,
    requireSuperAdmin,
    (_req: HighlightAuthedRequest, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.json(mediaStore.getStorageStats());
    },
  );

  // 20. Super-admin safe one-click cleanup for pending/tmp/untracked orphan files
  router.post(
    '/api/admin/highlights/storage/cleanup',
    requireAuth,
    requireSuperAdmin,
    (req: HighlightAuthedRequest, res: Response) => {
      const body = (req.body ?? {}) as { forceAllPending?: boolean };
      const result = mediaStore.cleanupStorageNow({
        forceAllPending: body.forceAllPending !== false,
      });
      res.json(result);
    },
  );
}
