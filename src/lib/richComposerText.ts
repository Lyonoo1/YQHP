import { HUPU_EMOJI_BY_TOKEN } from '../shared/hupuEmojiCatalog';
import { parseRichTextTokens } from '../shared/mentionRules';

/**
 * 统一换行符为 `\n`（兼容 Windows / 剪贴板 `\r\n` 与 `\r`）。
 */
export function normalizeComposerText(raw: string): string {
  return raw.replace(/\r\n?/g, '\n');
}

function sliceWithoutSplittingSurrogate(str: string, maxUtf16Len: number): string {
  if (str.length <= maxUtf16Len) return str;
  let end = maxUtf16Len;
  const code = str.charCodeAt(end - 1);
  // 若末尾是高代理项，回退 1 位避免拆碎 UTF-16 代理对
  if (code >= 0xd800 && code <= 0xdbff) {
    end -= 1;
  }
  return str.slice(0, end);
}

/**
 * 按最大纯文本长度安全截断文本：
 * - 若截断点恰好落在一个合法的 `[xxx]` 表情标记中间，则回退到 `[` 之前，避免截出半个标记。
 */
export function truncateTextPreservingEmoji(text: string, maxLength: number): string {
  if (!Number.isFinite(maxLength) || maxLength <= 0 || text.length <= maxLength) {
    return text;
  }
  const tokens = parseRichTextTokens(text, []);
  let out = '';
  for (const tok of tokens) {
    if (tok.type === 'emoji') {
      if (out.length + tok.token.length > maxLength) {
        break;
      }
      out += tok.token;
    } else if (tok.type === 'text') {
      const remaining = maxLength - out.length;
      if (remaining <= 0) break;
      out += sliceWithoutSplittingSurrogate(tok.value, remaining);
    }
  }
  return out;
}

/**
 * 判断纯文本中是否包含可被解析为 3D 表情图的合法 `[xxx]` 标记。
 */
export function containsKnownEmojiToken(text: string): boolean {
  if (!text || !text.includes('[') || !text.includes(']')) return false;
  let i = 0;
  while (i < text.length) {
    if (text[i] === '[') {
      const closeIdx = text.indexOf(']', i + 1);
      if (closeIdx > i + 1 && closeIdx - i <= 8) {
        if (HUPU_EMOJI_BY_TOKEN.has(text.slice(i, closeIdx + 1))) {
          return true;
        }
      }
    }
    i += 1;
  }
  return false;
}
