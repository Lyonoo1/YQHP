import { HUPU_EMOJI_BY_TOKEN } from './hupuEmojiCatalog';
import type { UserRole } from './types';

export interface MentionCandidate {
  id: string;
  nickname: string;
  jerseyNumber?: string;
  avatarBg?: string;
  avatarPreset?: string;
  role?: UserRole;
  hiddenFromRoster?: boolean;
}

export interface ActiveMentionQuery {
  startIndex: number;
  endIndex: number;
  query: string;
}

export type RichTextToken =
  | { type: 'text'; value: string }
  | { type: 'emoji'; token: string; id: string; label: string }
  | { type: 'mention'; text: string; nickname: string; userId?: string };

const EMAIL_PREFIX_CHAR_RE = /[a-zA-Z0-9._-]/;
const FALLBACK_MENTION_RE = /^@([^\s@\[\]，。！？、,.!?:;：；（）()]{1,20})/;

/**
 * 检测光标前是否处于正在输入 `@球友` 的激活态：
 * - 从光标向左回溯至最近的 `@`，中途不得出现空白、换行或另一个 `@`；
 * - 若 `@` 紧跟在英文/数字/点号之后（如邮箱前缀 `abc@`），不触发联想。
 */
export function detectActiveMentionQuery(
  text: string,
  cursor: number,
): ActiveMentionQuery | null {
  if (!text || cursor <= 0) return null;
  const safeCursor = Math.min(text.length, Math.max(0, Math.floor(cursor)));
  let idx = safeCursor - 1;
  while (idx >= 0) {
    const ch = text[idx];
    if (ch === '@') {
      if (idx > 0 && EMAIL_PREFIX_CHAR_RE.test(text[idx - 1])) {
        return null;
      }
      const query = text.slice(idx + 1, safeCursor);
      if (query.length > 24) return null;
      return { startIndex: idx, endIndex: safeCursor, query };
    }
    if (/\s/.test(ch)) {
      return null;
    }
    idx -= 1;
  }
  return null;
}

/**
 * 将点选的 `@昵称 ` 回填到文本中对应的 `@query` 区间，并返回新光标位置。
 */
export function applyMentionSelection(
  text: string,
  range: ActiveMentionQuery,
  nickname: string,
  maxLength?: number,
): { nextValue: string; nextCursor: number } {
  const before = text.slice(0, range.startIndex);
  const after = text.slice(range.endIndex);
  const needsSpace = !after.startsWith(' ');
  const insertion = `@${nickname}${needsSpace ? ' ' : ''}`;
  let combined = before + insertion + after;
  let nextCursor = before.length + insertion.length;
  if (typeof maxLength === 'number' && maxLength > 0 && combined.length > maxLength) {
    combined = combined.slice(0, maxLength);
    nextCursor = Math.min(nextCursor, combined.length);
  }
  return { nextValue: combined, nextCursor };
}

function sortCandidatesForGreedyMatch<T extends Pick<MentionCandidate, 'id' | 'nickname'>>(
  candidates: ReadonlyArray<T>,
): T[] {
  return candidates
    .filter((c) => Boolean(c?.id && c.nickname && c.nickname.trim().length > 0))
    .slice()
    .sort((a, b) => b.nickname.length - a.nickname.length);
}

/**
 * 按候选球友昵称长度降序贪心提取文本中所有 `@昵称` 命中的真实用户（去重，保序）。
 */
export function extractMentionedUsers<T extends Pick<MentionCandidate, 'id' | 'nickname'>>(
  text: string,
  candidates: ReadonlyArray<T>,
): T[] {
  if (!text || !text.includes('@') || candidates.length === 0) return [];
  const sorted = sortCandidatesForGreedyMatch(candidates);
  const matched: T[] = [];
  const seenIds = new Set<string>();

  let i = 0;
  while (i < text.length) {
    if (text[i] === '@' && (i === 0 || !EMAIL_PREFIX_CHAR_RE.test(text[i - 1]))) {
      let hit: T | null = null;
      for (const cand of sorted) {
        if (text.startsWith(cand.nickname, i + 1)) {
          hit = cand;
          break;
        }
      }
      if (hit) {
        if (!seenIds.has(hit.id)) {
          seenIds.add(hit.id);
          matched.push(hit);
        }
        i += 1 + hit.nickname.length;
        continue;
      }
    }
    i += 1;
  }

  return matched;
}

