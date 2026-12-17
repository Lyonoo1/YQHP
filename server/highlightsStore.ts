import crypto from 'node:crypto';
import {
  HIGHLIGHT_CONTENT_MAX_LEN,
  HIGHLIGHT_MAX_LINKED_PLAYERS,
  HIGHLIGHT_MAX_MEDIA_COUNT,
  HIGHLIGHT_MAX_VIDEO_COUNT,
  HIGHLIGHT_TITLE_MAX_LEN,
  computeHighlightHotScore,
} from '../src/shared/highlightsRules';
import { ANONYMOUS_DISPLAY_NAME, isAdminRole } from '../src/shared/scoring';
import type {
  HighlightLinkedPlayer,
  HighlightMediaRecord,
  HighlightPostCommentPreview,
  HighlightPostDetailResponse,
  HighlightPostRecord,
  HighlightPostsFeedResponse,
  HighlightSortMode,
  PublicPlayer,
} from '../src/shared/types';
import { toPlainRow, toPlainRows, withImmediateTransaction, type SqliteDb } from './db/sqlite';
import { markHighlightsSeen } from './highlightsActivity';
import {
  HighlightsCommentsStore,
  buildHighlightDisplayTitle,
  parseCommentImagesJson,
  type CreateHighlightCommentInput,
  type CreateHighlightReplyInput,
} from './highlightsCommentsStore';
import { mapMediaRowToRecord, type HighlightsMediaStore } from './highlightsMediaStore';
import type { HighlightMediaDbRow } from './highlightsMediaHeader';
import { loadMentionCandidatesFromDb, notifyHighlightMentionsInTx } from './mentionNotifyService';
import { extractMentionedUsers } from '../src/shared/mentionRules';
import type { ParkHupuStore } from './store';

export type { CreateHighlightCommentInput, CreateHighlightReplyInput } from './highlightsCommentsStore';

interface PostDbRow {
  id: string;
  author_id: string;
  author_nickname: string;
  anonymous: number;
  title: string | null;
  content: string;
  topic: string | null;
  linked_player_ids_json: string;
  pinned: number;
  pinned_at: string | null;
  like_count: number;
  comment_count: number;
  share_count: number;
  created_at: string;
  updated_at: string;
}

interface PreviewCommentRow {
  id: string;
  post_id: string;
  author_id: string;
  author_nickname: string;
  anonymous: number;
  content: string;
  images_json: string | null;
  like_count: number;
}

export interface CreateHighlightPostInput {
  title?: string;
  content?: string;
  linkedPlayerIds?: string[];
  mediaIds?: string[];
  anonymous?: boolean;
}

export type UpdateHighlightPostInput = CreateHighlightPostInput;

function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  } catch {
    return [];
  }
}

export class HighlightsStore {
  private readonly store: ParkHupuStore;
  private readonly mediaStore: HighlightsMediaStore;
  private readonly commentsStore: HighlightsCommentsStore;
  private readonly db: SqliteDb;

  constructor(store: ParkHupuStore, mediaStore: HighlightsMediaStore) {
    this.store = store;
    this.mediaStore = mediaStore;
    this.commentsStore = new HighlightsCommentsStore(store);
    this.db = store.getSqliteDb();
  }

