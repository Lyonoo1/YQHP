import React from 'react';
import { BottomSheetModal } from '../BottomSheetModal';

interface HighlightDeleteConfirmSheetProps {
  open: boolean;
  deleting?: boolean;
  postTitle?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * 图文贴与视频贴共用的统一 BottomSheetModal 删除确认抽屉，
 * 取代原先紧贴媒体上沿的内联红色横幅，且遵循规范无右上角 X 关闭按钮。
 */
export const HighlightDeleteConfirmSheet: React.FC<HighlightDeleteConfirmSheetProps> = ({
  open,
  deleting = false,
  postTitle,
  onCancel,
  onConfirm,
}) => {
  if (!open) return null;

  return (
    <BottomSheetModal
      ariaLabel="确认删除集锦"
      onClose={onCancel}
      dismissDisabled={deleting}
      zIndexClass="z-[90]"
      panelClassName="w-full max-w-[460px] bg-white rounded-t-3xl sm:rounded-2xl px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] shadow-2xl flex flex-col"
    >
      <div className="space-y-4">
        <div>
          <h3 className="text-[16px] font-bold text-[#141518]">删除这条集锦？</h3>
          <p className="mt-1.5 text-[13px] text-[#6B7280] leading-relaxed">
            删除后图片、视频与全部锐评将被永久清空且无法恢复。
          </p>
          {postTitle && (
            <p className="mt-2 px-3 py-2 rounded-xl bg-[#F5F6F8] text-[12.5px] text-[#374151] line-clamp-2 break-words">
              {postTitle}
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="min-h-[44px] rounded-xl border border-[#E2E5EB] bg-white hover:bg-[#F8F9FB] text-[14px] font-semibold text-[#4B5563] active:scale-[0.98] transition-all disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="highlight-delete-confirm-btn"
            disabled={deleting}
            onClick={onConfirm}
            className="min-h-[44px] rounded-xl bg-[#C60100] hover:bg-[#A00100] text-[14px] font-semibold text-white active:scale-[0.98] transition-all disabled:opacity-50"
          >
            {deleting ? '删除中…' : '确认删除'}
          </button>
        </div>
      </div>
    </BottomSheetModal>
  );
};
