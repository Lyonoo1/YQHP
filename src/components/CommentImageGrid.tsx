import React, { useState } from 'react';
import { ImagePlus, Loader2, X } from 'lucide-react';
import {
  buildCommentImageUrl,
  COMMENT_IMAGE_MAX_COUNT,
  isGifCommentImage,
} from '../shared/commentImageRules';
import type { CommentImageRecord } from '../shared/types';
import { CommentMediaFullscreenViewer } from './comment/CommentMediaFullscreenViewer';

const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, '');

export function resolveCommentImageSrc(filename: string): string {
  return buildCommentImageUrl(filename, BASE_PATH);
}

interface CommentImageGridProps {
  images?: CommentImageRecord[];
  compact?: boolean;
}

/**
 * 已发布评论/回复的配图与表情渲染网格：
 * - 点击任意图片进入全屏黑底看图器（支持同条评论左右滑动 + 一键收藏到表情）；
 * - 严格按设计约定：**已发评论绝不渲染 `GIF` 角标**。
 */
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
                key={`${img.filename}-${idx}`}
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
              key={`${img.filename}-${idx}`}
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
        <CommentMediaFullscreenViewer
          images={images}
          initialIndex={previewIdx}
          onClose={() => setPreviewIdx(null)}
        />
      )}
    </>
  );
};

interface InboxImagePreviewStripProps {
  images: CommentImageRecord[];
  uploadingCount: number;
  disabled?: boolean;
  onRemove: (filename: string) => void;
  onTriggerAdd?: () => void;
  showAddTile?: boolean;
}

/**
 * 嵌入灰色输入容器底部的待发配图/表情缩略图条（图 1）：
 * - 右上角小圆叉移除单张待发图；
 * - 仅在待发预览区对 `.gif` 展示右下角 `GIF` 角标。
 */
export const InboxImagePreviewStrip: React.FC<InboxImagePreviewStripProps> = ({
  images,
  uploadingCount,
  disabled = false,
  onRemove,
  onTriggerAdd,
  showAddTile = false,
}) => {
  const total = images.length + uploadingCount;
  if (total === 0) return null;

  return (
    <div
      data-testid="composer-inbox-image-strip"
      className="mt-2 pt-2 border-t border-black/[0.05] flex items-center gap-2 overflow-x-auto no-scrollbar"
    >
      {images.map((img, idx) => {
        const isGif = isGifCommentImage(img);
        return (
          <div
            key={`${img.filename}-${idx}`}
            className="relative w-14 h-14 rounded-lg overflow-hidden bg-white border border-black/[0.07] shrink-0"
          >
            <img
              src={resolveCommentImageSrc(img.filename)}
              alt={`待发布配图 ${idx + 1}`}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            {isGif && (
              <span
                data-testid="composer-gif-badge"
                className="absolute right-0.5 bottom-0.5 px-1 py-[1px] rounded bg-black/65 text-white text-[8.5px] font-bold leading-tight tracking-wide pointer-events-none"
              >
                GIF
              </span>
            )}
            <button
              type="button"
              disabled={disabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onRemove(img.filename)}
              aria-label={`移除第 ${idx + 1} 张配图`}
              className="absolute right-0.5 top-0.5 w-4 h-4 rounded-full bg-black/35 hover:bg-black/55 backdrop-blur-[2px] text-white/90 flex items-center justify-center transition-colors disabled:opacity-35"
            >
              <X className="w-2.5 h-2.5 stroke-[2.4]" aria-hidden="true" />
            </button>
          </div>
        );
      })}

      {Array.from({ length: uploadingCount }).map((_, idx) => (
        <div
          key={`uploading-${idx}`}
          className="w-14 h-14 rounded-lg bg-white border border-dashed border-[#D1D5DB] flex items-center justify-center shrink-0"
          aria-label="图片上传中"
        >
          <Loader2 className="w-4 h-4 text-[#C60100] animate-spin" />
        </div>
      ))}

      {showAddTile && onTriggerAdd && total < COMMENT_IMAGE_MAX_COUNT && (
        <button
          type="button"
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onTriggerAdd}
          aria-label="继续添加图片"
          className="w-14 h-14 rounded-lg bg-white/80 hover:bg-white border border-dashed border-[#D1D5DB] text-[#6B7280] flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors disabled:opacity-40"
        >
          <ImagePlus className="w-3.5 h-3.5" />
          <span className="text-[9.5px] tabular-nums">
            {total}/{COMMENT_IMAGE_MAX_COUNT}
          </span>
        </button>
      )}
    </div>
  );
};

/** 兼容旧引用别名 */
export const CommentComposerImageStrip = InboxImagePreviewStrip;
