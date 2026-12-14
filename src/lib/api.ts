import type {
  AdminUserAccount,
  AdminUserActivityResponse,
  AdminUsersResponse,
  AiAdminConfigResponse,
  AiAnalyticsResponse,
  AiBannedPhrasesResponse,
  AiCallStatus,
  AiChatMessagePayload,
  AiCommentAssistMetrics,
  AiCommentAssistResponse,
  AiLeaderboardDigestAdminStatus,
  AiLeaderboardDigestResponse,
  AiLogsResponse,
  AiSuggestionsRequest,
  AiSuggestionsResponse,
  AiUsagePeriod,
  AiUserDetailResponse,
  AnalyticsConfigResponse,
  AnalyticsEnvResponse,
  AnalyticsFeaturesResponse,
  AnalyticsMembersResponse,
  AnalyticsOverviewResponse,
  AnalyticsPagesResponse,
  AnalyticsRetentionResponse,
  BootstrapResponse,
  CommentImageRecord,
  DailyCommentPromptPack,
  DailyCommentPromptsAdminStatus,
  DailyCommentTagBucket,
  DiningCostMode,
  DiningInviteResolveResponse,
  NotificationsReadPatchResponse,
  PlayerPatchResponse,
  PublicPlayer,
  PublicUserActivityResponse,
  RoomBallSpinReveal,
  RoomGroupingMode,
  RoomInviteRecord,
  RoomMode,
  RoomStatus,
  RoomTeamSlot,
  SiteConfigResponse,
  SiteFeatureFlags,
  SummaryDigestKind,
  SummaryDigestRecord,
  TrackPeriod,
  TrackRoleFilter,
  UserRole,
  WeeklyArchive,
  WeeklyArchiveIndexItem,
  WeeklyVoteCategory,
  WeeklyVoteSummary,
} from '../shared/types';
import { getTrackingHeaders } from './track';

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

