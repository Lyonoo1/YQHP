import crypto from 'node:crypto';
import { HIGHLIGHT_COMMENT_MAX_LEN } from '../src/shared/highlightsRules';
import { ANONYMOUS_DISPLAY_NAME, isAdminRole } from '../src/shared/scoring';
import type {
  CommentImageRecord,
  HighlightCommentRecord,
  HighlightReplyRecord,
  PublicPlayer,
} from '../src/shared/types';
import { toPlainRow, toPlainRows, withImmediateTransaction, type SqliteDb } from './db/sqlite';
import { notifyHighlightMentionsInTx } from './mentionNotifyService';
import { recordCommentImagesUsageInTx } from './stickerStore';
import type { ParkHupuStore } from './store';

interface PostSummaryRow {
  id: string;
  author_id: string;
  title: string | null;
  content: string;
  comment_count: number;
}

interface CommentDbRow {
  id: string;
  post_id: string;
  author_id: string;
  author_nickname: string;
  anonymous: number;
  content: string;
  images_json: string | null;
  like_count: number;
  created_at: string;
}

interface ReplyDbRow {
  id: string;
  comment_id: string;
  post_id: string;
  author_id: string;
  author_nickname: string;
  anonymous: number;
  reply_to_user_id: string | null;
  reply_to_nickname: string | null;
  content: string;
  images_json: string | null;
  like_count: number;
  created_at: string;
}

export interface CreateHighlightCommentInput {
  content?: string;
  anonymous?: boolean;
  images?: CommentImageRecord[];
}

export interface CreateHighlightReplyInput {
  content?: string;
  anonymous?: boolean;
  replyToUserId?: string;
  replyToNickname?: string;
  images?: CommentImageRecord[];
}

export function parseCommentImagesJson(
  raw: string | null | undefined,
): CommentImageRecord[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
    return parsed as CommentImageRecord[];
  } catch {
    return undefined;
  }
}

export function buildHighlightDisplayTitle(title: string | null | undefined, content: string): string {
  const cleanTitle = (title ?? '').trim();
  if (cleanTitle) return cleanTitle.slice(0, 40);
  const cleanContent = content.trim();
  if (cleanContent) return cleanContent.slice(0, 40);
  return '集锦锐评';
}

export class HighlightsCommentsStore {
  private readonly store: ParkHupuStore;
  private readonly db: SqliteDb;

  constructor(store: ParkHupuStore) {
    this.store = store;
    this.db = store.getSqliteDb();
  }

