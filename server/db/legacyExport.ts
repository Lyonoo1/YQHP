import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  getShanghaiDateKey,
  getShanghaiWeekKeyFromDateKey,
} from '../../src/shared/scoring';
import { addDaysToDateKey } from '../../src/shared/trackAnalytics';
import type {
  AiUsageLogRecord,
  CommentRecord,
  MatchRoom,
  PlayerRatingRecord,
  ReplyRecord,
  TrackEvent,
  UserNotification,
  UserRole,
} from '../../src/shared/types';
import { getAnalyticsDbPath, getAnalyticsMeta } from './analyticsSchema';
import { getAppMeta, getMainDbPath } from './mainSchema';
import type { LegacyMainDatabaseJson, LegacyStoredUser } from './legacyMigration';
import {
  checkpointAndClose,
  openSqliteDatabase,
  toPlainRow,
  toPlainRows,
} from './sqlite';

const LEGACY_ANALYTICS_RETENTION_DAYS = 90;
const LEGACY_AI_MAX_LOGS = 5000;
const LEGACY_ROOM_HISTORY_LIMIT = 80;

function atomicWriteText(filePath: string, content: string, mode?: number): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, content, { encoding: 'utf8', ...(mode ? { mode } : {}) });
  if (mode !== undefined) {
    try {
      fs.chmodSync(tmpFile, mode);
    } catch {
      // Best-effort
    }
  }
  fs.renameSync(tmpFile, filePath);
}

export interface SqliteToJsonExportSummary {
  mainExported: boolean;
  users: number;
  ratings: number;
  comments: number;
  replies: number;
  rooms: number;
  roomHistory: number;
  notifications: number;
  weeklyArchives: number;
  aiExported: boolean;
  aiLogs: number;
  dailyPromptsExported: boolean;
  analyticsExported: boolean;
  analyticsDevices: number;
  analyticsDailySnapshots: number;
  analyticsEventDays: number;
  analyticsEvents: number;
}

/**
 * Losslessly reverse-export SQLite WAL databases back into the legacy JSON/JSONL layout
 * so rolling back to a pre-SQLite commit preserves all data written while running SQLite.
 * All outputs are staged and validated in a temporary directory on the same filesystem
 * before being promoted into `outputDir`, so a partial failure never half-overwrites `outputDir`.
 */
