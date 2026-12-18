import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  backspaceEmojiOrChar,
  HUPU_DEFAULT_EMOJIS,
  insertTextAtCursor,
} from './hupuEmojiCatalog';
import {
  applyMentionSelection,
  detectActiveMentionQuery,
  extractMentionedUsers,
  filterMentionCandidates,
  parseMentionHighlightTokens,
  parseRichTextTokens,
} from './mentionRules';
import { isGifCommentImage, isValidCommentImageFilename } from './commentImageRules';
import { isVideoHighlightPost } from './highlightsRules';

test('hupuEmojiCatalog: insertTextAtCursor & whole-token backspaceEmojiOrChar', () => {
  assert.equal(HUPU_DEFAULT_EMOJIS.length, 63);
  const emojiDir = path.resolve(import.meta.dirname, '../assets/emojis');
  for (const item of HUPU_DEFAULT_EMOJIS) {
    assert.equal(
      fs.existsSync(path.join(emojiDir, `${item.id}.png`)),
      true,
      `missing emoji png for ${item.id}`,
    );
  }

  const step1 = insertTextAtCursor('太强了', '[狗头]', 3, 3, 240);
  assert.equal(step1.nextValue, '太强了[狗头]');
  assert.equal(step1.nextCursor, 7);

  // Backspace right after `[狗头]` deletes the whole token in one press
  const step2 = backspaceEmojiOrChar(step1.nextValue, step1.nextCursor, step1.nextCursor);
  assert.equal(step2.nextValue, '太强了');
  assert.equal(step2.nextCursor, 3);

  // Backspace normal character
  const step3 = backspaceEmojiOrChar(step2.nextValue, step2.nextCursor, step2.nextCursor);
  assert.equal(step3.nextValue, '太强');
  assert.equal(step3.nextCursor, 2);

  // Backspace in middle of text deletes `[笑哭]` cleanly
  const mid = backspaceEmojiOrChar('前[笑哭]后', 5, 5);
  assert.equal(mid.nextValue, '前后');
  assert.equal(mid.nextCursor, 1);

  // Max length does not slice emoji token in half
  const capped = insertTextAtCursor('1234', '[狗头]', 4, 4, 6);
  assert.equal(capped.nextValue, '1234');
});

test('mentionRules: detectActiveMentionQuery, applyMentionSelection & greedy extractMentionedUsers', () => {
  assert.deepEqual(detectActiveMentionQuery('牛逼@小', 4), {
    startIndex: 2,
    endIndex: 4,
    query: '小',
  });
  assert.deepEqual(detectActiveMentionQuery('@', 1), {
    startIndex: 0,
    endIndex: 1,
    query: '',
  });
  // Email prefix must not trigger mention autocomplete
  assert.equal(detectActiveMentionQuery('test@gmail', 10), null);
  // Space terminates mention query when not composing
  assert.equal(detectActiveMentionQuery('@小明 你好', 6), null);
  // iOS pinyin SIX-PER-EM SPACE (U+2006) & IME composing spaces must not interrupt mention query
  assert.deepEqual(detectActiveMentionQuery('@z\u2006h\u2006a', 6), {
    startIndex: 0,
    endIndex: 6,
    query: 'zha',
  });
  assert.deepEqual(
    detectActiveMentionQuery('@sp id', 6, { isComposing: true, compositionStartOffset: 1 }),
    {
      startIndex: 0,
      endIndex: 6,
      query: 'spid',
    },
  );
  assert.equal(detectActiveMentionQuery('@sp\nid', 6, { isComposing: true }), null);
  // Regression: after selecting `@老詹 `, starting IME composition after the trailing space
  // must NOT cross the pre-existing space back to `@`
  assert.equal(
    detectActiveMentionQuery('@老詹 z h', 7, { isComposing: true, compositionStartOffset: 4 }),
    null,
  );
  assert.equal(
    detectActiveMentionQuery('@老詹 zhen', 8, { isComposing: true, compositionStartOffset: 4 }),
    null,
  );
  // Regression: deleting the trailing space after selecting `@老詹 ` keeps picker closed,
  // while backspacing into `@老` or typing a fresh `@` re-opens it
  const settled = new Set(['老詹']);
  assert.equal(detectActiveMentionQuery('@老詹', 3, { settledNicknames: settled }), null);
  assert.equal(detectActiveMentionQuery('@老詹真强', 5, { settledNicknames: settled }), null);
  assert.deepEqual(detectActiveMentionQuery('@老', 2, { settledNicknames: settled }), {
    startIndex: 0,
    endIndex: 2,
    query: '老',
  });
  assert.deepEqual(detectActiveMentionQuery('@老詹 厉害@', 7, { settledNicknames: settled }), {
    startIndex: 6,
    endIndex: 7,
    query: '',
  });

  const range = detectActiveMentionQuery('看这球@小', 6)!;
  const applied = applyMentionSelection('看这球@小', range, '小明同学', 240);
  assert.equal(applied.nextValue, '看这球@小明同学 ');
  assert.equal(applied.nextCursor, 9);

  const candidates = [
    { id: 'u1', nickname: '小明', jerseyNumber: '1' },
    { id: 'u2', nickname: '小明同学', jerseyNumber: '2' },
    { id: 'u3', nickname: '库里', jerseyNumber: '30' },
  ];

  // Greedy longest match picks u2 (`小明同学`) rather than u1 (`小明`)
  const extracted = extractMentionedUsers('太帅了 @小明同学 和 @库里！', candidates);
  assert.deepEqual(
    extracted.map((u) => u.id),
    ['u2', 'u3'],
  );

  const filtered = filterMentionCandidates(candidates, '30');
  assert.deepEqual(
    filtered.map((u) => u.id),
    ['u3'],
  );
});

