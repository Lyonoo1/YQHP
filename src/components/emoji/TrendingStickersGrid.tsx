import React from 'react';
import { isGifCommentImage } from '../../shared/commentImageRules';
import type { TrendingStickerRecord } from '../../shared/stickerTypes';
import type { CommentImageRecord } from '../../shared/types';
import { resolveCommentImageSrc } from '../CommentImageGrid';

interface TrendingStickersGridProps {
  stickers: TrendingStickerRecord[];
  loading: boolean;
  disabled?: boolean;
  onSelectSticker: (img: CommentImageRecord) => void;
}

/**
 * 表情柜「热榜」Tab：近 30 天全站高频表情 Top 40，轻点即选入输入框附图区。
 */
export const TrendingStickersGrid: React.FC<TrendingStickersGridProps> = ({
  stickers,
  loading,
  disabled = false,
  onSelectSticker,
}) => {
  if (loading && stickers.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-[12px] text-[#9CA3AF]">
        加载近 30 天热门表情中…
      </div>
    );
  }

  if (stickers.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-1 px-6 text-center">
        <p className="text-[12.5px] font-medium text-[#6B7280]">暂无热门表情</p>
        <p className="text-[11px] text-[#9CA3AF]">大家发送或收藏表情包后将自动登上近 30 天热榜</p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto no-scrollbar px-3 pt-2 pb-4">
      <div className="grid grid-cols-4 gap-2">
        {stickers.map((item) => {
          const isGif = isGifCommentImage(item);
          return (
            <button
              key={item.filename}
              type="button"
              data-testid={`trending-sticker-${item.filename}`}
              disabled={disabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() =>
                onSelectSticker({
                  filename: item.filename,
                  width: item.width,
                  height: item.height,
                  mimeType: item.mimeType,
                  bytes: item.bytes,
                })
              }
              className="relative aspect-square rounded-xl overflow-hidden bg-white border border-black/[0.06] active:scale-95 disabled:opacity-45 transition-transform"
            >
              <img
                src={resolveCommentImageSrc(item.filename)}
                alt="热门表情"
                loading="lazy"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain bg-[#F8F9FB] p-0.5 pointer-events-none"
              />
              {isGif && (
                <span className="absolute right-1 bottom-1 px-1 py-[1px] rounded bg-black/65 text-white text-[9px] font-bold leading-tight tracking-wide">
                  GIF
                </span>
              )}
              {item.usageCount > 1 && (
                <span className="absolute left-1 top-1 px-1 py-[1px] rounded bg-black/50 text-white text-[9px] font-medium tabular-nums leading-tight">
                  {item.usageCount}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
