import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, ChevronRight, Heart, Loader2 } from 'lucide-react';
import { stickersApi } from '../../lib/stickersApi';
import { useOverlayBackGuard } from '../../lib/useOverlayBackGuard';
import { buildCommentImageUrl } from '../../shared/commentImageRules';
import type { CommentImageRecord } from '../../shared/types';

const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, '');

interface CommentMediaFullscreenViewerProps {
  images: CommentImageRecord[];
  initialIndex: number;
  onClose: () => void;
}

/**
 * 全屏黑底沉浸式评论配图/表情看图器：
 * - 支持同条评论多张图片原生 `snap-x` 左右滑动与键盘方向键切换；
 * - 遵循项目规范不放右上角 `X` 按钮，支持轻点空白、下滑手势、ESC 与系统返回手势关闭；
 * - 底部提供一键「收藏到表情」按钮。
 */
export const CommentMediaFullscreenViewer: React.FC<CommentMediaFullscreenViewerProps> = ({
  images,
  initialIndex,
  onClose,
}) => {
  const safeInitial = Math.min(Math.max(0, initialIndex), Math.max(0, images.length - 1));
  const [activeIndex, setActiveIndex] = useState(safeInitial);
  const [favoritedMap, setFavoritedMap] = useState<Record<string, boolean>>({});
  const [savingFilename, setSavingFilename] = useState<string | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useOverlayBackGuard(true, () => onCloseRef.current());

  const showNotice = useCallback((msg: string) => {
    setNoticeText(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNoticeText(null);
    }, 1800);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const scrollToSlide = useCallback((idx: number, smooth = true) => {
    const el = scrollerRef.current;
    if (!el || el.clientWidth <= 0) return;
    el.scrollTo({ left: idx * el.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  useEffect(() => {
    window.requestAnimationFrame(() => {
      scrollToSlide(safeInitial, false);
    });
  }, [safeInitial, scrollToSlide]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (images.length <= 1) return;
      if (e.key === 'ArrowLeft') {
        setActiveIndex((cur) => {
          const next = cur > 0 ? cur - 1 : images.length - 1;
          scrollToSlide(next, true);
          return next;
        });
      } else if (e.key === 'ArrowRight') {
        setActiveIndex((cur) => {
          const next = cur < images.length - 1 ? cur + 1 : 0;
          scrollToSlide(next, true);
          return next;
        });
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [images.length, scrollToSlide]);

  const current = images[activeIndex];
  if (!current) return null;

  const isFavorited = Boolean(favoritedMap[current.filename]);
  const isSaving = savingFilename === current.filename;

  const handleSaveFavorite = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isSaving) return;
    setSavingFilename(current.filename);
    try {
      const res = await stickersApi.addFavorite({
        filename: current.filename,
        width: current.width,
        height: current.height,
        mimeType: current.mimeType,
        bytes: current.bytes,
      });
      setFavoritedMap((prev) => ({ ...prev, [current.filename]: true }));
      showNotice(res.alreadyExisted ? '已在你的收藏表情中' : '已收藏到表情包');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '请先登录后再收藏');
    } finally {
      setSavingFilename(null);
    }
  };

  const viewerNode = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`全屏查看配图 ${activeIndex + 1}/${images.length}`}
      data-testid="comment-media-fullscreen-viewer"
      onClick={() => onClose()}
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
        if (dy > 90 && dy > dx * 1.4) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[95] bg-black flex flex-col justify-between select-none"
    >
      {/* 顶部页码提示（无 X 按钮） */}
      <div className="shrink-0 pt-[max(14px,env(safe-area-inset-top,0px))] px-4 pb-2 flex items-center justify-between text-white/80 text-[12.5px] pointer-events-none">
        <span className="tabular-nums font-medium">
          {activeIndex + 1} / {images.length}
        </span>
        <span className="text-[11.5px] text-white/50">轻点画面或下滑关闭</span>
      </div>

      {/* 原生 snap-x 左右滑画廊 */}
      <div className="relative flex-1 min-h-0 flex items-center">
        <div
          ref={scrollerRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.clientWidth <= 0) return;
            const next = Math.round(el.scrollLeft / el.clientWidth);
            if (next !== activeIndex && next >= 0 && next < images.length) {
              setActiveIndex(next);
            }
          }}
          className="w-full h-full flex overflow-x-auto snap-x snap-mandatory no-scrollbar"
        >
          {images.map((img, idx) => (
            <div
              key={`${img.filename}-${idx}`}
              className="w-full h-full shrink-0 snap-center flex items-center justify-center px-2"
            >
              <img
                src={buildCommentImageUrl(img.filename, BASE_PATH)}
                alt={`评论配图 ${idx + 1}`}
                referrerPolicy="no-referrer"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                }}
                className="max-w-full max-h-[80dvh] object-contain"
              />
            </div>
          ))}
        </div>

        {images.length > 1 && (
          <>
            <button
              type="button"
              aria-label="上一张"
              onClick={(e) => {
                e.stopPropagation();
                const next = activeIndex > 0 ? activeIndex - 1 : images.length - 1;
                setActiveIndex(next);
                scrollToSlide(next, true);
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
                const next = activeIndex < images.length - 1 ? activeIndex + 1 : 0;
                setActiveIndex(next);
                scrollToSlide(next, true);
              }}
              className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white items-center justify-center active:scale-95 transition-all"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}

        {noticeText && (
          <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-4 px-3.5 py-1.5 rounded-full bg-white/18 backdrop-blur-md text-white text-[12px] font-medium whitespace-nowrap">
            {noticeText}
          </div>
        )}
      </div>

      {/* 底部指示点 + 一键收藏到表情 */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="shrink-0 px-4 pt-2 pb-[max(18px,env(safe-area-inset-bottom,0px))] flex flex-col items-center gap-3"
      >
        {images.length > 1 && (
          <div className="flex items-center gap-1.5">
            {images.map((img, i) => (
              <span
                key={`${img.filename}-dot-${i}`}
                className={`h-1.5 rounded-full transition-all ${
                  i === activeIndex ? 'w-4 bg-white' : 'w-1.5 bg-white/35'
                }`}
              />
            ))}
          </div>
        )}

        <button
          type="button"
          data-testid="fullscreen-favorite-sticker-btn"
          disabled={isSaving}
          onClick={(e) => void handleSaveFavorite(e)}
          className={`h-9 px-4 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 backdrop-blur-md active:scale-95 transition-all disabled:opacity-60 ${
            isFavorited
              ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/40'
              : 'bg-white/16 hover:bg-white/24 text-white ring-1 ring-white/20'
          }`}
        >
          {isSaving ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : isFavorited ? (
            <Check className="w-4 h-4" />
          ) : (
            <Heart className="w-4 h-4" />
          )}
          <span>{isFavorited ? '已收藏到表情' : '收藏到表情'}</span>
        </button>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(viewerNode, document.body);
  }
  return viewerNode;
};
