import React, { useState } from 'react';
import {
  buildCommentImageUrl,
  COMMENT_IMAGE_MAX_COUNT,
  isGifCommentImage,
} from '../shared/commentImageRules';
import type { MentionCandidate } from '../shared/mentionRules';
import type { CommentImageRecord, PlayerSummary } from '../shared/types';
import { RichCommentContent } from './common/RichCommentContent';

const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, '');

interface TopCommentQuoteBoxProps {
  topComment: NonNullable<PlayerSummary['topComment']>;
  /** 兜底图片列表（当旧缓存未在 topComment 内联 images 时由 commentsByPlayer 补齐） */
  fallbackImages?: CommentImageRecord[];
  mentionCandidates?: ReadonlyArray<Pick<MentionCandidate, 'id' | 'nickname'>>;
  onPreviewImages: (images: CommentImageRecord[], initialIndex: number) => void;
}

/**
 * 评分首页球员卡片底部的虎扑暖杏色神评引用区：
 * - 文本走 RichCommentContent，将 `[笑哭]` 等默认表情渲染为行内高清图标；
 * - 有图片/收藏表情包附件时，在暖杏色框内另起一行展示 46–48px 清晰缩略图（最多 3 张），
 *   纯图时去掉「分享了现场图片」占位文案，点击缩略图阻止冒泡直接全屏看图/一键收藏。
 */
export const TopCommentQuoteBox: React.FC<TopCommentQuoteBoxProps> = ({
  topComment,
  fallbackImages,
  mentionCandidates,
  onPreviewImages,
}) => {
  const [brokenMap, setBrokenMap] = useState<Record<string, boolean>>({});

  const trimmedContent = topComment.content.trim();
  const resolvedImages = (
    topComment.images && topComment.images.length > 0
      ? topComment.images
      : fallbackImages && fallbackImages.length > 0
        ? fallbackImages
        : []
  ).slice(0, COMMENT_IMAGE_MAX_COUNT);

  const hasText = trimmedContent.length > 0;
  const hasImages = resolvedImages.length > 0;
  const fallbackImageCount = !hasImages ? (topComment.imageCount ?? 0) : 0;

  return (
    <div className="mt-[10px] flex items-center">
      <div
        className={`relative max-w-full bg-gradient-to-r from-[#FDF5ED] to-[#FEF9F4] text-left overflow-hidden transition-colors ${
          hasImages
            ? 'inline-flex flex-col items-start gap-1.5 py-[6px] pl-[15px] pr-[10px] rounded-[6px]'
            : 'inline-flex items-center gap-1.5 min-h-[28px] py-[5px] pl-[15px] pr-[10px] rounded-[3px]'
        }`}
      >
        <svg
          viewBox="0 0 24 18"
          fill="none"
          aria-hidden="true"
          className="pointer-events-none select-none absolute left-[2px] top-[2px] w-[15px] h-[11px] text-[#F5E6DA]"
        >
          <path
            d="M9.7 2.2C6.8 3.2 4.9 5.5 4.4 8.6C5.1 8.2 5.9 8 6.7 8C8.9 8 10.6 9.7 10.6 11.9C10.6 14.2 8.8 16 6.4 16C3.6 16 1.5 13.7 1.5 10.4C1.5 5.6 4.4 2.1 8.8 0.8L9.7 2.2ZM21.3 2.2C18.4 3.2 16.5 5.5 16 8.6C16.7 8.2 17.5 8 18.3 8C20.5 8 22.2 9.7 22.2 11.9C22.2 14.2 20.4 16 18 16C15.2 16 13.1 13.7 13.1 10.4C13.1 5.6 16 2.1 20.4 0.8L21.3 2.2Z"
            fill="currentColor"
          />
        </svg>

        {hasText ? (
          <span className="relative z-[1] max-w-full text-[13px] font-normal text-[#AB6A4D] leading-[1.45] truncate block min-w-0">
            <RichCommentContent
              text={trimmedContent}
              candidates={mentionCandidates}
              emojiSize={16}
            />
          </span>
        ) : !hasImages ? (
          <span className="relative z-[1] text-[13px] font-normal text-[#AB6A4D] leading-[1.35] truncate block min-w-0">
            分享了现场图片
          </span>
        ) : null}

        {hasImages && (
          <div
            className="relative z-[1] flex items-center gap-1.5 flex-wrap"
            data-testid={`top-comment-images-${topComment.id}`}
          >
            {resolvedImages.map((img, idx) => {
              const url = buildCommentImageUrl(img.filename, BASE_PATH);
              const isBroken = Boolean(brokenMap[img.filename]) || !url;
              const isGif = isGifCommentImage(img);
              const singleImage = resolvedImages.length === 1;

              return (
                <button
                  key={`${img.filename}-${idx}`}
                  type="button"
                  data-testid={`top-comment-image-thumb-${idx}`}
                  aria-label={`查看神评表情或配图 ${idx + 1}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onPreviewImages(resolvedImages, idx);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.stopPropagation();
                    }
                  }}
                  className={`relative rounded-[6px] overflow-hidden bg-white/90 border border-[#F0DFCE] shadow-[0_1px_2px_rgba(171,106,77,0.08)] flex items-center justify-center shrink-0 active:scale-95 transition-transform cursor-pointer ${
                    singleImage
                      ? 'h-[48px] min-w-[48px] max-w-[96px]'
                      : 'h-[46px] min-w-[46px] max-w-[78px]'
                  }`}
                >
                  {isBroken ? (
                    <span className="px-2 text-[10px] text-[#B68D78]">图裂了</span>
                  ) : (
                    <img
                      src={url}
                      alt={`神评表情 ${idx + 1}`}
                      loading="lazy"
                      decoding="async"
                      onError={() =>
                        setBrokenMap((prev) => ({ ...prev, [img.filename]: true }))
                      }
                      className="h-full w-auto max-w-full object-contain block"
                    />
                  )}
                  {isGif && !isBroken && (
                    <span className="pointer-events-none absolute right-0.5 bottom-0.5 px-1 py-[0.5px] rounded-[3px] bg-black/55 text-white text-[8px] font-bold leading-tight tracking-wide">
                      GIF
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {fallbackImageCount > 0 && (
          <span className="relative z-[1] shrink-0 text-[10.5px] font-semibold text-[#C66A3D] bg-[#F8E4D3]/90 px-1.5 py-[1px] rounded-[3px] leading-[1.3] tabular-nums">
            {fallbackImageCount > 1 ? `图×${fallbackImageCount}` : '图片'}
          </span>
        )}
      </div>
    </div>
  );
};
