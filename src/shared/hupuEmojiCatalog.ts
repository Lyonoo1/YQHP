export interface HupuEmojiDef {
  id: string;
  token: string;
  label: string;
}

/**
 * 虎扑/园区圆脸默认 Emoji 词典（63 个经典高频与篮球竞技表情，7 列 × 9 行，支持滚动选择）。
 * 以 `[名称]` 文本形式存储在正文与评论中，前端统一解析为行内 3D 表情。
 */
export const HUPU_DEFAULT_EMOJIS: ReadonlyArray<HupuEmojiDef> = [
  { id: 'smile', token: '[微笑]', label: '微笑' },
  { id: 'joy', token: '[笑哭]', label: '笑哭' },
  { id: 'melon', token: '[吃瓜]', label: '吃瓜' },
  { id: 'funny', token: '[滑稽]', label: '滑稽' },
  { id: 'think', token: '[思考]', label: '思考' },
  { id: 'cheer', token: '[加油]', label: '加油' },
  { id: 'shush', token: '[嘘]', label: '嘘' },
  { id: 'smirk', token: '[坏笑]', label: '坏笑' },
  { id: 'rage', token: '[暴怒]', label: '暴怒' },
  { id: 'stunned', token: '[惊呆]', label: '惊呆' },
  { id: 'question', token: '[问号]', label: '问号' },
  { id: 'facepalm', token: '[捂脸]', label: '捂脸' },
  { id: 'cracked', token: '[裂开]', label: '裂开' },
  { id: 'doge', token: '[狗头]', label: '狗头' },
  { id: 'cool', token: '[墨镜]', label: '墨镜' },
  { id: 'laugh', token: '[大笑]', label: '大笑' },
  { id: 'sob', token: '[大哭]', label: '大哭' },
  { id: 'bah', token: '[呸]', label: '呸' },
  { id: 'sideeye', token: '[斜眼]', label: '斜眼' },
  { id: 'shock', token: '[震惊]', label: '震惊' },
  { id: 'puppy', token: '[狗子]', label: '狗子' },
  { id: 'tear', token: '[流泪]', label: '流泪' },
  { id: 'giggle', token: '[捂嘴]', label: '捂嘴' },
  { id: 'sweat', token: '[流汗]', label: '流汗' },
  { id: 'nosepick', token: '[抠鼻]', label: '抠鼻' },
  { id: 'thumbsup', token: '[点赞]', label: '点赞' },
  { id: 'strong', token: '[强]', label: '强' },
  { id: 'fist', token: '[抱拳]', label: '抱拳' },
  // 第 5 行：互动手势
  { id: 'heart', token: '[爱心]', label: '爱心' },
  { id: 'brokenheart', token: '[心碎]', label: '心碎' },
  { id: 'clap', token: '[鼓掌]', label: '鼓掌' },
  { id: 'ok', token: '[OK]', label: 'OK' },
  { id: 'victory', token: '[耶]', label: '耶' },
  { id: 'handshake', token: '[握手]', label: '握手' },
  { id: 'pray', token: '[合十]', label: '合十' },
  // 第 6 行：篮球竞技
  { id: 'basketball', token: '[篮球]', label: '篮球' },
  { id: 'trophy', token: '[奖杯]', label: '奖杯' },
  { id: 'medal', token: '[金牌]', label: '金牌' },
  { id: 'fire', token: '[火]', label: '火' },
  { id: 'zap', token: '[闪电]', label: '闪电' },
  { id: 'hundred', token: '[满分]', label: '满分' },
  { id: 'brick', token: '[打铁]', label: '打铁' },
  // 第 7 行：日常神态
  { id: 'blank', token: '[发呆]', label: '发呆' },
  { id: 'sleepy', token: '[困]', label: '困' },
  { id: 'zipper', token: '[闭嘴]', label: '闭嘴' },
  { id: 'eyeroll', token: '[白眼]', label: '白眼' },
  { id: 'awkward', token: '[尴尬]', label: '尴尬' },
  { id: 'sigh', token: '[叹气]', label: '叹气' },
  { id: 'pleading', token: '[委屈]', label: '委屈' },
  // 第 8 行：强烈情绪
  { id: 'hearteyes', token: '[色]', label: '色' },
  { id: 'starstruck', token: '[星星眼]', label: '星星眼' },
  { id: 'party', token: '[庆祝]', label: '庆祝' },
  { id: 'vomit', token: '[吐]', label: '吐' },
  { id: 'dizzy', token: '[晕]', label: '晕' },
  { id: 'shaking', token: '[发抖]', label: '发抖' },
  { id: 'coldsweat', token: '[冷汗]', label: '冷汗' },
  // 第 9 行：整活氛围
  { id: 'clown', token: '[小丑]', label: '小丑' },
  { id: 'alien', token: '[外星人]', label: '外星人' },
  { id: 'ghost', token: '[幽灵]', label: '幽灵' },
  { id: 'skull', token: '[骷髅]', label: '骷髅' },
  { id: 'rose', token: '[玫瑰]', label: '玫瑰' },
  { id: 'beer', token: '[啤酒]', label: '啤酒' },
  { id: 'coffee', token: '[咖啡]', label: '咖啡' },
];

