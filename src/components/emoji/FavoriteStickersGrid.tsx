import React, { useRef, useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { isGifCommentImage } from '../../shared/commentImageRules';
import type { FavoriteStickerRecord } from '../../shared/stickerTypes';
import type { CommentImageRecord } from '../../shared/types';
import { resolveCommentImageSrc } from '../CommentImageGrid';

interface FavoriteStickersGridProps {
  stickers: FavoriteStickerRecord[];
  loading: boolean;
  uploading: boolean;
  isAuthenticated: boolean;
  disabled?: boolean;
  onSelectSticker: (img: CommentImageRecord) => void;
  onUploadFiles: (files: FileList) => void;
  onRemoveFavorite: (filename: string) => void;
  onRequireAuth?: () => void;
}

/**
 * 表情柜「收藏」Tab：
 * - 首格 `+` 上传（支持 JPG/PNG/WebP/GIF）；
 * - 动态 GIF 右下角展示 `GIF` 角标（选表情阶段可见，已发评论不展示）；
 * - 长按任意收藏表情触发删除态，轻点外部取消或点删除图标移除。
 */
export const FavoriteStickersGrid: React.FC<FavoriteStickersGridProps> = ({
  stickers,
  loading,
  uploading,
  isAuthenticated,
  disabled = false,
  onSelectSticker,
  onUploadFiles,
  onRemoveFavorite,
  onRequireAuth,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressedFilenameRef = useRef<string | null>(null);
  const [deletingFilename, setDeletingFilename] = useState<string | null>(null);

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handlePointerDownTile = (filename: string) => {
    cancelLongPress();
    longPressedFilenameRef.current = null;
    longPressTimerRef.current = window.setTimeout(() => {
      longPressedFilenameRef.current = filename;
      setDeletingFilename(filename);
    }, 420);
  };

  const handleTileClick = (sticker: FavoriteStickerRecord) => {
    if (longPressedFilenameRef.current === sticker.filename) {
      longPressedFilenameRef.current = null;
      return;
    }
    if (deletingFilename) {
      setDeletingFilename(null);
      return;
    }
    if (disabled) return;
    onSelectSticker({
      filename: sticker.filename,
      width: sticker.width,
      height: sticker.height,
      mimeType: sticker.mimeType,
      bytes: sticker.bytes,
    });
  };

  return (
    <div
      className="h-full overflow-y-auto no-scrollbar px-3 pt-2 pb-4"
      onClick={() => {
        if (deletingFilename) setDeletingFilename(null);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onUploadFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {!isAuthenticated ? (
        <div className="h-full flex flex-col items-center justify-center gap-2 text-center py-8">
          <p className="text-[12.5px] text-[#8E8E93]">登录后可上传与同步你的专属收藏表情</p>
          <button
            type="button"
            onClick={() => onRequireAuth?.()}
            className="h-8 px-4 rounded-full bg-[#C60100] text-white text-[12px] font-semibold active:scale-95 transition-transform"
          >
            去登录
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-2">
            {/* 首格 `+` 上传按钮 */}
            <button
              type="button"
              data-testid="sticker-favorite-upload-btn"
              disabled={uploading}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              aria-label="上传表情或 GIF 到收藏"
              className="aspect-square rounded-xl border border-dashed border-[#D1D5DB] bg-white hover:bg-[#F3F4F6] text-[#6B7280] flex flex-col items-center justify-center gap-1 active:scale-95 transition-all disabled:opacity-50"
            >
              {uploading ? (
                <Loader2 className="w-5 h-5 text-[#C60100] animate-spin" />
              ) : (
                <Plus className="w-6 h-6 text-[#6B7280]" strokeWidth={1.8} />
              )}
              <span className="text-[10px] text-[#8E8E93]">{uploading ? '上传中' : '添加'}</span>
            </button>

            {stickers.map((item) => {
              const isGif = isGifCommentImage(item);
              const isDeleting = deletingFilename === item.filename;
              return (
                <div
                  key={item.filename}
                  data-testid={`favorite-sticker-${item.filename}`}
                  onPointerDown={() => handlePointerDownTile(item.filename)}
                  onPointerUp={cancelLongPress}
                  onPointerLeave={cancelLongPress}
                  onPointerCancel={cancelLongPress}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setDeletingFilename(item.filename);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleTileClick(item);
                  }}
                  className={`relative aspect-square rounded-xl overflow-hidden bg-white border transition-transform select-none cursor-pointer ${
                    isDeleting
                      ? 'border-[#C60100] ring-2 ring-[#C60100]/25 scale-[0.96]'
                      : 'border-black/[0.06] active:scale-95'
                  }`}
                >
                  <img
                    src={resolveCommentImageSrc(item.filename)}
                    alt="收藏表情"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain bg-[#F8F9FB] p-0.5 pointer-events-none"
                  />

                  {isGif && !isDeleting && (
                    <span className="absolute right-1 bottom-1 px-1 py-[1px] rounded bg-black/65 text-white text-[9px] font-bold leading-tight tracking-wide pointer-events-none">
                      GIF
                    </span>
                  )}

                  {isDeleting && (
                    <button
                      type="button"
                      data-testid={`delete-favorite-sticker-${item.filename}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeletingFilename(null);
                        onRemoveFavorite(item.filename);
                      }}
                      className="absolute inset-0 bg-black/60 text-white flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold"
                    >
                      <Trash2 className="w-4 h-4 text-[#FCA5A5]" />
                      <span>删除</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {loading && stickers.length === 0 && (
            <p className="mt-4 text-center text-[11.5px] text-[#9CA3AF]">加载收藏表情中…</p>
          )}
          {!loading && stickers.length === 0 && (
            <p className="mt-3 text-center text-[11.5px] text-[#9CA3AF]">
              点左上角 + 上传图片/GIF，或在看图时一键收藏（长按表情可删除）
            </p>
          )}
          {stickers.length > 0 && (
            <p className="mt-2.5 text-center text-[10.5px] text-[#AEAEB2]">
              轻点发送 · 长按可移除收藏
            </p>
          )}
        </>
      )}
    </div>
  );
};
