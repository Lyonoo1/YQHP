import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, FileText, Image as ImageIcon } from 'lucide-react';
import { copyTextToClipboard } from '../lib/clipboard';
import {
  copyPosterImageToClipboard,
  downloadPosterImage,
  formatPosterFileSize,
  getLongPressGuidanceMessage,
  type PosterEnvironment,
  type PreparedPosterAsset,
} from '../lib/posterSave';
import { BottomSheetModal } from './BottomSheetModal';

interface PosterShareSheetProps {
  open: boolean;
  asset: PreparedPosterAsset | null;
  env: PosterEnvironment;
  shareText: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const PosterShareSheet: React.FC<PosterShareSheetProps> = ({
  open,
  asset,
  env,
  shareText,
  onClose,
  onToast,
}) => {
  const [copiedImage, setCopiedImage] = useState(false);
  const [copiedCaption, setCopiedCaption] = useState(false);
  const [showLongPressPreview, setShowLongPressPreview] = useState(false);
  const [busyAction, setBusyAction] = useState<'copy' | 'caption' | null>(null);

  useEffect(() => {
    if (!open) {
      setCopiedImage(false);
      setCopiedCaption(false);
      setShowLongPressPreview(false);
      setBusyAction(null);
    }
  }, [open, asset?.dataUrl]);

  if (!open || !asset) return null;

  const sizeLabel = formatPosterFileSize(asset.blob.size);

  const handleCopyImage = async () => {
    if (busyAction) return;
    setBusyAction('copy');
    try {
      const result = await copyPosterImageToClipboard(asset);
      if (result.status === 'copied') {
        setCopiedImage(true);
        window.setTimeout(() => setCopiedImage(false), 1800);
      } else if (env.isIOS || env.isInAppWebView) {
        setShowLongPressPreview(true);
      }
      onToast(result.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveImage = () => {
    const result = downloadPosterImage(asset, env);
    if (result.method === 'long-press') {
      setShowLongPressPreview(true);
      if (result.message) onToast(result.message);
      return;
    }
    if (result.message) {
      onToast(result.message);
    }
    onClose();
  };

  const handleCopyCaption = async () => {
    if (busyAction) return;
    setBusyAction('caption');
    try {
      const ok = await copyTextToClipboard(shareText);
      if (ok) {
        setCopiedCaption(true);
        window.setTimeout(() => setCopiedCaption(false), 1800);
        onToast('已复制分享文案，可粘贴搭配海报发送');
      } else {
        onToast('复制文案失败，请手动复制');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleLongPressPreview = () => {
    setShowLongPressPreview((prev) => !prev);
  };

  return (
    <BottomSheetModal
      ariaLabel="共享图像"
      onClose={onClose}
      zIndexClass="z-[80]"
      panelClassName="w-full max-w-[420px] max-h-[88dvh] bg-[#F2F2F7]/96 backdrop-blur-2xl rounded-t-[26px] sm:rounded-[26px] px-4 pt-1.5 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_20px_56px_rgba(15,23,42,0.28)] border border-white/70 flex flex-col overflow-hidden"
    >
      {/* Apple Share Sheet Style Header Card */}
      <div
        data-sheet-drag-zone="true"
        className="flex items-center gap-3.5 bg-white/85 rounded-[18px] p-3 border border-black/[0.05] shadow-[0_1px_3px_rgba(15,23,42,0.04)] shrink-0"
      >
        <img
          src={asset.dataUrl}
          alt="海报缩略图"
          className="w-[54px] h-[54px] rounded-[12px] object-cover object-top shrink-0 bg-[#1B1F3A] border border-black/[0.08] shadow-xs"
        />
        <div className="min-w-0 flex-1">
          <h3 className="text-[16px] font-semibold text-[#141518] leading-snug tracking-[-0.01em]">
            共享图像
          </h3>
          <p className="text-[13px] text-[#6E6E73] tabular-nums mt-0.5 truncate">
            PNG 图像 · {sizeLabel}
          </p>
        </div>
      </div>

      {/* Expandable Full-Resolution Long-Press Surface (helpful on iOS HTTP / In-App WebViews) */}
      {showLongPressPreview && (
        <div
          data-sheet-no-drag="true"
          className="mt-3 bg-white/90 rounded-[18px] p-3 border border-black/[0.05] flex flex-col items-center gap-2 overflow-y-auto app-scroll max-h-[46dvh]"
        >
          <img
            src={asset.dataUrl}
            alt="长按转发或保存原图"
            data-testid="poster-share-longpress-img"
            className="w-auto max-w-full max-h-[36dvh] rounded-xl object-contain poster-longpress shadow-sm ring-1 ring-black/[0.06]"
          />
          <p className="text-[12px] text-[#6E6E73] text-center leading-relaxed">
            {getLongPressGuidanceMessage(env)}
          </p>
        </div>
      )}

      {/* Circular Action Row matching iOS Share Sheet visual grammar */}
      <div
        data-sheet-no-drag="true"
        className="mt-4 grid grid-cols-4 gap-2 px-1 shrink-0"
      >
        <button
          type="button"
          onClick={handleCopyImage}
          disabled={busyAction !== null}
          aria-label="拷贝海报图像"
          className="group flex flex-col items-center gap-1.5 py-1 active:scale-95 transition-transform disabled:opacity-50"
        >
          <span className="w-[54px] h-[54px] rounded-full bg-white text-[#141518] group-hover:bg-[#E9E9EE] shadow-[0_1px_4px_rgba(15,23,42,0.06)] border border-black/[0.05] flex items-center justify-center transition-colors">
            {copiedImage ? (
              <Check className="w-[22px] h-[22px] text-[#16A34A]" aria-hidden="true" />
            ) : (
              <Copy className="w-[22px] h-[22px] stroke-[1.75]" aria-hidden="true" />
            )}
          </span>
          <span className="text-[12px] font-medium text-[#1D1D1F] leading-tight">
            {copiedImage ? '已拷贝' : '拷贝'}
          </span>
        </button>

        <button
          type="button"
          onClick={handleSaveImage}
          aria-label="保存海报图像"
          className="group flex flex-col items-center gap-1.5 py-1 active:scale-95 transition-transform"
        >
          <span className="w-[54px] h-[54px] rounded-full bg-white text-[#141518] group-hover:bg-[#E9E9EE] shadow-[0_1px_4px_rgba(15,23,42,0.06)] border border-black/[0.05] flex items-center justify-center transition-colors">
            <Download className="w-[22px] h-[22px] stroke-[1.75]" aria-hidden="true" />
          </span>
          <span className="text-[12px] font-medium text-[#1D1D1F] leading-tight">保存图像</span>
        </button>

        <button
          type="button"
          onClick={handleCopyCaption}
          disabled={busyAction !== null}
          aria-label="复制分享文案"
          className="group flex flex-col items-center gap-1.5 py-1 active:scale-95 transition-transform disabled:opacity-50"
        >
          <span className="w-[54px] h-[54px] rounded-full bg-white text-[#141518] group-hover:bg-[#E9E9EE] shadow-[0_1px_4px_rgba(15,23,42,0.06)] border border-black/[0.05] flex items-center justify-center transition-colors">
            {copiedCaption ? (
              <Check className="w-[22px] h-[22px] text-[#16A34A]" aria-hidden="true" />
            ) : (
              <FileText className="w-[22px] h-[22px] stroke-[1.75]" aria-hidden="true" />
            )}
          </span>
          <span className="text-[12px] font-medium text-[#1D1D1F] leading-tight">
            {copiedCaption ? '已复制' : '复制文案'}
          </span>
        </button>

        <button
          type="button"
          onClick={handleToggleLongPressPreview}
          aria-label={showLongPressPreview ? '收起长按原图' : '长按原图转发'}
          aria-expanded={showLongPressPreview}
          className="group flex flex-col items-center gap-1.5 py-1 active:scale-95 transition-transform"
        >
          <span
            className={`w-[54px] h-[54px] rounded-full shadow-[0_1px_4px_rgba(15,23,42,0.06)] border flex items-center justify-center transition-colors ${
              showLongPressPreview
                ? 'bg-[#C60100] text-white border-[#C60100]'
                : 'bg-white text-[#141518] group-hover:bg-[#E9E9EE] border-black/[0.05]'
            }`}
          >
            <ImageIcon className="w-[22px] h-[22px] stroke-[1.75]" aria-hidden="true" />
          </span>
          <span className="text-[12px] font-medium text-[#1D1D1F] leading-tight">
            {showLongPressPreview ? '收起原图' : '原图长按'}
          </span>
        </button>
      </div>

      <p className="mt-3 text-[11.5px] text-[#86868B] text-center leading-relaxed px-2 shrink-0">
        {env.isMobile
          ? '支持系统转发或长按原图发送给微信好友与保存到相册'
          : '拷贝图像后可直接粘贴转发至微信、钉钉或飞书，也可保存 PNG 到本地'}
      </p>

      {/* Bottom Cancel Button (PROJECT_GUIDELINES unified modal dismissal) */}
      <button
        type="button"
        onClick={onClose}
        className="mt-3 w-full h-10 rounded-[14px] bg-white hover:bg-[#ECECEF] active:scale-[0.99] text-[#141518] text-[14px] font-semibold border border-black/[0.05] shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all shrink-0"
      >
        取消
      </button>
    </BottomSheetModal>
  );
};
