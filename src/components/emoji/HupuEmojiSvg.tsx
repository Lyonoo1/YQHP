import React from 'react';
import { HUPU_EMOJI_BY_ID } from '../../shared/hupuEmojiCatalog';

/**
 * 通过 Vite 静态打包微软 Fluent UI 3D 开源表情（MIT 许可），
 * 零外部 CDN 依赖，自动适配任意子路径（如 /yqhp/）。
 */
const FLUENT_EMOJI_MODULES = import.meta.glob<string>('../../assets/emojis/*.png', {
  eager: true,
  import: 'default',
});

const FLUENT_EMOJI_SRC_BY_ID: Record<string, string> = {};
for (const [modPath, assetUrl] of Object.entries(FLUENT_EMOJI_MODULES)) {
  const match = /\/([^/]+)\.png$/i.exec(modPath);
  if (match && typeof assetUrl === 'string') {
    FLUENT_EMOJI_SRC_BY_ID[match[1]] = assetUrl;
  }
}

export function getHupuEmojiSrc(id: string): string | undefined {
  return FLUENT_EMOJI_SRC_BY_ID[id];
}

/**
 * 图 1 山峰太阳画框裸图标（用于底部输入工具栏与球员详情未展开底栏）。
 */
export const HupuLandscapeImageIcon: React.FC<{ className?: string }> = ({
  className = 'w-[22px] h-[22px]',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <circle cx="8.5" cy="9.2" r="1.45" fill="currentColor" stroke="none" />
    <path d="M5 17.5L10.2 12.6L13.3 15.5L16.3 12.1L19 17.5" />
  </svg>
);

/**
 * 笑脸表情切换裸图标（图 1 / 图 2）。
 */
export const EmojiFaceIcon: React.FC<{ className?: string }> = ({
  className = 'w-[22px] h-[22px]',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <circle cx="12" cy="12" r="9.2" />
    <circle cx="9" cy="10" r="1.15" fill="currentColor" stroke="none" />
    <circle cx="15" cy="10" r="1.15" fill="currentColor" stroke="none" />
    <path d="M8.4 14.3C9.3 15.8 10.6 16.5 12 16.5C13.4 16.5 14.7 15.8 15.6 14.3" />
  </svg>
);

/**
 * 键盘切换裸图标（表情柜展开态，点击切回键盘）。
 */
export const KeyboardSwitchIcon: React.FC<{ className?: string }> = ({
  className = 'w-[22px] h-[22px]',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <rect x="2.6" y="5" width="18.8" height="14" rx="2.8" />
    <path d="M6.5 9.2h1.2M10.2 9.2h1.2M13.8 9.2h1.2M17.3 9.2h.2" />
    <path d="M6.5 12.4h1.2M10.2 12.4h1.2M13.8 12.4h1.2M17.3 12.4h.2" />
    <path d="M8 15.6h8" />
  </svg>
);

/**
 * 笑脸 ↔ 键盘 苹果轻弹性交叉切换双图标（零跳动微交互）。
 */
export const EmojiKeyboardCrossfadeIcon: React.FC<{
  showKeyboard: boolean;
  className?: string;
}> = ({ showKeyboard, className = 'w-[22px] h-[22px]' }) => (
  <span className={`relative block ${className}`}>
    <span
      aria-hidden={showKeyboard}
      className={`absolute inset-0 flex items-center justify-center transition-[opacity,transform] duration-[180ms] ease-[cubic-bezier(0.32,0.72,0,1)] ${
        showKeyboard
          ? 'opacity-0 scale-75 -rotate-12 pointer-events-none'
          : 'opacity-100 scale-100 rotate-0'
      }`}
    >
      <EmojiFaceIcon className={className} />
    </span>
    <span
      aria-hidden={!showKeyboard}
      className={`absolute inset-0 flex items-center justify-center transition-[opacity,transform] duration-[180ms] ease-[cubic-bezier(0.32,0.72,0,1)] ${
        showKeyboard
          ? 'opacity-100 scale-100 rotate-0'
          : 'opacity-0 scale-75 rotate-12 pointer-events-none'
      }`}
    >
      <KeyboardSwitchIcon className={className} />
    </span>
  </span>
);

/**
 * 表情柜分类 Tab 纯图标：收藏（爱心）、热榜（火苗）。
 */
export const StickerFavoriteTabIcon: React.FC<{ active?: boolean; className?: string }> = ({
  active = false,
  className = 'w-[20px] h-[20px]',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill={active ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <path d="M12 20.4l-1.35-1.23C5.8 14.8 2.8 12.05 2.8 8.65 2.8 5.95 4.92 3.9 7.55 3.9c1.54 0 3.02.72 3.95 1.87.93-1.15 2.41-1.87 3.95-1.87 2.63 0 4.75 2.05 4.75 4.75 0 3.4-3 6.15-7.85 10.53L12 20.4z" />
  </svg>
);

export const StickerTrendingTabIcon: React.FC<{ active?: boolean; className?: string }> = ({
  active = false,
  className = 'w-[20px] h-[20px]',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill={active ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <path d="M12.3 2.8c.4 2.7-1.2 4.4-2.5 5.8-1.4 1.5-2.3 2.8-2.3 5a5.5 5.5 0 0 0 11 0c0-3.1-1.7-5.7-3.4-7.3-.1 1.4-.9 2.5-1.9 3 .4-2.2.3-4.6-.9-6.5z" />
    <path
      d="M10.2 15.8c0 1.3.9 2.2 2 2.2s2-.9 2-2.2c0-.9-.6-1.7-1.2-2.3-.2.7-.8 1.2-1.4 1.3-.9.1-1.4.5-1.4 1z"
      fill={active ? '#FFF7ED' : 'none'}
    />
  </svg>
);

interface HupuEmojiSvgProps {
  id: string;
  size?: number;
  className?: string;
}

export const HupuEmojiSvg: React.FC<HupuEmojiSvgProps> = ({
  id,
  size = 22,
  className = '',
}) => {
  const def = HUPU_EMOJI_BY_ID.get(id);
  const label = def?.label ?? id;
  const src = FLUENT_EMOJI_SRC_BY_ID[id];

  if (!src) {
    return (
      <span
        role="img"
        aria-label={label}
        className={`inline-block align-baseline text-[13px] ${className}`}
      >
        {def?.token ?? `[${label}]`}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={def?.token ?? label}
      title={label}
      width={size}
      height={size}
      draggable={false}
      decoding="async"
      style={{ width: size, height: size }}
      className={`inline-block align-[-0.24em] object-contain select-none shrink-0 pointer-events-none ${className}`}
    />
  );
};
