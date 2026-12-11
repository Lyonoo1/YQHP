import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  DEFAULT_INPUT_PRICE_PER_MILLION_CNY,
  DEFAULT_OUTPUT_PRICE_PER_MILLION_CNY,
  getShanghaiDateParts,
} from '../../src/shared/aiAnalytics';
import {
  getMemberRoomTeam,
  getRatingDateKey,
  getRoomMatchDateKey,
  getShanghaiDateKey,
  getShanghaiWeekKeyFromDateKey,
  getShanghaiWeekRange,
  isDiningRoom,
  normalizeAccount,
  normalizeStars,
} from '../../src/shared/scoring';
import {
  DAILY_SNAPSHOT_VERSION,
  type DailyAnalyticsSnapshot,
} from '../../src/shared/trackAnalytics';
import {
  isRegisteredEvent,
  type TrackEnv,
  type TrackEvent,
  type TrackRole,
} from '../../src/shared/trackEvents';
import type {
  AiUsageLogRecord,
  CommentRecord,
  MatchRoom,
  PlayerRatingRecord,
  PublicPlayer,
  UserNotification,
  UserRole,
  WeeklyArchive,
} from '../../src/shared/types';
import {
  getAnalyticsDbPath,
  getAnalyticsMeta,
  initAnalyticsSchema,
  setAnalyticsMeta,
} from './analyticsSchema';
import {
  getAppMeta,
  getMainDbPath,
  initMainSchema,
  setAppMeta,
  upsertRoomInTx,
} from './mainSchema';
import {
  checkpointAndClose,
  openSqliteDatabase,
  toPlainRow,
  toPlainRows,
  withImmediateTransaction,
  type SqliteDb,
} from './sqlite';

const ARCHIVE_WEEK_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const EVENTS_JSONL_FILE_RE = /^events-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const DAILY_SNAPSHOT_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const TRACK_ID_RE = /^[A-Za-z0-9_.:-]{4,128}$/;
const MAX_PAGE_LEN = 100;
const MAX_PROPS_KEYS = 20;
const MAX_PROP_STR_LEN = 120;
const MAX_PROP_KEY_LEN = 64;
const MAX_ENV_STR_LEN = 32;
const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface LegacyStoredUser extends PublicPlayer {
  passwordSalt: string;
  passwordHash: string;
  tokenVersion?: number;
  role?: UserRole;
  hiddenFromRoster?: boolean;
  isDefaultPassword?: boolean;
}

export interface LegacyMainDatabaseJson {
  currentDate: string;
  jerseySeedVersion?: number;
  adminMigrationVersion?: number;
  installBannerEnabled?: boolean;
  users: LegacyStoredUser[];
  ratings: PlayerRatingRecord[];
  comments: CommentRecord[];
  rooms: MatchRoom[];
  roomHistory?: MatchRoom[];
  notifications?: UserNotification[];
}

interface LegacyEncryptedSecret {
  iv: string;
  authTag: string;
  ciphertext: string;
}

interface LegacyAiStoreJson {
  version?: number;
  mockSeedVersion?: number;
  bubbleEnabled?: boolean;
  dailyCommentPromptsEnabled?: boolean;
  encryptedApiKey?: LegacyEncryptedSecret | null;
  apiKeyMask?: string | null;
  baseUrl?: string;
  model?: string;
  updatedAt?: string | null;
  governance?: {
    dailyRequestLimitPerUser?: number;
    dailyTokenLimitPerUser?: number;
    inputPricePerMillionCny?: number;
    outputPricePerMillionCny?: number;
    disabledUserIds?: string[];
  };
  logs?: Array<AiUsageLogRecord & { promptPreview?: string }>;
}

function normalizeTrackRole(role: unknown): TrackRole {
  if (
    role === 'super_admin' ||
    role === 'admin' ||
    role === 'player' ||
    role === 'spectator' ||
    role === 'anonymous'
  ) {
    return role;
  }
  return 'anonymous';
}

function sanitizeOptionalShortText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function sanitizeProps(raw: unknown): Record<string, string | number | boolean> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const clean: Record<string, string | number | boolean> = {};
  let count = 0;
  let inspected = 0;

  for (const [rawKey, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_PROPS_KEYS || inspected >= 100) break;
    inspected += 1;

    const key = rawKey.trim().slice(0, MAX_PROP_KEY_LEN);
    if (!key || UNSAFE_OBJECT_KEYS.has(key)) continue;

    if (typeof value === 'string') {
      clean[key] = value.slice(0, MAX_PROP_STR_LEN);
      count += 1;
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) {
        clean[key] = value;
        count += 1;
      }
    } else if (typeof value === 'boolean') {
      clean[key] = value;
      count += 1;
    }
  }

  return count > 0 ? clean : undefined;
}

function sanitizeEnv(raw: unknown): TrackEnv {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    standalone: Boolean(obj.standalone),
    os: typeof obj.os === 'string' ? obj.os.trim().slice(0, MAX_ENV_STR_LEN) : '',
    browser: typeof obj.browser === 'string' ? obj.browser.trim().slice(0, MAX_ENV_STR_LEN) : '',
    in_wechat: Boolean(obj.in_wechat),
    viewport: typeof obj.viewport === 'string' ? obj.viewport.trim().slice(0, MAX_ENV_STR_LEN) : '',
  };
}

export function readLegacyJsonlEvents(filePath: string): TrackEvent[] {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8');
  const events: TrackEvent[] = [];

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.event !== 'string' || !isRegisteredEvent(obj.event)) continue;
      if (typeof obj.ts !== 'number' || !Number.isFinite(obj.ts)) continue;
      if (typeof obj.device_id !== 'string' || !TRACK_ID_RE.test(obj.device_id)) continue;
      if (typeof obj.session_id !== 'string' || !TRACK_ID_RE.test(obj.session_id)) continue;

      const userId =
        typeof obj.user_id === 'string' && obj.user_id.trim() ? obj.user_id.trim() : undefined;
      const page = sanitizeOptionalShortText(obj.page, MAX_PAGE_LEN);
      const referrerPage = sanitizeOptionalShortText(obj.referrer_page, MAX_PAGE_LEN);
      const props = sanitizeProps(obj.props);

      events.push({
        event: obj.event,
        ts: obj.ts,
        device_id: obj.device_id,
        ...(userId ? { user_id: userId } : {}),
        role: normalizeTrackRole(obj.role),
        session_id: obj.session_id,
        ...(page ? { page } : {}),
        ...(referrerPage ? { referrer_page: referrerPage } : {}),
        ...(props ? { props } : {}),
        env: sanitizeEnv(obj.env),
        source: obj.source === 'server' ? 'server' : 'client',
      });
    } catch {
      // Skip corrupted JSONL line
    }
  }

  return events;
}

function isValidDailySnapshot(
  data: unknown,
  expectedDateKey?: string,
): data is DailyAnalyticsSnapshot {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  if (obj.version !== 1 && obj.version !== DAILY_SNAPSHOT_VERSION) return false;
  if (typeof obj.dateKey !== 'string' || !DATE_KEY_RE.test(obj.dateKey)) return false;
  if (expectedDateKey && obj.dateKey !== expectedDateKey) return false;
  if (!obj.byRole || typeof obj.byRole !== 'object' || Array.isArray(obj.byRole)) return false;
  return true;
}

