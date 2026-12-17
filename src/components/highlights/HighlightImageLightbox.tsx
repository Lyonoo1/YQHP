import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getHighlightsBasePath } from '../../lib/highlightsApi';
import { useOverlayBackGuard } from '../../lib/useOverlayBackGuard';
import { buildHighlightMediaUrl } from '../../shared/highlightsRules';
import type { HighlightMediaRecord } from '../../shared/types';

interface HighlightImageLightboxProps {
  open: boolean;
  media: HighlightMediaRecord[];
  initialIndex: number;
  onClose: () => void;
}

/**
 * 图文集锦专用的轻量纯粹全屏看图器（z-[80]）：
 * 原生 snap-x 左右滑切图，单击画面 / 下滑手势 / ESC / 系统返回关闭（无 X 按钮）。
 */
export const HighlightImageLightbox: React.FC<HighlightImageLightboxProps> = ({
  open,
  media,
  initialIndex,
  onClose,
}) => {
  const basePath = getHighlightsBasePath();
  const safeInitial = Math.min(Math.max(0, initialIndex), Math.max(0, media.length - 1));
  const [activeIndex, setActiveIndex] = useState(safeInitial);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useOverlayBackGuard(open && media.length > 0, () => onCloseRef.current());

  const scrollToIndex = useCallback((idx: number, smooth = true) => {
    const el = scrollerRef.current;
    if (!el || el.clientWidth <= 0) return;
    el.scrollTo({ left: idx * el.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(safeInitial);
    window.requestAnimationFrame(() => scrollToIndex(safeInitial, false));
  }, [open, safeInitial, scrollToIndex]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (media.length <= 1) return;
      if (e.key === 'ArrowLeft') {
        setActiveIndex((i) => {
          const next = i > 0 ? i - 1 : media.length - 1;
          scrollToIndex(next, true);
          return next;
        });
      } else if (e.key === 'ArrowRight') {
        setActiveIndex((i) => {
          const next = i < media.length - 1 ? i + 1 : 0;
          scrollToIndex(next, true);
          return next;
        });
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, media.length, scrollToIndex]);

  if (!open || media.length === 0) return null;

  const node = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`查看集锦图片 ${activeIndex + 1}/${media.length}`}
      data-testid="highlight-image-lightbox"
      onClick={onClose}
      onTouchStart={(e) => {
        const t = e.touches[0];
        if (t) touchStartRef.current = { x: t.clientX, y: t.clientY };
      }}
      onTouchEnd={(e) => {
        const start = touchStartRef.current;
        touchStartRef.current = null;
        const t = e.changedTouches[0];
        if (!start || !t) return;
        const dx = Math.abs(t.clientX - start.x);
        const dy = t.clientY - start.y;
        if (dy > 90 && dy > dx * 1.4) onClose();
      }}
      className="fixed inset-0 z-[80] bg-black flex flex-col justify-between select-none"
    >
      <div className="shrink-0 pt-[max(14px,env(safe-area-inset-top,0px))] px-4 pb-2 flex items-center justify-between text-white/80 text-[12.5px] pointer-events-none">
        <span className="tabular-nums font-medium">
          {activeIndex + 1} / {media.length}
        </span>
        <span className="text-[11.5px] text-white/50">轻点画面或下滑关闭</span>
      </div>

      <div className="relative flex-1 min-h-0 flex items-center">
        <div
          ref={scrollerRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.clientWidth <= 0) return;
            const next = Math.round(el.scrollLeft / el.clientWidth);
            if (next !== activeIndex && next >= 0 && next < media.length) {
              setActiveIndex(next);
            }
          }}
          className="w-full h-full flex overflow-x-auto snap-x snap-mandatory no-scrollbar"
        >
          {media.map((item, idx) => (
            <div
              key={item.id}
              className="w-full h-full shrink-0 snap-center flex items-center justify-center px-2"
            >
              <img
                src={buildHighlightMediaUrl(item.filename, basePath)}
                alt={`集锦图片 ${idx + 1}`}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[82dvh] object-contain"
              />
            </div>
          ))}
        </div>

        {media.length > 1 && (
          <>
            <button
              type="button"
              aria-label="上一张"
              onClick={(e) => {
                e.stopPropagation();
                const next = activeIndex > 0 ? activeIndex - 1 : media.length - 1;
                setActiveIndex(next);
                scrollToIndex(next, true);
              }}
              className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white items-center justify-center active:scale-95 transition-all"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              aria-label="下一张"
              onClick={(e) => {
                e.stopPropagation();
                const next = activeIndex < media.length - 1 ? activeIndex + 1 : 0;
                setActiveIndex(next);
                scrollToIndex(next, true);
              }}
              className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white items-center justify-center active:scale-95 transition-all"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}
      </div>

      <div className="shrink-0 pb-[max(20px,env(safe-area-inset-bottom,0px))] pt-2 flex justify-center gap-1.5 pointer-events-none">
        {media.length > 1 &&
          media.map((item, idx) => (
            <span
              key={item.id}
              className={`h-1.5 rounded-full transition-all ${
                idx === activeIndex ? 'w-4 bg-white' : 'w-1.5 bg-white/35'
              }`}
            />
          ))}
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(node, document.body);
  }
  return node;
};
