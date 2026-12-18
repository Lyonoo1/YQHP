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

export type MentionHighlightToken =
  | { type: 'text'; value: string }
  | { type: 'mention'; text: string; nickname: string; userId: string };

export interface DetectMentionQueryOptions {
  /** 是否正处于中文/日文等 IME 组合输入态（允许临时拼音分词空格不中断联想） */
  isComposing?: boolean;
  /** 本次 IME 组合输入起拼时的光标位置；仅允许跨越该位置及之后的组合分词空格，禁止跨越此前已存在的普通空格 */
  compositionStartOffset?: number | null;
  /** 本次编辑会话中已点选完成的球友昵称集合，防止删掉尾随空格或紧贴继续打字时重复弹框 */
  settledNicknames?: ReadonlySet<string>;
}

const EMAIL_PREFIX_CHAR_RE = /[a-zA-Z0-9._-]/;
const FALLBACK_MENTION_RE = /^@([^\s@\[\]，。！？、,.!?:;：；（）()]{1,20})/;
// iOS/Android 拼音输入法在预编辑期间会在音节间插入 U+2006 (SIX-PER-EM SPACE)、零宽字符或撇号
const IME_COMPOSITION_SEPARATOR_RE = /[\u2006\u200b\u200c\u200d\ufeff']/g;
const IME_SOFT_SEPARATOR_CHAR_RE = /[\u2006\u200b\u200c\u200d\ufeff']/;

/**
 * 检测光标前是否处于正在输入 `@球友` 的激活态：
 * - 从光标向左回溯至最近的 `@`，中途不得出现换行、另一个 `@` 或普通空白；
 * - 自动容忍 iOS/Android 拼音键盘预编辑分隔符（如 `U+2006`），且在 `isComposing: true` 时
 *   容忍临时拼音音节空格，彻底消除拼音输入每打一字人员框反复卸载闪烁的问题；
 * - 若 `@` 紧跟在英文/数字/点号之后（如邮箱前缀 `abc@`），不触发联想。
 */
export function detectActiveMentionQuery(
  text: string,
  cursor: number,
  options?: DetectMentionQueryOptions,
): ActiveMentionQuery | null {
  if (!text || cursor <= 0) return null;
  const isComposing = Boolean(options?.isComposing);
  const compositionStartOffset =
    typeof options?.compositionStartOffset === 'number' &&
    Number.isFinite(options.compositionStartOffset)
      ? Math.max(0, Math.floor(options.compositionStartOffset))
      : null;
  const settledNicknames = options?.settledNicknames;
  const safeCursor = Math.min(text.length, Math.max(0, Math.floor(cursor)));
  let idx = safeCursor - 1;
  while (idx >= 0) {
    const ch = text[idx];
    if (ch === '@') {
      if (idx > 0 && EMAIL_PREFIX_CHAR_RE.test(text[idx - 1])) {
        return null;
      }
      const rawQuery = text.slice(idx + 1, safeCursor);
      const cleanedQuery = rawQuery
        .replace(IME_COMPOSITION_SEPARATOR_RE, '')
        .replace(isComposing ? /[ \t]+/g : /(?!)/, '');
      if (cleanedQuery.length > 24 || rawQuery.length > 36) return null;
      if (settledNicknames && settledNicknames.size > 0 && cleanedQuery.length > 0) {
        for (const nick of settledNicknames) {
          if (nick && (cleanedQuery === nick || cleanedQuery.startsWith(nick))) {
            return null;
          }
        }
      }
      return { startIndex: idx, endIndex: safeCursor, query: cleanedQuery };
    }
    if (ch === '\n' || ch === '\r') {
      return null;
    }
    if (IME_SOFT_SEPARATOR_CHAR_RE.test(ch)) {
      idx -= 1;
      continue;
    }
    if (/\s/.test(ch)) {
      const canSkipCompositionSpace =
        isComposing &&
        ch === ' ' &&
        (compositionStartOffset === null || idx >= compositionStartOffset);
      if (canSkipCompositionSpace) {
        idx -= 1;
        continue;
      }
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
 * 仅切分普通文本与已匹配真实球友的 `@昵称`（保留 `[表情]` 原始字面长度），
 * 专供输入框镜像高亮层使用，确保每个字符渲染宽度与原生 `<textarea>` 像素级一致。
 */
export function parseMentionHighlightTokens(
  text: string,
  candidates: ReadonlyArray<Pick<MentionCandidate, 'id' | 'nickname'>>,
): MentionHighlightToken[] {
  if (!text) return [];
  if (!text.includes('@') || candidates.length === 0) {
    return [{ type: 'text', value: text }];
  }
  const sorted = sortCandidatesForGreedyMatch(candidates);
  if (sorted.length === 0) {
    return [{ type: 'text', value: text }];
  }

  const tokens: MentionHighlightToken[] = [];
  let textBuf = '';
  const flushText = () => {
    if (textBuf) {
      tokens.push({ type: 'text', value: textBuf });
      textBuf = '';
    }
  };

  let i = 0;
  while (i < text.length) {
    if (text[i] === '@' && (i === 0 || !EMAIL_PREFIX_CHAR_RE.test(text[i - 1]))) {
      let hit: Pick<MentionCandidate, 'id' | 'nickname'> | null = null;
      for (const cand of sorted) {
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
    }
    textBuf += text[i];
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