function backfillLegacyRoomMatchRatingsInMemory(data: LegacyMainDatabaseJson): void {
  if (!Array.isArray(data.ratings) || data.ratings.length === 0) return;
  const candidateRooms = [
    ...(Array.isArray(data.roomHistory) ? data.roomHistory : []),
    ...(Array.isArray(data.rooms) ? data.rooms : []),
  ].filter((room) => !isDiningRoom(room));
  if (candidateRooms.length === 0) return;

  const getNextDateKey = (dateKey: string): string | null => {
    const ms = Date.parse(`${dateKey}T12:00:00+08:00`);
    if (!Number.isFinite(ms)) return null;
    return getShanghaiDateKey(new Date(ms + 24 * 60 * 60 * 1000));
  };

  for (const r of data.ratings) {
    if (r.roomId) continue;
    const ratingDate = getRatingDateKey(r);
    let bestRoom: MatchRoom | null = null;
    let bestPriority = 0;
    let bestTimestamp = '';

    for (const room of candidateRooms) {
      if (room.matchRatings?.[r.authorId]?.[r.playerId] !== undefined) continue;
      if (getMemberRoomTeam(room, r.authorId) === null) continue;
      if (getMemberRoomTeam(room, r.playerId) === null) continue;
      const matchDateKey = getRoomMatchDateKey(room, ratingDate);
      const nextMatchDateKey = getNextDateKey(matchDateKey);
      const priority =
        matchDateKey === ratingDate ? 2 : nextMatchDateKey === ratingDate ? 1 : 0;
      if (priority === 0) continue;
      const roomTs = room.endedAt ?? room.startedAt ?? room.scheduledAt ?? room.createdAt;
      if (
        priority > bestPriority ||
        (priority === bestPriority && roomTs > bestTimestamp)
      ) {
        bestRoom = room;
        bestPriority = priority;
        bestTimestamp = roomTs;
      }
    }

    if (bestRoom) {
      if (!bestRoom.matchRatings) {
        bestRoom.matchRatings = {};
      }
      if (!bestRoom.matchRatings[r.authorId]) {
        bestRoom.matchRatings[r.authorId] = {};
      }
      bestRoom.matchRatings[r.authorId][r.playerId] = {
        stars: normalizeStars(r.stars),
        updatedAt: r.updatedAt,
      };
      r.roomId = bestRoom.id;
    }
  }
}

export interface MainMigrationSummary {
  migratedMain: boolean;
  migratedArchives: boolean;
  users: number;
  ratings: number;
  comments: number;
  replies: number;
  rooms: number;
  roomHistory: number;
  notifications: number;
  weeklyArchives: number;
}

