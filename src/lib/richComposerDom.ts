import {
  parseRichTextTokens,
  type MentionCandidate,
  type RichTextToken,
} from '../shared/mentionRules';
import {
  containsKnownEmojiToken,
  normalizeComposerText,
  truncateTextPreservingEmoji,
} from './richComposerText';

export { containsKnownEmojiToken, normalizeComposerText, truncateTextPreservingEmoji };

export const COMPOSER_EMOJI_TOKEN_ATTR = 'data-emoji-token';
export const COMPOSER_EMOJI_ID_ATTR = 'data-emoji-id';
export const COMPOSER_MENTION_ATTR = 'data-mention-id';
export const COMPOSER_SENTINEL_BR_ATTR = 'data-composer-sentinel';

const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'BLOCKQUOTE']);

function isSentinelBr(node: Node): boolean {
  return (
    node.nodeType === Node.ELEMENT_NODE &&
    (node as Element).tagName === 'BR' &&
    (node as Element).hasAttribute(COMPOSER_SENTINEL_BR_ATTR)
  );
}

function isBlockElement(node: Node): boolean {
  return node.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has((node as Element).tagName);
}

function getSerializedNodeLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').length;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return 0;
  }
  const el = node as Element;
  const emojiToken = el.getAttribute(COMPOSER_EMOJI_TOKEN_ATTR);
  if (emojiToken) {
    return emojiToken.length;
  }
  if (el.tagName === 'BR') {
    return el.hasAttribute(COMPOSER_SENTINEL_BR_ATTR) ? 0 : 1;
  }
  let sum = 0;
  const children = el.childNodes;
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i];
    if (i > 0 && isBlockElement(child)) {
      sum += 1;
    }
    sum += getSerializedNodeLength(child);
  }
  return sum;
}

/**
 * 将 `contentEditable` 根节点或 `DocumentFragment` 序列化为纯文本（表情还原为 `[狗头]`）。
 */
export function serializeComposerNode(root: Node): string {
  let out = '';
  const children = root.childNodes;

  const walk = (parent: Node) => {
    const nodes = parent.childNodes;
    for (let i = 0; i < nodes.length; i += 1) {
      const child = nodes[i];
      if (child.nodeType === Node.TEXT_NODE) {
        out += child.textContent ?? '';
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as Element;
      const emojiToken = el.getAttribute(COMPOSER_EMOJI_TOKEN_ATTR);
      if (emojiToken) {
        out += emojiToken;
        continue;
      }
      if (el.tagName === 'BR') {
        if (!el.hasAttribute(COMPOSER_SENTINEL_BR_ATTR)) {
          out += '\n';
        }
        continue;
      }
      if (isBlockElement(el)) {
        if (i > 0 && out.length > 0 && !out.endsWith('\n')) {
          out += '\n';
        }
        walk(el);
        continue;
      }
      walk(el);
    }
  };

  if (children.length === 1 && children[0].nodeType === Node.ELEMENT_NODE) {
    const only = children[0] as Element;
    if (only.tagName === 'BR') return '';
  }

  walk(root);
  return normalizeComposerText(out);
}

/**
 * 计算某个 DOM 边界点（`targetNode`, `targetOffset`）相对于 `root` 的序列化字符偏移。
 */
export function getOffsetBeforePoint(
  root: HTMLElement,
  targetNode: Node,
  targetOffset: number,
): number {
  let offset = 0;
  let found = false;

  const walk = (parent: Node) => {
    if (found) return;
    const children = parent.childNodes;

    if (parent === targetNode) {
      const limit = Math.min(targetOffset, children.length);
      for (let i = 0; i < limit; i += 1) {
        const child = children[i];
        if (i > 0 && isBlockElement(child)) {
          offset += 1;
        }
        offset += getSerializedNodeLength(child);
      }
      found = true;
      return;
    }

    for (let i = 0; i < children.length; i += 1) {
      if (found) return;
      const child = children[i];
      if (i > 0 && isBlockElement(child)) {
        offset += 1;
      }
      if (child === targetNode) {
        if (child.nodeType === Node.TEXT_NODE) {
          offset += Math.min(targetOffset, (child.textContent ?? '').length);
          found = true;
          return;
        }
        if (child.nodeType === Node.ELEMENT_NODE) {
          const el = child as Element;
          const emojiToken = el.getAttribute(COMPOSER_EMOJI_TOKEN_ATTR);
          if (emojiToken) {
            offset += targetOffset > 0 ? emojiToken.length : 0;
            found = true;
            return;
          }
          if (el.tagName === 'BR') {
            offset += !el.hasAttribute(COMPOSER_SENTINEL_BR_ATTR) && targetOffset > 0 ? 1 : 0;
            found = true;
            return;
          }
          walk(child);
          return;
        }
      }
      if (child.contains(targetNode)) {
        walk(child);
        return;
      }
      offset += getSerializedNodeLength(child);
    }
  };

  walk(root);
  return offset;
}

/**
 * 读取当前选区在 `root` 序列化纯文本中的 `{ start, end }` 字符偏移。
 */
export function getComposerSelectionOffsets(root: HTMLElement): { start: number; end: number } | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null;
  }
  const a = getOffsetBeforePoint(root, range.startContainer, range.startOffset);
  const b = range.collapsed
    ? a
    : getOffsetBeforePoint(root, range.endContainer, range.endOffset);
  return {
    start: Math.min(a, b),
    end: Math.max(a, b),
  };
}

