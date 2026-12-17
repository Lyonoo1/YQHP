import path from 'node:path';
import {
  getDiningMembers,
  getMemberRoomTeam,
  getRoomAllStarterMembers,
  getRoomTeamCount,
  getRoomTeamLabel,
  isDiningRoom,
} from '../../src/shared/scoring';
import type { MatchRoom } from '../../src/shared/types';
import { toPlainRow, withImmediateTransaction, type SqliteDb } from './sqlite';
import { initStickerSchema } from './stickerSchema';

export const MAIN_DB_FILENAME = 'yqhp.db';
export const MAIN_SCHEMA_VERSION = 1;

export function getMainDbPath(dataDir: string): string {
  return path.join(path.resolve(dataDir), MAIN_DB_FILENAME);
}

const MAIN_SCHEMA_DDL = `
-- 1. 元数据与版本控制
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 2. 用户表
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  account_norm TEXT NOT NULL UNIQUE,
  nickname TEXT NOT NULL,
  jersey_number TEXT NOT NULL,
  avatar_bg TEXT,
  avatar_preset TEXT,
  role TEXT NOT NULL DEFAULT 'player',
  hidden_from_roster INTEGER NOT NULL DEFAULT 0,
  can_create_dining INTEGER NOT NULL DEFAULT 0,
  is_default_password INTEGER NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL DEFAULT 0,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_role_hidden ON users(role, hidden_from_roster);

-- 3. 评分表（永久留存，按 week_key 隔离当周与历史）
CREATE TABLE IF NOT EXISTS ratings (
  id TEXT PRIMARY KEY,
  week_key TEXT NOT NULL,
  rating_date TEXT NOT NULL,
  player_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  stars REAL NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0,
  room_id TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ratings_week_player ON ratings(week_key, player_id);
CREATE INDEX IF NOT EXISTS idx_ratings_week_author ON ratings(week_key, author_id);
CREATE INDEX IF NOT EXISTS idx_ratings_lookup_room ON ratings(player_id, author_id, room_id);
CREATE INDEX IF NOT EXISTS idx_ratings_lookup_date ON ratings(player_id, author_id, rating_date);
CREATE INDEX IF NOT EXISTS idx_ratings_player_date ON ratings(player_id, rating_date DESC);

-- 4. 评论与回复及点赞（永久留存，按 week_key 区分当周与历史）
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  week_key TEXT NOT NULL,
  player_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_nickname TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0,
  author_stars REAL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_week_player ON comments(week_key, player_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_week_author ON comments(week_key, author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_player_created ON comments(player_id, created_at DESC);

CREATE TABLE IF NOT EXISTS comment_likes (
  comment_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (comment_id, user_id),
  FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS replies (
  id TEXT PRIMARY KEY,
  comment_id TEXT NOT NULL,
  week_key TEXT NOT NULL,
  player_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_nickname TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0,
  reply_to_user_id TEXT,
  reply_to_nickname TEXT,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_replies_comment ON replies(comment_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_replies_week_author ON replies(week_key, author_id);

CREATE TABLE IF NOT EXISTS reply_likes (
  reply_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (reply_id, user_id),
  FOREIGN KEY (reply_id) REFERENCES replies(id) ON DELETE CASCADE
);

-- 5. 约球 / 约饭房间表（活跃与历史统一存储，取消 60/80 条截断）
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  room_kind TEXT NOT NULL DEFAULT 'basketball',
  title TEXT NOT NULL,
  court_note TEXT NOT NULL,
  court_type TEXT NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  score_red INTEGER,
  score_blue INTEGER,
  scheduled_at TEXT,
  started_at TEXT,
  ended_at TEXT,
  created_at TEXT NOT NULL,
  sort_ts TEXT NOT NULL,
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rooms_status_sort ON rooms(status, sort_ts DESC);
CREATE INDEX IF NOT EXISTS idx_rooms_creator ON rooms(creator_id, created_at DESC);

CREATE TABLE IF NOT EXISTS room_participants (
  room_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role_label TEXT NOT NULL,
  is_host INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (room_id, user_id),
  FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_room_participants_user ON room_participants(user_id);

-- 6. 通知表（取消全局 800 条截断，按单用户合理清理）
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  recipient_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  room_id TEXT,
  comment_id TEXT,
  reply_id TEXT,
  week_key TEXT,
  read INTEGER NOT NULL DEFAULT 0,
  is_mock INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_read ON notifications(recipient_id, read);
CREATE INDEX IF NOT EXISTS idx_notifications_room ON notifications(room_id) WHERE room_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_comment ON notifications(comment_id) WHERE comment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_reply ON notifications(reply_id) WHERE reply_id IS NOT NULL;

-- 7. 周榜冻结归档表（完整保留现有 archives/*.json 快照）
CREATE TABLE IF NOT EXISTS weekly_archives (
  week_key TEXT PRIMARY KEY,
  range_start TEXT NOT NULL,
  range_end TEXT NOT NULL,
  rater_count INTEGER NOT NULL,
  rating_count INTEGER NOT NULL,
  archive_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 8. 登出黑名单持久化
CREATE TABLE IF NOT EXISTS revoked_sessions (
  jti TEXT PRIMARY KEY,
  exp_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_revoked_sessions_exp ON revoked_sessions(exp_ms);

-- 9. AI 配置、禁用名单与无限容量调用日志
CREATE TABLE IF NOT EXISTS ai_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,
  mock_seed_version INTEGER NOT NULL,
  bubble_enabled INTEGER NOT NULL,
  daily_comment_prompts_enabled INTEGER NOT NULL,
  encrypted_api_key_json TEXT,
  api_key_mask TEXT,
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  daily_request_limit_per_user INTEGER NOT NULL,
  daily_token_limit_per_user INTEGER NOT NULL,
  input_price_per_million_cny REAL NOT NULL,
  output_price_per_million_cny REAL NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS ai_disabled_users (
  user_id TEXT PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  nickname TEXT NOT NULL,
  account TEXT NOT NULL,
  jersey_number TEXT NOT NULL,
  avatar_bg TEXT,
  avatar_preset TEXT,
  role TEXT NOT NULL,
  model TEXT NOT NULL,
  enable_thinking INTEGER NOT NULL,
  prompt_tokens INTEGER NOT NULL,
  completion_tokens INTEGER NOT NULL,
  reasoning_tokens INTEGER NOT NULL,
  total_tokens INTEGER NOT NULL,
  usage_source TEXT NOT NULL,
  ttft_ms INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  status TEXT NOT NULL,
  error_message TEXT,
  preset_tag TEXT,
  estimated_cost_cny REAL NOT NULL,
  is_mock INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  created_date_key TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_logs_created ON ai_usage_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_logs_user_date ON ai_usage_logs(user_id, created_date_key, is_mock, status);
CREATE INDEX IF NOT EXISTS idx_ai_logs_mock_created ON ai_usage_logs(is_mock, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_logs_date_mock ON ai_usage_logs(created_date_key, is_mock);

-- 10. 每日评论词库与称号缓存
CREATE TABLE IF NOT EXISTS daily_comment_prompts (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  state_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 11. 每周票选（周最佳 MVP / 周最黑，每人每榜严格 1 票）
CREATE TABLE IF NOT EXISTS weekly_votes (
  week_key TEXT NOT NULL,
  category TEXT NOT NULL,
  voter_id TEXT NOT NULL,
  target_player_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (week_key, category, voter_id)
);
CREATE INDEX IF NOT EXISTS idx_weekly_votes_week_cat_target
  ON weekly_votes(week_key, category, target_player_id);

-- 12. 早 6 点每日/每周评分总结快照
CREATE TABLE IF NOT EXISTS summary_digests (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  period_key TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  UNIQUE(kind, period_key)
);
CREATE INDEX IF NOT EXISTS idx_summary_digests_generated ON summary_digests(generated_at DESC);

-- 13. 集锦锐评社区（永久帖子、流式媒体、2级评论与点赞）
CREATE TABLE IF NOT EXISTS highlight_posts (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL,
  author_nickname TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0,
  title TEXT,
  content TEXT NOT NULL DEFAULT '',
  topic TEXT,
  linked_player_ids_json TEXT NOT NULL DEFAULT '[]',
  pinned INTEGER NOT NULL DEFAULT 0,
  pinned_at TEXT,
  like_count INTEGER NOT NULL DEFAULT 0,
  comment_count INTEGER NOT NULL DEFAULT 0,
  share_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_highlight_posts_pinned_created
  ON highlight_posts(pinned DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_highlight_posts_topic_created
  ON highlight_posts(topic, pinned DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_highlight_posts_author
  ON highlight_posts(author_id, created_at DESC);

CREATE TABLE IF NOT EXISTS highlight_media (
  id TEXT PRIMARY KEY,
  uploader_id TEXT NOT NULL,
  post_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  kind TEXT NOT NULL,
  filename TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  duration_sec REAL,
  poster_filename TEXT,
  poster_bytes INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (post_id) REFERENCES highlight_posts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_highlight_media_post_sort
  ON highlight_media(post_id, sort_order ASC);
CREATE INDEX IF NOT EXISTS idx_highlight_media_status_created
  ON highlight_media(status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_highlight_media_uploader_status
  ON highlight_media(uploader_id, status);

CREATE TABLE IF NOT EXISTS highlight_post_likes (
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (post_id, user_id),
  FOREIGN KEY (post_id) REFERENCES highlight_posts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS highlight_comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_nickname TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL DEFAULT '',
  images_json TEXT,
  like_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (post_id) REFERENCES highlight_posts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_highlight_comments_post_created
  ON highlight_comments(post_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_highlight_comments_post_likes
  ON highlight_comments(post_id, like_count DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS highlight_comment_likes (
  comment_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (comment_id, user_id),
  FOREIGN KEY (comment_id) REFERENCES highlight_comments(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS highlight_replies (
  id TEXT PRIMARY KEY,
  comment_id TEXT NOT NULL,
  post_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_nickname TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0,
  reply_to_user_id TEXT,
  reply_to_nickname TEXT,
  content TEXT NOT NULL DEFAULT '',
  images_json TEXT,
  like_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (comment_id) REFERENCES highlight_comments(id) ON DELETE CASCADE,
  FOREIGN KEY (post_id) REFERENCES highlight_posts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_highlight_replies_comment_created
  ON highlight_replies(comment_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_highlight_replies_post
  ON highlight_replies(post_id);

CREATE TABLE IF NOT EXISTS highlight_reply_likes (
  reply_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (reply_id, user_id),
  FOREIGN KEY (reply_id) REFERENCES highlight_replies(id) ON DELETE CASCADE
);
`;

