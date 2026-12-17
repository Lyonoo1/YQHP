import { extractMentionedUsers, type MentionCandidate } from '../src/shared/mentionRules';
import type { PublicPlayer, UserNotification } from '../src/shared/types';
import { toPlainRows, type SqliteDb } from './db/sqlite';

interface UserMentionDbRow {
  id: string;
  nickname: string;
  jersey_number: string;
  avatar_bg: string | null;
  avatar_preset: string | null;
  role: string;
  hidden_from_roster: number;
}

export function loadMentionCandidatesFromDb(db: SqliteDb): MentionCandidate[] {
  const rows = toPlainRows<UserMentionDbRow>(
    db
      .prepare(
        `SELECT id, nickname, jersey_number, avatar_bg, avatar_preset, role, hidden_from_roster
         FROM users
         WHERE hidden_from_roster = 0`,
      )
      .all(),
  );
  return rows.map((r) => ({
    id: r.id,
    nickname: r.nickname,
    jerseyNumber: r.jersey_number,
    avatarBg: r.avatar_bg ?? undefined,
    avatarPreset: r.avatar_preset ?? undefined,
    hiddenFromRoster: Boolean(r.hidden_from_roster),
  }));
}

export interface DispatchHighlightMentionsInput {
  db: SqliteDb;
  pushNotification: (input: Omit<UserNotification, 'id' | 'read'>) => void;
  actor: PublicPlayer;
  anonymous: boolean;
  text: string;
  postId: string;
  postTitle: string;
  commentId?: string;
  replyId?: string;
  excludeUserIds?: Iterable<string>;
  createdAt: string;
}

/**
 * 从集锦帖子正文或集锦评论/回复中提取 `@球友`，向未覆盖的用户发送 `highlight_mention` 通知。
 * 返回实际触发通知的用户 ID 列表。
 */
export function notifyHighlightMentionsInTx(input: DispatchHighlightMentionsInput): string[] {
  const {
    db,
    pushNotification,
    actor,
    anonymous,
    text,
    postId,
    postTitle,
    commentId,
    replyId,
    excludeUserIds,
    createdAt,
  } = input;

  if (!text || !text.includes('@')) return [];
  const candidates = loadMentionCandidatesFromDb(db);
  const mentioned = extractMentionedUsers(text, candidates);
  if (mentioned.length === 0) return [];

  const excluded = new Set<string>([actor.id]);
  if (excludeUserIds) {
    for (const id of excludeUserIds) {
      if (id) excluded.add(id);
    }
  }

  const notified: string[] = [];
  for (const target of mentioned) {
    if (excluded.has(target.id)) continue;
    excluded.add(target.id);
    pushNotification({
      recipientId: target.id,
      kind: 'highlight_mention',
      actorId: actor.id,
      actorNickname: actor.nickname,
      actorJerseyNumber: actor.jerseyNumber,
      actorAvatarBg: actor.avatarBg,
      actorAvatarPreset: actor.avatarPreset,
      actorRole: actor.role,
      actorHiddenFromRoster: actor.hiddenFromRoster,
      anonymous,
      playerId: target.id,
      playerNickname: target.nickname,
      postId,
      postTitle,
      ...(commentId ? { commentId } : {}),
      ...(replyId ? { replyId } : {}),
      content: (text.trim() || postTitle || '提到了你').slice(0, 80),
      createdAt,
    });
    notified.push(target.id);
  }
  return notified;
}

export interface DispatchPlayerCommentMentionsInput {
  db: SqliteDb;
  pushNotification: (input: Omit<UserNotification, 'id' | 'read'>) => void;
  actor: PublicPlayer;
  anonymous: boolean;
  text: string;
  targetPlayerId: string;
  targetPlayerNickname: string;
  commentId: string;
  replyId?: string;
  excludeUserIds?: Iterable<string>;
  createdAt: string;
}

/**
 * 从球员评分评论/回复中提取 `@球友`，向被 `@` 且尚未收到本条通知的球友发送直达定位通知。
 */
export function notifyPlayerCommentMentionsInTx(
  input: DispatchPlayerCommentMentionsInput,
): string[] {
  const {
    db,
    pushNotification,
    actor,
    anonymous,
    text,
    targetPlayerId,
    targetPlayerNickname,
    commentId,
    replyId,
    excludeUserIds,
    createdAt,
  } = input;

  if (!text || !text.includes('@')) return [];
  const candidates = loadMentionCandidatesFromDb(db);
  const mentioned = extractMentionedUsers(text, candidates);
  if (mentioned.length === 0) return [];

  const excluded = new Set<string>([actor.id]);
  if (excludeUserIds) {
    for (const id of excludeUserIds) {
      if (id) excluded.add(id);
    }
  }

  const notified: string[] = [];
  for (const target of mentioned) {
    if (excluded.has(target.id)) continue;
    excluded.add(target.id);
    pushNotification({
      recipientId: target.id,
      kind: 'comment',
      actorId: actor.id,
      actorNickname: actor.nickname,
      actorJerseyNumber: actor.jerseyNumber,
      actorAvatarBg: actor.avatarBg,
      actorAvatarPreset: actor.avatarPreset,
      actorRole: actor.role,
      actorHiddenFromRoster: actor.hiddenFromRoster,
      anonymous,
      playerId: targetPlayerId,
      playerNickname: targetPlayerNickname,
      commentId,
      ...(replyId ? { replyId } : {}),
      content: text.trim().slice(0, 80),
      createdAt,
    });
    notified.push(target.id);
  }
  return notified;
}