/**
 * 在扁平结构的 `contentEditable` 根节点中定位某个字符偏移对应的 DOM 边界点。
 */
function resolveDomPointAtOffset(
  root: HTMLElement,
  targetOffset: number,
): { node: Node; offset: number } {
  const safeTarget = Math.max(0, Math.floor(targetOffset));
  let remaining = safeTarget;

  const children = root.childNodes;
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i];
    if (isSentinelBr(child)) {
      return { node: root, offset: i };
    }
    if (child.nodeType === Node.TEXT_NODE) {
      const len = (child.textContent ?? '').length;
      if (remaining <= len) {
        return { node: child, offset: remaining };
      }
      remaining -= len;
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as Element;
    const emojiToken = el.getAttribute(COMPOSER_EMOJI_TOKEN_ATTR);
    if (emojiToken) {
      if (remaining === 0) {
        return { node: root, offset: i };
      }
      if (remaining <= emojiToken.length) {
        return { node: root, offset: i + 1 };
      }
      remaining -= emojiToken.length;
      continue;
    }
    if (el.tagName === 'BR') {
      if (remaining === 0) {
        return { node: root, offset: i };
      }
      remaining -= 1;
      if (remaining === 0) {
        return { node: root, offset: i + 1 };
      }
      continue;
    }
    // mention span 等内联文本容器
    const textNode = el.firstChild;
    if (textNode && textNode.nodeType === Node.TEXT_NODE) {
      const len = (textNode.textContent ?? '').length;
      if (remaining <= len) {
        return { node: textNode, offset: remaining };
      }
      remaining -= len;
      continue;
    }
    const len = getSerializedNodeLength(el);
    if (remaining <= len) {
      return { node: root, offset: i + 1 };
    }
    remaining -= len;
  }

  return { node: root, offset: children.length };
}

/**
 * 将 `root` 的光标/选区设置到指定序列化纯文本字符偏移区间。
 */
export function setComposerSelectionOffsets(
  root: HTMLElement,
  start: number,
  end = start,
): void {
  const sel = window.getSelection();
  if (!sel) return;
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  const startPoint = resolveDomPointAtOffset(root, lo);
  const endPoint = lo === hi ? startPoint : resolveDomPointAtOffset(root, hi);
  const range = document.createRange();
  try {
    range.setStart(startPoint.node, startPoint.offset);
    range.setEnd(endPoint.node, endPoint.offset);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // 忽略极端空节点或脱树边界异常
  }
}

export interface RenderComposerDomOptions {
  mentionColorClass: string;
  emojiSize: number;
  getEmojiSrc: (id: string) => string | undefined;
}

function appendTextWithBreaks(frag: DocumentFragment, text: string): void {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].length > 0) {
      frag.appendChild(document.createTextNode(lines[i]));
    }
    if (i < lines.length - 1) {
      frag.appendChild(document.createElement('br'));
    }
  }
}

/**
 * 根据纯文本与 `@球友` 候选列表重建扁平 `contentEditable` DOM。
 */
