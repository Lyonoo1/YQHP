import type { UserRole } from './types';

export type TrackEventCategory = 'page' | 'click' | 'feature';
export type TrackEventModule =
  | 'page'
  | 'click'
  | 'rating'
  | 'room'
  | 'dining'
  | 'ai'
  | 'poster'
  | 'auth'
  | 'other';
export type TrackRole = UserRole | 'anonymous';
export type TrackRoleFilter = 'all' | 'player' | 'spectator' | 'admin' | 'anonymous';
export type TrackPeriod = 'daily' | 'weekly' | 'monthly';
export type TrackPageType = 'tab' | 'sheet' | 'admin';

export interface TrackEnv {
  standalone: boolean;
  os: string;
  browser: string;
  in_wechat: boolean;
  viewport: string;
}

export interface TrackEvent {
  event: string;
  ts: number;
  device_id: string;
  user_id?: string;
  role: TrackRole;
  session_id: string;
  page?: string;
  referrer_page?: string;
  props?: Record<string, string | number | boolean>;
  env: TrackEnv;
  source: 'client' | 'server';
}

export interface TrackEventDef {
  name: string;
  label: string;
  category: TrackEventCategory;
  module: TrackEventModule;
}

export interface TrackPageDef {
  key: string;
  label: string;
  pageType: TrackPageType;
}

export const PAGE_DICT: Record<string, TrackPageDef> = {
  // 4 Tabs
  tab_ratings: { key: 'tab_ratings', label: '评分', pageType: 'tab' },
  tab_leaderboard: { key: 'tab_leaderboard', label: '热度榜', pageType: 'tab' },
  tab_rooms: { key: 'tab_rooms', label: '约球房', pageType: 'tab' },
  tab_profile: { key: 'tab_profile', label: '我的', pageType: 'tab' },

  // Sheets / Modals
  sheet_player_detail: { key: 'sheet_player_detail', label: '球员详情', pageType: 'sheet' },
  sheet_rate_comment: { key: 'sheet_rate_comment', label: '评分与评论弹窗', pageType: 'sheet' },
  sheet_postmatch_rate: { key: 'sheet_postmatch_rate', label: '赛后互评弹窗', pageType: 'sheet' },
  sheet_user_activity: { key: 'sheet_user_activity', label: '个人活动记录', pageType: 'sheet' },
  sheet_notifications: { key: 'sheet_notifications', label: '消息提醒', pageType: 'sheet' },
  sheet_auth: { key: 'sheet_auth', label: '登录注册弹窗', pageType: 'sheet' },
  sheet_edit_profile: { key: 'sheet_edit_profile', label: '编辑资料弹窗', pageType: 'sheet' },
  sheet_ai_chat: { key: 'sheet_ai_chat', label: 'AI 球探对话', pageType: 'sheet' },
  sheet_player_poster: { key: 'sheet_player_poster', label: '球员海报弹窗', pageType: 'sheet' },
  sheet_comment_poster: { key: 'sheet_comment_poster', label: '亮回复海报弹窗', pageType: 'sheet' },
  sheet_room_create: { key: 'sheet_room_create', label: '创建房间弹窗', pageType: 'sheet' },
  sheet_room_records: { key: 'sheet_room_records', label: '球局记录弹窗', pageType: 'sheet' },
  sheet_room_invite: { key: 'sheet_room_invite', label: '邀请球手弹窗', pageType: 'sheet' },
  sheet_invite_link: { key: 'sheet_invite_link', label: '约球邀请弹窗', pageType: 'sheet' },
  sheet_dining_invite: { key: 'sheet_dining_invite', label: '饭局邀请弹窗', pageType: 'sheet' },
  sheet_install_guide: { key: 'sheet_install_guide', label: '桌面安装指引弹窗', pageType: 'sheet' },
  sheet_highlight_composer: { key: 'sheet_highlight_composer', label: '发布集锦锐评弹窗', pageType: 'sheet' },
  sheet_highlight_detail: { key: 'sheet_highlight_detail', label: '集锦详情与评论弹窗', pageType: 'sheet' },
  sheet_highlight_viewer: { key: 'sheet_highlight_viewer', label: '集锦全屏预览', pageType: 'sheet' },
  sheet_highlight_poster: { key: 'sheet_highlight_poster', label: '集锦分享海报弹窗', pageType: 'sheet' },

  // Super Admin Pages
  admin_home: { key: 'admin_home', label: '超管工作台', pageType: 'admin' },
  admin_users: { key: 'admin_users', label: '成员管理', pageType: 'admin' },
  admin_ai: { key: 'admin_ai', label: 'AI 中心', pageType: 'admin' },
  admin_ai_model: { key: 'admin_ai_model', label: '模型与密钥', pageType: 'admin' },
  admin_ai_daily_tags: { key: 'admin_ai_daily_tags', label: '每日热词', pageType: 'admin' },
  admin_ai_quality: { key: 'admin_ai_quality', label: '内容质量与风控', pageType: 'admin' },
  admin_ai_usage: { key: 'admin_ai_usage', label: 'AI 用量统计', pageType: 'admin' },
  admin_ai_logs: { key: 'admin_ai_logs', label: 'AI 调用日志', pageType: 'admin' },
  admin_ai_quota: { key: 'admin_ai_quota', label: '配额与计价', pageType: 'admin' },
  admin_analytics_overview: { key: 'admin_analytics_overview', label: '数据概览', pageType: 'admin' },
  admin_analytics_pages: { key: 'admin_analytics_pages', label: '页面分析', pageType: 'admin' },
  admin_analytics_features: { key: 'admin_analytics_features', label: '点击与功能', pageType: 'admin' },
  admin_analytics_retention: { key: 'admin_analytics_retention', label: '用户留存', pageType: 'admin' },
  admin_analytics_env: { key: 'admin_analytics_env', label: '运行环境', pageType: 'admin' },
};

