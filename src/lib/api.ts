import type {
  AdminUserAccount,
  AdminUserActivityResponse,
  AdminUsersResponse,
  BootstrapResponse,
  PublicPlayer,
  PublicUserActivityResponse,
  RoomMode,
  RoomStatus,
  RoomTeamSlot,
  UserRole,
} from '../shared/types';

// Keep auth token and tab clientId strictly in JS/React memory (never localStorage/sessionStorage)
let inMemoryToken: string | null = null;
const CLIENT_ID = `cli_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, '');

export function sendPresenceLeave(): void {
  const url = `${BASE_PATH}/api/presence/leave?clientId=${encodeURIComponent(CLIENT_ID)}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Client-Id': CLIENT_ID,
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  try {
    void fetch(url, {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify({ clientId: CLIENT_ID }),
      keepalive: true,
    });
  } catch {
    // Ignore errors during page unload
  }
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const fullUrl = url.startsWith('/') ? `${BASE_PATH}${url}` : url;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Client-Id': CLIENT_ID,
    'X-Requested-With': 'XMLHttpRequest',
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }

  const res = await fetch(fullUrl, {
    ...options,
    headers,
    credentials: 'same-origin',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : '请求失败，请稍后重试');
  }
  return data as T;
}

export const api = {
  bootstrap(): Promise<BootstrapResponse> {
    return request<BootstrapResponse>('/api/bootstrap');
  },

  login(account: string, password: string): Promise<{ token: string; user: PublicPlayer }> {
    return request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ account, password }),
    });
  },

  register(
    nickname: string,
    account: string,
    password: string,
  ): Promise<{ token: string; user: PublicPlayer }> {
    return request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ nickname, account, password }),
    });
  },

  logout(): Promise<{ ok: boolean }> {
    return request('/api/auth/logout', { method: 'POST' });
  },

  async updateProfile(payload: {
    nickname?: string;
    account?: string;
    currentPassword?: string;
    password?: string;
    jerseyNumber?: string;
    avatarBg?: string;
  }): Promise<BootstrapResponse> {
    const res = await request<BootstrapResponse & { token?: string }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (res.token) {
      setAuthToken(res.token);
    }
    return res;
  },

  getPlayerActivity(playerId: string): Promise<PublicUserActivityResponse> {
    return request<PublicUserActivityResponse>(
      `/api/players/${encodeURIComponent(playerId)}/activity`,
    );
  },

  ratePlayer(
    playerId: string,
    stars: number,
    comment?: string,
    anonymous = false,
  ): Promise<BootstrapResponse> {
    return request(`/api/players/${encodeURIComponent(playerId)}/rate`, {
      method: 'POST',
      body: JSON.stringify({ stars, comment, anonymous }),
    });
  },

  addComment(
    playerId: string,
    content: string,
    anonymous = false,
  ): Promise<BootstrapResponse> {
    return request(`/api/players/${encodeURIComponent(playerId)}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content, anonymous }),
    });
  },

  toggleCommentLike(commentId: string): Promise<BootstrapResponse> {
    return request(`/api/comments/${encodeURIComponent(commentId)}/like`, {
      method: 'POST',
    });
  },

  addReply(
    commentId: string,
    content: string,
    replyToUserId?: string,
    replyToNickname?: string,
    anonymous = false,
  ): Promise<BootstrapResponse> {
    return request(`/api/comments/${encodeURIComponent(commentId)}/replies`, {
      method: 'POST',
      body: JSON.stringify({ content, replyToUserId, replyToNickname, anonymous }),
    });
  },

  toggleReplyLike(replyId: string): Promise<BootstrapResponse> {
    return request(`/api/replies/${encodeURIComponent(replyId)}/like`, {
      method: 'POST',
    });
  },

  createRoom(payload: {
    title: string;
    courtNote: string;
    mode: RoomMode;
    benchLimit: number;
    scheduledAt?: string;
  }): Promise<BootstrapResponse> {
    return request('/api/rooms', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  joinRoom(roomId: string, team: RoomTeamSlot, slotIndex?: number): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/join`, {
      method: 'POST',
      body: JSON.stringify({ team, slotIndex }),
    });
  },

  leaveRoom(roomId: string): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/leave`, {
      method: 'POST',
    });
  },

  updateRoom(
    roomId: string,
    payload: {
      title?: string;
      courtNote?: string;
      scheduledAt?: string;
      mode?: RoomMode;
      benchLimit?: number;
    },
  ): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  updateRoomStatus(roomId: string, status: RoomStatus): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  },

  deleteRoom(roomId: string): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: 'DELETE',
    });
  },

  inviteToRoom(
    roomId: string,
    targetPlayerId: string,
    team: RoomTeamSlot,
  ): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/invite`, {
      method: 'POST',
      body: JSON.stringify({ targetPlayerId, team }),
    });
  },

  respondToRoomInvite(
    roomId: string,
    inviteId: string,
    action: 'accept' | 'decline',
  ): Promise<BootstrapResponse> {
    return request(
      `/api/rooms/${encodeURIComponent(roomId)}/invites/${encodeURIComponent(inviteId)}/respond`,
      {
        method: 'POST',
        body: JSON.stringify({ action }),
      },
    );
  },

  cancelRoomInvite(roomId: string, inviteId: string): Promise<BootstrapResponse> {
    return request(
      `/api/rooms/${encodeURIComponent(roomId)}/invites/${encodeURIComponent(inviteId)}`,
      {
        method: 'DELETE',
      },
    );
  },

  adminListUsers(): Promise<AdminUsersResponse> {
    return request<AdminUsersResponse>('/api/admin/users');
  },

  adminGetUserActivity(userId: string): Promise<AdminUserActivityResponse> {
    return request<AdminUserActivityResponse>(
      `/api/admin/users/${encodeURIComponent(userId)}/activity`,
    );
  },

  adminCreateUser(payload: {
    nickname: string;
    account: string;
    password: string;
    jerseyNumber?: string;
    avatarBg?: string;
    role?: UserRole;
  }): Promise<{
    user: PublicPlayer;
    users: AdminUserAccount[];
    bootstrap: BootstrapResponse;
  }> {
    return request('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async adminUpdateUser(
    userId: string,
    payload: {
      nickname?: string;
      account?: string;
      password?: string;
      jerseyNumber?: string;
      avatarBg?: string;
      role?: UserRole;
    },
  ): Promise<{
    user: PublicPlayer;
    passwordReset: boolean;
    token?: string;
    users: AdminUserAccount[];
    bootstrap: BootstrapResponse;
  }> {
    const res = await request<{
      user: PublicPlayer;
      passwordReset: boolean;
      token?: string;
      users: AdminUserAccount[];
      bootstrap: BootstrapResponse;
    }>(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (res.token) {
      setAuthToken(res.token);
    }
    return res;
  },

  adminDeleteUser(userId: string): Promise<{
    ok: boolean;
    deletedUserId: string;
    deletedNickname: string;
    users: AdminUserAccount[];
    bootstrap: BootstrapResponse;
  }> {
    return request(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    });
  },
};
