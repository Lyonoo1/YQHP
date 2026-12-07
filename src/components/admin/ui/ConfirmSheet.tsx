import React from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';
import { BottomSheetModal } from '../../BottomSheetModal';

export interface ConfirmSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  zIndexClass?: string;
}

export const ConfirmSheet: React.FC<ConfirmSheetProps> = ({
  open,
  onClose,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  destructive = false,
  loading = false,
  onConfirm,
  zIndexClass = 'z-[60]',
}) => {
  if (!open || typeof document === 'undefined') return null;

  const hasDescription =
    description !== undefined &&
    description !== null &&
    typeof description !== 'boolean';

  return createPortal(
    <BottomSheetModal
      ariaLabel={title}
      onClose={() => {
        if (!loading) onClose();
      }}
      zIndexClass={zIndexClass}
      dismissDisabled={loading}
      showHandle={true}
      panelClassName="w-full max-w-[420px] bg-white rounded-t-[24px] sm:rounded-[20px] px-5 pt-2.5 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-[0_16px_48px_rgba(20,21,24,0.2)] flex flex-col gap-5 overflow-hidden"
    >
      <div className="pt-1">
        <h3 className="text-[17px] font-bold text-[#141518] leading-snug">
          {title}
        </h3>
        {hasDescription && (
          <div className="mt-2 text-[13px] text-[#6B7280] leading-relaxed">
            {description}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          disabled={loading}
          onClick={() => {
            if (!loading) onClose();
          }}
          className="min-h-[44px] px-4 rounded-xl border border-[#E6E8EC] bg-white hover:bg-[#FAFBFD] active:scale-[0.98] text-[14px] font-semibold text-[#141518] disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
        >
          {cancelLabel}
        </button>

        <button
          type="button"
          disabled={loading}
          onClick={() => {
            if (!loading) void onConfirm();
          }}
          className={`min-h-[44px] px-4 rounded-xl text-[14px] font-semibold text-white inline-flex items-center justify-center gap-1.5 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed transition-all cursor-pointer ${
            destructive
              ? 'bg-[#C60100] hover:bg-[#A00100]'
              : 'bg-[#141518] hover:bg-[#272930]'
          }`}
        >
          {loading && (
            <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
          )}
          <span>{confirmLabel}</span>
        </button>
      </div>
    </BottomSheetModal>,
    document.body,
  );
};
