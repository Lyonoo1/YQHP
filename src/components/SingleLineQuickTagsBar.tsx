import React, { useLayoutEffect, useRef, useState } from 'react';
import { RefreshCw, Sparkles } from 'lucide-react';

export interface QuickTagsAiAssistConfig {
  onClick: () => void;
  loading?: boolean;
  active?: boolean;
  label?: string;
  disabled?: boolean;
}

interface SingleLineQuickTagsBarProps {
  tags: string[];
  onShuffle: () => void;
  onPickTag: (tag: string) => void;
  activeTag?: string | null;
  aiAssist?: QuickTagsAiAssistConfig | null;
  className?: string;
  chipRadiusClass?: string;
  chipBgClass?: string;
}

/**
 * 评论输入框上方单行快捷热词栏：
 * 严格固定单行高度（绝不换行、不向右滑动、不随输入法抖动），根据容器实际宽度自动只渲染
 * 完整放得下的前 N 个提示词；可选在最左侧固定「✨ AI帮写」芯片，右侧接短句热词与「换一换」按钮。
 */
const SingleLineQuickTagsBarInner: React.FC<SingleLineQuickTagsBarProps> = ({
  tags,
  onShuffle,
  onPickTag,
  activeTag = null,
  aiAssist = null,
  className = '',
  chipRadiusClass = 'rounded-md',
  chipBgClass = 'bg-[#F5F6F8]',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const lastMeasuredWidthRef = useRef<number>(0);
  // Start conservatively at 1 tag so narrow mobile viewports never over-render 3 chips and shrink back.
  const [visibleCount, setVisibleCount] = useState<number>(() => (tags.length > 0 ? 1 : 0));
  const [spinDeg, setSpinDeg] = useState(0);

  const handleShuffleClick = () => {
    setSpinDeg((deg) => deg + 180);
    onShuffle();
  };

  const hasAiAssist = Boolean(aiAssist);
  const aiAssistLabel = aiAssist?.label ?? 'AI帮写';
  const tagsSignature = `${hasAiAssist ? aiAssistLabel : ''}|${tags.join('|')}`;

  useLayoutEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;

    const recalc = (force: boolean) => {
      const containerRect = container.getBoundingClientRect();
      const maxWidth = containerRect.width || container.clientWidth;
      if (maxWidth <= 0) return;
      if (!force && Math.abs(maxWidth - lastMeasuredWidthRef.current) < 1) {
        return;
      }
      lastMeasuredWidthRef.current = maxWidth;

      const measureRect = measure.getBoundingClientRect();
      const children = measure.children;
      // Leading fixed chips come first in measureRef: [aiAssist?, shuffle, ...tags]
      const fixedCount = hasAiAssist ? 2 : 1;
      let fitTags = 0;
      for (let i = fixedCount; i < children.length; i += 1) {
        const el = children[i] as HTMLElement;
        const rect = el.getBoundingClientRect();
        const rightEdge =
          rect.width > 0 ? rect.right - measureRect.left : el.offsetLeft + el.offsetWidth;
        if (rightEdge <= maxWidth) {
          fitTags += 1;
        } else {
          break;
        }
      }
      const nextCount = tags.length > 0 ? Math.max(1, fitTags) : 0;
      setVisibleCount((prev) => (prev === nextCount ? prev : nextCount));
    };

    recalc(true);

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => recalc(false));
    observer.observe(container);
    return () => observer.disconnect();
  }, [tagsSignature, tags.length, hasAiAssist]);

  const displayedTags = tags.slice(0, visibleCount);

  return (
    <div
      ref={containerRef}
      data-testid="quick-comment-tags"
      className={`relative w-full min-w-0 h-7 overflow-hidden ${className}`}
    >
      {/* Hidden measurement row matching exact button padding/font to compute single-line capacity */}
      <div
        ref={measureRef}
        aria-hidden="true"
        className="invisible pointer-events-none select-none absolute left-0 top-0 h-7 inline-flex flex-nowrap items-center gap-1.5 whitespace-nowrap"
      >
        {hasAiAssist && (
          <span
            className={`h-7 px-2.5 ${chipRadiusClass} text-[11.5px] font-semibold leading-none inline-flex items-center gap-1 whitespace-nowrap shrink-0`}
          >
            <Sparkles className="w-3 h-3" />
            {aiAssistLabel}
          </span>
        )}
        <span
          className={`h-7 ${hasAiAssist ? 'px-2' : 'px-2.5'} ${chipRadiusClass} text-[11px] font-semibold leading-none inline-flex items-center gap-1 whitespace-nowrap shrink-0`}
        >
          <RefreshCw className="w-3 h-3" />
          换一换
        </span>
        {tags.map((tag, idx) => (
          <span
            key={`m-${idx}-${tag}`}
            className={`h-7 px-2.5 ${chipRadiusClass} text-[11.5px] font-medium leading-none inline-flex items-center whitespace-nowrap shrink-0`}
          >
            {tag}
          </span>
        ))}
      </div>

      {/* Visible strict single-line row (zero wrap, zero horizontal scroll, fixed 28px height) */}
      <div className="h-7 flex flex-nowrap items-center gap-1.5 min-w-0">
        {aiAssist ? (
          <>
            <button
              type="button"
              data-testid="quick-ai-assist-btn"
              disabled={aiAssist.disabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={aiAssist.onClick}
              aria-pressed={Boolean(aiAssist.active)}
              className={`h-7 px-2.5 ${chipRadiusClass} text-[11.5px] font-semibold leading-none inline-flex items-center gap-1 whitespace-nowrap shrink-0 touch-manipulation select-none transition-colors disabled:opacity-55 ${
                aiAssist.active
                  ? 'bg-[#C60100] text-white shadow-[0_1px_4px_rgba(198,1,0,0.28)]'
                  : 'bg-gradient-to-r from-[#FFF0F0] to-[#FFF6EE] text-[#C60100] ring-1 ring-inset ring-[#C60100]/22 hover:from-[#FDE6E6] hover:to-[#FFEEDC]'
              }`}
            >
              <Sparkles
                className={`w-3 h-3 shrink-0 pointer-events-none ${aiAssist.loading ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
              <span>{aiAssistLabel}</span>
            </button>

            {displayedTags.map((tag) => {
              const isActive = activeTag === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onPickTag(tag)}
                  className={`h-7 px-2.5 ${chipRadiusClass} text-[11.5px] font-medium leading-none inline-flex items-center whitespace-nowrap touch-manipulation select-none transition-colors ${
                    isActive
                      ? 'bg-[#FEF2F2] text-[#C60100] ring-1 ring-inset ring-[#C60100]/25'
                      : `${chipBgClass} hover:bg-[#ECEEF2] text-[#374151]`
                  } ${displayedTags.length === 1 ? 'min-w-0 truncate' : 'shrink-0'}`}
                >
                  <span className={displayedTags.length === 1 ? 'truncate' : undefined}>{tag}</span>
                </button>
              );
            })}

            <button
              type="button"
              data-testid="quick-tags-shuffle-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleShuffleClick}
              aria-label="换一批快捷热词"
              className={`ml-auto h-7 px-2 ${chipRadiusClass} bg-[#F5F6F8] hover:bg-[#ECEEF2] text-[#6B7280] hover:text-[#C60100] text-[11px] font-semibold leading-none inline-flex items-center gap-1 whitespace-nowrap shrink-0 touch-manipulation select-none transition-colors`}
            >
              <RefreshCw
                aria-hidden="true"
                className="w-3 h-3 pointer-events-none transition-transform duration-300"
                style={{ transform: `rotate(${spinDeg}deg)` }}
              />
              <span>换一换</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              data-testid="quick-tags-shuffle-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleShuffleClick}
              aria-label="换一批快捷热词"
              className={`h-7 px-2.5 ${chipRadiusClass} bg-[#FEF2F2] text-[#C60100] text-[11px] font-semibold leading-none inline-flex items-center gap-1 whitespace-nowrap shrink-0 touch-manipulation select-none transition-colors`}
            >
              <RefreshCw
                aria-hidden="true"
                className="w-3 h-3 pointer-events-none transition-transform duration-300"
                style={{ transform: `rotate(${spinDeg}deg)` }}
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
                  className={`h-7 px-2.5 ${chipRadiusClass} text-[11.5px] font-medium leading-none inline-flex items-center whitespace-nowrap touch-manipulation select-none transition-colors ${
                    isActive
                      ? 'bg-[#FEF2F2] text-[#C60100] ring-1 ring-inset ring-[#C60100]/25'
                      : `${chipBgClass} hover:bg-[#ECEEF2] text-[#374151]`
                  } ${displayedTags.length === 1 ? 'min-w-0 truncate' : 'shrink-0'}`}
                >
                  <span className={displayedTags.length === 1 ? 'truncate' : undefined}>{tag}</span>
                </button>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
};

export const SingleLineQuickTagsBar = React.memo(SingleLineQuickTagsBarInner);
