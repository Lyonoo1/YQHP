/**
 * Pure Markdown preprocessing and streaming stabilization helpers.
 * Keeps ReactMarkdown + remark-gfm resilient against CJK punctuation emphasis quirks,
 * mid-stream unclosed tokens, and unsafe URL schemes.
 */

const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:']);

/**
 * Validates Markdown link hrefs so only http/https links are clickable.
 */
export function sanitizeMarkdownHref(rawHref?: string | null): string | null {
  if (!rawHref) return null;
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!SAFE_URL_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

const CJK_OPEN_PUNCT = '“‘《〈「『（【';
const CJK_CLOSE_PUNCT = '”’》〉」』）】、。！？：；';
const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;

function normalizeProseCjkBold(segment: string): string {
  // 1. Ensure headings like "###标题" (excluding jersey numbers like "#09") have a space after hashes
  let out = segment.replace(/(^|\n)(#{1,6})([^\s#\d])/g, '$1$2 $3');

  // 2. CommonMark fails to open/close **...** when CJK punctuation sits inside the delimiter
  //    adjacent to a CJK character outside (e.g. 是**“单打”**的). Inserting a thin boundary space
  //    at those exact CJK-punctuation edges makes remark/micromark parse <strong> reliably.
  out = out.replace(/\*\*([^*\n]+?)\*\*/g, (match, inner: string, offset: number, full: string) => {
    if (!inner.trim()) return match;
    const prevChar = offset > 0 ? full[offset - 1] : '';
    const nextChar = offset + match.length < full.length ? full[offset + match.length] : '';
    const firstInner = inner[0] ?? '';
    const lastInner = inner[inner.length - 1] ?? '';

    const needLeadingSpace =
      Boolean(prevChar) &&
      CJK_CHAR_RE.test(prevChar) &&
      CJK_OPEN_PUNCT.includes(firstInner);

    const needTrailingSpace =
      Boolean(nextChar) &&
      CJK_CHAR_RE.test(nextChar) &&
      CJK_CLOSE_PUNCT.includes(lastInner);

    if (!needLeadingSpace && !needTrailingSpace) {
      return match;
    }
    return `${needLeadingSpace ? ' ' : ''}${match}${needTrailingSpace ? ' ' : ''}`;
  });

  return out;
}

/**
 * Normalizes prose segments outside fenced code blocks and inline code spans
 * so CJK punctuation adjacent to **bold** parses reliably under CommonMark/GFM.
 */
export function normalizeCjkMarkdown(content: string): string {
  const normalized = content.replace(/\r\n/g, '\n');
  if (!normalized) return '';

  // Split by fenced code blocks first so code contents are never modified
  const fenceParts = normalized.split(/(```[\s\S]*?```)/g);
  return fenceParts
    .map((part) => {
      if (part.startsWith('```')) return part;
      // Split by inline code spans
      const inlineParts = part.split(/(`[^`\n]+`)/g);
      return inlineParts
        .map((sub) => (sub.startsWith('`') && sub.endsWith('`') ? sub : normalizeProseCjkBold(sub)))
        .join('');
    })
    .join('');
}

/**
 * Stabilizes incomplete Markdown tokens while streaming so users don't see
 * broken raw fences or dangling trailing "**" / "`" markers before the next chunk arrives.
 */
export function stabilizeStreamingMarkdown(content: string): string {
  let out = content.replace(/\r\n/g, '\n');
  if (!out) return '';

  // Count fenced code block delimiters at line starts
  const fenceMatches = out.match(/^[ \t]*```/gm);
  const inOpenCodeFence = Boolean(fenceMatches && fenceMatches.length % 2 === 1);
  if (inOpenCodeFence) {
    return `${out}\n\`\`\``;
  }

  // Strip a lone trailing unclosed bold/italic/code opener at the very end of the last line
  const lastNewline = out.lastIndexOf('\n');
  const head = lastNewline >= 0 ? out.slice(0, lastNewline + 1) : '';
  let tail = lastNewline >= 0 ? out.slice(lastNewline + 1) : out;

  // Hide an incomplete trailing "<b" / "<br" / "<br/" tag mid-stream before ">" arrives
  const backticksOnTail = tail.match(/`/g);
  const inOpenInlineCode = Boolean(backticksOnTail && backticksOnTail.length % 2 === 1);
  if (!inOpenInlineCode && /<(?:b|br|br\s*\/?)$/i.test(tail)) {
    tail = tail.replace(/<(?:b|br|br\s*\/?)$/i, '');
  }

  // Don't touch horizontal rule candidates like "---" or table rows for bold/code stripping
  if (!/^\s*([-*_]{3,}|\|)/.test(tail)) {
    // If trailing line ends with an odd number of "**", hide only a dangling trailing "**"
    const boldTokens = tail.match(/\*\*/g);
    if (boldTokens && boldTokens.length % 2 === 1 && /\*\*$/.test(tail)) {
      tail = tail.slice(0, -2);
    } else if (tail.endsWith('`')) {
      const backticks = tail.match(/`/g);
      if (backticks && backticks.length % 2 === 1) {
        tail = tail.slice(0, -1);
      }
    }
  }

  out = head + tail;
  return out;
}

interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
}

const PURE_HTML_BR_RE = /^\s*(?:<br\s*\/?>\s*)+$/i;
const INLINE_HTML_BR_SPLIT_RE = /(<br\s*\/?>)/gi;
const SINGLE_HTML_BR_RE = /^<br\s*\/?>$/i;

function pushBoundedBreaks(target: MdastNode[], count: number): void {
  let trailingBreaks = 0;
  for (let i = target.length - 1; i >= 0 && target[i]?.type === 'break'; i -= 1) {
    trailingBreaks += 1;
  }
  const toAdd = Math.max(0, Math.min(count, 2 - trailingBreaks));
  for (let i = 0; i < toAdd; i += 1) {
    target.push({ type: 'break' });
  }
}

function transformHtmlBrInTree(node: MdastNode): void {
  if (!node || node.type === 'code' || node.type === 'inlineCode') return;
  if (!Array.isArray(node.children) || node.children.length === 0) return;

  const nextChildren: MdastNode[] = [];

  for (const child of node.children) {
    if (child.type === 'html' && typeof child.value === 'string' && PURE_HTML_BR_RE.test(child.value)) {
      const matches = child.value.match(/<br\s*\/?>/gi);
      pushBoundedBreaks(nextChildren, matches ? matches.length : 1);
      continue;
    }

    if (
      child.type === 'text' &&
      typeof child.value === 'string' &&
      /<br\s*\/?>/i.test(child.value)
    ) {
      const parts = child.value.split(INLINE_HTML_BR_SPLIT_RE);
      for (const part of parts) {
        if (!part) continue;
        if (SINGLE_HTML_BR_RE.test(part)) {
          pushBoundedBreaks(nextChildren, 1);
        } else {
          nextChildren.push({ type: 'text', value: part });
        }
      }
      continue;
    }

    transformHtmlBrInTree(child);
    nextChildren.push(child);
  }

  // Trim leading/trailing empty breaks inside table cells so rows stay crisp
  if (node.type === 'tableCell') {
    while (nextChildren.length > 0 && nextChildren[0]?.type === 'break') {
      nextChildren.shift();
    }
    while (nextChildren.length > 0 && nextChildren[nextChildren.length - 1]?.type === 'break') {
      nextChildren.pop();
    }
  }

  node.children = nextChildren;
}

/**
 * Safe remark plugin that converts literal HTML `<br>` / `<br/>` / `<br />` tags
 * (commonly emitted by LLMs inside Markdown table cells) into standard MDAST `break` nodes
 * without enabling arbitrary raw HTML rendering (`rehype-raw`).
 */
export function remarkHtmlBrToBreak() {
  return (tree: MdastNode) => {
    transformHtmlBrInTree(tree);
  };
}

/**
 * Prepares Markdown content for ReactMarkdown rendering.
 */
export function prepareMarkdownForRender(content: string, isStreaming: boolean): string {
  const cjkNormalized = normalizeCjkMarkdown(content);
  return isStreaming ? stabilizeStreamingMarkdown(cjkNormalized) : cjkNormalized;
}
