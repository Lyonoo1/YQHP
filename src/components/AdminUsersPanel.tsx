import React from 'react';
import type { BootstrapResponse, PublicPlayer } from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
import { UsersGrid } from './admin/users/UsersGrid';
import { AdminUsersProvider } from './admin/users/useAdminUsers';

export interface AdminUsersPanelProps {
  currentUser: PublicPlayer;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: (msg: string) => void;
  onSelectRoom?: (roomId: string) => void;
  onClose?: () => void;
}

export const AdminUsersPanel: React.FC<AdminUsersPanelProps> = ({
  currentUser,
  onDataUpdate,
  onToast,
  onSelectRoom,
  onClose,
}) => {
  return (
    <AdminUsersProvider
      currentUser={currentUser}
      onDataUpdate={onDataUpdate}
      onToast={onToast}
      onSelectRoom={onSelectRoom}
    >
      {onClose ? (
        <BottomSheetModal
          ariaLabel="账号管理"
          onClose={onClose}
          zIndexClass="z-50"
          panelClassName="w-full max-w-[480px] h-[88dvh] max-h-[780px] bg-[#FAFBFD] rounded-t-[24px] sm:rounded-[20px] pt-1.5 pb-safe shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Text-only Header (No X close icon) */}
          <header
            data-sheet-drag-zone="true"
            className="flex items-center justify-between px-4 pb-2.5 border-b border-[#E6E8EC] shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
          >
            <h2 className="text-[16px] font-bold text-[#141518] tracking-tight">
              账号管理
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] px-2.5 -mr-1 rounded-full text-[14px] font-semibold text-[#6B7280] hover:text-[#141518] active:opacity-60 cursor-pointer transition-colors"
            >
              关闭
            </button>
          </header>

          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-x-none touch-pan-y app-scroll">
            <UsersGrid />
          </div>
        </BottomSheetModal>
      ) : (
        <UsersGrid />
      )}
    </AdminUsersProvider>
  );
};