export const HUPU_EMOJI_BY_TOKEN: ReadonlyMap<string, HupuEmojiDef> = new Map(
  HUPU_DEFAULT_EMOJIS.map((item) => [item.token, item]),
);

export const HUPU_EMOJI_BY_ID: ReadonlyMap<string, HupuEmojiDef> = new Map(
  HUPU_DEFAULT_EMOJIS.map((item) => [item.id, item]),
);

const MAX_EMOJI_TOKEN_LEN = HUPU_DEFAULT_EMOJIS.reduce(
  (max, item) => Math.max(max, item.token.length),
  0,
);

/**
 * 在光标区间插入一段文本（例如 `[狗头]`），并遵循最大长度限制。
 */
export function insertTextAtCursor(
  value: string,
  insertion: string,
  selectionStart?: number | null,
  selectionEnd?: number | null,
  maxLength?: number,
): { nextValue: string; nextCursor: number } {
  const start = clampCursor(selectionStart ?? value.length, value.length);
  const end = clampCursor(selectionEnd ?? start, value.length);
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);

  let piece = insertion;
  if (typeof maxLength === 'number' && maxLength > 0) {
    const remaining = maxLength - (value.length - (hi - lo));
    if (remaining <= 0) {
      return { nextValue: value, nextCursor: hi };
    }
    if (piece.length > remaining) {
      // 避免把 `[狗头]` 截断成半个标记
      if (HUPU_EMOJI_BY_TOKEN.has(piece)) {
        return { nextValue: value, nextCursor: hi };
      }
      piece = piece.slice(0, remaining);
    }
  }

  const nextValue = value.slice(0, lo) + piece + value.slice(hi);
  return {
    nextValue,
    nextCursor: lo + piece.length,
  };
}

/**
 * 表情柜右下角退格键逻辑：
 * - 若有选中区间，删除选中区间；
 * - 若光标紧邻一个合法的 `[xxx]` 表情标记末尾，一次性删除整段 `[xxx]`；
 * - 否则按完整 Unicode 码点删除光标前一个字符（正确处理代理对 Emoji）。
 */
export function backspaceEmojiOrChar(
  value: string,
  selectionStart?: number | null,
  selectionEnd?: number | null,
): { nextValue: string; nextCursor: number } {
  if (!value) return { nextValue: '', nextCursor: 0 };

  const start = clampCursor(selectionStart ?? value.length, value.length);
  const end = clampCursor(selectionEnd ?? start, value.length);
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);

  if (lo !== hi) {
    return {
      nextValue: value.slice(0, lo) + value.slice(hi),
      nextCursor: lo,
    };
  }
  if (lo === 0) {
    return { nextValue: value, nextCursor: 0 };
  }

  const before = value.slice(0, lo);
  const after = value.slice(lo);

  // 检查光标前是否以完整 `[xxx]` 结束
  if (before.endsWith(']')) {
    const searchFrom = Math.max(0, before.length - MAX_EMOJI_TOKEN_LEN);
    const openIdx = before.lastIndexOf('[');
    if (openIdx >= searchFrom) {
      const candidate = before.slice(openIdx);
      if (HUPU_EMOJI_BY_TOKEN.has(candidate)) {
        return {
          nextValue: before.slice(0, openIdx) + after,
          nextCursor: openIdx,
        };
      }
    }
  }

  // 删除一个完整码点（兼容 UTF-16 代理对）
  const chars = Array.from(before);
  chars.pop();
  const nextBefore = chars.join('');
  return {
    nextValue: nextBefore + after,
    nextCursor: nextBefore.length,
  };
}

function clampCursor(pos: number, length: number): number {
  if (!Number.isFinite(pos)) return length;
  return Math.max(0, Math.min(length, Math.floor(pos)));
}