/**
 * 统一将评论/集锦正文解析为 `text`、`emoji`（`[狗头]`）、`mention`（`@球友`）三类 Token。
 * - 若传入 `candidates`，优先按昵称长度降序精准匹配真实用户并绑定 `userId`；
 * - 若省略 `candidates`，则按轻量规则识别 `@昵称`（便于纯预览或单测）。
 */
export function parseRichTextTokens(
  text: string,
  candidates?: ReadonlyArray<Pick<MentionCandidate, 'id' | 'nickname'>>,
): RichTextToken[] {
  if (!text) return [];
  const sortedCandidates =
    candidates && candidates.length > 0 ? sortCandidatesForGreedyMatch(candidates) : null;
  const strictCandidateMode = candidates !== undefined;

  const tokens: RichTextToken[] = [];
  let textBuf = '';
  const flushText = () => {
    if (textBuf) {
      tokens.push({ type: 'text', value: textBuf });
      textBuf = '';
    }
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    // 1. 解析 `[虎扑黄脸]` 标记
    if (ch === '[') {
      const closeIdx = text.indexOf(']', i + 1);
      if (closeIdx > i + 1 && closeIdx - i <= 8) {
        const candidateToken = text.slice(i, closeIdx + 1);
        const emojiDef = HUPU_EMOJI_BY_TOKEN.get(candidateToken);
        if (emojiDef) {
          flushText();
          tokens.push({
            type: 'emoji',
            token: emojiDef.token,
            id: emojiDef.id,
            label: emojiDef.label,
          });
          i = closeIdx + 1;
          continue;
        }
      }
    }

    // 2. 解析 `@球友` 标记
    if (ch === '@' && (i === 0 || !EMAIL_PREFIX_CHAR_RE.test(text[i - 1]))) {
      if (sortedCandidates) {
        let hit: Pick<MentionCandidate, 'id' | 'nickname'> | null = null;
        for (const cand of sortedCandidates) {
          if (text.startsWith(cand.nickname, i + 1)) {
            hit = cand;
            break;
          }
        }
        if (hit) {
          flushText();
          tokens.push({
            type: 'mention',
            text: `@${hit.nickname}`,
            nickname: hit.nickname,
            userId: hit.id,
          });
          i += 1 + hit.nickname.length;
          continue;
        }
      } else if (!strictCandidateMode) {
        const m = FALLBACK_MENTION_RE.exec(text.slice(i));
        if (m) {
          flushText();
          tokens.push({
            type: 'mention',
            text: m[0],
            nickname: m[1],
          });
          i += m[0].length;
          continue;
        }
      }
    }

    textBuf += ch;
    i += 1;
  }

  flushText();
  return tokens;
}

/**
 * 过滤并排序 `@` 联想下拉列表的候选球友。
 */
export function filterMentionCandidates<T extends MentionCandidate>(
  candidates: ReadonlyArray<T>,
  query: string,
  limit = 12,
): T[] {
  const visible = candidates.filter((c) => !c.hiddenFromRoster && Boolean(c.nickname));
  const q = query.trim().toLowerCase();
  if (!q) return visible.slice(0, limit);

  const exactPrefix: T[] = [];
  const partial: T[] = [];
  for (const item of visible) {
    const nick = item.nickname.toLowerCase();
    const jersey = (item.jerseyNumber ?? '').toLowerCase();
    if (nick.startsWith(q) || jersey === q) {
      exactPrefix.push(item);
    } else if (nick.includes(q) || jersey.includes(q)) {
      partial.push(item);
    }
  }
  return [...exactPrefix, ...partial].slice(0, limit);
}