test('parseRichTextTokens mixes text, inline Hupu emoji, and clickable blue @mentions', () => {
  const candidates = [
    { id: 'u1', nickname: '老詹' },
    { id: 'u2', nickname: '老詹头' },
  ];
  const tokens = parseRichTextTokens('真强[笑哭]@老詹头 牛[狗头]!', candidates);
  assert.deepEqual(tokens, [
    { type: 'text', value: '真强' },
    { type: 'emoji', token: '[笑哭]', id: 'joy', label: '笑哭' },
    { type: 'mention', text: '@老詹头', nickname: '老詹头', userId: 'u2' },
    { type: 'text', value: ' 牛' },
    { type: 'emoji', token: '[狗头]', id: 'doge', label: '狗头' },
    { type: 'text', value: '!' },
  ]);

  // Input highlight tokenizer preserves raw [emoji] text length while highlighting matched @mentions
  const inputTokens = parseMentionHighlightTokens('真强[笑哭]@老詹头 @不存在 牛', candidates);
  assert.deepEqual(inputTokens, [
    { type: 'text', value: '真强[笑哭]' },
    { type: 'mention', text: '@老詹头', nickname: '老詹头', userId: 'u2' },
    { type: 'text', value: ' @不存在 牛' },
  ]);
});

test('commentImageRules & highlightsRules helpers validate SHA-256 GIFs and video track routing', () => {
  const sha64 = 'a'.repeat(64);
  const hex32 = 'b'.repeat(32);
  assert.equal(isValidCommentImageFilename(`${sha64}.gif`), true);
  assert.equal(isValidCommentImageFilename(`${hex32}.webp`), true);
  assert.equal(isValidCommentImageFilename('invalid.gif'), false);
  assert.equal(isGifCommentImage(`${sha64}.gif`), true);
  assert.equal(isGifCommentImage({ filename: `${sha64}.webp`, mimeType: 'image/webp' }), false);

  assert.equal(isVideoHighlightPost({ media: [{ kind: 'video' }] }), true);
  assert.equal(isVideoHighlightPost({ media: [{ kind: 'image' }, { kind: 'gif' }] }), false);
  assert.equal(isVideoHighlightPost({ media: [] }), false);
  // Legacy mixed post whose first item is video goes to video track
  assert.equal(isVideoHighlightPost({ media: [{ kind: 'video' }, { kind: 'image' }] }), true);
});
