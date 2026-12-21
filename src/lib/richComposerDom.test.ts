import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPOSER_EMOJI_TOKEN_ATTR,
  COMPOSER_MENTION_ATTR,
  COMPOSER_SENTINEL_BR_ATTR,
  containsKnownEmojiToken,
  getOffsetBeforePoint,
  normalizeComposerText,
  serializeComposerNode,
  truncateTextPreservingEmoji,
} from './richComposerDom';

// 轻量 DOM 桩（避免引入 jsdom 依赖，纯 Node 下验证序列化与偏移计算）
const NODE_TEXT = 3;
const NODE_ELEMENT = 1;
(globalThis as unknown as { Node: { TEXT_NODE: number; ELEMENT_NODE: number } }).Node = {
  TEXT_NODE: NODE_TEXT,
  ELEMENT_NODE: NODE_ELEMENT,
};

interface FakeNode {
  nodeType: number;
  textContent: string;
  childNodes: FakeNode[];
  tagName?: string;
  attrs?: Record<string, string>;
  getAttribute?: (name: string) => string | null;
  hasAttribute?: (name: string) => boolean;
  contains?: (other: FakeNode) => boolean;
}

function makeText(value: string): FakeNode {
  const node: FakeNode = {
    nodeType: NODE_TEXT,
    textContent: value,
    childNodes: [],
    contains: (other) => other === node,
  };
  return node;
}

function makeEl(tag: string, attrs: Record<string, string> = {}, children: FakeNode[] = []): FakeNode {
  const el: FakeNode = {
    nodeType: NODE_ELEMENT,
    tagName: tag.toUpperCase(),
    textContent: children.map((c) => c.textContent).join(''),
    childNodes: children,
    attrs,
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    hasAttribute: (name) => name in attrs,
    contains: (other) => other === el || children.some((c) => Boolean(c.contains?.(other))),
  };
  return el;
}

test('normalizeComposerText & containsKnownEmojiToken', () => {
  assert.equal(normalizeComposerText('a\r\nb\rc\nd'), 'a\nb\nc\nd');
  assert.equal(containsKnownEmojiToken('普通文字'), false);
  assert.equal(containsKnownEmojiToken('[不存在的表情]'), false);
  assert.equal(containsKnownEmojiToken('太强了[狗头]'), true);
  assert.equal(containsKnownEmojiToken('[OK]'), true);
  assert.equal(containsKnownEmojiToken('[笑哭]'), true);
});

test('truncateTextPreservingEmoji never slices emoji tokens or surrogate pairs', () => {
  // `[狗头]` length is 4, prefix `123` length is 3 => total 7
  assert.equal(truncateTextPreservingEmoji('123[狗头]后', 6), '123');
  assert.equal(truncateTextPreservingEmoji('123[狗头]后', 7), '123[狗头]');
  assert.equal(truncateTextPreservingEmoji('123[狗头]后', 8), '123[狗头]后');
  // Do not cut Unicode surrogate pair (😀 is 2 UTF-16 code units)
  assert.equal(truncateTextPreservingEmoji('a😀b', 2), 'a');
  assert.equal(truncateTextPreservingEmoji('a😀b', 3), 'a😀');
});

test('serializeComposerNode restores [emoji] tokens, @mentions, newlines and ignores sentinel <br>', () => {
  const t1 = makeText('真强');
  const emoji1 = makeEl('img', { [COMPOSER_EMOJI_TOKEN_ATTR]: '[笑哭]' });
  const mention = makeEl('span', { [COMPOSER_MENTION_ATTR]: 'u1' }, [makeText('@老詹头')]);
  const br = makeEl('br');
  const emoji2 = makeEl('img', { [COMPOSER_EMOJI_TOKEN_ATTR]: '[狗头]' });
  const sentinel = makeEl('br', { [COMPOSER_SENTINEL_BR_ATTR]: 'true' });

  const root = makeEl('div', {}, [t1, emoji1, mention, br, emoji2, makeEl('br'), sentinel]);
  assert.equal(serializeComposerNode(root as unknown as Node), '真强[笑哭]@老詹头\n[狗头]\n');

  // Empty <br> placeholder should serialize to empty string
  const emptyBrRoot = makeEl('div', {}, [makeEl('br')]);
  assert.equal(serializeComposerNode(emptyBrRoot as unknown as Node), '');

  // Browser-wrapped <div> lines on paste/enter
  const blockRoot = makeEl('div', {}, [
    makeEl('div', {}, [makeText('第一行')]),
    makeEl('div', {}, [makeText('第二行'), makeEl('img', { [COMPOSER_EMOJI_TOKEN_ATTR]: '[火]' })]),
  ]);
  assert.equal(serializeComposerNode(blockRoot as unknown as Node), '第一行\n第二行[火]');
});

test('getOffsetBeforePoint computes exact serialized offsets across text, <img>, <br>, and mention <span>', () => {
  const t1 = makeText('太强'); // 0..2
  const emoji = makeEl('img', { [COMPOSER_EMOJI_TOKEN_ATTR]: '[狗头]' }); // 2..6
  const mentionText = makeText('@库里');
  const mention = makeEl('span', { [COMPOSER_MENTION_ATTR]: 'u30' }, [mentionText]); // 6..9
  const br = makeEl('br'); // 9..10
  const t2 = makeText('牛'); // 10..11
  const root = makeEl('div', {}, [t1, emoji, mention, br, t2]);
  const rootEl = root as unknown as HTMLElement;

  assert.equal(getOffsetBeforePoint(rootEl, t1 as unknown as Node, 1), 1);
  // Before <img>
  assert.equal(getOffsetBeforePoint(rootEl, root as unknown as Node, 1), 2);
  // After <img>
  assert.equal(getOffsetBeforePoint(rootEl, root as unknown as Node, 2), 6);
  // Inside mention text node after `@`
  assert.equal(getOffsetBeforePoint(rootEl, mentionText as unknown as Node, 1), 7);
  // After <br>
  assert.equal(getOffsetBeforePoint(rootEl, root as unknown as Node, 4), 10);
  // End of trailing text
  assert.equal(getOffsetBeforePoint(rootEl, t2 as unknown as Node, 1), 11);
});