export function renderComposerDom(
  root: HTMLElement,
  value: string,
  candidates: ReadonlyArray<Pick<MentionCandidate, 'id' | 'nickname'>>,
  options: RenderComposerDomOptions,
): void {
  if (!value) {
    root.replaceChildren();
    return;
  }

  const tokens = parseRichTextTokens(normalizeComposerText(value), candidates);
  const frag = document.createDocumentFragment();

  for (const tok of tokens) {
    if (tok.type === 'text') {
      appendTextWithBreaks(frag, tok.value);
      continue;
    }
    if (tok.type === 'emoji') {
      const src = options.getEmojiSrc(tok.id);
      if (!src) {
        frag.appendChild(document.createTextNode(tok.token));
        continue;
      }
      const img = document.createElement('img');
      img.src = src;
      img.alt = tok.token;
      img.title = tok.label;
      img.width = options.emojiSize;
      img.height = options.emojiSize;
      img.draggable = false;
      img.decoding = 'async';
      img.setAttribute(COMPOSER_EMOJI_TOKEN_ATTR, tok.token);
      img.setAttribute(COMPOSER_EMOJI_ID_ATTR, tok.id);
      img.style.width = `${options.emojiSize}px`;
      img.style.height = `${options.emojiSize}px`;
      img.className = 'inline-block align-[-0.24em] object-contain select-none mx-[1px]';
      frag.appendChild(img);
      continue;
    }
    const span = document.createElement('span');
    span.setAttribute(COMPOSER_MENTION_ATTR, tok.userId ?? '');
    span.className = options.mentionColorClass;
    span.textContent = tok.text;
    frag.appendChild(span);
  }

  // 末尾以换行结尾时补一个哨兵 <br>，保证光标能停留在新空行上
  if (value.endsWith('\n')) {
    const sentinel = document.createElement('br');
    sentinel.setAttribute(COMPOSER_SENTINEL_BR_ATTR, 'true');
    frag.appendChild(sentinel);
  }

  root.replaceChildren(frag);
}

/**
 * 判断当前 `contentEditable` DOM 是否与目标 tokens 在结构（表情图、@蓝字、异常块节点）上不一致，
 * 以避免普通打字时无意义重建 DOM 导致光标闪烁或 IME 中断。
 */
export function composerDomNeedsSync(
  root: HTMLElement,
  value: string,
  candidates: ReadonlyArray<Pick<MentionCandidate, 'id' | 'nickname'>>,
): boolean {
  const expectedTokens: RichTextToken[] = parseRichTextTokens(value, candidates);
  const expectedMentions: string[] = [];
  let expectedEmojiCount = 0;
  for (const tok of expectedTokens) {
    if (tok.type === 'mention') {
      expectedMentions.push(`${tok.userId ?? ''}:${tok.text}`);
    } else if (tok.type === 'emoji') {
      expectedEmojiCount += 1;
    }
  }

  const domMentions: string[] = [];
  let domEmojiCount = 0;
  const children = root.childNodes;
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i];
    if (child.nodeType === Node.TEXT_NODE) {
      if (containsKnownEmojiToken(child.textContent ?? '')) {
        return true;
      }
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as Element;
    if (el.hasAttribute(COMPOSER_EMOJI_TOKEN_ATTR)) {
      domEmojiCount += 1;
      continue;
    }
    if (el.hasAttribute(COMPOSER_MENTION_ATTR)) {
      domMentions.push(`${el.getAttribute(COMPOSER_MENTION_ATTR) ?? ''}:${el.textContent ?? ''}`);
      // 若浏览器把新打的字直接塞进了 mention span 里，也需要重建剥离出来
      if (el.childNodes.length !== 1 || el.firstChild?.nodeType !== Node.TEXT_NODE) {
        return true;
      }
      continue;
    }
    if (el.tagName === 'BR') {
      continue;
    }
    // 浏览器自动包裹的 div/p/font/span 等非标准节点需规整
    return true;
  }

  if (domEmojiCount !== expectedEmojiCount) return true;
  if (domMentions.length !== expectedMentions.length) return true;
  for (let i = 0; i < expectedMentions.length; i += 1) {
    if (domMentions[i] !== expectedMentions[i]) return true;
  }
  const lastChild = children.length > 0 ? children[children.length - 1] : null;
  const hasTrailingSentinel = Boolean(lastChild && isSentinelBr(lastChild));
  if (value.endsWith('\n') !== hasTrailingSentinel) return true;
  return false;
}

/**
 * 若元素为 `contentEditable` 富文本输入框，将光标移至末尾并聚焦。
 */
export function focusComposerElementAtEnd(el: HTMLElement | null): void {
  if (!el) return;
  el.focus();
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    const end = el.value.length;
    try {
      el.setSelectionRange(end, end);
    } catch {
      // ignore
    }
    return;
  }
  if (el.isContentEditable) {
    const len = serializeComposerNode(el).length;
    setComposerSelectionOffsets(el, len, len);
  }
}