export const EVENT_DICT: Record<string, TrackEventDef> = {
  // 页面/生命周期 (page)
  session_start: { name: 'session_start', label: '会话开始', category: 'page', module: 'page' },
  page_view: { name: 'page_view', label: '页面浏览', category: 'page', module: 'page' },
  page_leave: { name: 'page_leave', label: '页面离开', category: 'page', module: 'page' },

  // 声明式点击 (click)
  click_tab_ratings: { name: 'click_tab_ratings', label: '点击评分Tab', category: 'click', module: 'click' },
  click_tab_leaderboard: { name: 'click_tab_leaderboard', label: '点击热度榜Tab', category: 'click', module: 'click' },
  click_tab_rooms: { name: 'click_tab_rooms', label: '点击约球房Tab', category: 'click', module: 'click' },
  click_tab_profile: { name: 'click_tab_profile', label: '点击我的Tab', category: 'click', module: 'click' },
  click_header_ai: { name: 'click_header_ai', label: '点击顶部AI入口', category: 'click', module: 'click' },
  click_header_notifications: { name: 'click_header_notifications', label: '点击顶部消息铃铛', category: 'click', module: 'click' },
  click_rooms_create_open: { name: 'click_rooms_create_open', label: '点击创建房间按钮', category: 'click', module: 'click' },
  click_rooms_records_open: { name: 'click_rooms_records_open', label: '点击球局记录按钮', category: 'click', module: 'click' },
  click_player_card: { name: 'click_player_card', label: '点击球员卡片', category: 'click', module: 'click' },
  click_player_poster_open: { name: 'click_player_poster_open', label: '点击球员海报按钮', category: 'click', module: 'click' },
  click_comment_poster_open: { name: 'click_comment_poster_open', label: '点击亮回复海报按钮', category: 'click', module: 'click' },
  click_pwa_banner_action: { name: 'click_pwa_banner_action', label: '点击桌面引导条按钮', category: 'click', module: 'click' },
  click_pwa_banner_dismiss: { name: 'click_pwa_banner_dismiss', label: '关闭桌面引导条', category: 'click', module: 'click' },
  click_auth_login_open: { name: 'click_auth_login_open', label: '点击登录入口', category: 'click', module: 'click' },
  click_auth_register_open: { name: 'click_auth_register_open', label: '点击注册入口', category: 'click', module: 'click' },
  click_profile_edit_open: { name: 'click_profile_edit_open', label: '点击编辑资料按钮', category: 'click', module: 'click' },
  click_postmatch_rate_open: { name: 'click_postmatch_rate_open', label: '点击赛后互评按钮', category: 'click', module: 'click' },
  click_room_invite_open: { name: 'click_room_invite_open', label: '点击邀请球手按钮', category: 'click', module: 'click' },
  click_quick_comment_open: { name: 'click_quick_comment_open', label: '点击快捷评论按钮', category: 'click', module: 'click' },

  // 评分 (rating)
  rating_star_submit: { name: 'rating_star_submit', label: '提交星级评分', category: 'feature', module: 'rating' },
  rating_star_revoke: { name: 'rating_star_revoke', label: '撤销评分', category: 'feature', module: 'rating' },
  rating_comment_submit: { name: 'rating_comment_submit', label: '发布热评', category: 'feature', module: 'rating' },
  rating_comment_like: { name: 'rating_comment_like', label: '点赞热评/回复', category: 'feature', module: 'rating' },
  rating_reply_submit: { name: 'rating_reply_submit', label: '发表回复', category: 'feature', module: 'rating' },
  rating_quicktag_use: { name: 'rating_quicktag_use', label: '使用快捷热词', category: 'feature', module: 'rating' },
  rating_prompt_use: { name: 'rating_prompt_use', label: '点击首评引导词', category: 'feature', module: 'rating' },

  // 约球房 (room)
  room_create: { name: 'room_create', label: '创建约球房', category: 'feature', module: 'room' },
  room_join: { name: 'room_join', label: '加入约球房', category: 'feature', module: 'room' },
  room_leave: { name: 'room_leave', label: '离开约球房', category: 'feature', module: 'room' },
  room_invite_send: { name: 'room_invite_send', label: '发送约球邀请', category: 'feature', module: 'room' },
  room_score_update: { name: 'room_score_update', label: '更新球局比分', category: 'feature', module: 'room' },
  room_captain_set: { name: 'room_captain_set', label: '设置球局队长', category: 'feature', module: 'room' },
  room_postmatch_rate: { name: 'room_postmatch_rate', label: '赛后批量互评', category: 'feature', module: 'room' },

  // 饭局 (dining)
  dining_create: { name: 'dining_create', label: '发起饭局', category: 'feature', module: 'dining' },
  dining_invite_open: { name: 'dining_invite_open', label: '打开饭局邀请', category: 'feature', module: 'dining' },
  dining_join: { name: 'dining_join', label: '加入饭局', category: 'feature', module: 'dining' },

  // AI (ai)
  ai_chat_open: { name: 'ai_chat_open', label: '打开AI对话', category: 'feature', module: 'ai' },
  ai_message_send: { name: 'ai_message_send', label: '发送AI消息', category: 'feature', module: 'ai' },
  ai_suggestion_use: { name: 'ai_suggestion_use', label: '使用猜你想问', category: 'feature', module: 'ai' },
  ai_bubble_click: { name: 'ai_bubble_click', label: '点击AI气泡入口', category: 'feature', module: 'ai' },
  ai_leaderboard_digest_click: {
    name: 'ai_leaderboard_digest_click',
    label: '点击榜单AI锐评',
    category: 'feature',
    module: 'ai',
  },
  ai_player_scout_open: {
    name: 'ai_player_scout_open',
    label: '详情页唤起AI球探',
    category: 'feature',
    module: 'ai',
  },
  ai_comment_assist_open: {
    name: 'ai_comment_assist_open',
    label: '触发AI帮写短评',
    category: 'feature',
    module: 'ai',
  },
  ai_comment_assist_pick: {
    name: 'ai_comment_assist_pick',
    label: '采纳AI帮写短评',
    category: 'feature',
    module: 'ai',
  },
  ai_comment_assist_refresh: {
    name: 'ai_comment_assist_refresh',
    label: '换一批AI帮写短评',
    category: 'feature',
    module: 'ai',
  },
  ai_comment_assist_submit: {
    name: 'ai_comment_assist_submit',
    label: '提交AI帮写短评',
    category: 'feature',
    module: 'ai',
  },

  // 海报 (poster)
  poster_player_generate: { name: 'poster_player_generate', label: '生成球员海报', category: 'feature', module: 'poster' },
  poster_comment_generate: { name: 'poster_comment_generate', label: '生成亮回复海报', category: 'feature', module: 'poster' },
  poster_save: { name: 'poster_save', label: '保存海报', category: 'feature', module: 'poster' },
  poster_share: { name: 'poster_share', label: '分享海报', category: 'feature', module: 'poster' },

  // 账号与增长 (auth)
  auth_register: { name: 'auth_register', label: '账号注册', category: 'feature', module: 'auth' },
  auth_login: { name: 'auth_login', label: '账号登录', category: 'feature', module: 'auth' },
  auth_logout: { name: 'auth_logout', label: '退出登录', category: 'feature', module: 'auth' },
  profile_edit: { name: 'profile_edit', label: '修改个人资料', category: 'feature', module: 'auth' },
  avatar_upload: { name: 'avatar_upload', label: '上传自定义头像', category: 'feature', module: 'auth' },
  pwa_guide_expose: { name: 'pwa_guide_expose', label: '桌面安装指引曝光', category: 'feature', module: 'auth' },
  pwa_install: { name: 'pwa_install', label: '安装PWA到桌面', category: 'feature', module: 'auth' },

  // 其他 (other)
  player_search: { name: 'player_search', label: '搜索球员', category: 'feature', module: 'other' },
  leaderboard_dimension_switch: { name: 'leaderboard_dimension_switch', label: '切换排行榜维度', category: 'feature', module: 'other' },
  leaderboard_rank_toggle: { name: 'leaderboard_rank_toggle', label: '热度榜高分榜互切', category: 'feature', module: 'other' },
  leaderboard_award_click: {
    name: 'leaderboard_award_click',
    label: '点击荣誉看板卡片',
    category: 'feature',
    module: 'other',
  },
  archive_view: { name: 'archive_view', label: '查看往期周榜', category: 'feature', module: 'other' },
  notification_open: { name: 'notification_open', label: '打开消息提醒', category: 'feature', module: 'other' },
  highlight_post_create: { name: 'highlight_post_create', label: '发布集锦锐评', category: 'feature', module: 'other' },
  highlight_post_edit: { name: 'highlight_post_edit', label: '修改集锦锐评', category: 'feature', module: 'other' },
  highlight_post_like: { name: 'highlight_post_like', label: '亮了集锦锐评', category: 'feature', module: 'other' },
  highlight_comment_create: { name: 'highlight_comment_create', label: '评论集锦锐评', category: 'feature', module: 'other' },
  highlight_reply_create: { name: 'highlight_reply_create', label: '回复集锦评论', category: 'feature', module: 'other' },
  highlight_share: { name: 'highlight_share', label: '分享集锦锐评', category: 'feature', module: 'other' },
  highlight_viewer_open: { name: 'highlight_viewer_open', label: '打开集锦全屏预览', category: 'feature', module: 'other' },
  highlight_pin_toggle: { name: 'highlight_pin_toggle', label: '置顶/取消置顶集锦', category: 'feature', module: 'other' },
};