export function migrateMainJsonToSqlite(db: SqliteDb, dataDir: string): MainMigrationSummary {
  const resolvedDir = path.resolve(dataDir);
  const summary: MainMigrationSummary = {
    migratedMain: false,
    migratedArchives: false,
    users: 0,
    ratings: 0,
    comments: 0,
    replies: 0,
    rooms: 0,
    roomHistory: 0,
    notifications: 0,
    weeklyArchives: 0,
  };

  const mainJsonPath = path.join(resolvedDir, 'park-hupu-db.json');
  const alreadyMigratedMain = getAppMeta(db, 'migrated_main_json') === '1';

  if (!alreadyMigratedMain && fs.existsSync(mainJsonPath)) {
    const existingUsersRow = toPlainRow<{ cnt: number }>(
      db.prepare('SELECT COUNT(*) AS cnt FROM users').get(),
    );
    if (Number(existingUsersRow?.cnt ?? 0) > 0) {
      withImmediateTransaction(db, () => {
        setAppMeta(db, 'migrated_main_json', '1');
      });
    } else {
      const raw = fs.readFileSync(mainJsonPath, 'utf8');
      const parsed = JSON.parse(raw) as LegacyMainDatabaseJson;
      if (parsed && Array.isArray(parsed.users) && parsed.users.length > 0) {
      const normalizedRatings: PlayerRatingRecord[] = Array.isArray(parsed.ratings)
        ? parsed.ratings.map((r) => ({
            ...r,
            ratingDate: getRatingDateKey(r),
          }))
        : [];
      const clonedData: LegacyMainDatabaseJson = {
        ...parsed,
        ratings: normalizedRatings,
        comments: Array.isArray(parsed.comments) ? parsed.comments : [],
        rooms: Array.isArray(parsed.rooms) ? parsed.rooms.map((r) => structuredClone(r)) : [],
        roomHistory: Array.isArray(parsed.roomHistory)
          ? parsed.roomHistory.map((r) => structuredClone(r))
          : [],
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      };
      backfillLegacyRoomMatchRatingsInMemory(clonedData);

      const currentDate =
        typeof clonedData.currentDate === 'string' && DATE_KEY_RE.test(clonedData.currentDate)
          ? clonedData.currentDate
          : getShanghaiDateKey();
      const currentWeekKey =
        getShanghaiWeekKeyFromDateKey(currentDate) ||
        getShanghaiWeekKeyFromDateKey(getShanghaiDateKey());

      withImmediateTransaction(db, () => {
        setAppMeta(db, 'current_date', currentDate);
        if (typeof clonedData.jerseySeedVersion === 'number') {
          setAppMeta(db, 'jersey_seed_version', String(Math.trunc(clonedData.jerseySeedVersion)));
        }
        if (typeof clonedData.adminMigrationVersion === 'number') {
          setAppMeta(
            db,
            'admin_migration_version',
            String(Math.trunc(clonedData.adminMigrationVersion)),
          );
        }
        setAppMeta(
          db,
          'install_banner_enabled',
          clonedData.installBannerEnabled === false ? '0' : '1',
        );

        const insertUser = db.prepare(
          `INSERT OR REPLACE INTO users (
            id, account, account_norm, nickname, jersey_number, avatar_bg, avatar_preset,
            role, hidden_from_roster, can_create_dining, is_default_password, token_version,
            password_salt, password_hash, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const u of clonedData.users) {
          insertUser.run(
            u.id,
            u.account,
            normalizeAccount(u.account),
            u.nickname,
            u.jerseyNumber,
            u.avatarBg ?? null,
            u.avatarPreset ?? null,
            u.role ?? 'player',
            u.hiddenFromRoster ? 1 : 0,
            u.canCreateDining ? 1 : 0,
            u.isDefaultPassword ? 1 : 0,
            typeof u.tokenVersion === 'number' ? Math.trunc(u.tokenVersion) : 0,
            u.passwordSalt,
            u.passwordHash,
            u.createdAt,
          );
          summary.users += 1;
        }

        const insertRating = db.prepare(
          `INSERT OR REPLACE INTO ratings (
            id, week_key, rating_date, player_id, author_id, stars, anonymous, room_id, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const r of clonedData.ratings) {
          const ratingDate = getRatingDateKey(r);
          const weekKey = getShanghaiWeekKeyFromDateKey(ratingDate) || currentWeekKey;
          insertRating.run(
            r.id,
            weekKey,
            ratingDate,
            r.playerId,
            r.authorId,
            r.stars,
            r.anonymous ? 1 : 0,
            r.roomId ?? null,
            r.updatedAt,
          );
          summary.ratings += 1;
        }

        const insertComment = db.prepare(
          `INSERT OR REPLACE INTO comments (
            id, week_key, player_id, author_id, author_nickname, anonymous, author_stars, content, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const insertCommentLike = db.prepare(
          'INSERT OR IGNORE INTO comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)',
        );
        const insertReply = db.prepare(
          `INSERT OR REPLACE INTO replies (
            id, comment_id, week_key, player_id, author_id, author_nickname, anonymous,
            reply_to_user_id, reply_to_nickname, content, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const insertReplyLike = db.prepare(
          'INSERT OR IGNORE INTO reply_likes (reply_id, user_id, created_at) VALUES (?, ?, ?)',
        );

        // Insert oldest -> newest so ORDER BY created_at DESC, rowid DESC preserves legacy unshift order
        for (let i = clonedData.comments.length - 1; i >= 0; i -= 1) {
          const c = clonedData.comments[i];
          insertComment.run(
            c.id,
            currentWeekKey,
            c.playerId,
            c.authorId,
            c.authorNickname,
            c.anonymous ? 1 : 0,
            typeof c.authorStars === 'number' ? c.authorStars : null,
            c.content,
            c.createdAt,
          );
          summary.comments += 1;

          for (const uid of c.likedBy ?? []) {
            if (typeof uid === 'string' && uid) {
              insertCommentLike.run(c.id, uid, c.createdAt);
            }
          }

          for (const rep of c.replies ?? []) {
            insertReply.run(
              rep.id,
              c.id,
              currentWeekKey,
              rep.playerId ?? c.playerId,
              rep.authorId,
              rep.authorNickname,
              rep.anonymous ? 1 : 0,
              rep.replyToUserId ?? null,
              rep.replyToNickname ?? null,
              rep.content,
              rep.createdAt,
            );
            summary.replies += 1;
            for (const uid of rep.likedBy ?? []) {
              if (typeof uid === 'string' && uid) {
                insertReplyLike.run(rep.id, uid, rep.createdAt);
              }
            }
          }
        }

        const seenRoomIds = new Set<string>();
        for (const room of clonedData.rooms) {
          if (seenRoomIds.has(room.id)) continue;
          seenRoomIds.add(room.id);
          upsertRoomInTx(db, room);
          summary.rooms += 1;
        }
        for (const histRoom of clonedData.roomHistory ?? []) {
          if (seenRoomIds.has(histRoom.id)) continue;
          seenRoomIds.add(histRoom.id);
          const normalizedHist: MatchRoom =
            histRoom.status === 'ended' ? histRoom : { ...histRoom, status: 'ended' };
          upsertRoomInTx(db, normalizedHist);
          summary.roomHistory += 1;
        }

        const insertNotification = db.prepare(
          `INSERT OR REPLACE INTO notifications (
            id, recipient_id, kind, actor_id, player_id, room_id, comment_id, reply_id,
            week_key, read, is_mock, created_at, payload_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const notifs = clonedData.notifications ?? [];
        for (let i = notifs.length - 1; i >= 0; i -= 1) {
          const n = notifs[i];
          insertNotification.run(
            n.id,
            n.recipientId,
            n.kind,
            n.actorId,
            n.playerId,
            n.roomId ?? null,
            n.commentId ?? null,
            n.replyId ?? null,
            n.weekKey ?? null,
            n.read ? 1 : 0,
            n.isMock ? 1 : 0,
            n.createdAt,
            JSON.stringify(n),
          );
          summary.notifications += 1;
        }

        setAppMeta(db, 'migrated_main_json', '1');
      });

      summary.migratedMain = true;
      }
    }
  }

  const archivesDir = path.join(resolvedDir, 'archives');
  const alreadyMigratedArchives = getAppMeta(db, 'migrated_archives_json') === '1';

  if (!alreadyMigratedArchives && fs.existsSync(archivesDir)) {
    const entries = fs.readdirSync(archivesDir);
    const archiveFiles = entries
      .filter((f) => f.endsWith('.json') && ARCHIVE_WEEK_KEY_RE.test(f.slice(0, -5)))
      .sort();

    if (archiveFiles.length > 0) {
      withImmediateTransaction(db, () => {
        const insertArchive = db.prepare(
          `INSERT OR IGNORE INTO weekly_archives (
            week_key, range_start, range_end, rater_count, rating_count, archive_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        );
        const nowIso = new Date().toISOString();

        for (const file of archiveFiles) {
          const weekKey = file.slice(0, -5);
          try {
            const raw = fs.readFileSync(path.join(archivesDir, file), 'utf8');
            const parsed = JSON.parse(raw) as WeeklyArchive;
            if (!parsed || parsed.weekKey !== weekKey || !Array.isArray(parsed.players)) {
              continue;
            }
            const range =
              parsed.range &&
              typeof parsed.range.start === 'string' &&
              typeof parsed.range.end === 'string'
                ? parsed.range
                : getShanghaiWeekRange(weekKey);
            const res = insertArchive.run(
              weekKey,
              range.start,
              range.end,
              typeof parsed.raterCount === 'number' ? Math.trunc(parsed.raterCount) : 0,
              typeof parsed.ratingCount === 'number' ? Math.trunc(parsed.ratingCount) : 0,
              JSON.stringify(parsed),
              nowIso,
            );
            if (Number(res.changes) > 0) {
              summary.weeklyArchives += 1;
            }
          } catch {
            // Skip malformed archive file
          }
        }
        setAppMeta(db, 'migrated_archives_json', '1');
      });
      summary.migratedArchives = true;
    }
  }

  return summary;
}

export interface AiMigrationSummary {
  migrated: boolean;
  logs: number;
  disabledUsers: number;
  hasEncryptedApiKey: boolean;
}

export function migrateAiJsonToSqlite(db: SqliteDb, dataDir: string): AiMigrationSummary {
  const resolvedDir = path.resolve(dataDir);
  const summary: AiMigrationSummary = {
    migrated: false,
    logs: 0,
    disabledUsers: 0,
    hasEncryptedApiKey: false,
  };

  if (getAppMeta(db, 'migrated_ai_json') === '1') {
    return summary;
  }

  const existingAiCfg = db.prepare('SELECT 1 FROM ai_config WHERE id = 1 LIMIT 1').get();
  if (existingAiCfg) {
    withImmediateTransaction(db, () => {
      setAppMeta(db, 'migrated_ai_json', '1');
    });
    return summary;
  }

  const aiJsonPath = path.join(resolvedDir, 'ai-store.json');
  if (!fs.existsSync(aiJsonPath)) {
    return summary;
  }

  const raw = fs.readFileSync(aiJsonPath, 'utf8');
  const parsed = JSON.parse(raw) as LegacyAiStoreJson;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return summary;
  }

  const gov = parsed.governance ?? {};
  const dailyRequestLimitPerUser =
    typeof gov.dailyRequestLimitPerUser === 'number'
      ? Math.max(0, Math.trunc(gov.dailyRequestLimitPerUser))
      : 50;
  const dailyTokenLimitPerUser =
    typeof gov.dailyTokenLimitPerUser === 'number'
      ? Math.max(0, Math.trunc(gov.dailyTokenLimitPerUser))
      : 0;
  const inputPricePerMillionCny =
    typeof gov.inputPricePerMillionCny === 'number' && gov.inputPricePerMillionCny >= 0
      ? gov.inputPricePerMillionCny
      : DEFAULT_INPUT_PRICE_PER_MILLION_CNY;
  const outputPricePerMillionCny =
    typeof gov.outputPricePerMillionCny === 'number' && gov.outputPricePerMillionCny >= 0
      ? gov.outputPricePerMillionCny
      : DEFAULT_OUTPUT_PRICE_PER_MILLION_CNY;
  const disabledUserIds = Array.isArray(gov.disabledUserIds)
    ? Array.from(new Set(gov.disabledUserIds.filter((id): id is string => typeof id === 'string')))
    : [];

  const encryptedApiKey = parsed.encryptedApiKey ?? null;
  const encryptedApiKeyJson = encryptedApiKey ? JSON.stringify(encryptedApiKey) : null;
  const apiKeyMask = typeof parsed.apiKeyMask === 'string' ? parsed.apiKeyMask : null;
  const baseUrl =
    typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
      ? parsed.baseUrl.trim()
      : DEFAULT_AI_BASE_URL;
  const model =
    typeof parsed.model === 'string' && parsed.model.trim()
      ? parsed.model.trim()
      : DEFAULT_AI_MODEL;
  const updatedAt = typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null;
  const version = typeof parsed.version === 'number' ? Math.trunc(parsed.version) : 1;
  const mockSeedVersion =
    typeof parsed.mockSeedVersion === 'number' ? Math.trunc(parsed.mockSeedVersion) : 0;
  const bubbleEnabled = typeof parsed.bubbleEnabled === 'boolean' ? parsed.bubbleEnabled : true;
  const dailyCommentPromptsEnabled =
    typeof parsed.dailyCommentPromptsEnabled === 'boolean'
      ? parsed.dailyCommentPromptsEnabled
      : true;

  const rawLogs = Array.isArray(parsed.logs) ? parsed.logs : [];

  withImmediateTransaction(db, () => {
    db.prepare(
      `INSERT OR REPLACE INTO ai_config (
        id, version, mock_seed_version, bubble_enabled, daily_comment_prompts_enabled,
        encrypted_api_key_json, api_key_mask, base_url, model,
        daily_request_limit_per_user, daily_token_limit_per_user,
        input_price_per_million_cny, output_price_per_million_cny, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      version,
      mockSeedVersion,
      bubbleEnabled ? 1 : 0,
      dailyCommentPromptsEnabled ? 1 : 0,
      encryptedApiKeyJson,
      apiKeyMask,
      baseUrl,
      model,
      dailyRequestLimitPerUser,
      dailyTokenLimitPerUser,
      inputPricePerMillionCny,
      outputPricePerMillionCny,
      updatedAt,
    );

    db.prepare('DELETE FROM ai_disabled_users').run();
    const insertDisabled = db.prepare(
      'INSERT OR IGNORE INTO ai_disabled_users (user_id) VALUES (?)',
    );
    for (const uid of disabledUserIds) {
      insertDisabled.run(uid);
      summary.disabledUsers += 1;
    }

    const insertLog = db.prepare(
      `INSERT OR REPLACE INTO ai_usage_logs (
        id, user_id, nickname, account, jersey_number, avatar_bg, avatar_preset, role,
        model, enable_thinking, prompt_tokens, completion_tokens, reasoning_tokens, total_tokens,
        usage_source, ttft_ms, duration_ms, status, error_message, preset_tag,
        estimated_cost_cny, is_mock, created_at, created_date_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    // Insert oldest -> newest so ORDER BY created_at DESC, rowid DESC preserves legacy unshift order
    for (let i = rawLogs.length - 1; i >= 0; i -= 1) {
      const log = rawLogs[i];
      if (!log || typeof log !== 'object' || typeof log.id !== 'string') continue;
      const createdAt = typeof log.createdAt === 'string' ? log.createdAt : new Date().toISOString();
      const createdDateKey = getShanghaiDateParts(createdAt).dateKey;
      insertLog.run(
        log.id,
        log.userId,
        log.nickname,
        log.account,
        log.jerseyNumber,
        log.avatarBg ?? null,
        log.avatarPreset ?? null,
        log.role ?? 'player',
        log.model,
        log.enableThinking ? 1 : 0,
        Math.max(0, Math.trunc(log.promptTokens ?? 0)),
        Math.max(0, Math.trunc(log.completionTokens ?? 0)),
        Math.max(0, Math.trunc(log.reasoningTokens ?? 0)),
        Math.max(0, Math.trunc(log.totalTokens ?? 0)),
        log.usageSource === 'exact' ? 'exact' : 'estimated',
        Math.max(0, Math.trunc(log.ttftMs ?? 0)),
        Math.max(0, Math.trunc(log.durationMs ?? 0)),
        log.status ?? 'completed',
        typeof log.errorMessage === 'string' ? log.errorMessage : null,
        typeof log.presetTag === 'string' && log.presetTag.trim() ? log.presetTag.trim() : null,
        typeof log.estimatedCostCny === 'number' && Number.isFinite(log.estimatedCostCny)
          ? log.estimatedCostCny
          : 0,
        log.isMock ? 1 : 0,
        createdAt,
        createdDateKey,
      );
      summary.logs += 1;
    }

    setAppMeta(db, 'migrated_ai_json', '1');
  });

  summary.migrated = true;
  summary.hasEncryptedApiKey = Boolean(encryptedApiKeyJson);
  return summary;
}

export function migrateDailyPromptsJsonToSqlite(db: SqliteDb, dataDir: string): boolean {
  if (getAppMeta(db, 'migrated_daily_prompts_json') === '1') {
    return false;
  }

  const existingPrompts = db.prepare('SELECT 1 FROM daily_comment_prompts WHERE id = 1 LIMIT 1').get();
  if (existingPrompts) {
    withImmediateTransaction(db, () => {
      setAppMeta(db, 'migrated_daily_prompts_json', '1');
    });
    return false;
  }

  const promptsJsonPath = path.join(path.resolve(dataDir), 'ai-comment-prompts.json');
  if (!fs.existsSync(promptsJsonPath)) {
    return false;
  }

  const raw = fs.readFileSync(promptsJsonPath, 'utf8');
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return false;
  }

  const updatedAt =
    typeof parsed.generatedAt === 'string'
      ? parsed.generatedAt
      : typeof parsed.lastAttemptAt === 'string'
        ? parsed.lastAttemptAt
        : new Date().toISOString();

  withImmediateTransaction(db, () => {
    db.prepare(
      `INSERT OR REPLACE INTO daily_comment_prompts (id, state_json, updated_at)
       VALUES (1, ?, ?)`,
    ).run(JSON.stringify(parsed), updatedAt);
    setAppMeta(db, 'migrated_daily_prompts_json', '1');
  });

  return true;
}

export interface AnalyticsMigrationSummary {
  migrated: boolean;
  configMigrated: boolean;
  deviceFirstSeenCount: number;
  dailySnapshotsCount: number;
  jsonlFilesCount: number;
  eventsCount: number;
}

export function migrateAnalyticsLegacyToSqlite(
  db: SqliteDb,
  analyticsDir: string,
): AnalyticsMigrationSummary {
  const resolvedDir = path.resolve(analyticsDir);
  const summary: AnalyticsMigrationSummary = {
    migrated: false,
    configMigrated: false,
    deviceFirstSeenCount: 0,
    dailySnapshotsCount: 0,
    jsonlFilesCount: 0,
    eventsCount: 0,
  };

  if (getAnalyticsMeta(db, 'migrated_analytics_legacy') === '1') {
    return summary;
  }
  const hasExistingAnalyticsRows = Boolean(
    db.prepare('SELECT 1 FROM track_events LIMIT 1').get() ||
      db.prepare('SELECT 1 FROM daily_snapshots LIMIT 1').get() ||
      db.prepare('SELECT 1 FROM device_first_seen LIMIT 1').get(),
  );
  if (hasExistingAnalyticsRows) {
    withImmediateTransaction(db, () => {
      setAnalyticsMeta(db, 'migrated_analytics_legacy', '1');
    });
    return summary;
  }
  if (!fs.existsSync(resolvedDir)) {
    return summary;
  }

  const configPath = path.join(resolvedDir, 'config.json');
  const firstSeenPath = path.join(resolvedDir, 'device-first-seen.json');
  const dailyDir = path.join(resolvedDir, 'daily');

  const rootEntries = fs.readdirSync(resolvedDir);
  const jsonlFiles = rootEntries
    .map((filename) => {
      const m = EVENTS_JSONL_FILE_RE.exec(filename);
      return m ? { dateKey: m[1], filename } : null;
    })
    .filter((x): x is { dateKey: string; filename: string } => x !== null)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  const dailyFiles = fs.existsSync(dailyDir)
    ? fs
        .readdirSync(dailyDir)
        .map((filename) => {
          const m = DAILY_SNAPSHOT_FILE_RE.exec(filename);
          return m ? { dateKey: m[1], filename } : null;
        })
        .filter((x): x is { dateKey: string; filename: string } => x !== null)
        .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
    : [];

  const hasAnyLegacy =
    fs.existsSync(configPath) ||
    fs.existsSync(firstSeenPath) ||
    dailyFiles.length > 0 ||
    jsonlFiles.length > 0;

  if (!hasAnyLegacy) {
    return summary;
  }

  withImmediateTransaction(db, () => {
    if (fs.existsSync(configPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
          trackingEnabled?: unknown;
          updatedAt?: unknown;
        };
        const enabled = typeof parsed?.trackingEnabled === 'boolean' ? parsed.trackingEnabled : true;
        setAnalyticsMeta(db, 'tracking_enabled', enabled ? '1' : '0');
        if (typeof parsed?.updatedAt === 'string') {
          setAnalyticsMeta(db, 'updated_at', parsed.updatedAt);
        }
        summary.configMigrated = true;
      } catch {
        // Ignore malformed legacy config
      }
    }

    const upsertFirstSeen = db.prepare(
      `INSERT INTO device_first_seen (device_id, first_date_key)
       VALUES (?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         first_date_key = excluded.first_date_key
       WHERE excluded.first_date_key < device_first_seen.first_date_key`,
    );

    if (fs.existsSync(firstSeenPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(firstSeenPath, 'utf8')) as {
          devices?: Record<string, unknown>;
        };
        if (parsed?.devices && typeof parsed.devices === 'object') {
          for (const [deviceId, firstDate] of Object.entries(parsed.devices)) {
            if (!deviceId || UNSAFE_OBJECT_KEYS.has(deviceId)) continue;
            if (typeof firstDate === 'string' && DATE_KEY_RE.test(firstDate)) {
              upsertFirstSeen.run(deviceId, firstDate);
            }
          }
        }
      } catch {
        // Ignore malformed device-first-seen
      }
    }

    const upsertDaily = db.prepare(
      `INSERT OR REPLACE INTO daily_snapshots (date_key, version, updated_at, snapshot_json)
       VALUES (?, ?, ?, ?)`,
    );
    for (const file of dailyFiles) {
      try {
        const raw = fs.readFileSync(path.join(dailyDir, file.filename), 'utf8');
        const parsed = JSON.parse(raw) as unknown;
        if (!isValidDailySnapshot(parsed, file.dateKey)) continue;
        upsertDaily.run(
          file.dateKey,
          parsed.version,
          typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
          JSON.stringify(parsed),
        );
        summary.dailySnapshotsCount += 1;
      } catch {
        // Skip malformed snapshot
      }
    }

    const insertEvent = db.prepare(
      `INSERT INTO track_events (
        date_key, ts, event, device_id, user_id, role, session_id,
        page, referrer_page, props_json, env_json, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const file of jsonlFiles) {
      const events = readLegacyJsonlEvents(path.join(resolvedDir, file.filename));
      for (const evt of events) {
        insertEvent.run(
          file.dateKey,
          evt.ts,
          evt.event,
          evt.device_id,
          evt.user_id ?? null,
          evt.role,
          evt.session_id,
          evt.page ?? null,
          evt.referrer_page ?? null,
          evt.props ? JSON.stringify(evt.props) : null,
          JSON.stringify(evt.env),
          evt.source,
        );
        upsertFirstSeen.run(evt.device_id, file.dateKey);
        summary.eventsCount += 1;
      }
      summary.jsonlFilesCount += 1;
    }

    const cntRow = toPlainRow<{ cnt?: number }>(
      db.prepare('SELECT COUNT(*) AS cnt FROM device_first_seen').get(),
    );
    summary.deviceFirstSeenCount = Number(cntRow?.cnt ?? 0);

    setAnalyticsMeta(db, 'migrated_analytics_legacy', '1');
  });

  summary.migrated = true;
  return summary;
}

export interface FullMigrationResult {
  main: MainMigrationSummary;
  ai: AiMigrationSummary;
  dailyPrompts: boolean;
  analytics: AnalyticsMigrationSummary;
}

export function migrateAllLegacyData(dataDir: string): FullMigrationResult {
  const resolvedDir = path.resolve(dataDir);
  const mainDb = openSqliteDatabase(getMainDbPath(resolvedDir));
  let main: MainMigrationSummary;
  let ai: AiMigrationSummary;
  let dailyPrompts: boolean;
  try {
    initMainSchema(mainDb);
    main = migrateMainJsonToSqlite(mainDb, resolvedDir);
    ai = migrateAiJsonToSqlite(mainDb, resolvedDir);
    dailyPrompts = migrateDailyPromptsJsonToSqlite(mainDb, resolvedDir);
  } finally {
    checkpointAndClose(mainDb);
  }

  const analyticsDir = path.join(resolvedDir, 'analytics');
  let analytics: AnalyticsMigrationSummary = {
    migrated: false,
    configMigrated: false,
    deviceFirstSeenCount: 0,
    dailySnapshotsCount: 0,
    jsonlFilesCount: 0,
    eventsCount: 0,
  };
  if (fs.existsSync(analyticsDir)) {
    const anaDb = openSqliteDatabase(getAnalyticsDbPath(analyticsDir));
    try {
      initAnalyticsSchema(anaDb);
      analytics = migrateAnalyticsLegacyToSqlite(anaDb, analyticsDir);
    } finally {
      checkpointAndClose(anaDb);
    }
  }

  return { main, ai, dailyPrompts, analytics };
}

export interface ParityCheckItem {
  name: string;
  ok: boolean;
  expected: string | number;
  actual: string | number;
  detail?: string;
}

export interface ParityReport {
  ok: boolean;
  checks: ParityCheckItem[];
  errors: string[];
}

export function verifyLegacyMigrationParity(dataDir: string): ParityReport {
  const resolvedDir = path.resolve(dataDir);
  const checks: ParityCheckItem[] = [];
  const errors: string[] = [];

  const recordCheck = (
    name: string,
    expected: string | number,
    actual: string | number,
    ok: boolean,
    detail?: string,
  ) => {
    checks.push({ name, ok, expected, actual, ...(detail ? { detail } : {}) });
    if (!ok) {
      errors.push(`${name}: expected=${expected}, actual=${actual}${detail ? ` (${detail})` : ''}`);
    }
  };

  const mainDbPath = getMainDbPath(resolvedDir);
  const mainJsonPath = path.join(resolvedDir, 'park-hupu-db.json');
  const archivesDir = path.join(resolvedDir, 'archives');
  const aiJsonPath = path.join(resolvedDir, 'ai-store.json');
  const promptsJsonPath = path.join(resolvedDir, 'ai-comment-prompts.json');

  const needsMainDb =
    fs.existsSync(mainJsonPath) ||
    fs.existsSync(aiJsonPath) ||
    fs.existsSync(promptsJsonPath) ||
    (fs.existsSync(archivesDir) &&
      fs.readdirSync(archivesDir).some((f) => f.endsWith('.json') && ARCHIVE_WEEK_KEY_RE.test(f.slice(0, -5))));

  if (needsMainDb) {
    if (!fs.existsSync(mainDbPath)) {
      recordCheck('main_db_exists', 'exists', 'missing', false, mainDbPath);
      return { ok: false, checks, errors };
    }

    const mainDb = openSqliteDatabase(mainDbPath, { readonly: true });
    try {
      // 1. Main park-hupu-db.json parity
      if (fs.existsSync(mainJsonPath)) {
        const legacy = JSON.parse(fs.readFileSync(mainJsonPath, 'utf8')) as LegacyMainDatabaseJson;

        // Users count, account set & password_hash
        const dbUsers = toPlainRows<{
          id: string;
          account: string;
          password_hash: string;
        }>(mainDb.prepare('SELECT id, account, password_hash FROM users').all());
        const legacyUsers = Array.isArray(legacy.users) ? legacy.users : [];
        recordCheck('users.count', legacyUsers.length, dbUsers.length, legacyUsers.length === dbUsers.length);

        const dbUsersById = new Map(dbUsers.map((u) => [u.id, u]));
        let userHashMismatches = 0;
        let userAccountMismatches = 0;
        for (const u of legacyUsers) {
          const found = dbUsersById.get(u.id);
          if (!found || found.account !== u.account) userAccountMismatches += 1;
          if (!found || found.password_hash !== u.passwordHash) userHashMismatches += 1;
        }
        recordCheck('users.accounts', 0, userAccountMismatches, userAccountMismatches === 0);
        recordCheck('users.password_hashes', 0, userHashMismatches, userHashMismatches === 0);

        // Ratings count & total stars (in half-star integer units)
        const legacyRatings = Array.isArray(legacy.ratings) ? legacy.ratings : [];
        const legacyStarHalfSum = legacyRatings.reduce((acc, r) => acc + Math.round(r.stars * 2), 0);
        const dbRatingsRow = toPlainRow<{ cnt: number; half_sum: number }>(
          mainDb
            .prepare(
              'SELECT COUNT(*) AS cnt, COALESCE(SUM(CAST(ROUND(stars * 2) AS INTEGER)), 0) AS half_sum FROM ratings',
            )
            .get(),
        );
        const dbRatingsCount = Number(dbRatingsRow?.cnt ?? 0);
        const dbStarHalfSum = Number(dbRatingsRow?.half_sum ?? 0);
        recordCheck('ratings.count', legacyRatings.length, dbRatingsCount, legacyRatings.length === dbRatingsCount);
        recordCheck(
          'ratings.stars_sum',
          legacyStarHalfSum / 2,
          dbStarHalfSum / 2,
          legacyStarHalfSum === dbStarHalfSum,
        );

        // Comments, replies, likes
        const legacyComments = Array.isArray(legacy.comments) ? legacy.comments : [];
        const legacyRepliesCount = legacyComments.reduce((acc, c) => acc + (c.replies?.length ?? 0), 0);
        const legacyCommentLikesCount = legacyComments.reduce(
          (acc, c) => acc + new Set((c.likedBy ?? []).filter(Boolean)).size,
          0,
        );
        const legacyReplyLikesCount = legacyComments.reduce(
          (acc, c) =>
            acc +
            (c.replies ?? []).reduce(
              (rAcc, rep) => rAcc + new Set((rep.likedBy ?? []).filter(Boolean)).size,
              0,
            ),
          0,
        );

        const countOf = (table: string): number => {
          const row = toPlainRow<{ cnt: number }>(
            mainDb.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get(),
          );
          return Number(row?.cnt ?? 0);
        };

        const dbCommentsCount = countOf('comments');
        const dbRepliesCount = countOf('replies');
        const dbCommentLikesCount = countOf('comment_likes');
        const dbReplyLikesCount = countOf('reply_likes');
        recordCheck('comments.count', legacyComments.length, dbCommentsCount, legacyComments.length === dbCommentsCount);
        recordCheck('replies.count', legacyRepliesCount, dbRepliesCount, legacyRepliesCount === dbRepliesCount);
        recordCheck(
          'comment_likes.count',
          legacyCommentLikesCount,
          dbCommentLikesCount,
          legacyCommentLikesCount === dbCommentLikesCount,
        );
        recordCheck(
          'reply_likes.count',
          legacyReplyLikesCount,
          dbReplyLikesCount,
          legacyReplyLikesCount === dbReplyLikesCount,
        );

        // Rooms (active & history & IDs)
        const legacyActiveRooms = Array.isArray(legacy.rooms) ? legacy.rooms : [];
        const activeIdSet = new Set(legacyActiveRooms.map((r) => r.id));
        const legacyHistoryRooms = (Array.isArray(legacy.roomHistory) ? legacy.roomHistory : []).filter(
          (r) => !activeIdSet.has(r.id),
        );
        const expectedAllRoomIds = new Set([
          ...legacyActiveRooms.map((r) => r.id),
          ...legacyHistoryRooms.map((r) => r.id),
        ]);

        const dbRooms = toPlainRows<{ id: string; status: string }>(
          mainDb.prepare('SELECT id, status FROM rooms').all(),
        );
        const dbActiveRoomsCount = dbRooms.filter((r) => r.status !== 'ended').length;
        const dbEndedRoomsCount = dbRooms.filter((r) => r.status === 'ended').length;
        const dbRoomIdSet = new Set(dbRooms.map((r) => r.id));

        const missingRoomIds = Array.from(expectedAllRoomIds).filter((id) => !dbRoomIdSet.has(id));
        const extraRoomIds = Array.from(dbRoomIdSet).filter((id) => !expectedAllRoomIds.has(id));
        recordCheck(
          'rooms.active_count',
          legacyActiveRooms.length,
          dbActiveRoomsCount,
          legacyActiveRooms.length === dbActiveRoomsCount,
        );
        recordCheck(
          'rooms.history_count',
          legacyHistoryRooms.length,
          dbEndedRoomsCount,
          legacyHistoryRooms.length === dbEndedRoomsCount,
        );
        recordCheck(
          'rooms.id_set_match',
          expectedAllRoomIds.size,
          dbRoomIdSet.size,
          missingRoomIds.length === 0 && extraRoomIds.length === 0,
          missingRoomIds.length || extraRoomIds.length
            ? `missing=${missingRoomIds.join(',')}, extra=${extraRoomIds.join(',')}`
            : undefined,
        );

        // Notifications total & unread
        const legacyNotifs = Array.isArray(legacy.notifications) ? legacy.notifications : [];
        const legacyUnread = legacyNotifs.filter((n) => !n.read).length;
        const dbNotifRow = toPlainRow<{ cnt: number; unread: number }>(
          mainDb
            .prepare(
              'SELECT COUNT(*) AS cnt, COALESCE(SUM(CASE WHEN read = 0 THEN 1 ELSE 0 END), 0) AS unread FROM notifications',
            )
            .get(),
        );
        const dbNotifsCount = Number(dbNotifRow?.cnt ?? 0);
        const dbUnread = Number(dbNotifRow?.unread ?? 0);
        recordCheck(
          'notifications.count',
          legacyNotifs.length,
          dbNotifsCount,
          legacyNotifs.length === dbNotifsCount,
        );
        recordCheck('notifications.unread', legacyUnread, dbUnread, legacyUnread === dbUnread);
      }

      // 2. Weekly archives parity
      if (fs.existsSync(archivesDir)) {
        const legacyArchives = new Map<string, number>();
        for (const file of fs.readdirSync(archivesDir)) {
          if (!file.endsWith('.json')) continue;
          const weekKey = file.slice(0, -5);
          if (!ARCHIVE_WEEK_KEY_RE.test(weekKey)) continue;
          try {
            const parsed = JSON.parse(
              fs.readFileSync(path.join(archivesDir, file), 'utf8'),
            ) as WeeklyArchive;
            if (parsed && parsed.weekKey === weekKey && Array.isArray(parsed.players)) {
              legacyArchives.set(
                weekKey,
                typeof parsed.ratingCount === 'number' ? Math.trunc(parsed.ratingCount) : 0,
              );
            }
          } catch {
            // Skip malformed file
          }
        }

        const dbArchives = toPlainRows<{ week_key: string; rating_count: number }>(
          mainDb.prepare('SELECT week_key, rating_count FROM weekly_archives').all(),
        );
        const dbArchMap = new Map(dbArchives.map((a) => [a.week_key, Number(a.rating_count)]));

        recordCheck(
          'weekly_archives.count',
          legacyArchives.size,
          dbArchMap.size,
          legacyArchives.size === dbArchMap.size,
        );
        for (const [wk, expectedRatings] of legacyArchives.entries()) {
          const actualRatings = dbArchMap.get(wk) ?? -1;
          recordCheck(
            `weekly_archives.${wk}.rating_count`,
            expectedRatings,
            actualRatings,
            expectedRatings === actualRatings,
          );
        }
      }

      // 3. AI store parity
      if (fs.existsSync(aiJsonPath)) {
        const legacyAi = JSON.parse(fs.readFileSync(aiJsonPath, 'utf8')) as LegacyAiStoreJson;
        const dbCfg = toPlainRow<{
          encrypted_api_key_json: string | null;
          model: string;
        }>(mainDb.prepare('SELECT encrypted_api_key_json, model FROM ai_config WHERE id = 1').get());

        const expectedKeyJson = legacyAi.encryptedApiKey
          ? JSON.stringify(legacyAi.encryptedApiKey)
          : null;
        recordCheck(
          'ai_config.encrypted_api_key',
          expectedKeyJson ? 'present' : 'null',
          dbCfg?.encrypted_api_key_json ? 'present' : 'null',
          (dbCfg?.encrypted_api_key_json ?? null) === expectedKeyJson,
        );

        const legacyDisabled = Array.from(
          new Set(
            (legacyAi.governance?.disabledUserIds ?? []).filter(
              (id): id is string => typeof id === 'string',
            ),
          ),
        ).sort();
        const dbDisabled = toPlainRows<{ user_id: string }>(
          mainDb.prepare('SELECT user_id FROM ai_disabled_users ORDER BY user_id ASC').all(),
        ).map((r) => r.user_id);
        recordCheck(
          'ai_disabled_users.count',
          legacyDisabled.length,
          dbDisabled.length,
          JSON.stringify(legacyDisabled) === JSON.stringify(dbDisabled),
        );

        const legacyLogs = (Array.isArray(legacyAi.logs) ? legacyAi.logs : []).filter(
          (l) => l && typeof l === 'object' && typeof l.id === 'string',
        );
        const legacyTotalTokens = legacyLogs.reduce(
          (acc, l) => acc + Math.max(0, Math.trunc(l.totalTokens ?? 0)),
          0,
        );
        const dbAiLogsRow = toPlainRow<{ cnt: number; tokens: number }>(
          mainDb
            .prepare(
              'SELECT COUNT(*) AS cnt, COALESCE(SUM(total_tokens), 0) AS tokens FROM ai_usage_logs',
            )
            .get(),
        );
        const dbAiCount = Number(dbAiLogsRow?.cnt ?? 0);
        const dbAiTokens = Number(dbAiLogsRow?.tokens ?? 0);
        recordCheck('ai_usage_logs.count', legacyLogs.length, dbAiCount, legacyLogs.length === dbAiCount);
        recordCheck(
          'ai_usage_logs.total_tokens',
          legacyTotalTokens,
          dbAiTokens,
          legacyTotalTokens === dbAiTokens,
        );
      }

      // 4. Daily comment prompts parity
      if (fs.existsSync(promptsJsonPath)) {
        const legacyPrompts = JSON.parse(fs.readFileSync(promptsJsonPath, 'utf8')) as {
          generatedDateKey?: string | null;
          praise?: unknown[];
          roast?: unknown[];
        };
        const dbRow = toPlainRow<{ state_json: string }>(
          mainDb.prepare('SELECT state_json FROM daily_comment_prompts WHERE id = 1').get(),
        );
        let ok = false;
        if (dbRow?.state_json) {
          const parsedDb = JSON.parse(dbRow.state_json) as {
            generatedDateKey?: string | null;
            praise?: unknown[];
            roast?: unknown[];
          };
          ok =
            (parsedDb.generatedDateKey ?? null) === (legacyPrompts.generatedDateKey ?? null) &&
            (parsedDb.praise?.length ?? 0) === (legacyPrompts.praise?.length ?? 0) &&
            (parsedDb.roast?.length ?? 0) === (legacyPrompts.roast?.length ?? 0);
        }
        recordCheck(
          'daily_comment_prompts.state',
          legacyPrompts.generatedDateKey ?? 'null',
          dbRow ? 'present' : 'missing',
          ok,
        );
      }
    } finally {
      checkpointAndClose(mainDb);
    }
  }

  // 5. Analytics parity
  const analyticsDir = path.join(resolvedDir, 'analytics');
  if (fs.existsSync(analyticsDir)) {
    const configPath = path.join(analyticsDir, 'config.json');
    const firstSeenPath = path.join(analyticsDir, 'device-first-seen.json');
    const dailyDir = path.join(analyticsDir, 'daily');
    const jsonlFiles = fs
      .readdirSync(analyticsDir)
      .map((filename) => {
        const m = EVENTS_JSONL_FILE_RE.exec(filename);
        return m ? { dateKey: m[1], filename } : null;
      })
      .filter((x): x is { dateKey: string; filename: string } => x !== null)
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    const dailyFiles = fs.existsSync(dailyDir)
      ? fs
          .readdirSync(dailyDir)
          .map((filename) => {
            const m = DAILY_SNAPSHOT_FILE_RE.exec(filename);
            return m ? { dateKey: m[1], filename } : null;
          })
          .filter((x): x is { dateKey: string; filename: string } => x !== null)
      : [];

    const hasLegacyAnalytics =
      fs.existsSync(configPath) ||
      fs.existsSync(firstSeenPath) ||
      dailyFiles.length > 0 ||
      jsonlFiles.length > 0;

    if (hasLegacyAnalytics) {
      const anaDbPath = getAnalyticsDbPath(analyticsDir);
      if (!fs.existsSync(anaDbPath)) {
        recordCheck('analytics_db_exists', 'exists', 'missing', false, anaDbPath);
        return { ok: false, checks, errors };
      }

      const anaDb = openSqliteDatabase(anaDbPath, { readonly: true });
      try {
        // Compute expected device_first_seen union (file + all jsonl)
        const expectedFirstSeen = new Map<string, string>();
        const recordFirstSeen = (deviceId: string, dateKey: string) => {
          const prev = expectedFirstSeen.get(deviceId);
          if (!prev || dateKey < prev) {
            expectedFirstSeen.set(deviceId, dateKey);
          }
        };

        if (fs.existsSync(firstSeenPath)) {
          try {
            const parsed = JSON.parse(fs.readFileSync(firstSeenPath, 'utf8')) as {
              devices?: Record<string, unknown>;
            };
            if (parsed?.devices && typeof parsed.devices === 'object') {
              for (const [deviceId, firstDate] of Object.entries(parsed.devices)) {
                if (!deviceId || UNSAFE_OBJECT_KEYS.has(deviceId)) continue;
                if (typeof firstDate === 'string' && DATE_KEY_RE.test(firstDate)) {
                  recordFirstSeen(deviceId, firstDate);
                }
              }
            }
          } catch {
            // Ignore malformed
          }
        }

        // Verify per-file JSONL valid event counts
        const dbEventCountsByDate = new Map(
          toPlainRows<{ date_key: string; cnt: number }>(
            anaDb
              .prepare('SELECT date_key, COUNT(*) AS cnt FROM track_events GROUP BY date_key')
              .all(),
          ).map((r) => [r.date_key, Number(r.cnt)]),
        );

        let expectedTotalEvents = 0;
        for (const file of jsonlFiles) {
          const events = readLegacyJsonlEvents(path.join(analyticsDir, file.filename));
          expectedTotalEvents += events.length;
          for (const evt of events) {
            recordFirstSeen(evt.device_id, file.dateKey);
          }
          const actualCount = dbEventCountsByDate.get(file.dateKey) ?? 0;
          recordCheck(
            `analytics.events.${file.dateKey}`,
            events.length,
            actualCount,
            events.length === actualCount,
          );
        }

        const totalEventsRow = toPlainRow<{ cnt: number }>(
          anaDb.prepare('SELECT COUNT(*) AS cnt FROM track_events').get(),
        );
        const actualTotalEvents = Number(totalEventsRow?.cnt ?? 0);
        recordCheck(
          'analytics.track_events.total',
          expectedTotalEvents,
          actualTotalEvents,
          expectedTotalEvents === actualTotalEvents,
        );

        const dbFirstSeenRows = toPlainRows<{ device_id: string; first_date_key: string }>(
          anaDb.prepare('SELECT device_id, first_date_key FROM device_first_seen').all(),
        );
        const dbFirstSeenMap = new Map(
          dbFirstSeenRows.map((r) => [r.device_id, r.first_date_key]),
        );
        let firstSeenMismatches = 0;
        for (const [dev, expectedDate] of expectedFirstSeen.entries()) {
          if (dbFirstSeenMap.get(dev) !== expectedDate) {
            firstSeenMismatches += 1;
          }
        }
        recordCheck(
          'analytics.device_first_seen.count',
          expectedFirstSeen.size,
          dbFirstSeenMap.size,
          expectedFirstSeen.size === dbFirstSeenMap.size && firstSeenMismatches === 0,
        );

        const expectedDailyDates = new Set<string>();
        for (const file of dailyFiles) {
          try {
            const parsed = JSON.parse(
              fs.readFileSync(path.join(dailyDir, file.filename), 'utf8'),
            ) as unknown;
            if (isValidDailySnapshot(parsed, file.dateKey)) {
              expectedDailyDates.add(file.dateKey);
            }
          } catch {
            // Skip malformed
          }
        }
        const dbDailyDates = new Set(
          toPlainRows<{ date_key: string }>(
            anaDb.prepare('SELECT date_key FROM daily_snapshots').all(),
          ).map((r) => r.date_key),
        );
        const missingDaily = Array.from(expectedDailyDates).filter((d) => !dbDailyDates.has(d));
        recordCheck(
          'analytics.daily_snapshots.dates',
          expectedDailyDates.size,
          dbDailyDates.size,
          missingDaily.length === 0 && expectedDailyDates.size === dbDailyDates.size,
          missingDaily.length > 0 ? `missing=${missingDaily.join(',')}` : undefined,
        );
      } finally {
        checkpointAndClose(anaDb);
      }
    }
  }

  return {
    ok: errors.length === 0,
    checks,
    errors,
  };
}