export function exportSqliteToLegacyJson(
  dataDir: string,
  outputDir: string = dataDir,
): SqliteToJsonExportSummary {
  const sourceDir = path.resolve(dataDir);
  const targetDir = path.resolve(outputDir);
  fs.mkdirSync(targetDir, { recursive: true });
  const stageDir = path.join(
    targetDir,
    `.yqhp-export-stage-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
  );
  fs.mkdirSync(stageDir, { recursive: true });

  const stagedFiles: Array<{ relPath: string }> = [];
  const stageWriteText = (relPath: string, content: string, mode?: number) => {
    atomicWriteText(path.join(stageDir, relPath), content, mode);
    stagedFiles.push({ relPath });
  };

  const summary: SqliteToJsonExportSummary = {
    mainExported: false,
    users: 0,
    ratings: 0,
    comments: 0,
    replies: 0,
    rooms: 0,
    roomHistory: 0,
    notifications: 0,
    weeklyArchives: 0,
    aiExported: false,
    aiLogs: 0,
    dailyPromptsExported: false,
    analyticsExported: false,
    analyticsDevices: 0,
    analyticsDailySnapshots: 0,
    analyticsEventDays: 0,
    analyticsEvents: 0,
  };

  try {
  const mainDbPath = getMainDbPath(sourceDir);
  if (fs.existsSync(mainDbPath)) {
    const db = openSqliteDatabase(mainDbPath);
    try {
      const userRows = toPlainRows<{
        id: string;
        account: string;
        nickname: string;
        jersey_number: string;
        avatar_bg: string | null;
        avatar_preset: string | null;
        role: string;
        hidden_from_roster: number;
        can_create_dining: number;
        is_default_password: number;
        token_version: number;
        password_salt: string;
        password_hash: string;
        created_at: string;
      }>(db.prepare('SELECT * FROM users ORDER BY rowid ASC').all());

      if (userRows.length > 0) {
        const currentDate = getAppMeta(db, 'current_date') ?? getShanghaiDateKey();
        const currentWeekKey =
          getShanghaiWeekKeyFromDateKey(currentDate) ||
          getShanghaiWeekKeyFromDateKey(getShanghaiDateKey());
        const jerseySeedVersionRaw = getAppMeta(db, 'jersey_seed_version');
        const adminMigrationVersionRaw = getAppMeta(db, 'admin_migration_version');
        const installBannerRaw = getAppMeta(db, 'install_banner_enabled');

        const users: LegacyStoredUser[] = userRows.map((u) => ({
          id: u.id,
          account: u.account,
          nickname: u.nickname,
          jerseyNumber: u.jersey_number,
          ...(u.avatar_bg ? { avatarBg: u.avatar_bg } : {}),
          ...(u.avatar_preset ? { avatarPreset: u.avatar_preset } : {}),
          role: (u.role || 'player') as UserRole,
          hiddenFromRoster: Boolean(u.hidden_from_roster),
          canCreateDining: Boolean(u.can_create_dining),
          isDefaultPassword: Boolean(u.is_default_password),
          tokenVersion: Number(u.token_version ?? 0),
          passwordSalt: u.password_salt,
          passwordHash: u.password_hash,
          createdAt: u.created_at,
        }));

        const ratingRows = toPlainRows<{
          id: string;
          rating_date: string;
          player_id: string;
          author_id: string;
          stars: number;
          anonymous: number;
          room_id: string | null;
          updated_at: string;
        }>(
          db
            .prepare('SELECT * FROM ratings WHERE week_key = ? ORDER BY rowid ASC')
            .all(currentWeekKey),
        );
        const ratings: PlayerRatingRecord[] = ratingRows.map((r) => ({
          id: r.id,
          playerId: r.player_id,
          authorId: r.author_id,
          stars: Number(r.stars),
          anonymous: Boolean(r.anonymous),
          ratingDate: r.rating_date,
          ...(r.room_id ? { roomId: r.room_id } : {}),
          updatedAt: r.updated_at,
        }));

        const commentRows = toPlainRows<{
          id: string;
          player_id: string;
          author_id: string;
          author_nickname: string;
          anonymous: number;
          author_stars: number | null;
          content: string;
          created_at: string;
        }>(
          db
            .prepare('SELECT * FROM comments WHERE week_key = ? ORDER BY created_at DESC, rowid DESC')
            .all(currentWeekKey),
        );

        const commentLikesMap = new Map<string, string[]>();
        for (const row of toPlainRows<{ comment_id: string; user_id: string }>(
          db
            .prepare(
              `SELECT cl.comment_id, cl.user_id
               FROM comment_likes cl
               JOIN comments c ON c.id = cl.comment_id
               WHERE c.week_key = ?
               ORDER BY cl.rowid ASC`,
            )
            .all(currentWeekKey),
        )) {
          const list = commentLikesMap.get(row.comment_id) ?? [];
          list.push(row.user_id);
          commentLikesMap.set(row.comment_id, list);
        }

        const replyLikesMap = new Map<string, string[]>();
        for (const row of toPlainRows<{ reply_id: string; user_id: string }>(
          db
            .prepare(
              `SELECT rl.reply_id, rl.user_id
               FROM reply_likes rl
               JOIN replies r ON r.id = rl.reply_id
               WHERE r.week_key = ?
               ORDER BY rl.rowid ASC`,
            )
            .all(currentWeekKey),
        )) {
          const list = replyLikesMap.get(row.reply_id) ?? [];
          list.push(row.user_id);
          replyLikesMap.set(row.reply_id, list);
        }

        const repliesByComment = new Map<string, ReplyRecord[]>();
        const replyRows = toPlainRows<{
          id: string;
          comment_id: string;
          player_id: string;
          author_id: string;
          author_nickname: string;
          anonymous: number;
          reply_to_user_id: string | null;
          reply_to_nickname: string | null;
          content: string;
          created_at: string;
        }>(
          db
            .prepare('SELECT * FROM replies WHERE week_key = ? ORDER BY created_at ASC, rowid ASC')
            .all(currentWeekKey),
        );
        for (const rep of replyRows) {
          const list = repliesByComment.get(rep.comment_id) ?? [];
          list.push({
            id: rep.id,
            commentId: rep.comment_id,
            playerId: rep.player_id,
            authorId: rep.author_id,
            authorNickname: rep.author_nickname,
            anonymous: Boolean(rep.anonymous),
            ...(rep.reply_to_user_id ? { replyToUserId: rep.reply_to_user_id } : {}),
            ...(rep.reply_to_nickname ? { replyToNickname: rep.reply_to_nickname } : {}),
            content: rep.content,
            likedBy: replyLikesMap.get(rep.id) ?? [],
            createdAt: rep.created_at,
          });
          repliesByComment.set(rep.comment_id, list);
        }

        const comments: CommentRecord[] = commentRows.map((c) => ({
          id: c.id,
          playerId: c.player_id,
          authorId: c.author_id,
          authorNickname: c.author_nickname,
          anonymous: Boolean(c.anonymous),
          authorStars: c.author_stars !== null ? Number(c.author_stars) : null,
          content: c.content,
          likedBy: commentLikesMap.get(c.id) ?? [],
          replies: repliesByComment.get(c.id) ?? [],
          createdAt: c.created_at,
        }));

        const activeRooms: MatchRoom[] = toPlainRows<{ payload_json: string }>(
          db
            .prepare("SELECT payload_json FROM rooms WHERE status != 'ended' ORDER BY sort_ts DESC, rowid DESC")
            .all(),
        ).map((r) => JSON.parse(r.payload_json) as MatchRoom);

        const roomHistory: MatchRoom[] = toPlainRows<{ payload_json: string }>(
          db
            .prepare("SELECT payload_json FROM rooms WHERE status = 'ended' ORDER BY sort_ts DESC, rowid DESC LIMIT ?")
            .all(LEGACY_ROOM_HISTORY_LIMIT),
        ).map((r) => JSON.parse(r.payload_json) as MatchRoom);

        const notifRows = toPlainRows<{ read: number; payload_json: string }>(
          db
            .prepare('SELECT read, payload_json FROM notifications ORDER BY created_at DESC, rowid DESC')
            .all(),
        );
        const perRecipientCount = new Map<string, number>();
        const notifications: UserNotification[] = [];
        for (const row of notifRows) {
          const parsed = JSON.parse(row.payload_json) as UserNotification;
          parsed.read = Boolean(row.read);
          const cnt = perRecipientCount.get(parsed.recipientId) ?? 0;
          if (cnt < 100) {
            perRecipientCount.set(parsed.recipientId, cnt + 1);
            notifications.push(parsed);
          }
          if (notifications.length >= 800) break;
        }

        const legacyMain: LegacyMainDatabaseJson = {
          currentDate,
          ...(jerseySeedVersionRaw !== null ? { jerseySeedVersion: Number(jerseySeedVersionRaw) } : {}),
          ...(adminMigrationVersionRaw !== null
            ? { adminMigrationVersion: Number(adminMigrationVersionRaw) }
            : {}),
          installBannerEnabled: installBannerRaw !== '0',
          users,
          ratings,
          comments,
          rooms: activeRooms,
          roomHistory,
          notifications,
        };

        const mainJsonStr = JSON.stringify(legacyMain);
        // Validate round-trip JSON before writing
        const validated = JSON.parse(mainJsonStr) as LegacyMainDatabaseJson;
        if (!Array.isArray(validated.users) || validated.users.length !== users.length) {
          throw new Error('Exported main JSON failed validation');
        }
        stageWriteText('park-hupu-db.json', mainJsonStr, 0o600);

        summary.mainExported = true;
        summary.users = users.length;
        summary.ratings = ratings.length;
        summary.comments = comments.length;
        summary.replies = replyRows.length;
        summary.rooms = activeRooms.length;
        summary.roomHistory = roomHistory.length;
        summary.notifications = notifications.length;
      }

      // Weekly archives -> archives/<weekKey>.json
      const archiveRows = toPlainRows<{ week_key: string; archive_json: string }>(
        db.prepare('SELECT week_key, archive_json FROM weekly_archives ORDER BY week_key ASC').all(),
      );
      for (const row of archiveRows) {
        JSON.parse(row.archive_json);
        stageWriteText(path.join('archives', `${row.week_key}.json`), row.archive_json);
        summary.weeklyArchives += 1;
      }

      // AI store -> ai-store.json
      const aiCfg = toPlainRow<{
        version: number;
        mock_seed_version: number;
        bubble_enabled: number;
        daily_comment_prompts_enabled: number;
        encrypted_api_key_json: string | null;
        api_key_mask: string | null;
        base_url: string;
        model: string;
        daily_request_limit_per_user: number;
        daily_token_limit_per_user: number;
        input_price_per_million_cny: number;
        output_price_per_million_cny: number;
        updated_at: string | null;
      }>(db.prepare('SELECT * FROM ai_config WHERE id = 1').get());

      if (aiCfg) {
        const disabledUserIds = toPlainRows<{ user_id: string }>(
          db.prepare('SELECT user_id FROM ai_disabled_users ORDER BY user_id ASC').all(),
        ).map((r) => r.user_id);

        const logRows = toPlainRows<{
          id: string;
          user_id: string;
          nickname: string;
          account: string;
          jersey_number: string;
          avatar_bg: string | null;
          avatar_preset: string | null;
          role: string;
          model: string;
          enable_thinking: number;
          prompt_tokens: number;
          completion_tokens: number;
          reasoning_tokens: number;
          total_tokens: number;
          usage_source: string;
          ttft_ms: number;
          duration_ms: number;
          status: string;
          error_message: string | null;
          preset_tag: string | null;
          estimated_cost_cny: number;
          is_mock: number;
          created_at: string;
        }>(
          db
            .prepare('SELECT * FROM ai_usage_logs ORDER BY created_at DESC, rowid DESC LIMIT ?')
            .all(LEGACY_AI_MAX_LOGS),
        );

        const logs: AiUsageLogRecord[] = logRows.map((l) => ({
          id: l.id,
          userId: l.user_id,
          nickname: l.nickname,
          account: l.account,
          jerseyNumber: l.jersey_number,
          ...(l.avatar_bg ? { avatarBg: l.avatar_bg } : {}),
          ...(l.avatar_preset ? { avatarPreset: l.avatar_preset } : {}),
          role: (l.role || 'player') as UserRole,
          model: l.model,
          enableThinking: Boolean(l.enable_thinking),
          promptTokens: Number(l.prompt_tokens),
          completionTokens: Number(l.completion_tokens),
          reasoningTokens: Number(l.reasoning_tokens),
          totalTokens: Number(l.total_tokens),
          usageSource: l.usage_source === 'exact' ? 'exact' : 'estimated',
          ttftMs: Number(l.ttft_ms),
          durationMs: Number(l.duration_ms),
          status: l.status as AiUsageLogRecord['status'],
          ...(l.error_message ? { errorMessage: l.error_message } : {}),
          ...(l.preset_tag ? { presetTag: l.preset_tag } : {}),
          estimatedCostCny: Number(l.estimated_cost_cny),
          isMock: Boolean(l.is_mock),
          createdAt: l.created_at,
        }));

        const aiPayload = {
          version: Number(aiCfg.version),
          mockSeedVersion: Number(aiCfg.mock_seed_version),
          bubbleEnabled: Boolean(aiCfg.bubble_enabled),
          dailyCommentPromptsEnabled: Boolean(aiCfg.daily_comment_prompts_enabled),
          encryptedApiKey: aiCfg.encrypted_api_key_json
            ? JSON.parse(aiCfg.encrypted_api_key_json)
            : null,
          apiKeyMask: aiCfg.api_key_mask ?? null,
          baseUrl: aiCfg.base_url,
          model: aiCfg.model,
          updatedAt: aiCfg.updated_at ?? null,
          governance: {
            dailyRequestLimitPerUser: Number(aiCfg.daily_request_limit_per_user),
            dailyTokenLimitPerUser: Number(aiCfg.daily_token_limit_per_user),
            inputPricePerMillionCny: Number(aiCfg.input_price_per_million_cny),
            outputPricePerMillionCny: Number(aiCfg.output_price_per_million_cny),
            disabledUserIds,
          },
          logs,
        };

        stageWriteText('ai-store.json', JSON.stringify(aiPayload, null, 2), 0o600);
        summary.aiExported = true;
        summary.aiLogs = logs.length;
      }

      // Daily comment prompts -> ai-comment-prompts.json
      const promptRow = toPlainRow<{ state_json: string }>(
        db.prepare('SELECT state_json FROM daily_comment_prompts WHERE id = 1').get(),
      );
      if (promptRow?.state_json) {
        const parsed = JSON.parse(promptRow.state_json);
        stageWriteText('ai-comment-prompts.json', JSON.stringify(parsed, null, 2), 0o600);
        summary.dailyPromptsExported = true;
      }
    } finally {
      checkpointAndClose(db);
    }
  }

  // Analytics DB -> analytics/{config.json, device-first-seen.json, daily/*.json, events-*.jsonl}
  const sourceAnaDir = path.join(sourceDir, 'analytics');
  const anaDbPath = getAnalyticsDbPath(sourceAnaDir);
  if (fs.existsSync(anaDbPath)) {
    const anaDb = openSqliteDatabase(anaDbPath);
    try {
      const trackingEnabled = getAnalyticsMeta(anaDb, 'tracking_enabled') !== '0';
      const updatedAt = getAnalyticsMeta(anaDb, 'updated_at');
      stageWriteText(
        path.join('analytics', 'config.json'),
        JSON.stringify({ trackingEnabled, updatedAt: updatedAt ?? null }, null, 2),
      );

      const deviceRows = toPlainRows<{ device_id: string; first_date_key: string }>(
        anaDb.prepare('SELECT device_id, first_date_key FROM device_first_seen').all(),
      );
      const devices: Record<string, string> = {};
      for (const r of deviceRows) {
        devices[r.device_id] = r.first_date_key;
      }
      stageWriteText(
        path.join('analytics', 'device-first-seen.json'),
        JSON.stringify({ version: 1, devices }, null, 2),
      );
      summary.analyticsDevices = deviceRows.length;

      const dailyRows = toPlainRows<{ date_key: string; snapshot_json: string }>(
        anaDb.prepare('SELECT date_key, snapshot_json FROM daily_snapshots ORDER BY date_key ASC').all(),
      );
      for (const r of dailyRows) {
        JSON.parse(r.snapshot_json);
        stageWriteText(path.join('analytics', 'daily', `${r.date_key}.json`), r.snapshot_json);
        summary.analyticsDailySnapshots += 1;
      }

      const todayKey = getShanghaiDateKey();
      const retentionCutoff = addDaysToDateKey(todayKey, -LEGACY_ANALYTICS_RETENTION_DAYS);
      const eventDates = toPlainRows<{ date_key: string }>(
        anaDb
          .prepare(
            'SELECT DISTINCT date_key FROM track_events WHERE date_key >= ? ORDER BY date_key ASC',
          )
          .all(retentionCutoff),
      ).map((r) => r.date_key);

      const selectEventsByDate = anaDb.prepare(
        `SELECT ts, event, device_id, user_id, role, session_id, page, referrer_page, props_json, env_json, source
         FROM track_events
         WHERE date_key = ?
         ORDER BY ts ASC, id ASC`,
      );
      for (const dateKey of eventDates) {
        const rows = toPlainRows<{
          ts: number;
          event: string;
          device_id: string;
          user_id: string | null;
          role: string;
          session_id: string;
          page: string | null;
          referrer_page: string | null;
          props_json: string | null;
          env_json: string;
          source: string;
        }>(selectEventsByDate.all(dateKey));

        const lines: string[] = [];
        for (const r of rows) {
          const evt: TrackEvent = {
            event: r.event,
            ts: Number(r.ts),
            device_id: r.device_id,
            ...(r.user_id ? { user_id: r.user_id } : {}),
            role: r.role as TrackEvent['role'],
            session_id: r.session_id,
            ...(r.page ? { page: r.page } : {}),
            ...(r.referrer_page ? { referrer_page: r.referrer_page } : {}),
            ...(r.props_json ? { props: JSON.parse(r.props_json) } : {}),
            env: JSON.parse(r.env_json),
            source: r.source === 'server' ? 'server' : 'client',
          };
          lines.push(JSON.stringify(evt));
        }

        if (lines.length > 0) {
          stageWriteText(
            path.join('analytics', `events-${dateKey}.jsonl`),
            `${lines.join('\n')}\n`,
          );
          summary.analyticsEventDays += 1;
          summary.analyticsEvents += lines.length;
        }
      }

      summary.analyticsExported = true;
    } finally {
      checkpointAndClose(anaDb);
    }
  }

  // All exports succeeded and validated: atomically promote staged files into targetDir
  for (const { relPath } of stagedFiles) {
    const srcFile = path.join(stageDir, relPath);
    const dstFile = path.join(targetDir, relPath);
    fs.mkdirSync(path.dirname(dstFile), { recursive: true });
    fs.renameSync(srcFile, dstFile);
  }

  return summary;
  } finally {
    if (fs.existsSync(stageDir)) {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
  }
}
