import React, { useLayoutEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';

interface SingleLineQuickTagsBarProps {
  tags: string[];
  shuffleSpin: boolean;
  onShuffle: () => void;
  onPickTag: (tag: string) => void;
  activeTag?: string | null;
  className?: string;
  chipRadiusClass?: string;
  chipBgClass?: string;
}

/**
 * 评论输入框上方单行快捷热词栏：
 * 严格固定单行展示（绝不换行、不向右滑动），根据容器实际宽度自动只渲染完整放得下的前 N 个提示词，
 * 搭配「换一换」按钮一键刷新；点击热词后自动在输入框填入对应虎扑风一句话锐评。
 */
export const SingleLineQuickTagsBar: React.FC<SingleLineQuickTagsBarProps> = ({
  tags,
  shuffleSpin,
  onShuffle,
  onPickTag,
  activeTag = null,
  className = '',
  chipRadiusClass = 'rounded-md',
  chipBgClass = 'bg-[#F5F6F8]',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const [visibleCount, setVisibleCount] = useState<number>(() => Math.min(tags.length, 3));

  const tagsSignature = tags.join('|');

  useLayoutEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;

    const recalc = () => {
      const containerRect = container.getBoundingClientRect();
      const maxWidth = containerRect.width || container.clientWidth;
      if (maxWidth <= 0) return;

      const measureRect = measure.getBoundingClientRect();
      const children = measure.children;
      // children[0] is the 「换一换」 button; children[1..n] are the candidate tags
      let fitTags = 0;
      for (let i = 1; i < children.length; i += 1) {
        const el = children[i] as HTMLElement;
        const rect = el.getBoundingClientRect();
        const rightEdge =
          rect.width > 0 ? rect.right - measureRect.left : el.offsetLeft + el.offsetWidth;
        if (rightEdge <= maxWidth + 0.5) {
          fitTags += 1;
        } else {
          break;
        }
      }
      const nextCount = tags.length > 0 ? Math.max(1, fitTags) : 0;
      setVisibleCount((prev) => (prev === nextCount ? prev : nextCount));
    };

    recalc();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(recalc);
    observer.observe(container);
    return () => observer.disconnect();
  }, [tagsSignature, tags.length]);

  const displayedTags = tags.slice(0, visibleCount);

  return (
    <div
      ref={containerRef}
      data-testid="quick-comment-tags"
      className={`relative w-full min-w-0 overflow-hidden ${className}`}
    >
      {/* Hidden measurement row matching exact button padding/font to compute single-line capacity */}
      <div
        ref={measureRef}
        aria-hidden="true"
        className="invisible pointer-events-none select-none absolute left-0 top-0 inline-flex flex-nowrap items-center gap-1.5 whitespace-nowrap"
      >
        <span
          className={`px-2.5 py-1 ${chipRadiusClass} text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0`}
        >
          <RefreshCw className="w-3 h-3" />
          换一换
        </span>
        {tags.map((tag, idx) => (
          <span
            key={`m-${idx}-${tag}`}
            className={`px-2.5 py-1 ${chipRadiusClass} text-[11.5px] font-medium whitespace-nowrap shrink-0`}
          >
            {tag}
          </span>
        ))}
      </div>

      {/* Visible strict single-line row (zero wrap, zero horizontal scroll) */}
      <div className="flex flex-nowrap items-center gap-1.5 min-w-0">
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onShuffle}
          className={`px-2.5 py-1 ${chipRadiusClass} bg-[#FEF2F2] text-[#C60100] active:scale-95 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-all`}
        >
          <RefreshCw
            className={`w-3 h-3 transition-transform duration-300 ${
              shuffleSpin ? 'rotate-180' : ''
            }`}
          />
          换一换
        </button>
        {displayedTags.map((tag) => {
          const isActive = activeTag === tag;
          return (
            <button
              key={tag}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPickTag(tag)}
              className={`px-2.5 py-1 ${chipRadiusClass} active:scale-95 text-[11.5px] font-medium whitespace-nowrap transition-colors ${
                isActive
                  ? 'bg-[#FEF2F2] text-[#C60100] ring-1 ring-inset ring-[#C60100]/25'
                  : `${chipBgClass} hover:bg-[#ECEEF2] text-[#374151]`
              } ${displayedTags.length === 1 ? 'min-w-0 truncate' : 'shrink-0'}`}
            >
              {tag}
            </button>
          );
        })}
      </div>
    </div>
  );
};
