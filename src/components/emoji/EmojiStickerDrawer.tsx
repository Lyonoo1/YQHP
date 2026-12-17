import React, { useState } from 'react';
import { useStickerCabinet } from '../../hooks/useStickerCabinet';
import type { CommentImageRecord } from '../../shared/types';
import { DefaultEmojiGrid } from './DefaultEmojiGrid';
import { FavoriteStickersGrid } from './FavoriteStickersGrid';
import {
  EmojiFaceIcon,
  StickerFavoriteTabIcon,
  StickerTrendingTabIcon,
} from './HupuEmojiSvg';
import { TrendingStickersGrid } from './TrendingStickersGrid';

export type EmojiDrawerTab = 'favorites' | 'default' | 'trending';

interface EmojiStickerDrawerProps {
  open: boolean;
  initialTab?: EmojiDrawerTab;
  isAuthenticated: boolean;
  canAttachSticker: boolean;
  canBackspace: boolean;
  onPickEmoji: (token: string) => void;
  onBackspace: () => void;
  onSelectSticker: (img: CommentImageRecord) => void;
  onRequireAuth?: () => void;
  onToast?: (msg: string) => void;
}

/**
 * 微信/虎扑风格三栏纯图标底部表情柜（图 2）：
 * - 顶部纯图标分类条：收藏（爱心）/ 默认黄脸（笑脸）/ 热榜（火苗）；
 * - 零生硬文字 Tab，固定舒适高度与平滑切栏。
 */
export const EmojiStickerDrawer: React.FC<EmojiStickerDrawerProps> = ({
  open,
  initialTab = 'default',
  isAuthenticated,
  canAttachSticker,
  canBackspace,
  onPickEmoji,
  onBackspace,
  onSelectSticker,
  onRequireAuth,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<EmojiDrawerTab>(initialTab);

  const cabinet = useStickerCabinet({
    enabled: open,
    isAuthenticated,
    onRequireAuth,
    onToast,
  });

  if (!open) return null;

  const tabs: ReadonlyArray<{
    key: EmojiDrawerTab;
    ariaLabel: string;
    renderIcon: (active: boolean) => React.ReactNode;
  }> = [
    {
      key: 'favorites',
      ariaLabel: '收藏表情',
      renderIcon: (active) => <StickerFavoriteTabIcon active={active} className="w-[19px] h-[19px]" />,
    },
    {
      key: 'default',
      ariaLabel: '默认黄脸表情',
      renderIcon: () => <EmojiFaceIcon className="w-[20px] h-[20px]" />,
    },
    {
      key: 'trending',
      ariaLabel: '近30天热门表情',
      renderIcon: (active) => <StickerTrendingTabIcon active={active} className="w-[19px] h-[19px]" />,
    },
  ];

  return (
    <div
      data-testid="emoji-sticker-drawer"
      className="border-t border-black/[0.06] bg-[#F5F6F8] flex flex-col select-none"
      style={{ height: '248px' }}
    >
      {/* 顶部纯图标分类条 */}
      <div
        role="tablist"
        aria-label="表情分类"
        className="shrink-0 h-10 px-2.5 bg-white border-b border-black/[0.05] flex items-center gap-1.5"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={tab.ariaLabel}
              data-testid={`emoji-tab-${tab.key}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setActiveTab(tab.key)}
              className={`h-8 w-11 rounded-lg flex items-center justify-center transition-colors ${
                active
                  ? 'bg-[#F0F2F5] text-[#C60100]'
                  : 'text-[#6B7280] hover:text-[#141518] hover:bg-black/[0.03]'
              }`}
            >
              {tab.renderIcon(active)}
            </button>
          );
        })}
      </div>

      {/* 表情内容区 */}
      <div className="flex-1 min-h-0">
        {activeTab === 'default' && (
          <DefaultEmojiGrid
            onPickEmoji={onPickEmoji}
            onBackspace={onBackspace}
            canBackspace={canBackspace}
          />
        )}
        {activeTab === 'favorites' && (
          <FavoriteStickersGrid
            stickers={cabinet.favorites}
            loading={cabinet.loadingFavorites}
            uploading={cabinet.uploadingFavorite}
            isAuthenticated={isAuthenticated}
            disabled={!canAttachSticker}
            onSelectSticker={onSelectSticker}
            onUploadFiles={(files) => {
              void cabinet.uploadAndFavoriteFiles(files);
            }}
            onRemoveFavorite={(fn) => void cabinet.removeFavorite(fn)}
            onRequireAuth={onRequireAuth}
          />
        )}
        {activeTab === 'trending' && (
          <TrendingStickersGrid
            stickers={cabinet.trending}
            loading={cabinet.loadingTrending}
            disabled={!canAttachSticker}
            onSelectSticker={onSelectSticker}
          />
        )}
      </div>
    </div>
  );
};
