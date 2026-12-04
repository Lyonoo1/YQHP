import React, { useMemo, useRef, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';
import { copyTextToClipboard } from '../lib/clipboard';
import {
  prepareMarkdownForRender,
  remarkHtmlBrToBreak,
  sanitizeMarkdownHref,
} from '../shared/markdown';

interface AiMarkdownMessageProps {
  content: string;
  isStreaming?: boolean;
  onToast?: (msg: string) => void;
}

interface StreamSegment {
  id: number;
  text: string;
  animate: boolean;
}

/**
 * Progressively fades in only the newly appended suffix of a streaming text node,
 * creating a calm luminous reveal without a blinking typewriter cursor.
 */
const FadingStreamText: React.FC<{ text: string }> = ({ text }) => {
  const prevTextRef = useRef<string>('');
  const nextIdRef = useRef<number>(1);
  const segmentsRef = useRef<StreamSegment[]>([]);

  const prev = prevTextRef.current;
  if (prev !== text) {
    if (prev.length === 0) {
      // Initial text chunk in a streaming node fades in gently
      segmentsRef.current = [{ id: nextIdRef.current++, text, animate: true }];
    } else if (text.startsWith(prev)) {
      const delta = text.slice(prev.length);
      if (delta.length > 0) {
        const nextSegments = [
          ...segmentsRef.current,
          { id: nextIdRef.current++, text: delta, animate: true },
        ];
        // Compact older settled chunks while preserving enough active segments for smooth 620ms fades
        if (nextSegments.length > 56) {
          const settledCount = nextSegments.length - 32;
          const settledText = nextSegments
            .slice(0, settledCount)
            .map((s) => s.text)
            .join('');
          segmentsRef.current = [
            { id: 0, text: settledText, animate: false },
            ...nextSegments.slice(settledCount),
          ];
        } else {
          segmentsRef.current = nextSegments;
        }
      }
    } else {
      // Text restructured (e.g. a Markdown inline emphasis token closed); settle without flicker
      segmentsRef.current = [{ id: 0, text, animate: false }];
    }
    prevTextRef.current = text;
  }

  return (
    <>
      {segmentsRef.current.map((seg) =>
        seg.animate ? (
          <span key={seg.id} className="ai-stream-fade">
            {seg.text}
          </span>
        ) : (
          <React.Fragment key={seg.id}>{seg.text}</React.Fragment>
        ),
      )}
    </>
  );
};

function renderStreamAwareChildren(children: React.ReactNode, isStreaming: boolean): React.ReactNode {
  if (!isStreaming) return children;
  return React.Children.map(children, (child, idx) => {
    if (typeof child === 'string') {
      return <FadingStreamText key={`st-${idx}`} text={child} />;
    }
    return child;
  });
}

function extractCodeText(node: React.ReactNode): { codeText: string; language: string } {
  if (React.isValidElement(node)) {
    const props = node.props as { className?: string; children?: React.ReactNode };
    const className = typeof props.className === 'string' ? props.className : '';
    const langMatch = className.match(/language-([a-zA-Z0-9_+-]+)/);
    const language = langMatch ? langMatch[1] : '';
    const rawChildren = props.children;
    const codeText =
      typeof rawChildren === 'string'
        ? rawChildren
        : Array.isArray(rawChildren)
          ? rawChildren.map((c) => (typeof c === 'string' ? c : '')).join('')
          : '';
    return { codeText: codeText.replace(/\n$/, ''), language };
  }
  return { codeText: typeof node === 'string' ? node.replace(/\n$/, '') : '', language: '' };
}

const MarkdownCodeBlock: React.FC<{
  children: React.ReactNode;
  isStreaming: boolean;
  onToast?: (msg: string) => void;
}> = ({ children, isStreaming, onToast }) => {
  const [copied, setCopied] = useState(false);
  const { codeText, language } = extractCodeText(children);

  const handleCopyCode = async () => {
    const ok = await copyTextToClipboard(codeText);
    if (ok) {
      setCopied(true);
      onToast?.('已复制代码');
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      onToast?.('复制失败，请手动选中复制');
    }
  };

  return (
    <div
      className={`my-2.5 rounded-xl border border-black/[0.07] bg-black/[0.025] overflow-hidden ${
        isStreaming ? 'ai-block-reveal' : ''
      }`}
    >
      <div className="px-3.5 py-2 border-b border-black/[0.06] bg-black/[0.03] flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280] select-none">
          {language || '代码块'}
        </span>
        <button
          type="button"
          onClick={handleCopyCode}
          aria-label="复制代码块内容"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6B7280] hover:text-[#141518] px-2 py-0.5 rounded-lg hover:bg-white/70 active:scale-95 transition-all"
        >
          {copied ? (
            <Check className="w-3 h-3 text-[#16A34A]" aria-hidden="true" />
          ) : (
            <Copy className="w-3 h-3" aria-hidden="true" />
          )}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[12.5px] leading-[1.6] font-mono text-[#1F2937] m-0">
        <code>{codeText}</code>
      </pre>
    </div>
  );
};

export const AiMarkdownMessage: React.FC<AiMarkdownMessageProps> = ({
  content,
  isStreaming = false,
  onToast,
}) => {
  const prepared = useMemo(
    () => prepareMarkdownForRender(content, isStreaming),
    [content, isStreaming],
  );

  const components = useMemo<Components>(
    () => ({
      h1: ({ children }) => (
        <h1 className="text-[18px] font-bold text-[#111827] tracking-tight pt-2.5 pb-1 leading-snug first:pt-0">
          {renderStreamAwareChildren(children, isStreaming)}
        </h1>
      ),
      h2: ({ children }) => (
        <h2 className="text-[16px] font-bold text-[#111827] tracking-tight pt-2.5 pb-0.5 leading-snug first:pt-0">
          {renderStreamAwareChildren(children, isStreaming)}
        </h2>
      ),
      h3: ({ children }) => (
        <h3 className="text-[15px] font-bold text-[#141518] pt-2 pb-0.5 leading-snug first:pt-0">
          {renderStreamAwareChildren(children, isStreaming)}
        </h3>
      ),
      h4: ({ children }) => (
        <h4 className="text-[14px] font-semibold text-[#141518] pt-1.5 leading-snug first:pt-0">
          {renderStreamAwareChildren(children, isStreaming)}
        </h4>
      ),
      p: ({ children }) => (
        <p className="text-[14.5px] leading-[1.74] text-[#1F2937]">
          {renderStreamAwareChildren(children, isStreaming)}
        </p>
      ),
      strong: ({ children }) => (
        <strong className="font-semibold text-[#111827]">
          {renderStreamAwareChildren(children, isStreaming)}
        </strong>
      ),
      em: ({ children }) => (
        <em className="italic text-[#374151]">
          {renderStreamAwareChildren(children, isStreaming)}
        </em>
      ),
      del: ({ children }) => (
        <del className="line-through text-[#9CA3AF]">
          {renderStreamAwareChildren(children, isStreaming)}
        </del>
      ),
      ul: ({ children, className }) => {
        const isTaskList = Boolean(className?.includes('contains-task-list'));
        return (
          <ul
            className={
              isTaskList
                ? 'pl-0 space-y-1.5 my-1.5 list-none'
                : 'list-disc pl-5 space-y-1.5 my-1.5 marker:text-[#C60100]/80 [&_ul]:mt-1.5 [&_ul]:mb-0.5 [&_ol]:mt-1.5'
            }
          >
            {children}
          </ul>
        );
      },
      ol: ({ children }) => (
        <ol className="list-decimal pl-5 space-y-1.5 my-1.5 marker:text-[#6B7280] marker:font-semibold marker:tabular-nums [&_ul]:mt-1.5 [&_ol]:mt-1.5">
          {children}
        </ol>
      ),
      li: ({ children, className }) => {
        const isTaskItem = Boolean(className?.includes('task-list-item'));
        return (
          <li
            className={
              isTaskItem
                ? 'list-none flex items-start gap-2 text-[14.5px] leading-[1.7] text-[#1F2937]'
                : 'text-[14.5px] leading-[1.7] text-[#1F2937] pl-0.5 [&>p]:inline [&>p+p]:block [&>p+p]:mt-1.5'
            }
          >
            {renderStreamAwareChildren(children, isStreaming)}
          </li>
        );
      },
      input: ({ type, checked }) => {
        if (type === 'checkbox') {
          return (
            <input
              type="checkbox"
              checked={Boolean(checked)}
              readOnly
              tabIndex={-1}
              aria-label={checked ? '已完成项' : '待完成项'}
              className="mt-1.5 w-3.5 h-3.5 rounded accent-[#C60100] pointer-events-none shrink-0"
            />
          );
        }
        return null;
      },
      table: ({ children }) => (
        <div
          className={`my-2.5 w-full max-w-full overflow-x-auto rounded-xl border border-black/[0.07] bg-white/65 ${
            isStreaming ? 'ai-block-reveal' : ''
          }`}
        >
          <table className="w-full min-w-full border-collapse text-left">{children}</table>
        </div>
      ),
      thead: ({ children }) => <thead className="bg-black/[0.03]">{children}</thead>,
      tbody: ({ children }) => <tbody className="divide-y divide-black/[0.05]">{children}</tbody>,
      tr: ({ children }) => <tr className="even:bg-black/[0.015]">{children}</tr>,
      th: ({ children }) => (
        <th className="px-2 py-2 text-[11.5px] font-semibold text-[#374151] whitespace-nowrap border-b border-black/[0.06]">
          {renderStreamAwareChildren(children, isStreaming)}
        </th>
      ),
      td: ({ children }) => (
        <td className="px-2 py-2 text-[12.5px] leading-[1.5] text-[#1F2937] tabular-nums align-top">
          {renderStreamAwareChildren(children, isStreaming)}
        </td>
      ),
      blockquote: ({ children }) => (
        <blockquote
          className={`my-2.5 rounded-xl bg-black/[0.025] border border-black/[0.06] px-3.5 py-2.5 text-[13.5px] leading-[1.68] text-[#4B5563] [&>p]:text-[#4B5563] [&>p]:text-[13.5px] space-y-1.5 ${
            isStreaming ? 'ai-block-reveal' : ''
          }`}
        >
          {renderStreamAwareChildren(children, isStreaming)}
        </blockquote>
      ),
      hr: () => (
        <hr className="my-3.5 border-0 h-px bg-gradient-to-r from-transparent via-black/[0.10] to-transparent" />
      ),
      pre: ({ children }) => (
        <MarkdownCodeBlock isStreaming={isStreaming} onToast={onToast}>
          {children}
        </MarkdownCodeBlock>
      ),
      code: ({ children, className }) => {
        // Inline code styling (fenced code blocks are handled by `pre` above)
        return (
          <code
            className={`px-1.5 py-0.5 rounded-md bg-black/[0.04] text-[#B91C1C] border border-black/[0.06] font-mono text-[12.5px] break-words ${
              className ?? ''
            }`}
          >
            {children}
          </code>
        );
      },
      a: ({ href, children }) => {
        const safeHref = sanitizeMarkdownHref(href);
        if (!safeHref) {
          return <span className="text-[#4B5563]">{children}</span>;
        }
        return (
          <a
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#C60100] font-medium underline decoration-[#C60100]/40 underline-offset-2 hover:decoration-[#C60100] transition-colors break-all"
          >
            {renderStreamAwareChildren(children, isStreaming)}
          </a>
        );
      },
    }),
    [isStreaming, onToast],
  );

  return (
    <div
      data-sheet-no-drag="true"
      className="space-y-2.5 text-[14.5px] leading-[1.74] text-[#1F2937] break-words select-text cursor-text min-w-0 max-w-full"
    >
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkHtmlBrToBreak]} components={components}>
        {prepared}
      </ReactMarkdown>
    </div>
  );
};
