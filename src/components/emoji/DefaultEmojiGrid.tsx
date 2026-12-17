import React from 'react';
import { Delete } from 'lucide-react';
import { HUPU_DEFAULT_EMOJIS } from '../../shared/hupuEmojiCatalog';
import { HupuEmojiSvg } from './HupuEmojiSvg';

interface DefaultEmojiGridProps {
  onPickEmoji: (token: string) => void;
  onBackspace: () => void;
  canBackspace: boolean;
}

/**
 * 微信/虎扑风格 7 列默认 3D 表情可滚动网格 + 右下角固定悬浮退格键（一次退格整个 `[狗头]` 标记）。
 */
export const DefaultEmojiGrid: React.FC<DefaultEmojiGridProps> = ({
  onPickEmoji,
  onBackspace,
  canBackspace,
}) => {
  return (
    <div className="relative h-full overflow-hidden">
      <div className="h-full overflow-y-auto overscroll-y-contain no-scrollbar px-3 pt-2.5 pb-16">
        <div className="grid grid-cols-7 gap-y-2.5 gap-x-1">
          {HUPU_DEFAULT_EMOJIS.map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`default-emoji-${item.id}`}
              title={item.label}
              aria-label={item.label}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPickEmoji(item.token)}
              className="h-10 rounded-xl flex items-center justify-center hover:bg-black/[0.05] active:scale-90 transition-transform"
            >
              <HupuEmojiSvg id={item.id} size={28} />
            </button>
          ))}
        </div>
      </div>

      {/* 底部柔和淡出托底，避免悬浮退格键与滚动内容生硬叠字 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[#F5F6F8] via-[#F5F6F8]/80 to-transparent"
      />

      {/* 右下角固定悬浮退格键（滑到底部时通过 pb-16 留白，永不遮挡最后一个表情） */}
      <button
        type="button"
        data-testid="emoji-drawer-backspace-btn"
        aria-label="删除光标前字符或表情"
        disabled={!canBackspace}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onBackspace}
        className="absolute right-3 bottom-2.5 z-10 h-10 w-13 rounded-xl bg-white shadow-[0_3px_12px_rgba(0,0,0,0.12)] ring-1 ring-black/[0.07] text-[#141518] hover:bg-[#F5F6F8] active:scale-90 disabled:opacity-35 flex items-center justify-center transition-all"
      >
        <Delete className="w-[20px] h-[20px]" strokeWidth={1.8} aria-hidden="true" />
      </button>
    </div>
  );
};
