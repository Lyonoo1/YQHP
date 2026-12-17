import type { HighlightActivityPostMeta, HighlightsActivityMeta } from '../src/shared/types';
import { toPlainRow, toPlainRows, type SqliteDb } from './db/sqlite';

const RECENT_POSTS_LIMIT = 100;

const HIGHLIGHT_READ_STATE_DDL = `
CREATE TABLE IF NOT EXISTS highlight_read_state (
  user_id TEXT PRIMARY KEY,
  last_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

const initializedDbs = new WeakSet<SqliteDb>();

export function ensureHighlightReadStateTable(db: SqliteDb): void {
  if (initializedDbs.has(db)) return;
  db.exec(HIGHLIGHT_READ_STATE_DDL);
  initializedDbs.add(db);
}

function parseIsoMs(iso: string | null | undefined): number {
  if (!iso || typeof iso !== 'string') return Number.NaN;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

function pickLaterIso(a: string | null | undefined, b: string | null | undefined): string | null {
  const aMs = parseIsoMs(a);
  const bMs = parseIsoMs(b);
  if (Number.isNaN(aMs) && Number.isNaN(bMs)) return null;
  if (Number.isNaN(aMs)) return b ?? null;
  if (Number.isNaN(bMs)) return a ?? null;
  return bMs > aMs ? (b as string) : (a as string);
}

interface HighlightActivityRow {
  id: string;
  author_id: string;
  created_at: string;
}

interface HighlightReadStateRow {
  last_seen_at: string;
}

/**
 * 为 /api/bootstrap 构建极轻量的集锦动态摘要：
 * - 仅返回最近 100 条帖子的 id / createdAt / isMine（绝不暴露匿名帖的真实 author_id）
 * - 为已登录用户附带服务端持久化的 lastSeenAt 水位（跨设备与清缓存不丢失）
 */
export function getHighlightsActivity(
  db: SqliteDb,
  currentUserId: string | null,
  now: Date = new Date(),
): HighlightsActivityMeta {
  ensureHighlightReadStateTable(db);

  const rows = toPlainRows<HighlightActivityRow>(
    db
      .prepare(
        `SELECT id, author_id, created_at
         FROM highlight_posts
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(RECENT_POSTS_LIMIT),
  );

  const recentPosts: HighlightActivityPostMeta[] = rows.map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    ...(currentUserId && row.author_id === currentUserId ? { isMine: true } : {}),
  }));

  let lastSeenAt: string | null = null;
  if (currentUserId) {
    const readRow = toPlainRow<HighlightReadStateRow>(
      db
        .prepare('SELECT last_seen_at FROM highlight_read_state WHERE user_id = ?')
        .get(currentUserId),
    );
    if (readRow?.last_seen_at) {
      lastSeenAt = readRow.last_seen_at;
    }
  }

  return {
    recentPosts,
    latestPostAt: rows[0]?.created_at ?? null,
    lastSeenAt,
    serverNow: now.toISOString(),
  };
}

/**
 * 推进登录用户的集锦已读水位（单调不回退）。
 * 默认使用服务器当前时间与最新帖子时间中的较大者，避免客户端时钟偏差。
 */
export function markHighlightsSeen(
  db: SqliteDb,
  userId: string,
  requestedSeenAt?: string | null,
  now: Date = new Date(),
): string {
  ensureHighlightReadStateTable(db);
  const nowIso = now.toISOString();

  const existingRow = toPlainRow<HighlightReadStateRow>(
    db.prepare('SELECT last_seen_at FROM highlight_read_state WHERE user_id = ?').get(userId),
  );
  const latestPostRow = toPlainRow<{ created_at: string }>(
    db
      .prepare('SELECT created_at FROM highlight_posts ORDER BY created_at DESC LIMIT 1')
      .get(),
  );

  // Cap client-provided cursor at max(nowIso, latestPostAt) so a fast client clock cannot skip future posts
  const maxAllowedIso = pickLaterIso(nowIso, latestPostRow?.created_at) ?? nowIso;
  const requestedMs = parseIsoMs(requestedSeenAt);
  const maxAllowedMs = parseIsoMs(maxAllowedIso);

  let targetIso = maxAllowedIso;
  if (!Number.isNaN(requestedMs) && !Number.isNaN(maxAllowedMs)) {
    targetIso = requestedMs <= maxAllowedMs ? (requestedSeenAt as string) : maxAllowedIso;
  }

  const nextSeenAt = pickLaterIso(existingRow?.last_seen_at, targetIso) ?? nowIso;

  db.prepare(
    `INSERT INTO highlight_read_state (user_id, last_seen_at, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       last_seen_at = excluded.last_seen_at,
       updated_at = excluded.updated_at`,
  ).run(userId, nextSeenAt, nowIso);

  return nextSeenAt;
}