export const TRACK_MODULE_LABELS: Record<TrackEventModule, string> = {
  page: '页面访问',
  click: '点击交互',
  rating: '评分与热评',
  room: '约球房',
  dining: '饭局',
  ai: 'AI 球探',
  poster: '海报分享',
  auth: '账号与增长',
  other: '其他功能',
};

export const TRACK_ROLE_FILTER_OPTIONS: Array<{ value: TrackRoleFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'player', label: '球员' },
  { value: 'spectator', label: '观众' },
  { value: 'admin', label: '管理员' },
  { value: 'anonymous', label: '未登录' },
];

export function isRegisteredEvent(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(EVENT_DICT, name);
}

export function getEventDef(name: string): TrackEventDef | undefined {
  return isRegisteredEvent(name) ? EVENT_DICT[name] : undefined;
}

export function getPageLabel(page: string): string {
  if (Object.prototype.hasOwnProperty.call(PAGE_DICT, page)) {
    return PAGE_DICT[page].label;
  }
  const trimmed = page?.trim();
  return trimmed || '未知页面';
}

export function getPageType(page: string): TrackPageType {
  if (Object.prototype.hasOwnProperty.call(PAGE_DICT, page)) {
    return PAGE_DICT[page].pageType;
  }
  if (page.startsWith('admin_')) return 'admin';
  if (page.startsWith('sheet_')) return 'sheet';
  return 'tab';
}