function syncRefreshedSessionToken(res: Response): void {
  const refreshed = res.headers.get('X-Session-Token')?.trim();
  if (refreshed) {
    inMemoryToken = refreshed;
  }
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const fullUrl = url.startsWith('/') ? `${BASE_PATH}${url}` : url;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Client-Id': CLIENT_ID,
    'X-Requested-With': 'XMLHttpRequest',
    ...getTrackingHeaders(),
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
  syncRefreshedSessionToken(res);

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (res.ok) {
        throw new Error('服务响应格式异常，请稍后重试');
      }
    }
  }
  if (!res.ok) {
    const errMsg =
      data &&
      typeof data === 'object' &&
      'error' in data &&
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : '请求失败，请稍后重试';
    throw new Error(errMsg);
  }
  if (data === null || typeof data !== 'object') {
    throw new Error('服务响应数据为空，请稍后重试');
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

  devQuickLogin(
    role: 'super_admin' | 'player',
  ): Promise<{ token: string; user: PublicPlayer; bootstrap: BootstrapResponse }> {
    return request('/api/auth/dev-quick-login', {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
  },

  register(
    nickname: string,
    account: string,
    password: string,
    registerAs: 'player' | 'spectator' = 'player',
    options?: { avatarBg?: string; avatarPreset?: string },
  ): Promise<{ token: string; user: PublicPlayer }> {
    return request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        nickname,
        account,
        password,
        registerAs,
        avatarBg: options?.avatarBg,
        avatarPreset: options?.avatarPreset,
      }),
    });
  },

  switchToPlayer(): Promise<BootstrapResponse> {
    return request<BootstrapResponse>('/api/auth/switch-to-player', {
      method: 'POST',
    });
  },

  listArchives(): Promise<{ archives: WeeklyArchiveIndexItem[] }> {
    return request<{ archives: WeeklyArchiveIndexItem[] }>('/api/archives');
  },

  getArchive(weekKey: string): Promise<WeeklyArchive> {
    return request<WeeklyArchive>(`/api/archives/${encodeURIComponent(weekKey)}`, {
      cache: 'no-cache',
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
    avatarPreset?: string;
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

  async uploadAvatar(blob: Blob): Promise<BootstrapResponse> {
    const endpoint = `${BASE_PATH}/api/auth/avatar`;
    const headers: Record<string, string> = {
      'Content-Type': blob.type || 'image/jpeg',
      'X-Client-Id': CLIENT_ID,
      'X-Requested-With': 'XMLHttpRequest',
      ...getTrackingHeaders(),
    };
    if (inMemoryToken) {
      headers.Authorization = `Bearer ${inMemoryToken}`;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: blob,
    });
    syncRefreshedSessionToken(res);

    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        if (res.ok) {
          throw new Error('服务响应格式异常，请稍后重试');
        }
      }
    }
    if (!res.ok) {
      const errMsg =
        data &&
        typeof data === 'object' &&
        'error' in data &&
        typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : res.status === 413
            ? '头像大小超出安全限制（最大 2MB），请更换较小图片'
            : '头像上传失败，请稍后重试';
      throw new Error(errMsg);
    }
    if (data === null || typeof data !== 'object') {
      throw new Error('服务响应数据为空，请稍后重试');
    }
    return data as BootstrapResponse;
  },

  getPlayerActivity(playerId: string): Promise<PublicUserActivityResponse> {
    return request<PublicUserActivityResponse>(
      `/api/players/${encodeURIComponent(playerId)}/activity`,
    );
  },

  async uploadCommentImage(blob: Blob): Promise<{ image: CommentImageRecord }> {
    const endpoint = `${BASE_PATH}/api/comments/images`;
    const headers: Record<string, string> = {
      'Content-Type': blob.type || 'image/jpeg',
      'X-Client-Id': CLIENT_ID,
      'X-Requested-With': 'XMLHttpRequest',
      ...getTrackingHeaders(),
    };
    if (inMemoryToken) {
      headers.Authorization = `Bearer ${inMemoryToken}`;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: blob,
    });
    syncRefreshedSessionToken(res);

    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        if (res.ok) {
          throw new Error('服务响应格式异常，请稍后重试');
        }
      }
    }
    if (!res.ok) {
      const errMsg =
        data &&
        typeof data === 'object' &&
        'error' in data &&
        typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : res.status === 413
            ? '图片大小超出限制（最大 5MB），请更换较小图片'
            : '图片上传失败，请稍后重试';
      throw new Error(errMsg);
    }
    if (data === null || typeof data !== 'object') {
      throw new Error('服务响应数据为空，请稍后重试');
    }
    return data as { image: CommentImageRecord };
  },

  ratePlayer(
    playerId: string,
    stars: number,
    comment?: string,
    anonymous = false,
    roomId?: string,
    images?: CommentImageRecord[],
  ): Promise<BootstrapResponse> {
    return request(`/api/players/${encodeURIComponent(playerId)}/rate`, {
      method: 'POST',
      body: JSON.stringify({
        stars,
        comment,
        anonymous,
        ...(roomId ? { roomId } : {}),
        ...(images && images.length > 0 ? { images } : {}),
      }),
    });
  },

  ratePlayerCompact(
    playerId: string,
    stars: number,
    comment?: string,
    anonymous = false,
    roomId?: string,
    images?: CommentImageRecord[],
  ): Promise<PlayerPatchResponse> {
    return request(`/api/players/${encodeURIComponent(playerId)}/rate?compact=1`, {
      method: 'POST',
      body: JSON.stringify({
        stars,
        comment,
        anonymous,
        ...(roomId ? { roomId } : {}),
        ...(images && images.length > 0 ? { images } : {}),
      }),
    });
  },

  deletePlayerRating(playerId: string, roomId?: string): Promise<BootstrapResponse> {
    const query = roomId ? `?roomId=${encodeURIComponent(roomId)}` : '';
    return request(`/api/players/${encodeURIComponent(playerId)}/rate${query}`, {
      method: 'DELETE',
    });
  },

  deletePlayerRatingCompact(playerId: string, roomId?: string): Promise<PlayerPatchResponse> {
    const query = roomId ? `?compact=1&roomId=${encodeURIComponent(roomId)}` : '?compact=1';
    return request(`/api/players/${encodeURIComponent(playerId)}/rate${query}`, {
      method: 'DELETE',
    });
  },

  addComment(
    playerId: string,
    content: string,
    anonymous = false,
    images?: CommentImageRecord[],
  ): Promise<BootstrapResponse> {
    return request(`/api/players/${encodeURIComponent(playerId)}/comments`, {
      method: 'POST',
      body: JSON.stringify({
        content,
        anonymous,
        ...(images && images.length > 0 ? { images } : {}),
      }),
    });
  },

  addCommentCompact(
    playerId: string,
    content: string,
    anonymous = false,
    images?: CommentImageRecord[],
  ): Promise<PlayerPatchResponse> {
    return request(`/api/players/${encodeURIComponent(playerId)}/comments?compact=1`, {
      method: 'POST',
      body: JSON.stringify({
        content,
        anonymous,
        ...(images && images.length > 0 ? { images } : {}),
      }),
    });
  },

  toggleCommentLike(
    commentId: string,
    options?: { surface?: 'feed' | 'detail' | 'detail_dbltap' },
  ): Promise<BootstrapResponse> {
    return request(`/api/comments/${encodeURIComponent(commentId)}/like`, {
      method: 'POST',
      ...(options?.surface ? { body: JSON.stringify({ surface: options.surface }) } : {}),
    });
  },

  toggleCommentLikeCompact(
    commentId: string,
    options?: { surface?: 'feed' | 'detail' | 'detail_dbltap' },
  ): Promise<PlayerPatchResponse> {
    return request(`/api/comments/${encodeURIComponent(commentId)}/like?compact=1`, {
      method: 'POST',
      ...(options?.surface ? { body: JSON.stringify({ surface: options.surface }) } : {}),
    });
  },

  addReply(
    commentId: string,
    content: string,
    replyToUserId?: string,
    replyToNickname?: string,
    anonymous = false,
    images?: CommentImageRecord[],
  ): Promise<BootstrapResponse> {
    return request(`/api/comments/${encodeURIComponent(commentId)}/replies`, {
      method: 'POST',
      body: JSON.stringify({
        content,
        replyToUserId,
        replyToNickname,
        anonymous,
        ...(images && images.length > 0 ? { images } : {}),
      }),
    });
  },

  addReplyCompact(
    commentId: string,
    content: string,
    replyToUserId?: string,
    replyToNickname?: string,
    anonymous = false,
    markNotificationId?: string,
    images?: CommentImageRecord[],
  ): Promise<PlayerPatchResponse> {
    return request(`/api/comments/${encodeURIComponent(commentId)}/replies?compact=1`, {
      method: 'POST',
      body: JSON.stringify({
        content,
        replyToUserId,
        replyToNickname,
        anonymous,
        ...(markNotificationId ? { markNotificationId } : {}),
        ...(images && images.length > 0 ? { images } : {}),
      }),
    });
  },

  toggleReplyLike(replyId: string): Promise<BootstrapResponse> {
    return request(`/api/replies/${encodeURIComponent(replyId)}/like`, {
      method: 'POST',
    });
  },

  toggleReplyLikeCompact(replyId: string): Promise<PlayerPatchResponse> {
    return request(`/api/replies/${encodeURIComponent(replyId)}/like?compact=1`, {
      method: 'POST',
    });
  },

  deleteComment(commentId: string): Promise<BootstrapResponse> {
    return request(`/api/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
    });
  },

  deleteCommentCompact(commentId: string): Promise<PlayerPatchResponse> {
    return request(`/api/comments/${encodeURIComponent(commentId)}?compact=1`, {
      method: 'DELETE',
    });
  },

  deleteReply(replyId: string): Promise<BootstrapResponse> {
    return request(`/api/replies/${encodeURIComponent(replyId)}`, {
      method: 'DELETE',
    });
  },

  deleteReplyCompact(replyId: string): Promise<PlayerPatchResponse> {
    return request(`/api/replies/${encodeURIComponent(replyId)}?compact=1`, {
      method: 'DELETE',
    });
  },

  markNotificationsRead(options: {
    notificationId?: string;
    notificationIds?: string[];
    all?: boolean;
  }): Promise<BootstrapResponse> {
    return request('/api/notifications/read', {
      method: 'POST',
      body: JSON.stringify(options),
    });
  },

  markNotificationsReadCompact(options: {
    notificationId?: string;
    notificationIds?: string[];
    all?: boolean;
  }): Promise<NotificationsReadPatchResponse> {
    return request<NotificationsReadPatchResponse>('/api/notifications/read?compact=1', {
      method: 'POST',
      body: JSON.stringify(options),
    });
  },

  simulateNotifications(): Promise<BootstrapResponse> {
    return request('/api/notifications/simulate', {
      method: 'POST',
    });
  },

  clearSimulatedNotifications(): Promise<BootstrapResponse> {
    return request('/api/notifications/simulate', {
      method: 'DELETE',
    });
  },

  createRoom(payload: {
    title: string;
    courtNote: string;
    mode: RoomMode;
    teamCount?: number;
    benchLimit: number;
    scheduledAt?: string;
    diningCapacity?: number;
    diningCostMode?: DiningCostMode;
    groupingMode?: RoomGroupingMode;
  }): Promise<BootstrapResponse> {
    return request('/api/rooms', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  joinBallSpinPool(roomId: string): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/ball-spin/join`, {
      method: 'POST',
    });
  },

  enterBallSpinCollecting(roomId: string): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/ball-spin/collect`, {
      method: 'POST',
    });
  },

  executeBallSpinAll(
    roomId: string,
  ): Promise<BootstrapResponse & { reveals: RoomBallSpinReveal[] }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/ball-spin/spin-all`, {
      method: 'POST',
    });
  },

  startBallSpinSelf(roomId: string): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/ball-spin/start-self`, {
      method: 'POST',
    });
  },

  claimBallSpinSelf(
    roomId: string,
  ): Promise<BootstrapResponse & { reveal: RoomBallSpinReveal }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/ball-spin/claim-self`, {
      method: 'POST',
    });
  },

  autoAssignRemainingBallSpin(
    roomId: string,
  ): Promise<BootstrapResponse & { reveals: RoomBallSpinReveal[] }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/ball-spin/auto-assign`, {
      method: 'POST',
    });
  },

  getWeeklyVotes(): Promise<WeeklyVoteSummary> {
    return request<WeeklyVoteSummary>('/api/weekly-votes');
  },

  castWeeklyVote(
    category: WeeklyVoteCategory,
    targetPlayerId: string | null,
  ): Promise<{
    ok: boolean;
    action: 'voted' | 'cleared';
    weeklyVotes: WeeklyVoteSummary;
    bootstrap: BootstrapResponse;
  }> {
    return request('/api/weekly-votes', {
      method: 'POST',
      body: JSON.stringify({ category, targetPlayerId }),
    });
  },

  getLatestSummaryDigest(): Promise<{ digest: SummaryDigestRecord | null }> {
    return request<{ digest: SummaryDigestRecord | null }>('/api/summary-digests/latest');
  },

  getSummaryDigest(digestId: string): Promise<{ digest: SummaryDigestRecord }> {
    return request<{ digest: SummaryDigestRecord }>(
      `/api/summary-digests/${encodeURIComponent(digestId)}`,
    );
  },

  adminTriggerSummaryDigest(
    kind?: SummaryDigestKind,
  ): Promise<{
    created: boolean;
    skipped?: string;
    digest?: SummaryDigestRecord;
    bootstrap: BootstrapResponse;
  }> {
    return request('/api/admin/summary-digests/trigger', {
      method: 'POST',
      body: JSON.stringify(kind ? { kind } : {}),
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

  kickRoomMember(roomId: string, targetUserId: string): Promise<BootstrapResponse> {
    return request(
      `/api/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(targetUserId)}`,
      {
        method: 'DELETE',
      },
    );
  },

  setRoomCaptain(
    roomId: string,
    side: 'red' | 'blue',
    userId: string | null,
  ): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/captain`, {
      method: 'PATCH',
      body: JSON.stringify({ side, userId }),
    });
  },

  repositionRoomMember(
    roomId: string,
    sourceUserId: string,
    target:
      | { kind: 'starter'; team: 'red' | 'blue' | 'team_3' | 'team_4' | 'team_5' | 'team_6'; slotIndex: number }
      | { kind: 'bench_member'; targetUserId: string }
      | { kind: 'bench_zone'; side: 'red' | 'blue' },
  ): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/reposition`, {
      method: 'POST',
      body: JSON.stringify({ sourceUserId, target }),
    });
  },

  updateRoom(
    roomId: string,
    payload: {
      title?: string;
      courtNote?: string;
      scheduledAt?: string;
      mode?: RoomMode;
      teamCount?: number;
      benchLimit?: number;
      diningCapacity?: number;
      diningCostMode?: DiningCostMode;
      diningJoinLocked?: boolean;
    },
  ): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  updateRoomStatus(
    roomId: string,
    status: RoomStatus,
    score?: { scoreRed?: number | null; scoreBlue?: number | null },
  ): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(score ? { status, ...score } : { status }),
    });
  },

  updateRoomScore(
    roomId: string,
    scoreRed: number | null,
    scoreBlue: number | null,
  ): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/score`, {
      method: 'PATCH',
      body: JSON.stringify({ scoreRed, scoreBlue }),
    });
  },

  deleteRoom(roomId: string): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: 'DELETE',
    });
  },

  deleteRoomHistory(roomId: string): Promise<BootstrapResponse> {
    return request(`/api/rooms/history/${encodeURIComponent(roomId)}`, {
      method: 'DELETE',
    });
  },

  inviteToRoom(
    roomId: string,
    targetPlayerId: string,
    team: RoomTeamSlot,
  ): Promise<BootstrapResponse & { inviteId?: string }> {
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

  getDiningInviteLinkToken(
    roomId: string,
    inviteId: string,
  ): Promise<{ token: string; invite: RoomInviteRecord; roomId: string }> {
    return request(
      `/api/rooms/${encodeURIComponent(roomId)}/invites/${encodeURIComponent(inviteId)}/link`,
    );
  },

  requestJoinDining(roomId: string, note?: string): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/join-requests`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  },

  withdrawDiningJoinRequest(roomId: string): Promise<BootstrapResponse> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/join-requests/me`, {
      method: 'DELETE',
    });
  },

  respondDiningJoinRequest(
    roomId: string,
    requestId: string,
    action: 'approve' | 'reject',
  ): Promise<BootstrapResponse> {
    return request(
      `/api/rooms/${encodeURIComponent(roomId)}/join-requests/${encodeURIComponent(requestId)}/respond`,
      {
        method: 'POST',
        body: JSON.stringify({ action }),
      },
    );
  },

  getDiningOpenInviteLink(roomId: string): Promise<{ token: string; roomId: string }> {
    return request(`/api/rooms/${encodeURIComponent(roomId)}/dining-open-link`);
  },

  resolveDiningInvite(token: string): Promise<DiningInviteResolveResponse> {
    return request<DiningInviteResolveResponse>(
      `/api/dining-invites/resolve?token=${encodeURIComponent(token)}`,
    );
  },

  respondDiningInvite(
    token: string,
    action: 'accept' | 'decline',
  ): Promise<BootstrapResponse> {
    return request('/api/dining-invites/respond', {
      method: 'POST',
      body: JSON.stringify({ token, action }),
    });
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
    avatarPreset?: string;
    role?: UserRole;
    canCreateDining?: boolean;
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
      avatarPreset?: string;
      role?: UserRole;
      canCreateDining?: boolean;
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

  adminGetAiConfig(): Promise<AiAdminConfigResponse> {
    return request<AiAdminConfigResponse>('/api/admin/ai/config');
  },

  adminUpdateAiConfig(payload: {
    bubbleEnabled?: boolean;
    dailyCommentPromptsEnabled?: boolean;
    apiKey?: string;
    clearApiKey?: boolean;
    baseUrl?: string;
    model?: string;
    dailyRequestLimitPerUser?: number;
    dailyTokenLimitPerUser?: number;
    inputPricePerMillionCny?: number;
    outputPricePerMillionCny?: number;
  }): Promise<{ config: AiAdminConfigResponse; bootstrap: BootstrapResponse }> {
    return request('/api/admin/ai/config', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getDailyCommentPrompts(): Promise<DailyCommentPromptPack> {
    return request<DailyCommentPromptPack>('/api/comment-prompts');
  },

  recordDailyCommentTagHit(tag: string): Promise<{ ok: boolean; recorded: boolean }> {
    return request('/api/comment-prompts/hit', {
      method: 'POST',
      body: JSON.stringify({ tag }),
    });
  },

  adminGetDailyCommentPrompts(): Promise<DailyCommentPromptsAdminStatus> {
    return request<DailyCommentPromptsAdminStatus>('/api/admin/ai/comment-prompts');
  },

  adminRefreshDailyCommentPrompts(options?: {
    async?: boolean;
  }): Promise<DailyCommentPromptsAdminStatus> {
    return request<DailyCommentPromptsAdminStatus>('/api/admin/ai/comment-prompts/refresh', {
      method: 'POST',
      body: JSON.stringify({ async: Boolean(options?.async) }),
    });
  },

  adminRemoveDailyCommentTag(
    bucket: DailyCommentTagBucket,
    tag: string,
  ): Promise<DailyCommentPromptsAdminStatus> {
    return request<DailyCommentPromptsAdminStatus>('/api/admin/ai/comment-prompts/tag', {
      method: 'DELETE',
      body: JSON.stringify({ bucket, tag }),
    });
  },

  adminGetBannedPhrases(): Promise<AiBannedPhrasesResponse> {
    return request<AiBannedPhrasesResponse>('/api/admin/ai/banned-phrases');
  },

  adminUpdateBannedPhrases(payload: {
    action?: 'add' | 'remove' | 'reset';
    phrase?: string;
    phrases?: string[];
  }): Promise<AiBannedPhrasesResponse> {
    return request<AiBannedPhrasesResponse>('/api/admin/ai/banned-phrases', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  adminGetCommentAssistMetrics(): Promise<AiCommentAssistMetrics> {
    return request<AiCommentAssistMetrics>('/api/admin/ai/comment-assist/metrics');
  },

  adminTestAiConfig(): Promise<{
    ok: boolean;
    latencyMs: number;
    model: string;
    reply: string;
  }> {
    return request('/api/admin/ai/test', { method: 'POST' });
  },

  adminGetAiAnalytics(params: {
    period: AiUsagePeriod;
    offset: number;
    sortBy?: 'tokens' | 'calls' | 'recent';
    search?: string;
    includeMock?: boolean;
  }): Promise<AiAnalyticsResponse> {
    const qs = new URLSearchParams({
      period: params.period,
      offset: String(params.offset),
      sortBy: params.sortBy ?? 'tokens',
      includeMock: String(params.includeMock !== false),
    });
    if (params.search?.trim()) {
      qs.set('search', params.search.trim());
    }
    return request<AiAnalyticsResponse>(`/api/admin/ai/analytics?${qs.toString()}`);
  },

  adminGetAiLogs(params: {
    page?: number;
    pageSize?: number;
    userId?: string;
    status?: AiCallStatus | 'all';
    thinking?: 'all' | 'on' | 'off';
    search?: string;
    includeMock?: boolean;
  }): Promise<AiLogsResponse> {
    const qs = new URLSearchParams({
      page: String(params.page ?? 1),
      pageSize: String(params.pageSize ?? 25),
      status: params.status ?? 'all',
      thinking: params.thinking ?? 'all',
      includeMock: String(params.includeMock !== false),
    });
    if (params.userId) qs.set('userId', params.userId);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    return request<AiLogsResponse>(`/api/admin/ai/logs?${qs.toString()}`);
  },

  adminGetAiUserDetail(userId: string, includeMock = true): Promise<AiUserDetailResponse> {
    return request<AiUserDetailResponse>(
      `/api/admin/ai/users/${encodeURIComponent(userId)}?includeMock=${String(includeMock)}`,
    );
  },

  adminSetUserAiAccess(
    userId: string,
    disabled: boolean,
  ): Promise<{ ok: boolean; userId: string; disabled: boolean; disabledUserIds: string[] }> {
    return request(`/api/admin/ai/users/${encodeURIComponent(userId)}/access`, {
      method: 'PATCH',
      body: JSON.stringify({ disabled }),
    });
  },

  adminSetUsersAiAccessBatch(
    userIds: string[],
    disabled: boolean,
  ): Promise<{
    ok: boolean;
    disabled: boolean;
    updatedCount: number;
    disabledUserIds: string[];
  }> {
    return request('/api/admin/ai/users/access', {
      method: 'PATCH',
      body: JSON.stringify({ userIds, disabled }),
    });
  },

  adminClearAiMockLogs(): Promise<{ ok: boolean; removedCount: number }> {
    return request('/api/admin/ai/mock-logs', { method: 'DELETE' });
  },

  fetchAiSuggestions(
    payload: AiSuggestionsRequest,
    signal?: AbortSignal,
  ): Promise<AiSuggestionsResponse> {
    return request<AiSuggestionsResponse>('/api/ai/suggestions', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    });
  },

  getLeaderboardDigest(): Promise<AiLeaderboardDigestResponse> {
    return request<AiLeaderboardDigestResponse>('/api/ai/leaderboard-digest');
  },

  adminGetLeaderboardDigest(): Promise<AiLeaderboardDigestAdminStatus> {
    return request<AiLeaderboardDigestAdminStatus>('/api/admin/ai/leaderboard-digest');
  },

  adminTakedownLeaderboardDigest(): Promise<AiLeaderboardDigestAdminStatus> {
    return request<AiLeaderboardDigestAdminStatus>('/api/admin/ai/leaderboard-digest', {
      method: 'DELETE',
    });
  },

  refreshLeaderboardDigest(): Promise<
    AiLeaderboardDigestResponse & { status?: AiLeaderboardDigestAdminStatus }
  > {
    return request('/api/admin/ai/leaderboard-digest/refresh', {
      method: 'POST',
    });
  },

  getAiCommentAssist(
    playerId: string,
    params?: { stars?: number | null; hint?: string; refresh?: boolean },
  ): Promise<AiCommentAssistResponse> {
    return request<AiCommentAssistResponse>('/api/ai/comment-assist', {
      method: 'POST',
      body: JSON.stringify({
        playerId,
        stars: params?.stars ?? null,
        ...(params?.hint ? { hint: params.hint } : {}),
        refresh: Boolean(params?.refresh),
      }),
    });
  },

  adminGetAnalyticsConfig(): Promise<AnalyticsConfigResponse> {
    return request<AnalyticsConfigResponse>('/api/admin/analytics/config');
  },

  adminUpdateAnalyticsConfig(payload: {
    trackingEnabled: boolean;
  }): Promise<{ config: AnalyticsConfigResponse; bootstrap: BootstrapResponse }> {
    return request('/api/admin/analytics/config', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  adminGetSiteConfig(): Promise<SiteConfigResponse> {
    return request<SiteConfigResponse>('/api/admin/site-config');
  },

  adminUpdateSiteConfig(
    payload: Partial<SiteFeatureFlags>,
  ): Promise<SiteConfigResponse & { bootstrap: BootstrapResponse }> {
    return request('/api/admin/site-config', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  adminGetAnalyticsOverview(params: {
    period: TrackPeriod;
    offset: number;
    role: TrackRoleFilter;
  }): Promise<AnalyticsOverviewResponse> {
    const qs = new URLSearchParams({
      period: params.period,
      offset: String(params.offset),
      role: params.role,
    });
    return request<AnalyticsOverviewResponse>(`/api/admin/analytics/overview?${qs.toString()}`);
  },

  adminGetAnalyticsPages(params: {
    period: TrackPeriod;
    offset: number;
    role: TrackRoleFilter;
  }): Promise<AnalyticsPagesResponse> {
    const qs = new URLSearchParams({
      period: params.period,
      offset: String(params.offset),
      role: params.role,
    });
    return request<AnalyticsPagesResponse>(`/api/admin/analytics/pages?${qs.toString()}`);
  },

  adminGetAnalyticsFeatures(params: {
    period: TrackPeriod;
    offset: number;
    role: TrackRoleFilter;
  }): Promise<AnalyticsFeaturesResponse> {
    const qs = new URLSearchParams({
      period: params.period,
      offset: String(params.offset),
      role: params.role,
    });
    return request<AnalyticsFeaturesResponse>(`/api/admin/analytics/features?${qs.toString()}`);
  },

  adminGetAnalyticsMembers(params: {
    period: TrackPeriod;
    offset: number;
    role: TrackRoleFilter;
  }): Promise<AnalyticsMembersResponse> {
    const qs = new URLSearchParams({
      period: params.period,
      offset: String(params.offset),
      role: params.role,
    });
    return request<AnalyticsMembersResponse>(`/api/admin/analytics/members?${qs.toString()}`);
  },

  adminGetAnalyticsRetention(params: {
    period: TrackPeriod;
    offset: number;
    role: TrackRoleFilter;
  }): Promise<AnalyticsRetentionResponse> {
    const qs = new URLSearchParams({
      period: params.period,
      offset: String(params.offset),
      role: params.role,
    });
    return request<AnalyticsRetentionResponse>(`/api/admin/analytics/retention?${qs.toString()}`);
  },

  adminGetAnalyticsEnv(params: {
    period: TrackPeriod;
    offset: number;
    role: TrackRoleFilter;
  }): Promise<AnalyticsEnvResponse> {
    const qs = new URLSearchParams({
      period: params.period,
      offset: String(params.offset),
      role: params.role,
    });
    return request<AnalyticsEnvResponse>(`/api/admin/analytics/env?${qs.toString()}`);
  },
};

export async function streamAiChat(params: {
  messages: AiChatMessagePayload[];
  enableThinking: boolean;
  presetTag?: string;
  sourcePage?: string;
  focusPlayerId?: string;
  signal: AbortSignal;
  onThinking: (delta: string) => void;
  onContent: (delta: string) => void;
  onWebSearch?: (info: { used: boolean; sourceCount?: number }) => void;
  onDone: (meta: {
    status?: string;
    durationMs?: number;
    ttftMs?: number;
    webSearched?: boolean;
    webSearchSourceCount?: number;
  }) => void;
  onError: (message: string) => void;
}): Promise<void> {
  const fullUrl = `${BASE_PATH}/api/ai/chat`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'X-Client-Id': CLIENT_ID,
    'X-Requested-With': 'XMLHttpRequest',
    ...getTrackingHeaders(),
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }

  const res = await fetch(fullUrl, {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    signal: params.signal,
    body: JSON.stringify({
      messages: params.messages,
      enableThinking: params.enableThinking,
      presetTag: params.presetTag,
      ...(params.sourcePage ? { sourcePage: params.sourcePage } : {}),
      ...(params.focusPlayerId ? { focusPlayerId: params.focusPlayerId } : {}),
    }),
  });
  syncRefreshedSessionToken(res);

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const msg = typeof data.error === 'string' ? data.error : 'AI 服务调用失败，请稍后重试';
    params.onError(msg);
    return;
  }

  if (!res.body) {
    params.onError('当前浏览器不支持流式响应');
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let receivedTerminal = false;
  let receivedAnyDelta = false;

  const dispatchBlock = (rawBlock: string) => {
    const lines = rawBlock.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventName === 'thinking' && typeof parsed.text === 'string') {
      receivedAnyDelta = true;
      params.onThinking(parsed.text);
    } else if (eventName === 'content' && typeof parsed.text === 'string') {
      receivedAnyDelta = true;
      params.onContent(parsed.text);
    } else if (eventName === 'web_search') {
      params.onWebSearch?.({
        used: Boolean(parsed.used),
        sourceCount: typeof parsed.sourceCount === 'number' ? parsed.sourceCount : undefined,
      });
    } else if (eventName === 'done') {
      receivedTerminal = true;
      params.onDone({
        status: typeof parsed.status === 'string' ? parsed.status : 'completed',
        durationMs: typeof parsed.durationMs === 'number' ? parsed.durationMs : undefined,
        ttftMs: typeof parsed.ttftMs === 'number' ? parsed.ttftMs : undefined,
        webSearched: typeof parsed.webSearched === 'boolean' ? parsed.webSearched : undefined,
        webSearchSourceCount:
          typeof parsed.webSearchSourceCount === 'number'
            ? parsed.webSearchSourceCount
            : undefined,
      });
    } else if (eventName === 'error') {
      receivedTerminal = true;
      params.onError(typeof parsed.error === 'string' ? parsed.error : '模型响应异常');
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

    let sepIndex = buffer.indexOf('\n\n');
    while (sepIndex !== -1) {
      const block = buffer.slice(0, sepIndex).trim();
      buffer = buffer.slice(sepIndex + 2);
      if (block) dispatchBlock(block);
      sepIndex = buffer.indexOf('\n\n');
    }
  }

  const tail = buffer.trim();
  if (tail) dispatchBlock(tail);

  if (!receivedTerminal && !params.signal.aborted) {
    if (receivedAnyDelta) {
      params.onDone({ status: 'completed' });
    } else {
      params.onError('与模型服务的连接意外中断，请检查网络或配置后重试');
    }
  }
}

export async function uploadTempPoster(blob: Blob): Promise<string> {
  const endpoint = `${BASE_PATH}/api/posters/temp`;
  const headers: Record<string, string> = {
    'Content-Type': 'image/png',
    'X-Client-Id': CLIENT_ID,
    'X-Requested-With': 'XMLHttpRequest',
    ...getTrackingHeaders(),
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    body: blob,
  });

  if (!res.ok) {
    throw new Error(`海报上传失败（HTTP ${res.status}）`);
  }

  const data = (await res.json()) as { path?: string };
  if (!data?.path) {
    throw new Error('海报上传响应缺少地址');
  }

  const relativePath = `${BASE_PATH}${data.path}`;
  return new URL(relativePath, window.location.href).href;
}