  public listPostComments(postId: string, currentUser: PublicPlayer | null): HighlightCommentRecord[] {
    const commentRows = toPlainRows<CommentDbRow>(
      this.db
        .prepare(
          `SELECT * FROM highlight_comments
           WHERE post_id = ?
           ORDER BY like_count DESC, created_at DESC`,
        )
        .all(postId),
    );
    const replyRows = toPlainRows<ReplyDbRow>(
      this.db
        .prepare('SELECT * FROM highlight_replies WHERE post_id = ? ORDER BY created_at ASC')
        .all(postId),
    );

    const userIds = new Set<string>();
    for (const c of commentRows) if (!c.anonymous) userIds.add(c.author_id);
    for (const r of replyRows) {
      if (!r.anonymous) userIds.add(r.author_id);
      if (r.reply_to_user_id) userIds.add(r.reply_to_user_id);
    }
    const userMap = this.store.getPublicUserSnapshotMap(userIds);

    const likedCommentIds = new Set<string>();
    const likedReplyIds = new Set<string>();
    if (currentUser) {
      if (commentRows.length > 0) {
        const ph = commentRows.map(() => '?').join(', ');
        const rows = toPlainRows<{ comment_id: string }>(
          this.db
            .prepare(
              `SELECT comment_id FROM highlight_comment_likes
               WHERE user_id = ? AND comment_id IN (${ph})`,
            )
            .all(currentUser.id, ...commentRows.map((c) => c.id)),
        );
        for (const r of rows) likedCommentIds.add(r.comment_id);
      }
      if (replyRows.length > 0) {
        const ph = replyRows.map(() => '?').join(', ');
        const rows = toPlainRows<{ reply_id: string }>(
          this.db
            .prepare(
              `SELECT reply_id FROM highlight_reply_likes
               WHERE user_id = ? AND reply_id IN (${ph})`,
            )
            .all(currentUser.id, ...replyRows.map((r) => r.id)),
        );
        for (const r of rows) likedReplyIds.add(r.reply_id);
      }
    }

    const viewerIsAdmin = Boolean(currentUser && isAdminRole(currentUser.role));
    const repliesByComment = new Map<string, HighlightReplyRecord[]>();
    for (const r of replyRows) {
      const isAnon = Boolean(r.anonymous);
      const author = !isAnon ? userMap.get(r.author_id) : undefined;
      const replyToUser = r.reply_to_user_id ? userMap.get(r.reply_to_user_id) : undefined;
      const imgs = parseCommentImagesJson(r.images_json);
      const item: HighlightReplyRecord = {
        id: r.id,
        commentId: r.comment_id,
        postId: r.post_id,
        authorId: isAnon ? 'anonymous' : r.author_id,
        authorNickname: isAnon ? ANONYMOUS_DISPLAY_NAME : (author?.nickname ?? r.author_nickname),
        ...(isAnon
          ? { anonymous: true }
          : {
              authorJerseyNumber: author?.jerseyNumber,
              authorAvatarBg: author?.avatarBg,
              authorAvatarPreset: author?.avatarPreset,
              authorRole: author?.role,
              authorHiddenFromRoster: author?.hiddenFromRoster,
            }),
        ...(r.reply_to_user_id ? { replyToUserId: r.reply_to_user_id } : {}),
        ...(r.reply_to_nickname
          ? { replyToNickname: replyToUser?.nickname ?? r.reply_to_nickname }
          : {}),
        content: r.content,
        ...(imgs ? { images: imgs } : {}),
        likeCount: r.like_count,
        likedByMe: likedReplyIds.has(r.id),
        canDelete: Boolean(currentUser && (currentUser.id === r.author_id || viewerIsAdmin)),
        createdAt: r.created_at,
      };
      const list = repliesByComment.get(r.comment_id) ?? [];
      list.push(item);
      repliesByComment.set(r.comment_id, list);
    }

    return commentRows.map((c) => {
      const isAnon = Boolean(c.anonymous);
      const author = !isAnon ? userMap.get(c.author_id) : undefined;
      const imgs = parseCommentImagesJson(c.images_json);
      return {
        id: c.id,
        postId: c.post_id,
        authorId: isAnon ? 'anonymous' : c.author_id,
        authorNickname: isAnon ? ANONYMOUS_DISPLAY_NAME : (author?.nickname ?? c.author_nickname),
        ...(isAnon
          ? { anonymous: true }
          : {
              authorJerseyNumber: author?.jerseyNumber,
              authorAvatarBg: author?.avatarBg,
              authorAvatarPreset: author?.avatarPreset,
              authorRole: author?.role,
              authorHiddenFromRoster: author?.hiddenFromRoster,
            }),
        content: c.content,
        ...(imgs ? { images: imgs } : {}),
        likeCount: c.like_count,
        likedByMe: likedCommentIds.has(c.id),
        replies: repliesByComment.get(c.id) ?? [],
        canDelete: Boolean(currentUser && (currentUser.id === c.author_id || viewerIsAdmin)),
        createdAt: c.created_at,
      };
    });
  }

