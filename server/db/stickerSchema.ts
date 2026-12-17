import type { SqliteDb } from './sqlite';

const STICKER_SCHEMA_DDL = `
-- 14. 表情包收藏表（每人收藏上限 100 张，指向 comment-images 物理文件）
CREATE TABLE IF NOT EXISTS user_favorite_stickers (
  user_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  mime_type TEXT NOT NULL DEFAULT 'image/webp',
  bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, filename)
);
CREATE INDEX IF NOT EXISTS idx_fav_stickers_user_created
  ON user_favorite_stickers(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fav_stickers_filename
  ON user_favorite_stickers(filename);

-- 15. 全站表情图使用流水表（用于近 30 天热榜聚合）
CREATE TABLE IF NOT EXISTS sticker_usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  mime_type TEXT NOT NULL DEFAULT 'image/webp',
  bytes INTEGER NOT NULL DEFAULT 0,
  used_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sticker_usage_used_at
  ON sticker_usage_events(used_at DESC);
CREATE INDEX IF NOT EXISTS idx_sticker_usage_filename_used
  ON sticker_usage_events(filename, used_at DESC);
`;

export function initStickerSchema(db: SqliteDb): void {
  db.exec(STICKER_SCHEMA_DDL);
  db.prepare(
    'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
  ).run(4, 'stickers_cabinet_and_usage', new Date().toISOString());
}