export function isAdminPage(page: string | null | undefined): boolean {
  if (typeof page !== 'string') return false;
  const trimmed = page.trim();
  if (!trimmed) return false;
  return getPageType(trimmed) === 'admin';
}

const AI_ENTRY_TO_PAGE: Record<string, string> = {
  rooms_header: 'tab_rooms',
  ratings_header: 'tab_ratings',
  profile_header: 'tab_profile',
  leaderboard_header: 'tab_leaderboard',
  leaderboard_digest: 'leaderboard_digest',
  player_detail_scout: 'player_detail_scout',
  player_detail_assist: 'player_detail_assist',
  sheet_player_detail: 'sheet_player_detail',
};

const AI_SOURCE_PAGE_LABELS: Record<string, string> = {
  tab_ratings: '评分页',
  tab_rooms: '约球房页',
  tab_profile: '我的页',
  tab_leaderboard: '热度榜页',
  sheet_player_detail: '球员详情页',
  leaderboard_digest: '榜单 AI 锐评',
  player_detail_scout: '详情页 AI 球探',
  player_detail_assist: '详情页 AI 帮写',
  legacy_header: '顶部栏（历史未分页面）',
  unknown_source: '未记录来源页',
};

export function resolveAiSourcePage(
  evt: Pick<TrackEvent, 'page' | 'referrer_page' | 'props'>,
): string {
  const props = evt.props;
  const rawSourcePage =
    typeof props?.source_page === 'string' ? props.source_page.trim() : '';
  if (rawSourcePage && rawSourcePage !== 'sheet_ai_chat' && !isAdminPage(rawSourcePage)) {
    return rawSourcePage;
  }

  const rawEntry = typeof props?.entry === 'string' ? props.entry.trim() : '';
  if (rawEntry && Object.prototype.hasOwnProperty.call(AI_ENTRY_TO_PAGE, rawEntry)) {
    return AI_ENTRY_TO_PAGE[rawEntry];
  }

  const rawPage = typeof evt.page === 'string' ? evt.page.trim() : '';
  if (rawPage && rawPage !== 'sheet_ai_chat' && !isAdminPage(rawPage)) {
    return rawPage;
  }

  const rawReferrer = typeof evt.referrer_page === 'string' ? evt.referrer_page.trim() : '';
  if (rawReferrer && rawReferrer !== 'sheet_ai_chat' && !isAdminPage(rawReferrer)) {
    return rawReferrer;
  }

  if (rawEntry === 'header') {
    return 'legacy_header';
  }

  return 'unknown_source';
}

export function getAiSourcePageLabel(pageKey: string): string {
  const trimmed = pageKey?.trim() ?? '';
  if (!trimmed) return AI_SOURCE_PAGE_LABELS.unknown_source;
  if (Object.prototype.hasOwnProperty.call(AI_SOURCE_PAGE_LABELS, trimmed)) {
    return AI_SOURCE_PAGE_LABELS[trimmed];
  }
  return getPageLabel(trimmed);
}

export function matchesRoleFilter(role: TrackRole, filter: TrackRoleFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'admin') return role === 'admin' || role === 'super_admin';
  return role === filter;
}