function ensureColumnExists(db: SqliteDb, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  if (!cols.some((c) => c?.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initMainSchema(db: SqliteDb): void {
  withImmediateTransaction(db, () => {
    db.exec(MAIN_SCHEMA_DDL);
    ensureColumnExists(db, 'comments', 'images_json', 'TEXT');
    ensureColumnExists(db, 'replies', 'images_json', 'TEXT');
    ensureColumnExists(db, 'notifications', 'post_id', 'TEXT');
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_notifications_post ON notifications(post_id) WHERE post_id IS NOT NULL;',
    );
    db.prepare(
      'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
    ).run(MAIN_SCHEMA_VERSION, 'initial_main_schema', new Date().toISOString());
    db.prepare(
      'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
    ).run(2, 'comment_images_votes_digests', new Date().toISOString());
    db.prepare(
      'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
    ).run(3, 'highlights_community', new Date().toISOString());
    initStickerSchema(db);
  });
}

export function getAppMeta(db: SqliteDb, key: string): string | null {
  const row = toPlainRow<{ value?: string }>(
    db.prepare('SELECT value FROM app_meta WHERE key = ?').get(key),
  );
  return typeof row?.value === 'string' ? row.value : null;
}

export function setAppMeta(db: SqliteDb, key: string, value: string): void {
  db.prepare(
    'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

export function computeRoomSortTs(room: MatchRoom): string {
  return room.endedAt ?? room.scheduledAt ?? room.createdAt;
}

export interface RoomParticipantRow {
  roomId: string;
  userId: string;
  roleLabel: string;
  isHost: number;
}

export function extractRoomParticipants(room: MatchRoom): RoomParticipantRow[] {
  const userIds = new Set<string>();
  const dining = isDiningRoom(room);

  if (room.creatorId && room.creatorId !== 'deleted') {
    userIds.add(room.creatorId);
  }
  if (dining) {
    for (const member of getDiningMembers(room)) {
      if (member?.userId && member.userId !== 'deleted') {
        userIds.add(member.userId);
      }
    }
  } else {
    for (const slot of getRoomAllStarterMembers(room)) {
      if (slot?.userId && slot.userId !== 'deleted') {
        userIds.add(slot.userId);
      }
    }
    for (const sub of room.bench ?? []) {
      if (sub?.userId && sub.userId !== 'deleted') {
        userIds.add(sub.userId);
      }
    }
    for (const poolMember of room.ballSpin?.pool ?? []) {
      if (poolMember?.userId && poolMember.userId !== 'deleted') {
        userIds.add(poolMember.userId);
      }
    }
  }

  const teamCount = dining ? 0 : getRoomTeamCount(room);
  const rows: RoomParticipantRow[] = [];
  for (const userId of userIds) {
    const isHost = room.creatorId === userId;
    const memberTeam = getMemberRoomTeam(room, userId);
    const inSpinPool = !dining && (room.ballSpin?.pool ?? []).some((m) => m.userId === userId);
    const roleLabel = dining
      ? isHost
        ? '约饭房主'
        : '约饭入席'
      : memberTeam !== null
        ? getRoomTeamLabel(memberTeam, teamCount)
        : inSpinPool
          ? '待分组池'
          : '房主';
    rows.push({
      roomId: room.id,
      userId,
      roleLabel,
      isHost: isHost ? 1 : 0,
    });
  }
  return rows;
}

export function upsertRoomInTx(db: SqliteDb, room: MatchRoom): void {
  const roomKind = isDiningRoom(room) ? 'dining' : 'basketball';
  const sortTs = computeRoomSortTs(room);

  db.prepare(
    `INSERT INTO rooms (
      id, room_kind, title, court_note, court_type, mode, status, creator_id,
      score_red, score_blue, scheduled_at, started_at, ended_at, created_at, sort_ts, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      room_kind = excluded.room_kind,
      title = excluded.title,
      court_note = excluded.court_note,
      court_type = excluded.court_type,
      mode = excluded.mode,
      status = excluded.status,
      creator_id = excluded.creator_id,
      score_red = excluded.score_red,
      score_blue = excluded.score_blue,
      scheduled_at = excluded.scheduled_at,
      started_at = excluded.started_at,
      ended_at = excluded.ended_at,
      created_at = excluded.created_at,
      sort_ts = excluded.sort_ts,
      payload_json = excluded.payload_json`,
  ).run(
    room.id,
    roomKind,
    room.title,
    room.courtNote,
    room.courtType,
    room.mode,
    room.status,
    room.creatorId,
    typeof room.scoreRed === 'number' ? room.scoreRed : null,
    typeof room.scoreBlue === 'number' ? room.scoreBlue : null,
    room.scheduledAt ?? null,
    room.startedAt ?? null,
    room.endedAt ?? null,
    room.createdAt,
    sortTs,
    JSON.stringify(room),
  );

  db.prepare('DELETE FROM room_participants WHERE room_id = ?').run(room.id);
  const participants = extractRoomParticipants(room);
  const insertParticipant = db.prepare(
    'INSERT INTO room_participants (room_id, user_id, role_label, is_host) VALUES (?, ?, ?, ?)',
  );
  for (const p of participants) {
    insertParticipant.run(p.roomId, p.userId, p.roleLabel, p.isHost);
  }
}
