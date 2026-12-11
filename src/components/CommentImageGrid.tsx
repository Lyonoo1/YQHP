import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { buildCommentImageUrl, COMMENT_IMAGE_MAX_COUNT } from '../shared/commentImageRules';
import type { CommentImageRecord } from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';

const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, '');

export function resolveCommentImageSrc(filename: string): string {
  return buildCommentImageUrl(filename, BASE_PATH);
}

interface CommentImageLightboxProps {
  images: CommentImageRecord[];
  initialIndex: number;
  onClose: () => void;
}

/**
 * 评论配图大图预览弹窗：严格复用全项目统一 BottomSheetModal 容器，
 * 不放置右上角 X 关闭按钮，通过下拉手柄、遮罩、返回键或底部「关闭」按钮关闭。
 */
export const CommentImageLightbox: React.FC<CommentImageLightboxProps> = ({
  images,
  initialIndex,
  onClose,
}) => {
  const [index, setIndex] = useState(() =>
    Math.min(Math.max(0, initialIndex), Math.max(0, images.length - 1)),
  );
  const touchStartXRef = React.useRef<number | null>(null);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (images.length <= 1) return;
      if (e.key === 'ArrowLeft') {
        setIndex((i) => (i > 0 ? i - 1 : images.length - 1));
      } else if (e.key === 'ArrowRight') {
        setIndex((i) => (i < images.length - 1 ? i + 1 : 0));
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [images.length]);

  const current = images[index];
  if (!current) return null;

  const canPrev = images.length > 1;
  const goPrev = () => setIndex((i) => (i > 0 ? i - 1 : images.length - 1));
  const goNext = () => setIndex((i) => (i < images.length - 1 ? i + 1 : 0));

  return (
    <BottomSheetModal
      ariaLabel={`查看配图 ${index + 1}/${images.length}`}
      onClose={onClose}
      zIndexClass="z-[80]"
      panelClassName="w-full max-w-[480px] max-h-[90dvh] bg-[#141518] text-white rounded-t-3xl sm:rounded-2xl px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] shadow-2xl flex flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between px-1 pb-2.5 shrink-0">
        <span className="text-xs font-medium text-white/75 tabular-nums">
          配图预览 · {index + 1} / {images.length}
        </span>
        {current.width && current.height ? (
          <span className="text-[11px] text-white/45 tabular-nums">
            {current.width} × {current.height}
          </span>
        ) : null}
      </div>

      <div
        data-sheet-no-drag="true"
        onTouchStart={(e) => {
          touchStartXRef.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const startX = touchStartXRef.current;
          touchStartXRef.current = null;
          if (startX === null || images.length <= 1) return;
          const endX = e.changedTouches[0]?.clientX ?? startX;
          const dx = endX - startX;
          if (dx > 44) goPrev();
          else if (dx < -44) goNext();
        }}
        className="relative flex-1 min-h-[220px] max-h-[64dvh] flex items-center justify-center rounded-2xl bg-black/50 overflow-hidden select-none"
      >
        <img
          src={resolveCommentImageSrc(current.filename)}
          alt={`评论配图 ${index + 1}`}
          referrerPolicy="no-referrer"
          className="max-w-full max-h-[64dvh] object-contain"
        />

        {canPrev && (
          <>
            <button
              type="button"
              onClick={goPrev}
              aria-label="上一张图片"
              className="absolute left-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center active:scale-95 transition-all"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="下一张图片"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center active:scale-95 transition-all"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}
      </div>

      {images.length > 1 && (
        <div className="mt-3 flex items-center justify-center gap-2 shrink-0">
          {images.map((img, i) => (
            <button
              key={img.filename}
              type="button"
              onClick={() => setIndex(i)}
              aria-label={`切换到第 ${i + 1} 张配图`}
              className={`w-11 h-11 rounded-lg overflow-hidden border-2 transition-all ${
                i === index
                  ? 'border-[#C60100] opacity-100 scale-105'
                  : 'border-transparent opacity-55 hover:opacity-85'
              }`}
            >
              <img
                src={resolveCommentImageSrc(img.filename)}
                alt=""
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </button>
          ))}
        </div>
      )}

      <div className="mt-3.5 shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] rounded-xl bg-white/12 hover:bg-white/18 active:scale-[0.99] text-sm font-semibold text-white transition-all"
        >
          关闭预览
        </button>
      </div>
    </BottomSheetModal>
  );
};

interface CommentImageGridProps {
  images?: CommentImageRecord[];
  compact?: boolean;
}

export const CommentImageGrid: React.FC<CommentImageGridProps> = ({
  images,
  compact = false,
}) => {
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [brokenSet, setBrokenSet] = useState<Record<string, boolean>>({});

  if (!images || images.length === 0) return null;

  const isSingle = images.length === 1;
  const gridClass = isSingle
    ? ''
    : images.length === 2
      ? compact
        ? 'grid grid-cols-2 gap-1.5 max-w-[184px]'
        : 'grid grid-cols-2 gap-1.5 max-w-[220px]'
      : compact
        ? 'grid grid-cols-3 gap-1.5 max-w-[228px]'
        : 'grid grid-cols-3 gap-1.5 max-w-[272px]';

  return (
    <>
      <div className={`mt-1.5 ${gridClass}`}>
        {images.map((img, idx) => {
          const src = resolveCommentImageSrc(img.filename);
          const isBroken = Boolean(brokenSet[img.filename]);

          if (isSingle) {
            return (
              <button
                key={img.filename}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (!isBroken) setPreviewIdx(idx);
                }}
                aria-label="放大查看评论配图"
                className={`block rounded-xl overflow-hidden bg-[#F5F6F8] border border-black/[0.06] active:scale-[0.99] transition-transform ${
                  compact ? 'max-w-[164px] max-h-[164px]' : 'max-w-[208px] max-h-[208px]'
                }`}
              >
                {isBroken ? (
                  <div className="w-28 h-20 flex items-center justify-center text-[11px] text-[#9CA3AF]">
                    图片已失效
                  </div>
                ) : (
                  <img
                    src={src}
                    alt="评论配图"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setBrokenSet((prev) => ({ ...prev, [img.filename]: true }))
                    }
                    className={`w-auto h-auto object-cover block ${
                      compact
                        ? 'max-w-[164px] max-h-[164px] min-w-[72px] min-h-[72px]'
                        : 'max-w-[208px] max-h-[208px] min-w-[84px] min-h-[84px]'
                    }`}
                  />
                )}
              </button>
            );
          }

          return (
            <button
              key={img.filename}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (!isBroken) setPreviewIdx(idx);
              }}
              aria-label={`放大查看第 ${idx + 1} 张评论配图`}
              className="aspect-square w-full rounded-xl overflow-hidden bg-[#F5F6F8] border border-black/[0.06] active:scale-95 transition-transform"
            >
              {isBroken ? (
                <div className="w-full h-full flex items-center justify-center text-[10px] text-[#9CA3AF]">
                  已失效
                </div>
              ) : (
                <img
                  src={src}
                  alt={`评论配图 ${idx + 1}`}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={() =>
                    setBrokenSet((prev) => ({ ...prev, [img.filename]: true }))
                  }
                  className="w-full h-full object-cover block"
                />
              )}
            </button>
          );
        })}
      </div>

      {previewIdx !== null && (
        <CommentImageLightbox
          images={images}
          initialIndex={previewIdx}
          onClose={() => setPreviewIdx(null)}
        />
      )}
    </>
  );
};

