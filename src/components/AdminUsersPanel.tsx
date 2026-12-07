import React from 'react';
import type { BootstrapResponse, PublicPlayer } from '../shared/types';
import { AdminUsersProvider } from './admin/users/useAdminUsers';
import { UsersListPage } from './admin/users/UsersListPage';
import { NavigationStack } from './ios';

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
      <NavigationStack
        mode={onClose ? 'fullscreen' : 'inline-root'}
        onDismissRoot={onClose}
        dismissRootLabel="返回"
        root={{
          key: 'users',
          title: '成员列表',
          largeTitle: true,
          render: () => <UsersListPage routeKey="users" />,
        }}
      />
    </AdminUsersProvider>
  );
};
