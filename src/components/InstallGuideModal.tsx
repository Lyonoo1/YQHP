import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Compass,
  Copy,
  Menu,
  MoreHorizontal,
  MoreVertical,
  PlusSquare,
  Share,
} from 'lucide-react';
import iosShareGuideImg from '../assets/images/ios-share-guide.png';
import { copyTextToClipboard, getAppShareBaseUrl } from '../lib/clipboard';
import { track, usePageView } from '../lib/track';
import {
  IOS_SHARE_ILLUSTRATION_ID,
  getInstallGuideContent,
  type GuideStepIcon,
  type InstallEnvironment,
} from '../lib/pwaInstall';
import { BottomSheetModal } from './BottomSheetModal';

interface InstallGuideModalProps {
  open: boolean;
  env: InstallEnvironment;
  isInstallable: boolean;
  onNativeInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  onClose: () => void;
  onToast?: (msg: string) => void;
}

const APP_ICON_URL = `${import.meta.env.BASE_URL}apple-touch-icon.png?v=2`;

const GUIDE_ILLUSTRATIONS: Record<string, string> = {
  [IOS_SHARE_ILLUSTRATION_ID]: iosShareGuideImg,
};

const StepIconBadge: React.FC<{ icon: GuideStepIcon }> = ({ icon }) => {
  switch (icon) {
    case 'safari-share':
      return <Share className="w-4 h-4 text-[#007AFF]" aria-hidden="true" />;
    case 'more-horizontal':
      return <MoreHorizontal className="w-4 h-4 text-[#141518]" aria-hidden="true" />;
    case 'more-vertical':
      return <MoreVertical className="w-4 h-4 text-[#141518]" aria-hidden="true" />;
    case 'menu':
      return <Menu className="w-4 h-4 text-[#141518]" aria-hidden="true" />;
    case 'browser-open':
      return <Compass className="w-4 h-4 text-[#007AFF]" aria-hidden="true" />;
    case 'add-home':
    default:
      return <PlusSquare className="w-4 h-4 text-[#C60100]" aria-hidden="true" />;
  }
};

