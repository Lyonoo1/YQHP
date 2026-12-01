export type RoomCourtType = 'half' | 'full';
export type RoomMode = 'half_2v2' | 'half_3v3' | 'half_4v4' | 'full_5v5';
export type RoomTeamSlot = 'red' | 'blue' | 'bench';
export type RoomStatus = 'recruiting' | 'playing' | 'ended';
export type RoomDisplayState = 'waiting' | 'full' | 'playing' | 'ended';
export type LeaderboardSort = 'heat' | 'highest' | 'lowest';
export type UserRole = 'super_admin' | 'admin' | 'player';

export interface PublicPlayer {
  id: string;
  account: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  role?: UserRole;
  hiddenFromRoster?: boolean;
  createdAt: string;
}

export interface AdminUserAccount extends PublicPlayer {
  role: UserRole;
  hiddenFromRoster: boolean;
  isDefaultPassword: boolean;
  isOnline: boolean;
  receivedRatingsCount: number;
  authoredCommentsCount: number;
  joinedRoomsCount: number;
}

export interface AdminUsersResponse {
  users: AdminUserAccount[];
}

export interface AdminActivityRatingItem {
  id: string;
  direction: 'given' | 'received';
  counterpartyId: string;
  counterpartyNickname: string;
  counterpartyJerseyNumber: string;
  stars: number;
  updatedAt: string;
}

export interface AdminActivityCommentItem {
  id: string;
  kind: 'comment' | 'reply';
  direction: 'authored' | 'received';
  targetPlayerId: string;
  targetPlayerNickname: string;
  authorNickname: string;
  anonymous: boolean;
  replyToNickname?: string;
  content: string;
  likeCount: number;
  createdAt: string;
}

export interface AdminActivityRoomItem {
  roomId: string;
  title: string;
  courtNote: string;
  mode: RoomMode;
  status: RoomStatus;
  scheduledAt: string;
  roleLabel: string;
  isHost: boolean;
}

export interface AdminUserActivityResponse {
  user: AdminUserAccount;
  currentDate: string;
  givenRatings: AdminActivityRatingItem[];
  receivedRatings: AdminActivityRatingItem[];
  authoredComments: AdminActivityCommentItem[];
  receivedComments: AdminActivityCommentItem[];
  joinedRooms: AdminActivityRoomItem[];
}

export interface PublicActivityUser {
  id: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
}

export interface PublicUserActivityResponse {
  user: PublicActivityUser;
  currentDate: string;
  givenRatings: AdminActivityRatingItem[];
  receivedRatings: AdminActivityRatingItem[];
  authoredComments: AdminActivityCommentItem[];
  receivedComments: AdminActivityCommentItem[];
  joinedRooms: AdminActivityRoomItem[];
}

export interface PlayerRatingRecord {
  id: string;
  playerId: string;
  authorId: string;
  stars: number; // 0 to 5 in 0.5 steps (Hupu score = stars * 2)
  anonymous?: boolean;
  updatedAt: string;
}

export interface ReplyRecord {
  id: string;
  commentId: string;
  playerId: string;
  authorId: string;
  authorNickname: string;
  anonymous?: boolean;
  replyToUserId?: string;
  replyToNickname?: string;
  content: string;
  likedBy: string[];
  createdAt: string;
}

export interface CommentRecord {
  id: string;
  playerId: string;
  authorId: string;
  authorNickname: string;
  anonymous?: boolean;
  authorStars: number | null;
  content: string;
  likedBy: string[];
  replies: ReplyRecord[];
  createdAt: string;
}

export interface StarBreakdown {
  stars: number;
  count: number;
  percent: number;
}

export interface PlayerSummary extends PublicPlayer {
  averageScore: number | null; // 0.0 - 10.0, null if unrated today
  ratingCount: number;
  commentCount: number;
  totalLikes: number;
  heatScore: number;
  myStars: number | null;
  starDistribution: StarBreakdown[];
  topComment: {
    id: string;
    authorNickname: string;
    anonymous?: boolean;
    content: string;
    likeCount: number;
  } | null;
}

export interface RoomSlotMember {
  userId: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  joinedAt: string;
}

export interface RoomInviteRecord {
  id: string;
  inviterId: string;
  inviterNickname: string;
  inviteeId: string;
  inviteeNickname: string;
  inviteeJerseyNumber: string;
  targetTeam: RoomTeamSlot;
  createdAt: string;
}

export interface MatchRoom {
  id: string;
  title: string;
  courtNote: string;
  courtType: RoomCourtType;
  mode: RoomMode;
  teamSize: number;
  benchLimit: number;
  status: RoomStatus;
  creatorId: string;
  creatorNickname: string;
  redTeam: (RoomSlotMember | null)[];
  blueTeam: (RoomSlotMember | null)[];
  bench: RoomSlotMember[];
  invites?: RoomInviteRecord[];
  scheduledAt?: string;
  startedAt?: string;
  endedAt?: string;
  createdAt: string;
}

export interface BootstrapResponse {
  currentDate: string;
  msUntilReset: number;
  onlineCount: number;
  currentUser: PublicPlayer | null;
  players: PlayerSummary[];
  commentsByPlayer: Record<string, CommentRecord[]>;
  rooms: MatchRoom[];
  roomHistory: MatchRoom[];
}