  public addComment(
    actor: PublicPlayer,
    postId: string,
    input: CreateHighlightCommentInput,
  ):
    | { ok: true; comment: HighlightCommentRecord; commentCount: number }
    | { ok: false; status: number; error: string } {
    const latestActor = this.store.getPublicUserSnapshot(actor.id);
    if (!latestActor) return { ok: false, status: 403, error: '账号无效或已失效' };
    const postRow = toPlainRow<PostSummaryRow>(
      this.db
        .prepare('SELECT id, author_id, title, content, comment_count FROM highlight_posts WHERE id = ?')
        .get(postId),
    );
    if (!postRow) return { ok: false, status: 404, error: '帖子不存在' };

    const content = typeof input.content === 'string' ? input.content.trim() : '';
    if (content.length > HIGHLIGHT_COMMENT_MAX_LEN) {
      return { ok: false, status: 400, error: `评论最多 ${HIGHLIGHT_COMMENT_MAX_LEN} 字` };
    }
    const imgValidation = this.store.validateHighlightCommentImages(input.images);
    if (!imgValidation.ok) return { ok: false, status: 400, error: imgValidation.error };
    const images = imgValidation.images;
    if (!content && images.length === 0) {
      return { ok: false, status: 400, error: '请输入评论内容或附带图片' };
    }

    const anonymous = Boolean(input.anonymous);
    const commentId = `hc_${crypto.randomBytes(8).toString('hex')}`;
    const nowIso = new Date().toISOString();
    let commentCount = postRow.comment_count + 1;

    withImmediateTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO highlight_comments (
            id, post_id, author_id, author_nickname, anonymous, content, images_json, like_count, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        )
        .run(
          commentId,
          postId,
          latestActor.id,
          latestActor.nickname,
          anonymous ? 1 : 0,
          content,
          images.length > 0 ? JSON.stringify(images) : null,
          nowIso,
        );
      this.db
        .prepare('UPDATE highlight_posts SET comment_count = comment_count + 1 WHERE id = ?')
        .run(postId);
      const cntRow = toPlainRow<{ comment_count: number }>(
        this.db.prepare('SELECT comment_count FROM highlight_posts WHERE id = ?').get(postId),
      );
      commentCount = Number(cntRow?.comment_count ?? commentCount);

      if (images.length > 0) {
        recordCommentImagesUsageInTx(this.db, latestActor.id, images, nowIso);
      }

      const displayTitle = buildHighlightDisplayTitle(postRow.title, postRow.content);
      const notifiedIds = new Set<string>();
      if (postRow.author_id !== latestActor.id) {
        notifiedIds.add(postRow.author_id);
        this.store.pushHighlightNotificationInTx({
          recipientId: postRow.author_id,
          kind: 'highlight_comment',
          actorId: latestActor.id,
          actorNickname: latestActor.nickname,
          actorJerseyNumber: latestActor.jerseyNumber,
          actorAvatarBg: latestActor.avatarBg,
          actorAvatarPreset: latestActor.avatarPreset,
          actorRole: latestActor.role,
          actorHiddenFromRoster: latestActor.hiddenFromRoster,
          anonymous,
          playerId: '',
          playerNickname: '',
          postId,
          postTitle: displayTitle,
          commentId,
          content: (content || '[图片]').slice(0, 80),
          quoteContent: displayTitle.slice(0, 60),
          createdAt: nowIso,
        });
      }
      if (content.includes('@')) {
        notifyHighlightMentionsInTx({
          db: this.db,
          pushNotification: (n) => this.store.pushHighlightNotificationInTx(n),
          actor: latestActor,
          anonymous,
          text: content,
          postId,
          postTitle: displayTitle,
          commentId,
          excludeUserIds: notifiedIds,
          createdAt: nowIso,
        });
      }
    });

    return {
      ok: true,
      comment: {
        id: commentId,
        postId,
        authorId: anonymous ? 'anonymous' : latestActor.id,
        authorNickname: anonymous ? ANONYMOUS_DISPLAY_NAME : latestActor.nickname,
        ...(anonymous
          ? { anonymous: true }
          : {
              authorJerseyNumber: latestActor.jerseyNumber,
              authorAvatarBg: latestActor.avatarBg,
              authorAvatarPreset: latestActor.avatarPreset,
              authorRole: latestActor.role,
              authorHiddenFromRoster: latestActor.hiddenFromRoster,
            }),
        content,
        ...(images.length > 0 ? { images } : {}),
        likeCount: 0,
        likedByMe: false,
        replies: [],
        canDelete: true,
        createdAt: nowIso,
      },
      commentCount,
    };
  }

  public deleteComment(
    actor: PublicPlayer,
    commentId: string,
  ): { ok: true; postId: string; commentCount: number } | { ok: false; status: number; error: string } {
    const row = toPlainRow<CommentDbRow>(
      this.db.prepare('SELECT * FROM highlight_comments WHERE id = ?').get(commentId),
    );
    if (!row) return { ok: false, status: 404, error: '评论不存在或已删除' };
    if (row.author_id !== actor.id && !isAdminRole(actor.role)) {
      return { ok: false, status: 403, error: '仅评论作者或管理员可删除' };
    }

    const replyRows = toPlainRows<{ images_json: string | null }>(
      this.db.prepare('SELECT images_json FROM highlight_replies WHERE comment_id = ?').all(commentId),
    );
    const removedCount = 1 + replyRows.length;
    const filenames: string[] = [];
    for (const img of parseCommentImagesJson(row.images_json) ?? []) filenames.push(img.filename);
    for (const r of replyRows) {
      for (const img of parseCommentImagesJson(r.images_json) ?? []) filenames.push(img.filename);
    }

    let commentCount = 0;
    withImmediateTransaction(this.db, () => {
      this.db.prepare('DELETE FROM highlight_comments WHERE id = ?').run(commentId);
      this.db
        .prepare('UPDATE highlight_posts SET comment_count = MAX(0, comment_count - ?) WHERE id = ?')
        .run(removedCount, row.post_id);
      const cntRow = toPlainRow<{ comment_count: number }>(
        this.db.prepare('SELECT comment_count FROM highlight_posts WHERE id = ?').get(row.post_id),
      );
      commentCount = Number(cntRow?.comment_count ?? 0);
      this.store.deleteHighlightNotificationsInTx(row.post_id, { commentId });
    });
    for (const fn of filenames) this.store.removeCommentImageFile(fn);
    return { ok: true, postId: row.post_id, commentCount };
  }

  public toggleCommentLike(
    actor: PublicPlayer,
    commentId: string,
  ): { ok: true; liked: boolean; likeCount: number } | { ok: false; status: number; error: string } {
    const commentRow = toPlainRow<CommentDbRow>(
      this.db.prepare('SELECT * FROM highlight_comments WHERE id = ?').get(commentId),
    );
    if (!commentRow) return { ok: false, status: 404, error: '评论不存在' };
    const postRow = toPlainRow<PostSummaryRow>(
      this.db
        .prepare('SELECT id, author_id, title, content, comment_count FROM highlight_posts WHERE id = ?')
        .get(commentRow.post_id),
    );
    const nowIso = new Date().toISOString();
    let liked = false;
    let likeCount = commentRow.like_count;

    withImmediateTransaction(this.db, () => {
      const existing = this.db
        .prepare('SELECT 1 FROM highlight_comment_likes WHERE comment_id = ? AND user_id = ?')
        .get(commentId, actor.id);
      if (existing) {
        this.db
          .prepare('DELETE FROM highlight_comment_likes WHERE comment_id = ? AND user_id = ?')
          .run(commentId, actor.id);
        liked = false;
      } else {
        this.db
          .prepare('INSERT INTO highlight_comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)')
          .run(commentId, actor.id, nowIso);
        liked = true;
      }
      const cntRow = toPlainRow<{ cnt: number }>(
        this.db.prepare('SELECT COUNT(*) AS cnt FROM highlight_comment_likes WHERE comment_id = ?').get(commentId),
      );
      likeCount = Number(cntRow?.cnt ?? 0);
      this.db.prepare('UPDATE highlight_comments SET like_count = ? WHERE id = ?').run(likeCount, commentId);

      this.store.syncHighlightLikeNotificationInTx({
        recipientId: commentRow.author_id,
        actor,
        postId: commentRow.post_id,
        postTitle: buildHighlightDisplayTitle(postRow?.title, postRow?.content ?? ''),
        commentId,
        targetType: 'comment',
        quoteContent: commentRow.content || '[图片]',
        liked,
        nowIso,
      });
    });

    return { ok: true, liked, likeCount };
  }

  public addReply(
    actor: PublicPlayer,
    commentId: string,
    input: CreateHighlightReplyInput,
  ):
    | { ok: true; reply: HighlightReplyRecord; commentCount: number }
    | { ok: false; status: number; error: string } {
    const latestActor = this.store.getPublicUserSnapshot(actor.id);
    if (!latestActor) return { ok: false, status: 403, error: '账号无效或已失效' };
    const commentRow = toPlainRow<CommentDbRow>(
      this.db.prepare('SELECT * FROM highlight_comments WHERE id = ?').get(commentId),
    );
    if (!commentRow) return { ok: false, status: 404, error: '评论不存在' };
    const postRow = toPlainRow<PostSummaryRow>(
      this.db
        .prepare('SELECT id, author_id, title, content, comment_count FROM highlight_posts WHERE id = ?')
        .get(commentRow.post_id),
    );
    if (!postRow) return { ok: false, status: 404, error: '帖子不存在' };

    const content = typeof input.content === 'string' ? input.content.trim() : '';
    if (content.length > HIGHLIGHT_COMMENT_MAX_LEN) {
      return { ok: false, status: 400, error: `回复最多 ${HIGHLIGHT_COMMENT_MAX_LEN} 字` };
    }
    const imgValidation = this.store.validateHighlightCommentImages(input.images);
    if (!imgValidation.ok) return { ok: false, status: 400, error: imgValidation.error };
    const images = imgValidation.images;
    if (!content && images.length === 0) {
      return { ok: false, status: 400, error: '请输入回复内容或附带图片' };
    }

    const replyToUserId =
      typeof input.replyToUserId === 'string' &&
      input.replyToUserId.trim() &&
      input.replyToUserId !== 'anonymous'
        ? input.replyToUserId.trim()
        : null;
    const replyToUser = replyToUserId ? this.store.getPublicUserSnapshot(replyToUserId) : null;
    const replyToNickname =
      replyToUser?.nickname ??
      (typeof input.replyToNickname === 'string' && input.replyToNickname.trim()
        ? input.replyToNickname.trim().slice(0, 40)
        : null);

    const anonymous = Boolean(input.anonymous);
    const replyId = `hr_${crypto.randomBytes(8).toString('hex')}`;
    const nowIso = new Date().toISOString();
    let commentCount = postRow.comment_count + 1;

    withImmediateTransaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO highlight_replies (
            id, comment_id, post_id, author_id, author_nickname, anonymous,
            reply_to_user_id, reply_to_nickname, content, images_json, like_count, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        )
        .run(
          replyId,
          commentId,
          commentRow.post_id,
          latestActor.id,
          latestActor.nickname,
          anonymous ? 1 : 0,
          replyToUser?.id ?? null,
          replyToNickname,
          content,
          images.length > 0 ? JSON.stringify(images) : null,
          nowIso,
        );
      this.db
        .prepare('UPDATE highlight_posts SET comment_count = comment_count + 1 WHERE id = ?')
        .run(commentRow.post_id);
      const cntRow = toPlainRow<{ comment_count: number }>(
        this.db.prepare('SELECT comment_count FROM highlight_posts WHERE id = ?').get(commentRow.post_id),
      );
      commentCount = Number(cntRow?.comment_count ?? commentCount);

      if (images.length > 0) {
        recordCommentImagesUsageInTx(this.db, latestActor.id, images, nowIso);
      }

      const displayTitle = buildHighlightDisplayTitle(postRow.title, postRow.content);
      const recipients = new Set<string>();
      if (replyToUser?.id && replyToUser.id !== latestActor.id) recipients.add(replyToUser.id);
      if (commentRow.author_id && commentRow.author_id !== latestActor.id) {
        recipients.add(commentRow.author_id);
      }
      for (const recipientId of recipients) {
        this.store.pushHighlightNotificationInTx({
          recipientId,
          kind: 'highlight_reply',
          actorId: latestActor.id,
          actorNickname: latestActor.nickname,
          actorJerseyNumber: latestActor.jerseyNumber,
          actorAvatarBg: latestActor.avatarBg,
          actorAvatarPreset: latestActor.avatarPreset,
          actorRole: latestActor.role,
          actorHiddenFromRoster: latestActor.hiddenFromRoster,
          anonymous,
          playerId: '',
          playerNickname: '',
          postId: commentRow.post_id,
          postTitle: displayTitle,
          commentId,
          replyId,
          content: (content || '[图片]').slice(0, 80),
          quoteContent: (commentRow.content || '[图片]').slice(0, 60),
          createdAt: nowIso,
        });
      }
      if (content.includes('@')) {
        notifyHighlightMentionsInTx({
          db: this.db,
          pushNotification: (n) => this.store.pushHighlightNotificationInTx(n),
          actor: latestActor,
          anonymous,
          text: content,
          postId: commentRow.post_id,
          postTitle: displayTitle,
          commentId,
          replyId,
          excludeUserIds: recipients,
          createdAt: nowIso,
        });
      }
    });

    return {
      ok: true,
      reply: {
        id: replyId,
        commentId,
        postId: commentRow.post_id,
        authorId: anonymous ? 'anonymous' : latestActor.id,
        authorNickname: anonymous ? ANONYMOUS_DISPLAY_NAME : latestActor.nickname,
        ...(anonymous
          ? { anonymous: true }
          : {
              authorJerseyNumber: latestActor.jerseyNumber,
              authorAvatarBg: latestActor.avatarBg,
              authorAvatarPreset: latestActor.avatarPreset,
              authorRole: latestActor.role,
              authorHiddenFromRoster: latestActor.hiddenFromRoster,
            }),
        ...(replyToUser?.id ? { replyToUserId: replyToUser.id } : {}),
        ...(replyToNickname ? { replyToNickname } : {}),
        content,
        ...(images.length > 0 ? { images } : {}),
        likeCount: 0,
        likedByMe: false,
        canDelete: true,
        createdAt: nowIso,
      },
      commentCount,
    };
  }

  public deleteReply(
    actor: PublicPlayer,
    replyId: string,
  ):
    | { ok: true; postId: string; commentId: string; commentCount: number }
    | { ok: false; status: number; error: string } {
    const row = toPlainRow<ReplyDbRow>(
      this.db.prepare('SELECT * FROM highlight_replies WHERE id = ?').get(replyId),
    );
    if (!row) return { ok: false, status: 404, error: '回复不存在或已删除' };
    if (row.author_id !== actor.id && !isAdminRole(actor.role)) {
      return { ok: false, status: 403, error: '仅回复作者或管理员可删除' };
    }

    const filenames = (parseCommentImagesJson(row.images_json) ?? []).map((img) => img.filename);
    let commentCount = 0;
    withImmediateTransaction(this.db, () => {
      this.db.prepare('DELETE FROM highlight_replies WHERE id = ?').run(replyId);
      this.db
        .prepare('UPDATE highlight_posts SET comment_count = MAX(0, comment_count - 1) WHERE id = ?')
        .run(row.post_id);
      const cntRow = toPlainRow<{ comment_count: number }>(
        this.db.prepare('SELECT comment_count FROM highlight_posts WHERE id = ?').get(row.post_id),
      );
      commentCount = Number(cntRow?.comment_count ?? 0);
      this.store.deleteHighlightNotificationsInTx(row.post_id, { replyId });
    });
    for (const fn of filenames) this.store.removeCommentImageFile(fn);
    return { ok: true, postId: row.post_id, commentId: row.comment_id, commentCount };
  }

  public toggleReplyLike(
    actor: PublicPlayer,
    replyId: string,
  ): { ok: true; liked: boolean; likeCount: number } | { ok: false; status: number; error: string } {
    const replyRow = toPlainRow<ReplyDbRow>(
      this.db.prepare('SELECT * FROM highlight_replies WHERE id = ?').get(replyId),
    );
    if (!replyRow) return { ok: false, status: 404, error: '回复不存在' };
    const postRow = toPlainRow<PostSummaryRow>(
      this.db
        .prepare('SELECT id, author_id, title, content, comment_count FROM highlight_posts WHERE id = ?')
        .get(replyRow.post_id),
    );
    const nowIso = new Date().toISOString();
    let liked = false;
    let likeCount = replyRow.like_count;

    withImmediateTransaction(this.db, () => {
      const existing = this.db
        .prepare('SELECT 1 FROM highlight_reply_likes WHERE reply_id = ? AND user_id = ?')
        .get(replyId, actor.id);
      if (existing) {
        this.db
          .prepare('DELETE FROM highlight_reply_likes WHERE reply_id = ? AND user_id = ?')
          .run(replyId, actor.id);
        liked = false;
      } else {
        this.db
          .prepare('INSERT INTO highlight_reply_likes (reply_id, user_id, created_at) VALUES (?, ?, ?)')
          .run(replyId, actor.id, nowIso);
        liked = true;
      }
      const cntRow = toPlainRow<{ cnt: number }>(
        this.db.prepare('SELECT COUNT(*) AS cnt FROM highlight_reply_likes WHERE reply_id = ?').get(replyId),
      );
      likeCount = Number(cntRow?.cnt ?? 0);
      this.db.prepare('UPDATE highlight_replies SET like_count = ? WHERE id = ?').run(likeCount, replyId);

      this.store.syncHighlightLikeNotificationInTx({
        recipientId: replyRow.author_id,
        actor,
        postId: replyRow.post_id,
        postTitle: buildHighlightDisplayTitle(postRow?.title, postRow?.content ?? ''),
        commentId: replyRow.comment_id,
        replyId,
        targetType: 'reply',
        quoteContent: replyRow.content || '[图片]',
        liked,
        nowIso,
      });
    });

    return { ok: true, liked, likeCount };
  }
}