export const InstallGuideModal: React.FC<InstallGuideModalProps> = ({
  open,
  env,
  isInstallable,
  onNativeInstall,
  onClose,
  onToast,
}) => {
  const [copied, setCopied] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [zoomed, setZoomed] = useState(false);

  usePageView('sheet_install_guide', { pageType: 'sheet', active: open });

  const prevOpenRef = useRef(false);
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      track('pwa_guide_expose', { surface: 'modal', os: env.platform });
    }
    prevOpenRef.current = open;
  }, [open, env.platform]);

  if (!open) return null;

  const guide = getInstallGuideContent(env, isInstallable);
  const illustrationUrl = guide.illustrationSrc
    ? (GUIDE_ILLUSTRATIONS[guide.illustrationSrc] ??
      `${import.meta.env.BASE_URL}${guide.illustrationSrc.replace(/^\/+/, '')}`)
    : null;

  const handleCopyUrl = async () => {
    const url = getAppShareBaseUrl();
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopied(true);
      onToast?.('网址已复制，请粘贴到系统浏览器打开');
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      onToast?.('复制失败，请手动复制浏览器地址栏链接');
    }
  };

  const handleInstallClick = async () => {
    if (installing) return;
    setInstalling(true);
    try {
      const outcome = await onNativeInstall();
      if (outcome === 'accepted') {
        onToast?.('正在添加到手机桌面，请稍候查看桌面图标');
        onClose();
      }
    } finally {
      setInstalling(false);
    }
  };

  return (
    <BottomSheetModal
      ariaLabel="添加到手机桌面指引"
      onClose={onClose}
      panelClassName="w-full max-w-[430px] max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-2 pb-5 shadow-2xl flex flex-col overflow-hidden"
    >
      {/* Compact Header (no X button per PROJECT_GUIDELINES.md) */}
      <div className="flex items-center gap-3 shrink-0 pb-3">
        <img
          src={APP_ICON_URL}
          alt="园区虎扑桌面图标"
          className="w-11 h-11 rounded-[11px] shadow-xs shrink-0 border border-black/5"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-[15px] font-bold text-[#141518] leading-tight">
              {guide.headline}
            </h3>
            <span className="px-1.5 py-0.5 rounded-md bg-[#F3F4F6] text-[10.5px] font-medium text-[#6B7280] leading-none">
              {guide.badgeLabel}
            </span>
          </div>
          <p className="text-xs text-[#6B7280] mt-1 leading-snug">{guide.subtitle}</p>
        </div>
      </div>

      {/* Scrollable Steps + Optional Visual Illustration */}
      <div className="flex-1 min-h-0 overflow-y-auto sheet-scroll-layer space-y-3 pr-0.5">
        <ol className="space-y-2">
          {guide.steps.map((step, index) => (
            <li
              key={step.title}
              className="flex items-start gap-2.5 rounded-xl bg-[#F7F8FA] border border-[#EFEFF2] px-3 py-2.5"
            >
              <span className="w-7 h-7 rounded-lg bg-white border border-[#E6E8EC] flex items-center justify-center shrink-0 mt-0.5">
                <StepIconBadge icon={step.icon} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-[#141518] leading-snug">
                  {guide.steps.length > 1 ? `${index + 1}. ` : ''}
                  {step.title}
                </p>
                <p className="text-[12px] text-[#6B7280] mt-0.5 leading-relaxed">{step.detail}</p>
              </div>
            </li>
          ))}
        </ol>

        {illustrationUrl && (
          <div className="rounded-xl bg-[#F7F8FA] border border-[#EFEFF2] p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-[11.5px] font-medium text-[#4B5563]">
                {guide.illustrationCaption ?? '苹果「共享」弹窗示意'}
              </span>
              <button
                type="button"
                onClick={() => setZoomed((z) => !z)}
                className="text-[11px] font-semibold text-[#C60100] whitespace-nowrap"
              >
                {zoomed ? '收起大图' : '放大查看'}
              </button>
            </div>
            <button
              type="button"
              onClick={() => setZoomed((z) => !z)}
              aria-label={zoomed ? '收起苹果共享弹窗示意图' : '放大查看苹果共享弹窗示意图'}
              className="w-full flex justify-center rounded-lg overflow-hidden bg-[#141518]/95"
            >
              <img
                src={illustrationUrl}
                alt="苹果共享弹窗操作示意：展开更多后点击添加到主屏幕"
                className={`w-auto object-contain transition-all duration-200 ${
                  zoomed ? 'max-h-[420px]' : 'max-h-[210px]'
                }`}
              />
            </button>
          </div>
        )}

        {guide.tip && (
          <p className="text-[11px] text-[#86868B] leading-relaxed px-0.5">{guide.tip}</p>
        )}
      </div>

      {/* Bottom Text Action Buttons */}
      <div className="flex items-center gap-2.5 pt-3.5 shrink-0">
        {isInstallable ? (
          <>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-[#DCE0E6] bg-white text-sm font-semibold text-[#4B5563]"
            >
              稍后再说
            </button>
            <button
              type="button"
              disabled={installing}
              onClick={() => void handleInstallClick()}
              className="flex-1 min-h-[44px] rounded-xl bg-[#C60100] hover:bg-[#A00100] active:scale-[0.99] text-white text-sm font-semibold transition-all disabled:opacity-60"
            >
              {installing ? '正在唤起...' : '一键添加到桌面'}
            </button>
          </>
        ) : guide.showCopyLink ? (
          <>
            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="flex-1 min-h-[44px] rounded-xl border border-[#DCE0E6] bg-white hover:bg-[#F7F8FA] active:scale-[0.99] text-sm font-semibold text-[#141518] inline-flex items-center justify-center gap-1.5 transition-all"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-[#16A34A]" aria-hidden="true" />
                  <span>已复制网址</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-[#6B7280]" aria-hidden="true" />
                  <span>复制网址</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] rounded-xl bg-[#141518] hover:bg-[#272930] active:scale-[0.99] text-white text-sm font-semibold transition-all"
            >
              知道了
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] rounded-xl bg-[#141518] hover:bg-[#272930] active:scale-[0.99] text-white text-sm font-semibold transition-all"
          >
            知道了
          </button>
        )}
      </div>
    </BottomSheetModal>
  );
};
