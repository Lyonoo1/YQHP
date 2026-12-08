import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { getInstallGuideContent, type InstallEnvironment } from '../lib/pwaInstall';
import { track } from '../lib/track';

interface InstallLightBannerProps {
  env: InstallEnvironment;
  isInstallable: boolean;
  onAction: () => void;
  onDismiss: () => void;
}

const APP_ICON_URL = `${import.meta.env.BASE_URL}apple-touch-icon.png?v=2`;

/**
 * 极轻单行桌面添加引导条：
 * - 随页面列表自然滚动，不固定悬浮遮挡微信或浏览器视口；
 * - 仅在未安装到桌面的移动端显示，点击关闭后 7 天内不再打扰；
 * - 支持安卓原生一键唤起安装，以及苹果 Safari / 微信 / 各大国产安卓浏览器轻量指引。
 */
export const InstallLightBanner: React.FC<InstallLightBannerProps> = ({
  env,
  isInstallable,
  onAction,
  onDismiss,
}) => {
  useEffect(() => {
    track('pwa_guide_expose', { surface: 'banner', os: env.platform });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const guide = getInstallGuideContent(env, isInstallable);

  return (
    <div
      data-testid="install-light-banner"
      className="w-full px-3.5 py-2 bg-white border-b border-[#EBEBED] flex items-center justify-between gap-2"
    >
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <img
          src={APP_ICON_URL}
          alt=""
          aria-hidden="true"
          className="w-5 h-5 rounded-[5px] shrink-0"
        />
        <span className="text-[12px] font-medium text-[#374151] truncate">
          {guide.bannerText}
        </span>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          data-testid="install-light-banner-action"
          data-track="click_pwa_banner_action"
          onClick={onAction}
          className="h-7 px-2.5 rounded-[6px] bg-[#FEF2F2] hover:bg-[#FDE2E2] active:scale-95 text-[#C60100] text-[11.5px] font-semibold whitespace-nowrap transition-all"
        >
          {isInstallable ? '一键添加' : '添加到桌面'}
        </button>
        <button
          type="button"
          data-testid="install-light-banner-dismiss"
          data-track="click_pwa_banner_dismiss"
          onClick={onDismiss}
          aria-label="关闭添加到桌面提示"
          className="w-6 h-6 rounded-md text-[#9CA3AF] hover:text-[#4B5563] hover:bg-[#F3F4F6] flex items-center justify-center transition-colors"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
