import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  prepareMarkdownForRender,
  remarkHtmlBrToBreak,
  stabilizeStreamingMarkdown,
} from './markdown';

function renderMarkdownHtml(markdown: string, isStreaming = false): string {
  const prepared = prepareMarkdownForRender(markdown, isStreaming);
  return renderToStaticMarkup(
    React.createElement(
      ReactMarkdown,
      { remarkPlugins: [remarkGfm, remarkHtmlBrToBreak] },
      prepared,
    ),
  );
}

test('remarkHtmlBrToBreak converts <br>, <br/>, <br /> inside GFM table cells into real <br/> elements', () => {
  const md = [
    '| 对阵与比分 | 赛果 | 核心看点 |',
    '| --- | --- | --- |',
    '| 热火 125 - 121 奇才 | 热火胜 | • **克莱里程碑**：生涯三分升至历史第 3。<br>• **字母哥爆发**：29分13篮板。<br/>• **米切尔助攻王**：16分12助攻。<BR /> |',
  ].join('\n');

  const html = renderMarkdownHtml(md);

  // Must not leak escaped literal <br> text
  assert.ok(!html.includes('&lt;br'), `Should not render literal <br> text, got: ${html}`);
  // Must emit actual <br/> tags between bullet points inside <td>
  const brMatches = html.match(/<br\s*\/?>/gi) ?? [];
  assert.equal(brMatches.length, 2, `Expected 2 real <br/> breaks (trailing <BR /> trimmed), got ${brMatches.length}: ${html}`);
  assert.ok(html.includes('<strong>克莱里程碑</strong>'));
  assert.ok(html.includes('<strong>字母哥爆发</strong>'));
  assert.ok(html.includes('<strong>米切尔助攻王</strong>'));
});

test('remarkHtmlBrToBreak preserves literal <br> inside inline code and fenced code blocks and stays XSS-safe', () => {
  const md = [
    '行内代码里的 `<br>` 不应该被转换。',
    '',
    '```html',
    '<div>hello<br>world</div>',
    '```',
    '',
    '普通段落第一行<br>第二行，且危险标签 <script>alert(1)</script> 必须保持纯文本转义。',
  ].join('\n');

  const html = renderMarkdownHtml(md);

  assert.ok(html.includes('<code>&lt;br&gt;</code>'), 'Inline code <br> must stay literal');
  assert.ok(html.includes('&lt;div&gt;hello&lt;br&gt;world&lt;/div&gt;'), 'Code block <br> must stay literal');
  assert.ok(!html.includes('<script>'), 'Raw <script> tag must NEVER be injected as HTML');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'Dangerous HTML must remain escaped text');
  assert.match(html, /普通段落第一行<br\/>\s*第二行/, `Prose <br> should become real <br/>, got: ${html}`);
});

test('stabilizeStreamingMarkdown hides incomplete trailing <br tags mid-stream even inside table rows', () => {
  assert.equal(
    stabilizeStreamingMarkdown('| 热火 | • 克莱里程碑。<b'),
    '| 热火 | • 克莱里程碑。',
  );
  assert.equal(
    stabilizeStreamingMarkdown('| 热火 | • 克莱里程碑。<br'),
    '| 热火 | • 克莱里程碑。',
  );
  assert.equal(
    stabilizeStreamingMarkdown('| 热火 | • 克莱里程碑。<br/'),
    '| 热火 | • 克莱里程碑。',
  );
  // Inline code span in progress should not be altered
  assert.equal(
    stabilizeStreamingMarkdown('比如输入 `<br'),
    '比如输入 `<br',
  );
});
