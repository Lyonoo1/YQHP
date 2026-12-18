import type {
  TrackEnv,
  TrackEvent,
  TrackEventCategory,
  TrackEventDef,
  TrackEventModule,
  TrackPageDef,
  TrackPageType,
  TrackPeriod,
  TrackRole,
  TrackRoleFilter,
} from './trackEvents';

export type {
  TrackEnv,
  TrackEvent,
  TrackEventCategory,
  TrackEventDef,
  TrackEventModule,
  TrackPageDef,
  TrackPageType,
  TrackPeriod,
  TrackRole,
  TrackRoleFilter,
};

export type RoomKind = 'basketball' | 'dining';
export type RoomCourtType = 'half' | 'full' | 'dining';
export type RoomMode = 'half_2v2' | 'half_3v3' | 'half_4v4' | 'full_5v5' | 'dining';
export type RoomStarterTeamSlot = 'red' | 'blue' | 'team_3' | 'team_4' | 'team_5' | 'team_6';
export type RoomTeamSlot =
  | RoomStarterTeamSlot
  | 'bench'
  | 'bench_red'
  | 'bench_blue'
  | 'dining';
export type DiningCostMode = 'aa' | 'host_treat' | 'tbd';
export type RoomStatus = 'recruiting' | 'playing' | 'ended';
export type RoomDisplayState = 'waiting' | 'full' | 'playing' | 'ended';
export type LeaderboardSort = 'heat' | 'highest' | 'vote' | 'lowest';
export type LeaderboardTabKey = 'heat' | 'highlights' | 'vote';
export type HighlightMediaKind = 'image' | 'gif' | 'video';
export type HighlightSortMode = 'latest' | 'hot';

export interface HighlightMediaRecord {
  id: string;
  kind: HighlightMediaKind;
  filename: string;
  mimeType: string;
  bytes: number;
  width?: number | null;
  height?: number | null;
  durationSec?: number | null;
  posterFilename?: string | null;
  posterBytes?: number | null;
  sortOrder?: number;
  createdAt?: string;
}

export interface HighlightLinkedPlayer {
  id: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
}

export interface HighlightReplyRecord {
  id: string;
  commentId: string;
  postId: string;
  authorId: string;
  authorNickname: string;
  authorJerseyNumber?: string;
  authorAvatarBg?: string;
  authorAvatarPreset?: string;
  authorRole?: UserRole;
  authorHiddenFromRoster?: boolean;
  anonymous?: boolean;
  replyToUserId?: string;
  replyToNickname?: string;
  content: string;
  images?: CommentImageRecord[];
  likeCount: number;
  likedByMe: boolean;
  canDelete?: boolean;
  createdAt: string;
}

export interface HighlightCommentRecord {
  id: string;
  postId: string;
  authorId: string;
  authorNickname: string;
  authorJerseyNumber?: string;
  authorAvatarBg?: string;
  authorAvatarPreset?: string;
  authorRole?: UserRole;
  authorHiddenFromRoster?: boolean;
  anonymous?: boolean;
  content: string;
  images?: CommentImageRecord[];
  likeCount: number;
  likedByMe: boolean;
  replies: HighlightReplyRecord[];
  canDelete?: boolean;
  createdAt: string;
}

export interface HighlightPostCommentPreview {
  id: string;
  authorNickname: string;
  anonymous?: boolean;
  content: string;
  imageCount?: number;
  likeCount: number;
}