interface CommentComposerImageStripProps {
  images: CommentImageRecord[];
  uploadingCount: number;
  disabled?: boolean;
  compact?: boolean;
  onRemove: (filename: string) => void;
  onTriggerAdd: () => void;
}

export const CommentComposerImageStrip: React.FC<CommentComposerImageStripProps> = ({
  images,
  uploadingCount,
  disabled = false,
  compact = false,
  onRemove,
  onTriggerAdd,
}) => {
  const total = images.length + uploadingCount;
  if (total === 0) return null;
  const tileSizeClass = compact ? 'w-11 h-11 rounded-lg' : 'w-14 h-14 rounded-xl';

  return (
    <div className={`${compact ? 'mb-1.5 gap-1.5' : 'mb-2 gap-2'} flex items-center overflow-x-auto pb-0.5`}>
      {images.map((img, idx) => (
        <div
          key={img.filename}
          className={`relative ${tileSizeClass} overflow-hidden bg-[#F5F6F8] border border-black/[0.07] shrink-0 group`}
        >
          <img
            src={resolveCommentImageSrc(img.filename)}
            alt={`待发布配图 ${idx + 1}`}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <button
            type="button"
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onRemove(img.filename)}
            aria-label={`移除第 ${idx + 1} 张配图`}
            className="absolute right-0.5 top-0.5 w-5 h-5 rounded-full bg-black/65 hover:bg-[#C60100] text-white flex items-center justify-center transition-colors disabled:opacity-40"
          >
            <Trash2 className="w-2.5 h-2.5" aria-hidden="true" />
          </button>
        </div>
      ))}

      {Array.from({ length: uploadingCount }).map((_, idx) => (
        <div
          key={`uploading-${idx}`}
          className={`${tileSizeClass} bg-[#F5F6F8] border border-dashed border-[#D1D5DB] flex items-center justify-center shrink-0`}
          aria-label="图片上传中"
        >
          <Loader2 className="w-4 h-4 text-[#C60100] animate-spin" />
        </div>
      ))}

      {total < COMMENT_IMAGE_MAX_COUNT && (
        <button
          type="button"
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onTriggerAdd}
          aria-label="继续添加图片"
          className={`${tileSizeClass} bg-[#F8F9FB] hover:bg-[#F0F2F5] border border-dashed border-[#D1D5DB] text-[#6B7280] flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors disabled:opacity-40`}
        >
          <ImagePlus className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
          <span className="text-[10px] tabular-nums">
            {total}/{COMMENT_IMAGE_MAX_COUNT}
          </span>
        </button>
      )}
    </div>
  );
};