  private hydratePosts(rows: PostDbRow[], currentUser: PublicPlayer | null): HighlightPostRecord[] {
    if (rows.length === 0) return [];
    const postIds = rows.map((r) => r.id);
    const placeholders = postIds.map(() => '?').join(', ');

    const userIdSet = new Set<string>();
    const linkedIdsByPost = new Map<string, string[]>();
    for (const row of rows) {
      if (!row.anonymous) userIdSet.add(row.author_id);
      const linked = parseJsonStringArray(row.linked_player_ids_json);
      linkedIdsByPost.set(row.id, linked);
      for (const pid of linked) userIdSet.add(pid);
    }

    const mediaRows = toPlainRows<HighlightMediaDbRow>(
      this.db
        .prepare(
          `SELECT * FROM highlight_media
           WHERE post_id IN (${placeholders}) AND status = 'attached'
           ORDER BY sort_order ASC, created_at ASC`,
        )
        .all(...postIds),
    );
    const mediaByPost = new Map<string, HighlightMediaRecord[]>();
    for (const m of mediaRows) {
      if (!m.post_id) continue;
      const list = mediaByPost.get(m.post_id) ?? [];
      list.push(mapMediaRowToRecord(m));
      mediaByPost.set(m.post_id, list);
    }

    const commentRows = toPlainRows<PreviewCommentRow>(
      this.db
        .prepare(
          `SELECT id, post_id, author_id, author_nickname, anonymous, content, images_json, like_count
           FROM highlight_comments
           WHERE post_id IN (${placeholders})
           ORDER BY like_count DESC, created_at DESC`,
        )
        .all(...postIds),
    );
    const topCommentsByPost = new Map<string, PreviewCommentRow[]>();
    for (const c of commentRows) {
      const list = topCommentsByPost.get(c.post_id) ?? [];
      if (list.length < 2) {
        list.push(c);
        topCommentsByPost.set(c.post_id, list);
        if (!c.anonymous) userIdSet.add(c.author_id);
      }
    }

    const likedPostIds = new Set<string>();
    if (currentUser) {
      const likeRows = toPlainRows<{ post_id: string }>(
        this.db
          .prepare(
            `SELECT post_id FROM highlight_post_likes
             WHERE user_id = ? AND post_id IN (${placeholders})`,
          )
          .all(currentUser.id, ...postIds),
      );
      for (const r of likeRows) likedPostIds.add(r.post_id);
    }

    const userMap = this.store.getPublicUserSnapshotMap(userIdSet);
    const viewerIsAdmin = Boolean(currentUser && isAdminRole(currentUser.role));

    return rows.map((row) => {
      const isAnon = Boolean(row.anonymous);
      const author = !isAnon ? userMap.get(row.author_id) : undefined;
      const linkedPlayers: HighlightLinkedPlayer[] = [];
      for (const pid of linkedIdsByPost.get(row.id) ?? []) {
        const p = userMap.get(pid);
        if (!p) continue;
        linkedPlayers.push({
          id: p.id,
          nickname: p.nickname,
          jerseyNumber: p.jerseyNumber,
          avatarBg: p.avatarBg,
          avatarPreset: p.avatarPreset,
        });
      }

      const previews: HighlightPostCommentPreview[] = (topCommentsByPost.get(row.id) ?? []).map(
        (c) => {
          const cAnon = Boolean(c.anonymous);
          const cAuthor = !cAnon ? userMap.get(c.author_id) : undefined;
          const imgs = parseCommentImagesJson(c.images_json);
          return {
            id: c.id,
            authorNickname: cAnon ? ANONYMOUS_DISPLAY_NAME : (cAuthor?.nickname ?? c.author_nickname),
            ...(cAnon ? { anonymous: true } : {}),
            content: c.content,
            ...(imgs && imgs.length > 0 ? { imageCount: imgs.length } : {}),
            likeCount: c.like_count,
          };
        },
      );

      return {
        id: row.id,
        authorId: isAnon ? 'anonymous' : row.author_id,
        authorNickname: isAnon ? ANONYMOUS_DISPLAY_NAME : (author?.nickname ?? row.author_nickname),
        ...(isAnon
          ? { anonymous: true }
          : {
              authorJerseyNumber: author?.jerseyNumber,
              authorAvatarBg: author?.avatarBg,
              authorAvatarPreset: author?.avatarPreset,
              authorRole: author?.role,
              authorHiddenFromRoster: author?.hiddenFromRoster,
            }),
        ...(row.title ? { title: row.title } : {}),
        content: row.content,
        linkedPlayers,
        media: mediaByPost.get(row.id) ?? [],
        pinned: Boolean(row.pinned),
        pinnedAt: row.pinned_at ?? null,
        likeCount: row.like_count,
        likedByMe: likedPostIds.has(row.id),
        commentCount: row.comment_count,
        shareCount: row.share_count,
        topComments: previews,
        canEdit: Boolean(currentUser && currentUser.id === row.author_id),
        canDelete: Boolean(currentUser && (currentUser.id === row.author_id || viewerIsAdmin)),
        canPin: viewerIsAdmin,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });
  }

  public listPosts(params: {
    currentUser: PublicPlayer | null;
    sort?: HighlightSortMode;
    limit?: number;
    offset?: number;
  }): HighlightPostsFeedResponse {
    const sort: HighlightSortMode = params.sort === 'hot' ? 'hot' : 'latest';
    const limit = Math.min(50, Math.max(1, Math.floor(Number(params.limit ?? 20)) || 20));
    const offset = Math.max(0, Math.floor(Number(params.offset ?? 0)) || 0);

    const countRow = toPlainRow<{ cnt: number }>(
      this.db.prepare('SELECT COUNT(*) AS cnt FROM highlight_posts').get(),
    );
    const total = Number(countRow?.cnt ?? 0);
    if (total === 0 || offset >= total) {
      return { posts: [], hasMore: false, nextOffset: offset, total };
    }

    let pageRows: PostDbRow[];
    if (sort === 'latest') {
      pageRows = toPlainRows<PostDbRow>(
        this.db
          .prepare(
            `SELECT * FROM highlight_posts
             ORDER BY pinned DESC, pinned_at DESC, created_at DESC LIMIT ? OFFSET ?`,
          )
          .all(limit, offset),
      );
    } else {
      const candidates = toPlainRows<PostDbRow>(
        this.db
          .prepare('SELECT * FROM highlight_posts ORDER BY pinned DESC, created_at DESC LIMIT 500')
          .all(),
      );
      const nowMs = Date.now();
      const scoreCache = new Map<string, number>();
      for (const row of candidates) {
        scoreCache.set(
          row.id,
          computeHighlightHotScore({
            likeCount: row.like_count,
            commentCount: row.comment_count,
            shareCount: row.share_count,
            createdAtMs: Date.parse(row.created_at) || nowMs,
            nowMs,
          }),
        );
      }
      candidates.sort((a, b) => {
        if (a.pinned !== b.pinned) return b.pinned - a.pinned;
        if (a.pinned && b.pinned) {
          return (b.pinned_at ?? b.created_at).localeCompare(a.pinned_at ?? a.created_at);
        }
        const diff = (scoreCache.get(b.id) ?? 0) - (scoreCache.get(a.id) ?? 0);
        return diff !== 0 ? diff : b.created_at.localeCompare(a.created_at);
      });
      pageRows = candidates.slice(offset, offset + limit);
    }

    const posts = this.hydratePosts(pageRows, params.currentUser);
    const nextOffset = offset + posts.length;
    return { posts, hasMore: nextOffset < total, nextOffset, total };
  }

  public getPostDetail(
    postId: string,
    currentUser: PublicPlayer | null,
  ): HighlightPostDetailResponse | null {
    const row = toPlainRow<PostDbRow>(
      this.db.prepare('SELECT * FROM highlight_posts WHERE id = ?').get(postId),
    );
    if (!row) return null;
    const [post] = this.hydratePosts([row], currentUser);
    const comments = this.commentsStore.listPostComments(postId, currentUser);
    return { post, comments };
  }

  public createPost(
    author: PublicPlayer,
    input: CreateHighlightPostInput,
  ): { ok: true; post: HighlightPostRecord } | { ok: false; status: number; error: string } {
    const latestAuthor = this.store.getPublicUserSnapshot(author.id);
    if (!latestAuthor) return { ok: false, status: 403, error: '账号无效或已失效' };

    const title = typeof input.title === 'string' ? input.title.trim() : '';
    const content = typeof input.content === 'string' ? input.content.trim() : '';
    if (title.length > HIGHLIGHT_TITLE_MAX_LEN) {
      return { ok: false, status: 400, error: `短标题最多 ${HIGHLIGHT_TITLE_MAX_LEN} 字` };
    }
    if (content.length > HIGHLIGHT_CONTENT_MAX_LEN) {
      return { ok: false, status: 400, error: `正文最多 ${HIGHLIGHT_CONTENT_MAX_LEN} 字` };
    }

    const rawMediaIds = Array.isArray(input.mediaIds)
      ? Array.from(
          new Set(
            input.mediaIds
              .filter((id): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter(Boolean),
          ),
        )
      : [];
    if (rawMediaIds.length > HIGHLIGHT_MAX_MEDIA_COUNT) {
      return { ok: false, status: 400, error: `每条集锦最多附带 ${HIGHLIGHT_MAX_MEDIA_COUNT} 项媒体` };
    }
    if (!content && rawMediaIds.length === 0) {
      return { ok: false, status: 400, error: '请输入正文或上传至少一张图片/视频' };
    }

    const rawLinkedIds = Array.isArray(input.linkedPlayerIds)
      ? Array.from(
          new Set(
            input.linkedPlayerIds
              .filter((id): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter(Boolean),
          ),
        )
      : [];
    if (rawLinkedIds.length > HIGHLIGHT_MAX_LINKED_PLAYERS) {
      return { ok: false, status: 400, error: `最多关联 ${HIGHLIGHT_MAX_LINKED_PLAYERS} 位球手` };
    }

    const linkedMap = this.store.getPublicUserSnapshotMap(rawLinkedIds);
    const validLinkedIds = rawLinkedIds.filter((id) => linkedMap.has(id));
    const anonymous = Boolean(input.anonymous);
    const postId = `hp_${crypto.randomBytes(8).toString('hex')}`;
    const nowIso = new Date().toISOString();
    let validationErr: { status: number; error: string } | null = null;

    withImmediateTransaction(this.db, () => {
      if (rawMediaIds.length > 0) {
        const ph = rawMediaIds.map(() => '?').join(', ');
        const rows = toPlainRows<HighlightMediaDbRow>(
          this.db.prepare(`SELECT * FROM highlight_media WHERE id IN (${ph})`).all(...rawMediaIds),
        );
        const byId = new Map(rows.map((r) => [r.id, r]));
        let videoCount = 0;
        for (const id of rawMediaIds) {
          const media = byId.get(id);
          if (!media || media.uploader_id !== latestAuthor.id || media.status !== 'pending') {
            validationErr = { status: 400, error: '部分媒体已失效或不属于当前账号，请重新上传' };
            return;
          }
          if (media.kind === 'video') videoCount += 1;
        }
        if (videoCount > HIGHLIGHT_MAX_VIDEO_COUNT) {
          validationErr = { status: 400, error: `每条集锦最多上传 ${HIGHLIGHT_MAX_VIDEO_COUNT} 个视频` };
          return;
        }
        if (videoCount > 0 && rawMediaIds.length > videoCount) {
          validationErr = { status: 400, error: '视频与图片/GIF 不可同时混发，请分开选择' };
          return;
        }
      }

      this.db
        .prepare(
          `INSERT INTO highlight_posts (
            id, author_id, author_nickname, anonymous, title, content, topic,
            linked_player_ids_json, pinned, pinned_at, like_count, comment_count, share_count,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 0, 0, 0, ?, ?)`,
        )
        .run(
          postId,
          latestAuthor.id,
          latestAuthor.nickname,
          anonymous ? 1 : 0,
          title || null,
          content,
          null,
          JSON.stringify(validLinkedIds),
          nowIso,
          nowIso,
        );

      if (rawMediaIds.length > 0) {
        const attachStmt = this.db.prepare(
          `UPDATE highlight_media SET post_id = ?, status = 'attached', sort_order = ?
           WHERE id = ? AND uploader_id = ? AND status = 'pending'`,
        );
        rawMediaIds.forEach((mediaId, index) => attachStmt.run(postId, index, mediaId, latestAuthor.id));
      }

      const displayTitle = buildHighlightDisplayTitle(title, content);
      const notifiedIds = new Set<string>();
      for (const linkedId of validLinkedIds) {
        if (linkedId === latestAuthor.id) continue;
        const target = linkedMap.get(linkedId);
        if (!target) continue;
        notifiedIds.add(linkedId);
        this.store.pushHighlightNotificationInTx({
          recipientId: linkedId,
          kind: 'highlight_mention',
          actorId: latestAuthor.id,
          actorNickname: latestAuthor.nickname,
          actorJerseyNumber: latestAuthor.jerseyNumber,
          actorAvatarBg: latestAuthor.avatarBg,
          actorAvatarPreset: latestAuthor.avatarPreset,
          actorRole: latestAuthor.role,
          actorHiddenFromRoster: latestAuthor.hiddenFromRoster,
          anonymous,
          playerId: target.id,
          playerNickname: target.nickname,
          postId,
          postTitle: displayTitle,
          content: (content || title || '提到了你').slice(0, 80),
          createdAt: nowIso,
        });
      }
      notifyHighlightMentionsInTx({
        db: this.db,
        pushNotification: (n) => this.store.pushHighlightNotificationInTx(n),
        actor: latestAuthor,
        anonymous,
        text: `${title}\n${content}`,
        postId,
        postTitle: displayTitle,
        excludeUserIds: notifiedIds,
        createdAt: nowIso,
      });
    });

    if (validationErr) return { ok: false, ...(validationErr as { status: number; error: string }) };
    const detail = this.getPostDetail(postId, latestAuthor);
    if (!detail) return { ok: false, status: 500, error: '帖子发布失败' };
    return { ok: true, post: detail.post };
  }

  public updatePost(
    actor: PublicPlayer,
    postId: string,
    input: UpdateHighlightPostInput,
  ): { ok: true; post: HighlightPostRecord } | { ok: false; status: number; error: string } {
    const latestActor = this.store.getPublicUserSnapshot(actor.id);
    if (!latestActor) return { ok: false, status: 403, error: '账号无效或已失效' };

    const existing = toPlainRow<PostDbRow>(
      this.db.prepare('SELECT * FROM highlight_posts WHERE id = ?').get(postId),
    );
    if (!existing) return { ok: false, status: 404, error: '帖子不存在或已被删除' };
    if (existing.author_id !== latestActor.id) {
      return { ok: false, status: 403, error: '仅作者本人可修改该帖子' };
    }

    const title =
      input.title !== undefined ? String(input.title ?? '').trim() : (existing.title ?? '');
    const content =
      input.content !== undefined ? String(input.content ?? '').trim() : existing.content;
    if (title.length > HIGHLIGHT_TITLE_MAX_LEN) {
      return { ok: false, status: 400, error: `短标题最多 ${HIGHLIGHT_TITLE_MAX_LEN} 字` };
    }
    if (content.length > HIGHLIGHT_CONTENT_MAX_LEN) {
      return { ok: false, status: 400, error: `正文最多 ${HIGHLIGHT_CONTENT_MAX_LEN} 字` };
    }

    const prevLinkedIds = parseJsonStringArray(existing.linked_player_ids_json);
    const rawLinkedIds =
      input.linkedPlayerIds !== undefined
        ? Array.isArray(input.linkedPlayerIds)
          ? Array.from(
              new Set(
                input.linkedPlayerIds
                  .filter((id): id is string => typeof id === 'string')
                  .map((id) => id.trim())
                  .filter(Boolean),
              ),
            )
          : []
        : prevLinkedIds;
    if (rawLinkedIds.length > HIGHLIGHT_MAX_LINKED_PLAYERS) {
      return { ok: false, status: 400, error: `最多关联 ${HIGHLIGHT_MAX_LINKED_PLAYERS} 位球手` };
    }

    const linkedMap = this.store.getPublicUserSnapshotMap(rawLinkedIds);
    const validLinkedIds = rawLinkedIds.filter((id) => linkedMap.has(id));
    const anonymous =
      input.anonymous !== undefined ? Boolean(input.anonymous) : Boolean(existing.anonymous);

    const existingMediaRows = toPlainRows<HighlightMediaDbRow>(
      this.db
        .prepare("SELECT * FROM highlight_media WHERE post_id = ? AND status = 'attached' ORDER BY sort_order ASC")
        .all(postId),
    );
    const rawMediaIds =
      input.mediaIds !== undefined
        ? Array.isArray(input.mediaIds)
          ? Array.from(
              new Set(
                input.mediaIds
                  .filter((id): id is string => typeof id === 'string')
                  .map((id) => id.trim())
                  .filter(Boolean),
              ),
            )
          : []
        : existingMediaRows.map((m) => m.id);

    if (rawMediaIds.length > HIGHLIGHT_MAX_MEDIA_COUNT) {
      return { ok: false, status: 400, error: `每条集锦最多附带 ${HIGHLIGHT_MAX_MEDIA_COUNT} 项媒体` };
    }
    if (!content && rawMediaIds.length === 0) {
      return { ok: false, status: 400, error: '正文与媒体不能同时为空' };
    }

    const nowIso = new Date().toISOString();
    let validationErr: { status: number; error: string } | null = null;
    const removedFilenames: string[] = [];

    withImmediateTransaction(this.db, () => {
      if (rawMediaIds.length > 0) {
        const ph = rawMediaIds.map(() => '?').join(', ');
        const rows = toPlainRows<HighlightMediaDbRow>(
          this.db.prepare(`SELECT * FROM highlight_media WHERE id IN (${ph})`).all(...rawMediaIds),
        );
        const byId = new Map(rows.map((r) => [r.id, r]));
        let videoCount = 0;
        for (const id of rawMediaIds) {
          const media = byId.get(id);
          const isOwnPending =
            media && media.uploader_id === latestActor.id && media.status === 'pending';
          const isSamePostAttached =
            media && media.post_id === postId && media.status === 'attached';
          if (!isOwnPending && !isSamePostAttached) {
            validationErr = { status: 400, error: '部分媒体已失效或无权绑定，请重新上传' };
            return;
          }
          if (media.kind === 'video') videoCount += 1;
        }
        if (videoCount > HIGHLIGHT_MAX_VIDEO_COUNT) {
          validationErr = { status: 400, error: `每条集锦最多上传 ${HIGHLIGHT_MAX_VIDEO_COUNT} 个视频` };
          return;
        }
        if (videoCount > 0 && rawMediaIds.length > videoCount) {
          validationErr = { status: 400, error: '视频与图片/GIF 不可同时混发，请分开选择' };
          return;
        }
      }

      const keepSet = new Set(rawMediaIds);
      const delMediaStmt = this.db.prepare('DELETE FROM highlight_media WHERE id = ?');
      for (const oldRow of existingMediaRows) {
        if (!keepSet.has(oldRow.id)) {
          delMediaStmt.run(oldRow.id);
          removedFilenames.push(oldRow.filename);
          if (oldRow.poster_filename) removedFilenames.push(oldRow.poster_filename);
        }
      }

      if (rawMediaIds.length > 0) {
        const attachStmt = this.db.prepare(
          `UPDATE highlight_media SET post_id = ?, status = 'attached', sort_order = ?
           WHERE id = ?`,
        );
        rawMediaIds.forEach((mediaId, index) => attachStmt.run(postId, index, mediaId));
      }

      this.db
        .prepare(
          `UPDATE highlight_posts
           SET title = ?, content = ?, topic = NULL, linked_player_ids_json = ?, anonymous = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          title || null,
          content,
          JSON.stringify(validLinkedIds),
          anonymous ? 1 : 0,
          nowIso,
          postId,
        );

      // Notify only newly added linked players and newly added @mentions
      const prevLinkedSet = new Set(prevLinkedIds);
      const prevMentionedIds = new Set(
        extractMentionedUsers(
          `${existing.title ?? ''}\n${existing.content}`,
          loadMentionCandidatesFromDb(this.db),
        ).map((u) => u.id),
      );
      const displayTitle = buildHighlightDisplayTitle(title, content);
      const notifiedIds = new Set<string>([...prevLinkedSet, ...prevMentionedIds]);
      for (const linkedId of validLinkedIds) {
        if (linkedId === latestActor.id || prevLinkedSet.has(linkedId)) continue;
        const target = linkedMap.get(linkedId);
        if (!target) continue;
        notifiedIds.add(linkedId);
        this.store.pushHighlightNotificationInTx({
          recipientId: linkedId,
          kind: 'highlight_mention',
          actorId: latestActor.id,
          actorNickname: latestActor.nickname,
          actorJerseyNumber: latestActor.jerseyNumber,
          actorAvatarBg: latestActor.avatarBg,
          actorAvatarPreset: latestActor.avatarPreset,
          actorRole: latestActor.role,
          actorHiddenFromRoster: latestActor.hiddenFromRoster,
          anonymous,
          playerId: target.id,
          playerNickname: target.nickname,
          postId,
          postTitle: displayTitle,
          content: (content || title || '提到了你').slice(0, 80),
          createdAt: nowIso,
        });
      }
      notifyHighlightMentionsInTx({
        db: this.db,
        pushNotification: (n) => this.store.pushHighlightNotificationInTx(n),
        actor: latestActor,
        anonymous,
        text: `${title}\n${content}`,
        postId,
        postTitle: displayTitle,
        excludeUserIds: notifiedIds,
        createdAt: nowIso,
      });
    });

    if (validationErr) return { ok: false, ...(validationErr as { status: number; error: string }) };
    if (removedFilenames.length > 0) {
      this.mediaStore.removeMediaFiles(removedFilenames);
    }

    const detail = this.getPostDetail(postId, latestActor);
    if (!detail) return { ok: false, status: 500, error: '帖子更新失败' };
    return { ok: true, post: detail.post };
  }

  public deletePost(
    actor: PublicPlayer,
    postId: string,
  ): { ok: true } | { ok: false; status: number; error: string } {
    const row = toPlainRow<PostDbRow>(
      this.db.prepare('SELECT * FROM highlight_posts WHERE id = ?').get(postId),
    );
    if (!row) return { ok: false, status: 404, error: '帖子不存在或已被删除' };
    if (row.author_id !== actor.id && !isAdminRole(actor.role)) {
      return { ok: false, status: 403, error: '仅作者或管理员可删除该帖子' };
    }

    const mediaRows = toPlainRows<{ filename: string; poster_filename: string | null }>(
      this.db.prepare('SELECT filename, poster_filename FROM highlight_media WHERE post_id = ?').all(postId),
    );
    const commentImgRows = toPlainRows<{ images_json: string | null }>(
      this.db.prepare('SELECT images_json FROM highlight_comments WHERE post_id = ?').all(postId),
    );
    const replyImgRows = toPlainRows<{ images_json: string | null }>(
      this.db.prepare('SELECT images_json FROM highlight_replies WHERE post_id = ?').all(postId),
    );

    const mediaFilenames: string[] = [];
    for (const m of mediaRows) {
      mediaFilenames.push(m.filename);
      if (m.poster_filename) mediaFilenames.push(m.poster_filename);
    }
    const commentImgFilenames: string[] = [];
    for (const r of [...commentImgRows, ...replyImgRows]) {
      for (const img of parseCommentImagesJson(r.images_json) ?? []) {
        if (img.filename) commentImgFilenames.push(img.filename);
      }
    }

    withImmediateTransaction(this.db, () => {
      this.db.prepare('DELETE FROM highlight_posts WHERE id = ?').run(postId);
      this.store.deleteHighlightNotificationsInTx(postId);
    });
    this.mediaStore.removeMediaFiles(mediaFilenames);
    for (const fn of commentImgFilenames) this.store.removeCommentImageFile(fn);
    return { ok: true };
  }

  public togglePinPost(
    actor: PublicPlayer,
    postId: string,
  ): { ok: true; pinned: boolean; pinnedAt: string | null } | { ok: false; status: number; error: string } {
    if (!isAdminRole(actor.role)) {
      return { ok: false, status: 403, error: '仅管理员可置顶或取消置顶' };
    }
    const row = toPlainRow<PostDbRow>(
      this.db.prepare('SELECT * FROM highlight_posts WHERE id = ?').get(postId),
    );
    if (!row) return { ok: false, status: 404, error: '帖子不存在' };
    const nextPinned = row.pinned ? 0 : 1;
    const nextPinnedAt = nextPinned ? new Date().toISOString() : null;
    withImmediateTransaction(this.db, () => {
      this.db
        .prepare('UPDATE highlight_posts SET pinned = ?, pinned_at = ?, updated_at = ? WHERE id = ?')
        .run(nextPinned, nextPinnedAt, new Date().toISOString(), postId);
    });
    return { ok: true, pinned: Boolean(nextPinned), pinnedAt: nextPinnedAt };
  }

  public togglePostLike(
    actor: PublicPlayer,
    postId: string,
  ): { ok: true; liked: boolean; likeCount: number } | { ok: false; status: number; error: string } {
    const row = toPlainRow<PostDbRow>(
      this.db.prepare('SELECT * FROM highlight_posts WHERE id = ?').get(postId),
    );
    if (!row) return { ok: false, status: 404, error: '帖子不存在' };
    const nowIso = new Date().toISOString();
    let liked = false;
    let likeCount = row.like_count;

    withImmediateTransaction(this.db, () => {
      const existing = this.db
        .prepare('SELECT 1 FROM highlight_post_likes WHERE post_id = ? AND user_id = ?')
        .get(postId, actor.id);
      if (existing) {
        this.db.prepare('DELETE FROM highlight_post_likes WHERE post_id = ? AND user_id = ?').run(postId, actor.id);
        liked = false;
      } else {
        this.db
          .prepare('INSERT INTO highlight_post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)')
          .run(postId, actor.id, nowIso);
        liked = true;
      }
      const cntRow = toPlainRow<{ cnt: number }>(
        this.db.prepare('SELECT COUNT(*) AS cnt FROM highlight_post_likes WHERE post_id = ?').get(postId),
      );
      likeCount = Number(cntRow?.cnt ?? 0);
      this.db.prepare('UPDATE highlight_posts SET like_count = ? WHERE id = ?').run(likeCount, postId);

      this.store.syncHighlightLikeNotificationInTx({
        recipientId: row.author_id,
        actor,
        postId,
        postTitle: buildHighlightDisplayTitle(row.title, row.content),
        targetType: 'post',
        quoteContent: row.title || row.content || '你的集锦',
        liked,
        nowIso,
      });
    });

    return { ok: true, liked, likeCount };
  }

  public incrementShareCount(
    postId: string,
  ): { ok: true; shareCount: number } | { ok: false; status: number; error: string } {
    const row = toPlainRow<{ share_count: number }>(
      this.db.prepare('SELECT share_count FROM highlight_posts WHERE id = ?').get(postId),
    );
    if (!row) return { ok: false, status: 404, error: '帖子不存在' };
    let next = row.share_count + 1;
    withImmediateTransaction(this.db, () => {
      this.db.prepare('UPDATE highlight_posts SET share_count = share_count + 1 WHERE id = ?').run(postId);
      const updated = toPlainRow<{ share_count: number }>(
        this.db.prepare('SELECT share_count FROM highlight_posts WHERE id = ?').get(postId),
      );
      next = Number(updated?.share_count ?? next);
    });
    return { ok: true, shareCount: next };
  }

  public addComment(actor: PublicPlayer, postId: string, input: CreateHighlightCommentInput) {
    return this.commentsStore.addComment(actor, postId, input);
  }
  public deleteComment(actor: PublicPlayer, commentId: string) {
    return this.commentsStore.deleteComment(actor, commentId);
  }
  public toggleCommentLike(actor: PublicPlayer, commentId: string) {
    return this.commentsStore.toggleCommentLike(actor, commentId);
  }
  public addReply(actor: PublicPlayer, commentId: string, input: CreateHighlightReplyInput) {
    return this.commentsStore.addReply(actor, commentId, input);
  }
  public deleteReply(actor: PublicPlayer, replyId: string) {
    return this.commentsStore.deleteReply(actor, replyId);
  }
  public toggleReplyLike(actor: PublicPlayer, replyId: string) {
    return this.commentsStore.toggleReplyLike(actor, replyId);
  }
  public markSeen(userId: string, seenAt?: string | null): string {
    return markHighlightsSeen(this.db, userId, seenAt);
  }
}