export interface HighlightPostRecord {
  id: string;
  authorId: string;
  authorNickname: string;
  authorJerseyNumber?: string;
  authorAvatarBg?: string;
  authorAvatarPreset?: string;
  authorRole?: UserRole;
  authorHiddenFromRoster?: boolean;
  anonymous?: boolean;
  title?: string;
  content: string;
  linkedPlayers: HighlightLinkedPlayer[];
  media: HighlightMediaRecord[];
  pinned: boolean;
  pinnedAt?: string | null;
  likeCount: number;
  likedByMe: boolean;
  commentCount: number;
  shareCount: number;
  topComments: HighlightPostCommentPreview[];
  canEdit?: boolean;
  canDelete?: boolean;
  canPin?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HighlightPostsFeedResponse {
  posts: HighlightPostRecord[];
  hasMore: boolean;
  nextOffset: number;
  total: number;
}

export interface HighlightPostDetailResponse {
  post: HighlightPostRecord;
  comments: HighlightCommentRecord[];
}

export interface HighlightUploadInitResponse {
  uploadId: string;
  chunkSize: number;
  totalChunks: number;
}

export interface HighlightStorageStats {
  usedBytes: number;
  attachedBytes: number;
  pendingBytes: number;
  tmpBytes: number;
  quotaBytes: number;
  usagePercent: number;
  postCount: number;
  attachedMediaCount: number;
  imageCount: number;
  gifCount: number;
  videoCount: number;
  pendingMediaCount: number;
  tmpFileCount: number;
  untrackedMediaFileCount: number;
  activeUploadSessions: number;
}

export interface HighlightStorageCleanupResult {
  removedTmp: number;
  removedPending: number;
  removedUntracked: number;
  freedBytes: number;
  stats: HighlightStorageStats;
}
export type UserRole = 'super_admin' | 'admin' | 'player' | 'spectator';

export type RoomGroupingMode = 'manual' | 'spin';
export type RoomBallSpinPhase = 'collecting' | 'spinning_self' | 'assigned';

export interface CommentImageRecord {
  filename: string;
  width: number;
  height: number;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  bytes?: number;
}

export interface PublicPlayer {
  id: string;
  account: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  role?: UserRole;
  hiddenFromRoster?: boolean;
  canCreateDining?: boolean;
  isDefaultPassword?: boolean;
  createdAt: string;
}

export interface AdminUserAccount extends PublicPlayer {
  role: UserRole;
  hiddenFromRoster: boolean;
  canCreateDining: boolean;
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
  ratingDate?: string;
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
  avatarPreset?: string;
  isSpectator?: boolean;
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
  ratingDate?: string; // YYYY-MM-DD in Asia/Shanghai
  roomId?: string; // Optional associated match room ID when rated from PostMatchRateSheet
  updatedAt: string;
}

export interface ReplyRecord {
  id: string;
  commentId: string;
  playerId: string;
  authorId: string;
  authorNickname: string;
  authorJerseyNumber?: string;
  authorAvatarBg?: string;
  authorAvatarPreset?: string;
  authorRole?: UserRole;
  authorHiddenFromRoster?: boolean;
  anonymous?: boolean;
  replyToUserId?: string;
  replyToNickname?: string;
  content: string;
  images?: CommentImageRecord[];
  likedBy: string[];
  canDelete?: boolean;
  createdAt: string;
}

export interface CommentRecord {
  id: string;
  playerId: string;
  authorId: string;
  authorNickname: string;
  authorJerseyNumber?: string;
  authorAvatarBg?: string;
  authorAvatarPreset?: string;
  authorRole?: UserRole;
  authorHiddenFromRoster?: boolean;
  anonymous?: boolean;
  authorStars: number | null;
  content: string;
  images?: CommentImageRecord[];
  likedBy: string[];
  replies: ReplyRecord[];
  canDelete?: boolean;
  createdAt: string;
}

export interface StarBreakdown {
  stars: number;
  count: number;
  percent: number;
}

export interface PlayerSummary extends PublicPlayer {
  averageScore: number | null; // 0.0 - 10.0, null if unrated this week
  ratingCount: number;
  todayRatingCount?: number; // Ratings received today (Asia/Shanghai)
  commentCount: number;
  totalLikes: number;
  heatScore: number;
  myStars: number | null; // Current user's rating for today (Asia/Shanghai)
  myWeeklyRatingCount?: number; // Total ratings current user submitted for this player this week
  belowThreshold?: boolean;
  starDistribution: StarBreakdown[];
  topComment: {
    id: string;
    authorNickname: string;
    anonymous?: boolean;
    content: string;
    imageCount?: number;
    images?: CommentImageRecord[];
    likeCount: number;
    myLiked?: boolean;
  } | null;
}

export interface CommentSnapshot {
  id: string;
  playerId: string;
  playerNickname: string;
  authorNickname: string;
  anonymous: boolean;
  content: string;
  images?: CommentImageRecord[];
  likeCount: number;
  createdAt: string;
}

export type WeeklyVoteCategory = 'mvp' | 'darkest';

export interface WeeklyVoteVoterInfo {
  userId: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
}

export interface WeeklyVoteCandidateSummary {
  playerId: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  role?: UserRole;
  averageScore: number | null;
  ratingCount: number;
  heatScore: number;
  voteCount: number;
  percent: number;
  voters?: WeeklyVoteVoterInfo[];
}

export interface WeeklyVoteBoard {
  totalVotes: number;
  voterCount: number;
  leaderIds: string[];
  candidates: WeeklyVoteCandidateSummary[];
}

export interface WeeklyVoteSummary {
  weekKey: string;
  isOpen: boolean;
  weekendOnly: boolean;
  isPublic: boolean;
  opensAt?: string;
  myVotes: {
    mvp: string | null;
    darkest: string | null;
  };
  mvp: WeeklyVoteBoard;
  darkest: WeeklyVoteBoard;
}

export interface WeeklyVoteWinnerSnapshot {
  playerId: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  voteCount: number;
  percent: number;
}

export interface WeeklyArchive {
  weekKey: string; // Monday date in Asia/Shanghai, e.g. '2026-11-30'
  range: { start: string; end: string };
  raterCount: number;
  ratingCount: number;
  players: PlayerSummary[];
  topComments: CommentSnapshot[];
  weeklyVotes?: {
    mvpWinner?: WeeklyVoteWinnerSnapshot | null;
    darkestWinner?: WeeklyVoteWinnerSnapshot | null;
    mvpBoard?: WeeklyVoteBoard;
    darkestBoard?: WeeklyVoteBoard;
  };
}

export type SummaryDigestKind = 'daily' | 'weekly';

export interface SummaryDigestTopPlayer {
  playerId: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  averageScore: number;
  ratingCount: number;
  heatScore?: number;
}

export interface SummaryDigestPersonalStats {
  averageScore: number | null;
  ratingCount: number;
  rank?: number;
  commentCount?: number;
  givenRatingCount?: number;
  givenAverageScore?: number | null;
}

export interface SummaryDigestSpotlightItem {
  kind: 'most_rated' | 'most_controversial' | 'most_consistent' | 'active_rater' | 'needs_warmup';
  badge: string;
  playerId: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  metricText: string;
}

export interface SummaryDigestCommentItem {
  playerId: string;
  playerNickname: string;
  authorNickname: string;
  anonymous?: boolean;
  content: string;
  imageCount?: number;
  likeCount: number;
}

export interface SummaryDigestStarBucket {
  stars: number;
  count: number;
  percent: number;
}

export interface SummaryDigestRoomsSummary {
  basketballCount: number;
  diningCount: number;
  participantCount: number;
}

export interface SummaryDigestRecord {
  id: string;
  kind: SummaryDigestKind;
  periodKey: string;
  rangeLabel: string;
  generatedAt: string;
  totalRatings: number;
  raterCount: number;
  totalComments: number;
  aiLeadIn: string;
  aiSource: 'ai' | 'fallback';
  topPlayers: SummaryDigestTopPlayer[];
  brightestComment?: SummaryDigestCommentItem | null;
  hotComments?: SummaryDigestCommentItem[];
  parkAverageScore?: number | null;
  ratedPlayerCount?: number;
  fullScoreCount?: number;
  starDistribution?: SummaryDigestStarBucket[];
  spotlights?: SummaryDigestSpotlightItem[];
  roomsSummary?: SummaryDigestRoomsSummary | null;
  weeklyMvpWinner?: WeeklyVoteWinnerSnapshot | null;
  weeklyDarkestWinner?: WeeklyVoteWinnerSnapshot | null;
  myStats?: SummaryDigestPersonalStats | null;
}

export interface WeeklyArchiveIndexItem {
  weekKey: string;
  range: { start: string; end: string };
  ratingCount: number;
}

export interface RoomSlotMember {
  userId: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  role?: UserRole;
  isSystemAdmin?: boolean;
  benchTeam?: 'red' | 'blue';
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
  secretToken?: string;
  createdAt: string;
}

export interface DiningJoinRequest {
  id: string;
  userId: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  role?: UserRole;
  note?: string;
  createdAt: string;
}

export interface DiningInviteResolveResponse {
  status:
    | 'auth_required'
    | 'valid'
    | 'forbidden'
    | 'invalid'
    | 'already_joined'
    | 'room_full'
    | 'room_ended';
  error?: string;
  openInvite?: boolean;
  room?: MatchRoom;
  invite?: RoomInviteRecord;
}

export interface RoomMatchRatingEntry {
  stars: number;
  updatedAt: string;
}

export interface RoomBallSpinReveal {
  userId: string;
  nickname: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  team: RoomStarterTeamSlot;
  slotIndex: number;
  revealedAt: string;
  autoAssigned?: boolean;
}

export interface RoomBallSpinSlotAssignment {
  team: RoomStarterTeamSlot;
  slotIndex: number;
}

export interface RoomBallSpinState {
  mode: RoomGroupingMode;
  phase: RoomBallSpinPhase;
  pool: RoomSlotMember[];
  spinCount: number;
  lastSpinAt?: string;
  lastSpinMode?: 'all' | 'self' | 'auto';
  /** Server-only pre-shuffled blind slot queue for self-spin mode. Stripped before sending to clients. */
  selfSpinQueue?: RoomBallSpinSlotAssignment[];
  selfSpinReveals?: RoomBallSpinReveal[];
}

export interface MatchRoom {
  id: string;
  roomKind?: RoomKind;
  title: string;
  courtNote: string;
  courtType: RoomCourtType;
  mode: RoomMode;
  teamSize: number;
  teamCount?: number;
  benchLimit: number;
  status: RoomStatus;
  creatorId: string;
  creatorNickname: string;
  redTeam: (RoomSlotMember | null)[];
  blueTeam: (RoomSlotMember | null)[];
  redCaptainId?: string | null;
  blueCaptainId?: string | null;
  extraTeams?: (RoomSlotMember | null)[][];
  bench: RoomSlotMember[];
  /** Half-court online ball-spin team assignment state (strictly half-court, no captains). */
  ballSpin?: RoomBallSpinState;
  diningCapacity?: number;
  diningCostMode?: DiningCostMode;
  diningJoinLocked?: boolean;
  diningOpenInviteToken?: string;
  diningMembers?: RoomSlotMember[];
  joinRequests?: DiningJoinRequest[];
  invites?: RoomInviteRecord[];
  scoreRed?: number;
  scoreBlue?: number;
  scheduledAt?: string;
  startedAt?: string;
  endedAt?: string;
  createdAt: string;
  /** Server-only persisted per-match ratings: raterUserId -> targetUserId -> entry. Stripped from client payloads. */
  matchRatings?: Record<string, Record<string, RoomMatchRatingEntry>>;
  /** Client-facing projection of the current user's saved per-match ratings: targetUserId -> stars. */
  myMatchRatings?: Record<string, number>;
}

export interface AiPublicStatus {
  configured: boolean;
  bubbleEnabled: boolean;
  userDisabled: boolean;
  model: string;
}

export interface AiChatMessagePayload {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiSuggestionItem {
  id: string;
  category: string;
  tag: string;
  label: string;
  prompt: string;
  source?: 'local' | 'llm';
}

export type AiSuggestionsMode = 'opening' | 'followup';

export interface AiSuggestionsRequest {
  mode: AiSuggestionsMode;
  lastUserText?: string;
  lastAssistantText?: string;
  presetTag?: string;
  askedPrompts?: string[];
}

export interface AiSuggestionsResponse {
  items: AiSuggestionItem[];
  sharedOpeningItems?: AiSuggestionItem[];
  source: 'llm' | 'cache' | 'fallback';
  degraded?: boolean;
  reason?: string;
  cacheDateKey?: string;
}

export interface AiLeaderboardDigestHighlight {
  badge: string;
  label?: string;
  playerId?: string;
  playerNickname?: string;
  text: string;
}

export interface AiLeaderboardDigestResponse {
  weekKey: string;
  headline: string;
  summary: string;
  highlights: AiLeaderboardDigestHighlight[];
  updatedAt: string;
  source: 'ai' | 'fallback';
  model?: string;
  stale?: boolean;
  hidden?: boolean;
  takenDown?: boolean;
  takenDownAt?: string | null;
}

export interface AiLeaderboardDigestAdminStatus {
  weekKey: string;
  configured: boolean;
  hasDigest: boolean;
  takenDown: boolean;
  takenDownAt: string | null;
  lastError: string | null;
  updatedAt: string | null;
  digest: AiLeaderboardDigestResponse | null;
}

export interface AiBannedPhrasesResponse {
  phrases: string[];
  updatedAt: string | null;
  defaults: string[];
}

export interface AiCommentAssistMetrics {
  totalRequests: number;
  cacheHits: number;
  llmCalls: number;
  retryCalls: number;
  failedCalls: number;
  underThreeCount: number;
  bannedDroppedCount: number;
  similarityDroppedCount: number;
}

export interface AiCommentAssistOption {
  style: '夸夸' | '整活' | '锐评';
  text: string;
}

export interface AiCommentAssistResponse {
  playerId: string;
  options: AiCommentAssistOption[];
  source: 'ai' | 'cache';
  hintUsed?: string;
}

export type AiUsagePeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';
export type AiCallStatus = 'completed' | 'aborted' | 'error';
export type AiUsageSource = 'exact' | 'estimated';

export interface AiUsageLogRecord {
  id: string;
  userId: string;
  nickname: string;
  account: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  role: UserRole;
  model: string;
  enableThinking: boolean;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  usageSource: AiUsageSource;
  ttftMs: number;
  durationMs: number;
  status: AiCallStatus;
  errorMessage?: string;
  presetTag?: string;
  estimatedCostCny: number;
  isMock?: boolean;
  createdAt: string;
}

export interface AiGovernanceConfig {
  dailyRequestLimitPerUser: number;
  dailyTokenLimitPerUser: number;
  inputPricePerMillionCny: number;
  outputPricePerMillionCny: number;
  disabledUserIds: string[];
}

export interface AiAdminConfigResponse {
  configured: boolean;
  bubbleEnabled: boolean;
  dailyCommentPromptsEnabled: boolean;
  apiKeyMask: string | null;
  baseUrl: string;
  model: string;
  updatedAt: string | null;
  mockLogCount: number;
  governance: AiGovernanceConfig;
}

export interface DailyStyleTitleBuckets {
  elite: string[];
  roast: string[];
  hype: string[];
}

export type DailyCommentTagBucket = 'praise' | 'roast' | 'neutral';
export type DailyCommentTagSource = 'real' | 'ai';

export interface DailyCommentPromptTagMeta {
  tag: string;
  bucket: DailyCommentTagBucket;
  source: DailyCommentTagSource;
  hits: number;
  createdAt?: string;
}

export interface DailyCommentPromptsRunStats {
  realMinedCount: number;
  aiAddedCount: number;
  droppedCount: number;
  realRatio: number;
}

export interface DailyCommentPromptPack {
  dateKey: string;
  praise: string[];
  roast: string[];
  neutral: string[];
  unratedPrompts: string[];
  styleTitles: DailyStyleTitleBuckets;
  tagSentences?: Record<string, string>;
  tagMeta?: DailyCommentPromptTagMeta[];
  webSearchUsed?: boolean;
  generatedAt: string | null;
  source: 'ai' | 'fallback';
}

export interface DailyCommentPromptsAdminStatus {
  enabled: boolean;
  configured: boolean;
  todayDateKey: string;
  generatedDateKey: string | null;
  lastAttemptDateKey: string | null;
  lastAttemptAt: string | null;
  lastStatus: 'idle' | 'completed' | 'error';
  lastError: string | null;
  inFlight: boolean;
  model: string | null;
  webSearchUsed: boolean;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    usageSource: AiUsageSource;
  } | null;
  stats?: DailyCommentPromptsRunStats | null;
  pack: DailyCommentPromptPack;
}

export interface AiUsageSummary {
  totalCalls: number;
  completedCalls: number;
  abortedCalls: number;
  errorCalls: number;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  estimatedCostCny: number;
  activeUsers: number;
  thinkingCalls: number;
  avgDurationMs: number;
  avgTtftMs: number;
}

export interface AiUsageTrendPoint {
  bucketKey: string;
  label: string;
  shortLabel: string;
  calls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostCny: number;
}

export interface AiUserUsageRankItem {
  userId: string;
  nickname: string;
  account: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  role: UserRole;
  disabled: boolean;
  calls: number;
  completedCalls: number;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  thinkingCalls: number;
  estimatedCostCny: number;
  avgDurationMs: number;
  lastUsedAt: string;
}

export interface AiTopPromptStat {
  tag: string;
  calls: number;
  totalTokens: number;
}

export interface AiHealthAlertItem {
  tag: string;
  calls: number;
  errorCalls: number;
  errorRate: number;
  latestError?: string;
}

export interface AiAnalyticsResponse {
  period: AiUsagePeriod;
  offset: number;
  periodKey: string;
  periodLabel: string;
  summary: AiUsageSummary;
  trend: AiUsageTrendPoint[];
  users: AiUserUsageRankItem[];
  topPrompts: AiTopPromptStat[];
  healthAlerts?: AiHealthAlertItem[];
  mockLogCount: number;
}

export interface AiUserPeriodStat {
  period: AiUsagePeriod;
  periodLabel: string;
  calls: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostCny: number;
}

export interface AiUserDetailResponse {
  user: {
    userId: string;
    nickname: string;
    account: string;
    jerseyNumber: string;
    avatarBg?: string;
    avatarPreset?: string;
    role: UserRole;
    disabled: boolean;
  };
  allTime: AiUsageSummary;
  periods: Record<AiUsagePeriod, AiUserPeriodStat>;
  recentLogs: AiUsageLogRecord[];
}

export interface AiLogsResponse {
  total: number;
  page: number;
  pageSize: number;
  logs: AiUsageLogRecord[];
}

export type NotificationKind =
  | 'rating'
  | 'comment'
  | 'reply'
  | 'like'
  | 'room_invite'
  | 'dining_application'
  | 'post_match_rate'
  | 'weekly_settlement'
  | 'daily_summary'
  | 'weekly_summary'
  | 'highlight_like'
  | 'highlight_comment'
  | 'highlight_reply'
  | 'highlight_mention';

export interface UserNotification {
  id: string;
  recipientId: string;
  kind: NotificationKind;
  actorId: string;
  actorNickname: string;
  actorJerseyNumber?: string;
  actorAvatarBg?: string;
  actorAvatarPreset?: string;
  actorRole?: UserRole;
  actorHiddenFromRoster?: boolean;
  anonymous?: boolean;
  playerId: string;
  playerNickname: string;
  stars?: number;
  weekKey?: string;
  digestId?: string;
  digestPeriodKey?: string;
  digestKind?: SummaryDigestKind;
  rank?: number;
  averageScore?: number;
  commentId?: string;
  replyId?: string;
  likeCount?: number;
  /** Server-only list of liker user IDs for merged like notifications. Stripped before sending to clients. */
  likedActorIds?: string[];
  targetType?: 'comment' | 'reply' | 'post';
  postId?: string;
  postTitle?: string;
  roomId?: string;
  roomTitle?: string;
  roomKind?: RoomKind;
  inviteId?: string;
  requestId?: string;
  applicationStatus?: 'pending' | 'approved' | 'rejected';
  content?: string;
  quoteContent?: string;
  read: boolean;
  isMock?: boolean;
  createdAt: string;
}

export interface HighlightActivityPostMeta {
  id: string;
  createdAt: string;
  isMine?: boolean;
}

export interface HighlightsActivityMeta {
  recentPosts: HighlightActivityPostMeta[];
  latestPostAt: string | null;
  lastSeenAt: string | null;
  serverNow: string;
}

export interface BootstrapResponse {
  currentDate: string;
  resetAt: string;
  msUntilReset?: number;
  onlineCount: number;
  currentUser: PublicPlayer | null;
  players: PlayerSummary[];
  spectators?: PublicPlayer[];
  commentsByPlayer: Record<string, CommentRecord[]>;
  rooms: MatchRoom[];
  roomHistory: MatchRoom[];
  notifications?: UserNotification[];
  unreadNotificationCount?: number;
  weeklyArchives?: WeeklyArchiveIndexItem[];
  weeklyVotes?: WeeklyVoteSummary;
  latestSummaryDigest?: SummaryDigestRecord | null;
  highlightsActivity?: HighlightsActivityMeta;
  aiStatus: AiPublicStatus;
  trackingEnabled?: boolean;
  installBannerEnabled?: boolean;
  featureFlags?: SiteFeatureFlags;
}

export interface SiteFeatureFlags {
  // 页面顶部 AI 入口图标
  aiHeaderRatings: boolean;
  aiHeaderLeaderboard: boolean;
  aiHeaderRooms: boolean;
  aiHeaderProfile: boolean;
  aiPlayerDetailScout: boolean;
  // 场景能力与榜单卡片
  aiCommentAssist: boolean;
  aiLeaderboardDigest: boolean;
  leaderboardAwards: boolean;
  // 周票选规则（超管实时开关）
  weeklyVoteWeekendOnly: boolean;
  weeklyVotePublic: boolean;
  // 全站通用展示
  installBannerEnabled: boolean;
}

export type SiteFeatureFlagKey = keyof SiteFeatureFlags;

export const SITE_FEATURE_FLAG_KEYS: ReadonlyArray<SiteFeatureFlagKey> = [
  'aiHeaderRatings',
  'aiHeaderLeaderboard',
  'aiHeaderRooms',
  'aiHeaderProfile',
  'aiPlayerDetailScout',
  'aiCommentAssist',
  'aiLeaderboardDigest',
  'leaderboardAwards',
  'weeklyVoteWeekendOnly',
  'weeklyVotePublic',
  'installBannerEnabled',
];

export const DEFAULT_SITE_FEATURE_FLAGS: SiteFeatureFlags = {
  aiHeaderRatings: true,
  aiHeaderLeaderboard: true,
  aiHeaderRooms: true,
  aiHeaderProfile: true,
  aiPlayerDetailScout: true,
  aiCommentAssist: true,
  aiLeaderboardDigest: true,
  leaderboardAwards: true,
  weeklyVoteWeekendOnly: false,
  weeklyVotePublic: false,
  installBannerEnabled: true,
};

export interface SiteConfigResponse {
  installBannerEnabled: boolean;
  featureFlags: SiteFeatureFlags;
}

export interface PlayerPatchResponse {
  patch: true;
  player: PlayerSummary;
  comments: CommentRecord[];
  readNotificationId?: string;
}

export interface NotificationsReadPatchResponse {
  ok: true;
  markedIds: string[];
  unreadNotificationCount: number;
}

export interface AnalyticsConfigResponse {
  trackingEnabled: boolean;
  updatedAt: string | null;
  retentionDays: number;
}

export interface AnalyticsOverviewSummary {
  pv: number;
  uv: number;
  activeUsers: number;
  newDevices: number;
  dau: number;
  wau: number;
  mau: number;
  avgDurationMs: number;
  avgSessionsPerUser: number;
  sessionCount: number;
  bounceRate: number;
}

export interface AnalyticsOverviewTrendPoint {
  bucketKey: string;
  label: string;
  shortLabel: string;
  pv: number;
  uv: number;
  activeUsers: number;
  newDevices: number;
  avgDurationMs: number;
  avgSessionsPerUser: number;
}

export interface AnalyticsOverviewResponse {
  trackingEnabled: boolean;
  period: TrackPeriod;
  offset: number;
  periodKey: string;
  periodLabel: string;
  role: TrackRoleFilter;
  summary: AnalyticsOverviewSummary;
  trend: AnalyticsOverviewTrendPoint[];
}

export interface AnalyticsPageItem {
  page: string;
  label: string;
  pageType: TrackPageType;
  pv: number;
  uv: number;
  avgDurationMs: number;
  bounceRate: number;
  topReferrers: Array<{ page: string; label: string; count: number }>;
}

export interface AnalyticsPagesResponse {
  trackingEnabled: boolean;
  period: TrackPeriod;
  offset: number;
  periodKey: string;
  periodLabel: string;
  role: TrackRoleFilter;
  totalPv: number;
  totalUv: number;
  pages: AnalyticsPageItem[];
}

export interface AnalyticsFeatureItem {
  event: string;
  label: string;
  category: TrackEventCategory;
  module: TrackEventModule;
  count: number;
  users: number;
  penetrationRate: number;
}

export interface AnalyticsFeatureModuleGroup {
  module: TrackEventModule;
  moduleLabel: string;
  totalCount: number;
  users: number;
  penetrationRate: number;
  items: AnalyticsFeatureItem[];
}

export interface AnalyticsMemberProfile {
  userId: string;
  nickname: string;
  account: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  role: UserRole;
  disabled?: boolean;
}

export interface AnalyticsAiSourcePageItem {
  page: string;
  label: string;
  clicks: number;
  opens: number;
  messages: number;
  suggestions: number;
  users: number;
  shareRate: number;
}

export interface AnalyticsAiMemberPageItem {
  page: string;
  label: string;
  clicks: number;
  opens: number;
  messages: number;
  suggestions: number;
}

export interface AnalyticsAiMemberItem {
  memberKey: string;
  isAnonymous: boolean;
  userId?: string;
  anonymousDevices?: number;
  nickname: string;
  account: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  role: TrackRole;
  disabled?: boolean;
  clicks: number;
  opens: number;
  messages: number;
  suggestions: number;
  totalActions: number;
  byPage: AnalyticsAiMemberPageItem[];
}

export interface AnalyticsAiScoutBreakdown {
  summary: {
    clicks: number;
    opens: number;
    messages: number;
    suggestions: number;
    users: number;
    anonymousDevices: number;
    penetrationRate: number;
  };
  bySourcePage: AnalyticsAiSourcePageItem[];
  members: AnalyticsAiMemberItem[];
}

export interface AnalyticsLikeSurfaceBreakdown {
  feed: number;
  detail: number;
  detail_dbltap: number;
  other: number;
}

export interface AnalyticsAiSceneStats {
  playerScoutOpens: number;
  playerScoutUsers: number;
  commentAssistOpens: number;
  commentAssistUsers: number;
  commentAssistPicks: number;
  commentAssistPickUsers: number;
  leaderboardDigestClicks: number;
  leaderboardDigestUsers: number;
  leaderboardAwardClicks: number;
  leaderboardAwardUsers: number;
}

export interface AnalyticsFeaturesResponse {
  trackingEnabled: boolean;
  period: TrackPeriod;
  offset: number;
  periodKey: string;
  periodLabel: string;
  role: TrackRoleFilter;
  activeDenominator: number;
  clicks: AnalyticsFeatureItem[];
  features: AnalyticsFeatureItem[];
  modules: AnalyticsFeatureModuleGroup[];
  aiScout: AnalyticsAiScoutBreakdown;
  likeSurfaces?: AnalyticsLikeSurfaceBreakdown;
  aiScenes?: AnalyticsAiSceneStats;
}

export interface AnalyticsMemberPageItem {
  page: string;
  label: string;
  pageType: TrackPageType;
  pv: number;
  totalDurationMs: number;
  avgDurationMs: number;
}

export interface AnalyticsMemberFeatureItem {
  event: string;
  label: string;
  category: TrackEventCategory;
  module: TrackEventModule;
  count: number;
}

export interface AnalyticsMemberItem {
  memberKey: string;
  isAnonymous: boolean;
  userId?: string;
  anonymousDevices?: number;
  nickname: string;
  account: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  role: TrackRole;
  disabled?: boolean;
  pv: number;
  sessionCount: number;
  totalDurationMs: number;
  avgDurationMs: number;
  clickCount: number;
  featureCount: number;
  aiClicks: number;
  aiOpens: number;
  aiMessages: number;
  aiSuggestions: number;
  aiByPage: AnalyticsAiMemberPageItem[];
  topPages: AnalyticsMemberPageItem[];
  topFeatures: AnalyticsMemberFeatureItem[];
}

export interface AnalyticsMembersResponse {
  trackingEnabled: boolean;
  period: TrackPeriod;
  offset: number;
  periodKey: string;
  periodLabel: string;
  role: TrackRoleFilter;
  summary: {
    loggedInUsers: number;
    anonymousDevices: number;
    totalActiveActors: number;
    totalPv: number;
    totalFeatureCount: number;
    aiActiveUsers: number;
    avgPvPerMember: number;
    avgFeaturesPerMember: number;
  };
  members: AnalyticsMemberItem[];
}

export interface AnalyticsRetentionCohortRow {
  dateKey: string;
  cohortSize: number;
  d1: { retained: number; rate: number } | null;
  d7: { retained: number; rate: number } | null;
  d30: { retained: number; rate: number } | null;
}

export interface AnalyticsRetentionResponse {
  trackingEnabled: boolean;
  period: TrackPeriod;
  offset: number;
  periodKey: string;
  periodLabel: string;
  role: TrackRoleFilter;
  summary: {
    avgD1Rate: number | null;
    avgD7Rate: number | null;
    avgD30Rate: number | null;
    totalCohorts: number;
    totalNewDevices: number;
  };
  cohorts: AnalyticsRetentionCohortRow[];
}

export interface AnalyticsDistributionItem {
  key: string;
  label: string;
  count: number;
  percent: number;
}

export interface AnalyticsEnvResponse {
  trackingEnabled: boolean;
  period: TrackPeriod;
  offset: number;
  periodKey: string;
  periodLabel: string;
  role: TrackRoleFilter;
  totalDevices: number;
  standalone: AnalyticsDistributionItem[];
  os: AnalyticsDistributionItem[];
  wechat: AnalyticsDistributionItem[];
  browsers: AnalyticsDistributionItem[];
  viewports: AnalyticsDistributionItem[];
}
