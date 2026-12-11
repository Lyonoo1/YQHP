import { getShanghaiDateParts, shiftShanghaiPeriod } from './aiAnalytics';
import {
  getAiSourcePageLabel,
  getEventDef,
  getPageLabel,
  getPageType,
  isAdminPage,
  matchesRoleFilter,
  resolveAiSourcePage,
  TRACK_MODULE_LABELS,
  type TrackEvent,
  type TrackEventModule,
  type TrackPeriod,
  type TrackRole,
  type TrackRoleFilter,
} from './trackEvents';
import type {
  AnalyticsAiMemberItem,
  AnalyticsAiMemberPageItem,
  AnalyticsAiSceneStats,
  AnalyticsAiScoutBreakdown,
  AnalyticsAiSourcePageItem,
  AnalyticsDistributionItem,
  AnalyticsEnvResponse,
  AnalyticsFeatureItem,
  AnalyticsFeatureModuleGroup,
  AnalyticsFeaturesResponse,
  AnalyticsLikeSurfaceBreakdown,
  AnalyticsMemberFeatureItem,
  AnalyticsMemberItem,
  AnalyticsMemberPageItem,
  AnalyticsMemberProfile,
  AnalyticsMembersResponse,
  AnalyticsOverviewResponse,
  AnalyticsOverviewTrendPoint,
  AnalyticsPageItem,
  AnalyticsPagesResponse,
  AnalyticsRetentionCohortRow,
  AnalyticsRetentionResponse,
} from './types';

export const DAILY_SNAPSHOT_VERSION = 2;
export const MAX_STAY_DURATION_MS = 30 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

const ALL_TRACK_ROLES: TrackRole[] = [
  'super_admin',
  'admin',
  'player',
  'spectator',
  'anonymous',
];

export interface PageDayBucket {
  pv: number;
  deviceIds: string[];
  totalDurationMs: number;
  durationCount: number;
  entrySessions: number;
  bounceSessions: number;
  referrers: Record<string, number>;
}

export interface EventCountBucket {
  count: number;
  actorIds: string[];
}

export interface AiSourcePageDayBucket {
  clicks: number;
  opens: number;
  messages: number;
  suggestions: number;
  actorIds: string[];
}

export interface MemberPageDayBucket {
  pv: number;
  totalDurationMs: number;
  durationCount: number;
}

export interface MemberAiPageDayBucket {
  clicks: number;
  opens: number;
  messages: number;
  suggestions: number;
}

export interface MemberDayBucket {
  isAnonymous: boolean;
  userId?: string;
  role: TrackRole;
  deviceIds: string[];
  pv: number;
  sessionCount: number;
  totalDurationMs: number;
  durationCount: number;
  clickCount: number;
  featureCount: number;
  pages: Record<string, MemberPageDayBucket>;
  clicks: Record<string, number>;
  features: Record<string, number>;
  aiByPage: Record<string, MemberAiPageDayBucket>;
}

export interface DeviceEnvRecord {
  standalone: boolean;
  os: string;
  browser: string;
  in_wechat: boolean;
  viewport: string;
}

export interface RoleDayBucket {
  pv: number;
  deviceIds: string[];
  userIds: string[];
  actorIds: string[];
  newDeviceIds: string[];
  sessionCount: number;
  bounceSessionCount: number;
  totalDurationMs: number;
  durationCount: number;
  pages: Record<string, PageDayBucket>;
  clicks: Record<string, EventCountBucket>;
  features: Record<string, EventCountBucket>;
  deviceEnvs: Record<string, DeviceEnvRecord>;
  aiBySourcePage?: Record<string, AiSourcePageDayBucket>;
  members?: Record<string, MemberDayBucket>;
  likeSurfaces?: AnalyticsLikeSurfaceBreakdown;
}

export interface DailyAnalyticsSnapshot {
  version: 1 | 2;
  dateKey: string;
  updatedAt: string;
  byRole: Partial<Record<TrackRole, RoleDayBucket>>;
}

export interface BuildTrackAnalyticsInput {
  snapshots: DailyAnalyticsSnapshot[];
  period: TrackPeriod;
  offset: number;
  role: TrackRoleFilter;
  trackingEnabled: boolean;
  nowMs?: number;
  memberProfiles?: Record<string, AnalyticsMemberProfile>;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function clampRate(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, Math.round(value * 10_000) / 10_000));
}

function calcPercent(count: number, total: number): number {
  if (total <= 0 || count <= 0) return 0;
  return Math.round((count / total) * 1000) / 10;
}

function parseDateKeyUtcMs(dateKey: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }
  return Date.UTC(year, month - 1, day);
}

export function getShanghaiDateKey(ts: number = Date.now()): string {
  return getShanghaiDateParts(ts).dateKey;
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const utcMs = parseDateKeyUtcMs(dateKey);
  if (utcMs === null) return dateKey;
  const shifted = new Date(utcMs + deltaDays * DAY_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

function getMonthEndDateKey(year: number, month: number): string {
  const lastDayDate = new Date(Date.UTC(year, month, 0));
  return `${lastDayDate.getUTCFullYear()}-${pad2(lastDayDate.getUTCMonth() + 1)}-${pad2(lastDayDate.getUTCDate())}`;
}

function normalizeRole(role: unknown): TrackRole {
  if (
    role === 'super_admin' ||
    role === 'admin' ||
    role === 'player' ||
    role === 'spectator' ||
    role === 'anonymous'
  ) {
    return role;
  }
  return 'anonymous';
}

function sanitizeDurationMs(props?: Record<string, string | number | boolean>): number | null {
  if (!props) return null;
  const raw = props.duration_ms ?? props.durationMs;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
    return null;
  }
  return Math.min(MAX_STAY_DURATION_MS, Math.max(0, Math.round(raw)));
}

export function aggregateDayEvents(
  dateKey: string,
  events: TrackEvent[],
  deviceFirstSeen: Record<string, string>,
): DailyAnalyticsSnapshot {
  const byRoleEvents = new Map<TrackRole, TrackEvent[]>();

  const indexedEvents = events
    .filter((evt) => evt && Number.isFinite(evt.ts) && getShanghaiDateParts(evt.ts).dateKey === dateKey)
    .map((evt, idx) => ({ evt, idx }))
    .sort((a, b) => a.evt.ts - b.evt.ts || a.idx - b.idx);

  for (const { evt } of indexedEvents) {
    const role = normalizeRole(evt.role);
    let list = byRoleEvents.get(role);
    if (!list) {
      list = [];
      byRoleEvents.set(role, list);
    }
    list.push(evt);
  }

  const byRole: Partial<Record<TrackRole, RoleDayBucket>> = {};

  for (const [role, roleEvents] of byRoleEvents.entries()) {
    let pv = 0;
    const deviceIdSet = new Set<string>();
    const userIdSet = new Set<string>();
    const actorIdSet = new Set<string>();
    const newDeviceIdSet = new Set<string>();
    let totalDurationMs = 0;
    let durationCount = 0;

    const sessionsMap = new Map<string, { pvCount: number; entryPage: string | null }>();
    const pageMap = new Map<
      string,
      {
        pv: number;
        deviceIdSet: Set<string>;
        totalDurationMs: number;
        durationCount: number;
        entrySessions: number;
        bounceSessions: number;
        referrers: Record<string, number>;
      }
    >();
    const clicksMap = new Map<string, { count: number; actorIdSet: Set<string> }>();
    const featuresMap = new Map<string, { count: number; actorIdSet: Set<string> }>();
    const aiBySourcePageMap = new Map<
      string,
      {
        clicks: number;
        opens: number;
        messages: number;
        suggestions: number;
        actorIdSet: Set<string>;
      }
    >();
    const membersMap = new Map<
      string,
      {
        isAnonymous: boolean;
        userId?: string;
        role: TrackRole;
        deviceIdSet: Set<string>;
        sessionIdSet: Set<string>;
        pv: number;
        totalDurationMs: number;
        durationCount: number;
        clickCount: number;
        featureCount: number;
        pages: Record<string, MemberPageDayBucket>;
        clicks: Record<string, number>;
        features: Record<string, number>;
        aiByPage: Record<string, MemberAiPageDayBucket>;
      }
    >();
    const lastAiSourceBySession = new Map<string, string>();
    const deviceEnvs: Record<string, DeviceEnvRecord> = {};
    const likeSurfaces: AnalyticsLikeSurfaceBreakdown = {
      feed: 0,
      detail: 0,
      detail_dbltap: 0,
      other: 0,
    };

    const ensurePage = (pageKey: string) => {
      let entry = pageMap.get(pageKey);
      if (!entry) {
        entry = {
          pv: 0,
          deviceIdSet: new Set<string>(),
          totalDurationMs: 0,
          durationCount: 0,
          entrySessions: 0,
          bounceSessions: 0,
          referrers: {},
        };
        pageMap.set(pageKey, entry);
      }
      return entry;
    };

    const ensureAiSource = (pageKey: string) => {
      let entry = aiBySourcePageMap.get(pageKey);
      if (!entry) {
        entry = {
          clicks: 0,
          opens: 0,
          messages: 0,
          suggestions: 0,
          actorIdSet: new Set<string>(),
        };
        aiBySourcePageMap.set(pageKey, entry);
      }
      return entry;
    };

    const ensureMember = (userId: string) => {
      const isAnonymous = !userId;
      const memberKey = isAnonymous ? 'anonymous' : `u:${userId}`;
      let entry = membersMap.get(memberKey);
      if (!entry) {
        entry = {
          isAnonymous,
          ...(isAnonymous ? {} : { userId }),
          role: isAnonymous ? 'anonymous' : role,
          deviceIdSet: new Set<string>(),
          sessionIdSet: new Set<string>(),
          pv: 0,
          totalDurationMs: 0,
          durationCount: 0,
          clickCount: 0,
          featureCount: 0,
          pages: {},
          clicks: {},
          features: {},
          aiByPage: {},
        };
        membersMap.set(memberKey, entry);
      }
      return entry;
    };

    const ensureMemberAiPage = (
      member: { aiByPage: Record<string, MemberAiPageDayBucket> },
      pageKey: string,
    ) => {
      let entry = member.aiByPage[pageKey];
      if (!entry) {
        entry = { clicks: 0, opens: 0, messages: 0, suggestions: 0 };
        member.aiByPage[pageKey] = entry;
      }
      return entry;
    };

    for (const evt of roleEvents) {
      const page = typeof evt.page === 'string' ? evt.page.trim() : '';

      // Super admin management pages are excluded from tracking analytics
      if (
        (evt.event === 'page_view' || evt.event === 'page_leave' || evt.event === 'session_start') &&
        isAdminPage(page)
      ) {
        continue;
      }

      const deviceId = typeof evt.device_id === 'string' ? evt.device_id.trim() : '';
      const userId = typeof evt.user_id === 'string' ? evt.user_id.trim() : '';
      const sessionId = typeof evt.session_id === 'string' ? evt.session_id.trim() : '';
      const actorId = userId ? `u:${userId}` : deviceId ? `d:${deviceId}` : '';

      if (deviceId) {
        deviceIdSet.add(deviceId);
        if (deviceFirstSeen[deviceId] === dateKey) {
          newDeviceIdSet.add(deviceId);
        }
        if (evt.env) {
          deviceEnvs[deviceId] = {
            standalone: Boolean(evt.env.standalone),
            os: typeof evt.env.os === 'string' ? evt.env.os : '',
            browser: typeof evt.env.browser === 'string' ? evt.env.browser : '',
            in_wechat: Boolean(evt.env.in_wechat),
            viewport: typeof evt.env.viewport === 'string' ? evt.env.viewport : '',
          };
        }
      }
      if (userId) {
        userIdSet.add(userId);
      }
      if (actorId) {
        actorIdSet.add(actorId);
      }

      if (sessionId && !sessionsMap.has(sessionId)) {
        sessionsMap.set(sessionId, { pvCount: 0, entryPage: null });
      }

      const member = actorId ? ensureMember(userId) : null;
      if (member) {
        if (deviceId) member.deviceIdSet.add(deviceId);
        if (sessionId) member.sessionIdSet.add(sessionId);
      }

      if (evt.event === 'page_view') {
        pv += 1;
        if (page) {
          const p = ensurePage(page);
          p.pv += 1;
          if (deviceId) {
            p.deviceIdSet.add(deviceId);
          }
          const referrer = typeof evt.referrer_page === 'string' ? evt.referrer_page.trim() : '';
          if (referrer && referrer !== page && !isAdminPage(referrer)) {
            p.referrers[referrer] = (p.referrers[referrer] ?? 0) + 1;
          }
          if (member) {
            member.pv += 1;
            const mp =
              member.pages[page] ??
              (member.pages[page] = { pv: 0, totalDurationMs: 0, durationCount: 0 });
            mp.pv += 1;
          }
        } else if (member) {
          member.pv += 1;
        }
        if (sessionId) {
          const sess = sessionsMap.get(sessionId)!;
          sess.pvCount += 1;
          if (!sess.entryPage && page) {
            sess.entryPage = page;
          }
        }
        continue;
      }

      if (evt.event === 'page_leave') {
        const dur = sanitizeDurationMs(evt.props);
        if (dur !== null) {
          totalDurationMs += dur;
          durationCount += 1;
          if (page) {
            const p = ensurePage(page);
            p.totalDurationMs += dur;
            p.durationCount += 1;
          }
          if (member) {
            member.totalDurationMs += dur;
            member.durationCount += 1;
            if (page) {
              const mp =
                member.pages[page] ??
                (member.pages[page] = { pv: 0, totalDurationMs: 0, durationCount: 0 });
              mp.totalDurationMs += dur;
              mp.durationCount += 1;
            }
          }
        }
        continue;
      }

      const def = getEventDef(evt.event);
      if (!def) continue;

      const aiContextKey = sessionId || actorId;

      if (def.category === 'click') {
        let bucket = clicksMap.get(evt.event);
        if (!bucket) {
          bucket = { count: 0, actorIdSet: new Set<string>() };
          clicksMap.set(evt.event, bucket);
        }
        bucket.count += 1;
        if (actorId) {
          bucket.actorIdSet.add(actorId);
        }
        if (member) {
          member.clickCount += 1;
          member.clicks[evt.event] = (member.clicks[evt.event] ?? 0) + 1;
        }
        if (evt.event === 'click_header_ai' && aiContextKey) {
          const resolved = resolveAiSourcePage(evt);
          if (resolved !== 'unknown_source' && resolved !== 'legacy_header') {
            lastAiSourceBySession.set(aiContextKey, resolved);
          }
        }
      } else if (def.category === 'feature') {
        let bucket = featuresMap.get(evt.event);
        if (!bucket) {
          bucket = { count: 0, actorIdSet: new Set<string>() };
          featuresMap.set(evt.event, bucket);
        }
        bucket.count += 1;
        if (actorId) {
          bucket.actorIdSet.add(actorId);
        }
        if (member) {
          member.featureCount += 1;
          member.features[evt.event] = (member.features[evt.event] ?? 0) + 1;
        }

        if (evt.event === 'rating_comment_like') {
          const rawSurface =
            typeof evt.props?.surface === 'string' ? evt.props.surface.trim() : '';
          if (rawSurface === 'feed') {
            likeSurfaces.feed += 1;
          } else if (rawSurface === 'detail') {
            likeSurfaces.detail += 1;
          } else if (rawSurface === 'detail_dbltap') {
            likeSurfaces.detail_dbltap += 1;
          } else {
            likeSurfaces.other += 1;
          }
        }

        const isChatAiEvent =
          evt.event === 'ai_bubble_click' ||
          evt.event === 'ai_chat_open' ||
          evt.event === 'ai_message_send' ||
          evt.event === 'ai_suggestion_use' ||
          evt.event === 'ai_leaderboard_digest_click' ||
          evt.event === 'ai_player_scout_open';
        const isAssistAiEvent =
          evt.event === 'ai_comment_assist_open' ||
          evt.event === 'ai_comment_assist_pick';

        if (isChatAiEvent || isAssistAiEvent) {
          const defaultSceneSource =
            evt.event === 'ai_leaderboard_digest_click'
              ? 'leaderboard_digest'
              : evt.event === 'ai_player_scout_open'
                ? 'player_detail_scout'
                : isAssistAiEvent
                  ? 'player_detail_assist'
                  : null;
          const rawSourcePage =
            typeof evt.props?.source_page === 'string' ? evt.props.source_page.trim() : '';
          const hasExplicitSource = Boolean(
            rawSourcePage && rawSourcePage !== 'sheet_ai_chat' && !isAdminPage(rawSourcePage),
          );
          const rawEntry = typeof evt.props?.entry === 'string' ? evt.props.entry.trim() : '';

          let sourcePage: string;
          if (defaultSceneSource && !hasExplicitSource && !rawEntry) {
            sourcePage = defaultSceneSource;
          } else {
            sourcePage = resolveAiSourcePage(evt);
            if (
              defaultSceneSource &&
              (sourcePage === 'unknown_source' || sourcePage === 'legacy_header')
            ) {
              sourcePage = defaultSceneSource;
            }
          }

          if (
            isChatAiEvent &&
            (sourcePage === 'unknown_source' || sourcePage === 'legacy_header') &&
            aiContextKey &&
            lastAiSourceBySession.has(aiContextKey)
          ) {
            sourcePage = lastAiSourceBySession.get(aiContextKey)!;
          } else if (
            isChatAiEvent &&
            sourcePage !== 'unknown_source' &&
            sourcePage !== 'legacy_header' &&
            aiContextKey
          ) {
            lastAiSourceBySession.set(aiContextKey, sourcePage);
          }

          const aiSrc = ensureAiSource(sourcePage);
          if (actorId) {
            aiSrc.actorIdSet.add(actorId);
          }
          const memberAi = member ? ensureMemberAiPage(member, sourcePage) : null;

          if (
            evt.event === 'ai_bubble_click' ||
            evt.event === 'ai_leaderboard_digest_click' ||
            evt.event === 'ai_player_scout_open' ||
            evt.event === 'ai_comment_assist_open'
          ) {
            aiSrc.clicks += 1;
            if (memberAi) memberAi.clicks += 1;
          } else if (evt.event === 'ai_chat_open') {
            aiSrc.opens += 1;
            if (memberAi) memberAi.opens += 1;
          } else if (evt.event === 'ai_message_send') {
            aiSrc.messages += 1;
            if (memberAi) memberAi.messages += 1;
          } else if (
            evt.event === 'ai_suggestion_use' ||
            evt.event === 'ai_comment_assist_pick'
          ) {
            aiSrc.suggestions += 1;
            if (memberAi) memberAi.suggestions += 1;
          }
        }
      }
    }

    let bounceSessionCount = 0;
    for (const sess of sessionsMap.values()) {
      if (sess.pvCount === 1) {
        bounceSessionCount += 1;
      }
      if (sess.entryPage) {
        const entryP = ensurePage(sess.entryPage);
        entryP.entrySessions += 1;
        if (sess.pvCount === 1) {
          entryP.bounceSessions += 1;
        }
      }
    }

    const pages: Record<string, PageDayBucket> = {};
    for (const [pageKey, p] of pageMap.entries()) {
      pages[pageKey] = {
        pv: p.pv,
        deviceIds: Array.from(p.deviceIdSet),
        totalDurationMs: p.totalDurationMs,
        durationCount: p.durationCount,
        entrySessions: p.entrySessions,
        bounceSessions: p.bounceSessions,
        referrers: p.referrers,
      };
    }

    const clicks: Record<string, EventCountBucket> = {};
    for (const [eventKey, c] of clicksMap.entries()) {
      clicks[eventKey] = {
        count: c.count,
        actorIds: Array.from(c.actorIdSet),
      };
    }

    const features: Record<string, EventCountBucket> = {};
    for (const [eventKey, f] of featuresMap.entries()) {
      features[eventKey] = {
        count: f.count,
        actorIds: Array.from(f.actorIdSet),
      };
    }

    const aiBySourcePage: Record<string, AiSourcePageDayBucket> = {};
    for (const [pageKey, a] of aiBySourcePageMap.entries()) {
      aiBySourcePage[pageKey] = {
        clicks: a.clicks,
        opens: a.opens,
        messages: a.messages,
        suggestions: a.suggestions,
        actorIds: Array.from(a.actorIdSet),
      };
    }

    const members: Record<string, MemberDayBucket> = {};
    for (const [memberKey, m] of membersMap.entries()) {
      members[memberKey] = {
        isAnonymous: m.isAnonymous,
        ...(m.userId ? { userId: m.userId } : {}),
        role: m.role,
        deviceIds: Array.from(m.deviceIdSet),
        pv: m.pv,
        sessionCount: m.sessionIdSet.size,
        totalDurationMs: m.totalDurationMs,
        durationCount: m.durationCount,
        clickCount: m.clickCount,
        featureCount: m.featureCount,
        pages: m.pages,
        clicks: m.clicks,
        features: m.features,
        aiByPage: m.aiByPage,
      };
    }

    if (
      pv === 0 &&
      deviceIdSet.size === 0 &&
      actorIdSet.size === 0 &&
      Object.keys(clicks).length === 0 &&
      Object.keys(features).length === 0
    ) {
      continue;
    }

    const hasLikeSurfaces =
      likeSurfaces.feed + likeSurfaces.detail + likeSurfaces.detail_dbltap + likeSurfaces.other > 0;

    byRole[role] = {
      pv,
      deviceIds: Array.from(deviceIdSet),
      userIds: Array.from(userIdSet),
      actorIds: Array.from(actorIdSet),
      newDeviceIds: Array.from(newDeviceIdSet),
      sessionCount: sessionsMap.size,
      bounceSessionCount,
      totalDurationMs,
      durationCount,
      pages,
      clicks,
      features,
      deviceEnvs,
      aiBySourcePage,
      members,
      ...(hasLikeSurfaces ? { likeSurfaces } : {}),
    };
  }

  return {
    version: DAILY_SNAPSHOT_VERSION,
    dateKey,
    updatedAt: new Date().toISOString(),
    byRole,
  };
}

function getMatchingRoleBuckets(
  snapshot: DailyAnalyticsSnapshot,
  roleFilter: TrackRoleFilter,
): RoleDayBucket[] {
  const buckets: RoleDayBucket[] = [];
  for (const roleKey of ALL_TRACK_ROLES) {
    if (!matchesRoleFilter(roleKey, roleFilter)) continue;
    const bucket = snapshot.byRole?.[roleKey];
    if (bucket) {
      buckets.push(bucket);
    }
  }
  return buckets;
}

function isDateKeyInPeriod(
  dateKey: string,
  period: TrackPeriod,
  parts: ReturnType<typeof getShanghaiDateParts>,
): boolean {
  if (period === 'daily') {
    return dateKey === parts.dateKey;
  }
  if (period === 'weekly') {
    return dateKey >= parts.weekStartDateKey && dateKey <= parts.weekEndDateKey;
  }
  return dateKey.slice(0, 7) === parts.monthKey;
}

function filterSnapshotsByPeriod(
  snapshots: DailyAnalyticsSnapshot[],
  period: TrackPeriod,
  parts: ReturnType<typeof getShanghaiDateParts>,
): DailyAnalyticsSnapshot[] {
  return snapshots.filter((snap) => isDateKeyInPeriod(snap.dateKey, period, parts));
}

function aggregateRoleBucketsMetrics(
  snapshots: DailyAnalyticsSnapshot[],
  roleFilter: TrackRoleFilter,
): {
  pv: number;
  uv: number;
  activeUsers: number;
  newDevices: number;
  sessionCount: number;
  bounceSessionCount: number;
  totalDurationMs: number;
  avgDurationMs: number;
  avgSessionsPerUser: number;
  bounceRate: number;
} {
  let pv = 0;
  let sessionCount = 0;
  let bounceSessionCount = 0;
  let totalDurationMs = 0;
  const deviceSet = new Set<string>();
  const actorSet = new Set<string>();
  const newDeviceSet = new Set<string>();

  for (const snap of snapshots) {
    for (const bucket of getMatchingRoleBuckets(snap, roleFilter)) {
      pv += bucket.pv;
      sessionCount += bucket.sessionCount;
      bounceSessionCount += bucket.bounceSessionCount;
      totalDurationMs += bucket.totalDurationMs;
      for (const id of bucket.deviceIds) deviceSet.add(id);
      for (const id of bucket.actorIds) actorSet.add(id);
      for (const id of bucket.newDeviceIds) newDeviceSet.add(id);
    }
  }

  const uv = deviceSet.size;
  const activeUsers = actorSet.size;
  const newDevices = newDeviceSet.size;
  const avgDurationMs = activeUsers > 0 ? Math.round(totalDurationMs / activeUsers) : 0;
  const avgSessionsPerUser =
    activeUsers > 0 ? Math.round((sessionCount / activeUsers) * 100) / 100 : 0;
  const bounceRate = sessionCount > 0 ? clampRate(bounceSessionCount / sessionCount) : 0;

  return {
    pv,
    uv,
    activeUsers,
    newDevices,
    sessionCount,
    bounceSessionCount,
    totalDurationMs,
    avgDurationMs,
    avgSessionsPerUser,
    bounceRate,
  };
}

function countUniqueActorsInDateRange(
  snapshots: DailyAnalyticsSnapshot[],
  startDateKey: string,
  endDateKey: string,
  roleFilter: TrackRoleFilter,
): number {
  const actorSet = new Set<string>();
  for (const snap of snapshots) {
    if (snap.dateKey < startDateKey || snap.dateKey > endDateKey) continue;
    for (const bucket of getMatchingRoleBuckets(snap, roleFilter)) {
      for (const id of bucket.actorIds) {
        actorSet.add(id);
      }
    }
  }
  return actorSet.size;
}

export function buildOverviewAnalytics(
  input: BuildTrackAnalyticsInput,
): AnalyticsOverviewResponse {
  const { snapshots, period, offset, role, trackingEnabled, nowMs = Date.now() } = input;
  const target = shiftShanghaiPeriod(period, offset, nowMs);
  const periodSnapshots = filterSnapshotsByPeriod(snapshots, period, target.parts);
  const agg = aggregateRoleBucketsMetrics(periodSnapshots, role);

  const todayDateKey = getShanghaiDateParts(nowMs).dateKey;
  const rawPeriodEnd =
    period === 'daily'
      ? target.parts.dateKey
      : period === 'weekly'
        ? target.parts.weekEndDateKey
        : getMonthEndDateKey(target.parts.year, target.parts.month);
  const cutoffDateKey = rawPeriodEnd < todayDateKey ? rawPeriodEnd : todayDateKey;

  const dau = countUniqueActorsInDateRange(snapshots, cutoffDateKey, cutoffDateKey, role);
  const wau = countUniqueActorsInDateRange(
    snapshots,
    addDaysToDateKey(cutoffDateKey, -6),
    cutoffDateKey,
    role,
  );
  const mau = countUniqueActorsInDateRange(
    snapshots,
    addDaysToDateKey(cutoffDateKey, -29),
    cutoffDateKey,
    role,
  );

  const trendCount = period === 'daily' ? 14 : period === 'weekly' ? 8 : 12;
  const trend: AnalyticsOverviewTrendPoint[] = [];

  for (let i = trendCount - 1; i >= 0; i -= 1) {
    const shifted = shiftShanghaiPeriod(period, offset - i, nowMs);
    let shortLabel = shifted.key;
    if (period === 'daily') {
      shortLabel = `${shifted.parts.month}/${shifted.parts.day}`;
    } else if (period === 'weekly') {
      shortLabel = `W${shifted.parts.isoWeek}`;
    } else {
      shortLabel = `${shifted.parts.month}月`;
    }
    const bucketSnaps = filterSnapshotsByPeriod(snapshots, period, shifted.parts);
    const pointAgg = aggregateRoleBucketsMetrics(bucketSnaps, role);

    trend.push({
      bucketKey: shifted.key,
      label: shifted.label,
      shortLabel,
      pv: pointAgg.pv,
      uv: pointAgg.uv,
      activeUsers: pointAgg.activeUsers,
      newDevices: pointAgg.newDevices,
      avgDurationMs: pointAgg.avgDurationMs,
      avgSessionsPerUser: pointAgg.avgSessionsPerUser,
    });
  }

  return {
    trackingEnabled,
    period,
    offset,
    periodKey: target.key,
    periodLabel: target.label,
    role,
    summary: {
      pv: agg.pv,
      uv: agg.uv,
      activeUsers: agg.activeUsers,
      newDevices: agg.newDevices,
      dau,
      wau,
      mau,
      avgDurationMs: agg.avgDurationMs,
      avgSessionsPerUser: agg.avgSessionsPerUser,
      sessionCount: agg.sessionCount,
      bounceRate: agg.bounceRate,
    },
    trend,
  };
}

export function buildPagesAnalytics(
  input: BuildTrackAnalyticsInput,
): AnalyticsPagesResponse {
  const { snapshots, period, offset, role, trackingEnabled, nowMs = Date.now() } = input;
  const target = shiftShanghaiPeriod(period, offset, nowMs);
  const periodSnapshots = filterSnapshotsByPeriod(snapshots, period, target.parts);

  let totalPv = 0;
  const totalDeviceSet = new Set<string>();
  const pageAggMap = new Map<
    string,
    {
      pv: number;
      deviceSet: Set<string>;
      totalDurationMs: number;
      durationCount: number;
      entrySessions: number;
      bounceSessions: number;
      referrers: Map<string, number>;
    }
  >();

  for (const snap of periodSnapshots) {
    for (const bucket of getMatchingRoleBuckets(snap, role)) {
      for (const [pageKey, pageBucket] of Object.entries(bucket.pages ?? {})) {
        if (isAdminPage(pageKey)) continue;
        let agg = pageAggMap.get(pageKey);
        if (!agg) {
          agg = {
            pv: 0,
            deviceSet: new Set<string>(),
            totalDurationMs: 0,
            durationCount: 0,
            entrySessions: 0,
            bounceSessions: 0,
            referrers: new Map<string, number>(),
          };
          pageAggMap.set(pageKey, agg);
        }
        agg.pv += pageBucket.pv;
        totalPv += pageBucket.pv;
        for (const id of pageBucket.deviceIds) {
          agg.deviceSet.add(id);
          totalDeviceSet.add(id);
        }
        agg.totalDurationMs += pageBucket.totalDurationMs;
        agg.durationCount += pageBucket.durationCount;
        agg.entrySessions += pageBucket.entrySessions;
        agg.bounceSessions += pageBucket.bounceSessions;

        for (const [refPage, count] of Object.entries(pageBucket.referrers ?? {})) {
          if (isAdminPage(refPage)) continue;
          agg.referrers.set(refPage, (agg.referrers.get(refPage) ?? 0) + count);
        }
      }
    }
  }

  const pages: AnalyticsPageItem[] = Array.from(pageAggMap.entries())
    .map(([page, agg]) => {
      const topReferrers = Array.from(agg.referrers.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 5)
        .map(([refPage, count]) => ({
          page: refPage,
          label: getPageLabel(refPage),
          count,
        }));

      return {
        page,
        label: getPageLabel(page),
        pageType: getPageType(page),
        pv: agg.pv,
        uv: agg.deviceSet.size,
        avgDurationMs: agg.durationCount > 0 ? Math.round(agg.totalDurationMs / agg.durationCount) : 0,
        bounceRate: agg.entrySessions > 0 ? clampRate(agg.bounceSessions / agg.entrySessions) : 0,
        topReferrers,
      };
    })
    .sort((a, b) => b.pv - a.pv || b.uv - a.uv || a.page.localeCompare(b.page));

  return {
    trackingEnabled,
    period,
    offset,
    periodKey: target.key,
    periodLabel: target.label,
    role,
    totalPv,
    totalUv: totalDeviceSet.size,
    pages,
  };
}

function resolveMemberDisplay(
  isAnonymous: boolean,
  userId: string | undefined,
  fallbackRole: TrackRole,
  memberProfiles?: Record<string, AnalyticsMemberProfile>,
): {
  nickname: string;
  account: string;
  jerseyNumber: string;
  avatarBg?: string;
  avatarPreset?: string;
  role: TrackRole;
  disabled?: boolean;
} {
  if (isAnonymous || !userId) {
    return {
      nickname: '未登录访客',
      account: '',
      jerseyNumber: '',
      role: 'anonymous',
    };
  }
  const profile = memberProfiles?.[userId];
  if (profile) {
    return {
      nickname: profile.nickname,
      account: profile.account,
      jerseyNumber: profile.jerseyNumber,
      ...(profile.avatarBg ? { avatarBg: profile.avatarBg } : {}),
      ...(profile.avatarPreset ? { avatarPreset: profile.avatarPreset } : {}),
      role: profile.role,
      ...(profile.disabled ? { disabled: true } : {}),
    };
  }
  return {
    nickname: '已注销成员',
    account: '',
    jerseyNumber: '--',
    role: fallbackRole,
  };
}

function buildSortedAiMemberPages(
  aiByPage: Map<string, MemberAiPageDayBucket>,
): AnalyticsAiMemberPageItem[] {
  return Array.from(aiByPage.entries())
    .map(([page, stat]) => ({
      page,
      label: getAiSourcePageLabel(page),
      clicks: stat.clicks,
      opens: stat.opens,
      messages: stat.messages,
      suggestions: stat.suggestions,
    }))
    .filter((item) => item.clicks + item.opens + item.messages + item.suggestions > 0)
    .sort(
      (a, b) =>
        b.clicks - a.clicks ||
        b.messages - a.messages ||
        b.opens - a.opens ||
        b.suggestions - a.suggestions ||
        a.page.localeCompare(b.page),
    );
}

export function buildFeaturesAnalytics(
  input: BuildTrackAnalyticsInput,
): AnalyticsFeaturesResponse {
  const {
    snapshots,
    period,
    offset,
    role,
    trackingEnabled,
    nowMs = Date.now(),
    memberProfiles,
  } = input;
  const target = shiftShanghaiPeriod(period, offset, nowMs);
  const periodSnapshots = filterSnapshotsByPeriod(snapshots, period, target.parts);

  const activeActorSet = new Set<string>();
  const clickAggMap = new Map<string, { count: number; actorSet: Set<string> }>();
  const featureAggMap = new Map<string, { count: number; actorSet: Set<string> }>();
  const aiSourceAggMap = new Map<
    string,
    {
      clicks: number;
      opens: number;
      messages: number;
      suggestions: number;
      actorSet: Set<string>;
    }
  >();
  const aiAllActorSet = new Set<string>();
  const aiAnonDeviceSet = new Set<string>();
  const aiMemberAggMap = new Map<
    string,
    {
      isAnonymous: boolean;
      userId?: string;
      role: TrackRole;
      deviceSet: Set<string>;
      aiByPage: Map<string, MemberAiPageDayBucket>;
    }
  >();
  const likeSurfaces: AnalyticsLikeSurfaceBreakdown = {
    feed: 0,
    detail: 0,
    detail_dbltap: 0,
    other: 0,
  };

  for (const snap of periodSnapshots) {
    for (const bucket of getMatchingRoleBuckets(snap, role)) {
      for (const id of bucket.actorIds) activeActorSet.add(id);

      if (bucket.likeSurfaces) {
        likeSurfaces.feed += Number(bucket.likeSurfaces.feed) || 0;
        likeSurfaces.detail += Number(bucket.likeSurfaces.detail) || 0;
        likeSurfaces.detail_dbltap += Number(bucket.likeSurfaces.detail_dbltap) || 0;
        likeSurfaces.other += Number(bucket.likeSurfaces.other) || 0;
      } else {
        const legacyLikeCount = bucket.features?.rating_comment_like?.count ?? 0;
        if (legacyLikeCount > 0) {
          likeSurfaces.other += legacyLikeCount;
        }
      }

      for (const [eventKey, data] of Object.entries(bucket.clicks ?? {})) {
        if (data.count <= 0) continue;
        let agg = clickAggMap.get(eventKey);
        if (!agg) {
          agg = { count: 0, actorSet: new Set<string>() };
          clickAggMap.set(eventKey, agg);
        }
        agg.count += data.count;
        for (const id of data.actorIds) agg.actorSet.add(id);
      }

      for (const [eventKey, data] of Object.entries(bucket.features ?? {})) {
        if (data.count <= 0) continue;
        let agg = featureAggMap.get(eventKey);
        if (!agg) {
          agg = { count: 0, actorSet: new Set<string>() };
          featureAggMap.set(eventKey, agg);
        }
        agg.count += data.count;
        for (const id of data.actorIds) agg.actorSet.add(id);
      }

      for (const [pageKey, data] of Object.entries(bucket.aiBySourcePage ?? {})) {
        if (isAdminPage(pageKey)) continue;
        if (data.clicks + data.opens + data.messages + data.suggestions <= 0) continue;
        let agg = aiSourceAggMap.get(pageKey);
        if (!agg) {
          agg = {
            clicks: 0,
            opens: 0,
            messages: 0,
            suggestions: 0,
            actorSet: new Set<string>(),
          };
          aiSourceAggMap.set(pageKey, agg);
        }
        agg.clicks += data.clicks;
        agg.opens += data.opens;
        agg.messages += data.messages;
        agg.suggestions += data.suggestions;
        for (const id of data.actorIds ?? []) {
          agg.actorSet.add(id);
          aiAllActorSet.add(id);
        }
      }

      for (const [rawMemberKey, memberBucket] of Object.entries(bucket.members ?? {})) {
        const aiEntries = Object.entries(memberBucket.aiByPage ?? {}).filter(
          ([pageKey, stat]) =>
            !isAdminPage(pageKey) &&
            stat.clicks + stat.opens + stat.messages + stat.suggestions > 0,
        );
        if (aiEntries.length === 0) continue;

        const isAnonymous = Boolean(memberBucket.isAnonymous || !memberBucket.userId);
        const memberKey = isAnonymous ? 'anonymous' : rawMemberKey;
        let agg = aiMemberAggMap.get(memberKey);
        if (!agg) {
          agg = {
            isAnonymous,
            ...(isAnonymous ? {} : { userId: memberBucket.userId }),
            role: memberBucket.role,
            deviceSet: new Set<string>(),
            aiByPage: new Map<string, MemberAiPageDayBucket>(),
          };
          aiMemberAggMap.set(memberKey, agg);
        }
        for (const devId of memberBucket.deviceIds ?? []) {
          agg.deviceSet.add(devId);
          if (isAnonymous) {
            aiAnonDeviceSet.add(devId);
          }
        }
        for (const [pageKey, stat] of aiEntries) {
          const cur =
            agg.aiByPage.get(pageKey) ?? { clicks: 0, opens: 0, messages: 0, suggestions: 0 };
          cur.clicks += stat.clicks;
          cur.opens += stat.opens;
          cur.messages += stat.messages;
          cur.suggestions += stat.suggestions;
          agg.aiByPage.set(pageKey, cur);
        }
      }
    }
  }

  const activeDenominator = activeActorSet.size;

  const toFeatureItems = (
    map: Map<string, { count: number; actorSet: Set<string> }>,
    expectedCategory: 'click' | 'feature',
  ): AnalyticsFeatureItem[] => {
    const items: AnalyticsFeatureItem[] = [];
    for (const [eventKey, agg] of map.entries()) {
      const def = getEventDef(eventKey);
      if (!def || def.category !== expectedCategory) continue;
      const users = agg.actorSet.size;
      items.push({
        event: eventKey,
        label: def.label,
        category: def.category,
        module: def.module,
        count: agg.count,
        users,
        penetrationRate: activeDenominator > 0 ? clampRate(users / activeDenominator) : 0,
      });
    }
    return items.sort(
      (a, b) => b.count - a.count || b.users - a.users || a.event.localeCompare(b.event),
    );
  };

  const clicks = toFeatureItems(clickAggMap, 'click');
  const features = toFeatureItems(featureAggMap, 'feature');

  const moduleGroupMap = new Map<
    TrackEventModule,
    { totalCount: number; actorSet: Set<string>; items: AnalyticsFeatureItem[] }
  >();

  for (const item of features) {
    let group = moduleGroupMap.get(item.module);
    if (!group) {
      group = { totalCount: 0, actorSet: new Set<string>(), items: [] };
      moduleGroupMap.set(item.module, group);
    }
    group.totalCount += item.count;
    group.items.push(item);
    const rawAgg = featureAggMap.get(item.event);
    if (rawAgg) {
      for (const id of rawAgg.actorSet) {
        group.actorSet.add(id);
      }
    }
  }

  const modules: AnalyticsFeatureModuleGroup[] = Array.from(moduleGroupMap.entries())
    .map(([mod, group]) => {
      const users = group.actorSet.size;
      return {
        module: mod,
        moduleLabel: TRACK_MODULE_LABELS[mod],
        totalCount: group.totalCount,
        users,
        penetrationRate: activeDenominator > 0 ? clampRate(users / activeDenominator) : 0,
        items: group.items,
      };
    })
    .sort((a, b) => b.totalCount - a.totalCount || b.users - a.users || a.module.localeCompare(b.module));

  let totalAiClicks = 0;
  let totalAiOpens = 0;
  let totalAiMessages = 0;
  let totalAiSuggestions = 0;
  for (const src of aiSourceAggMap.values()) {
    totalAiClicks += src.clicks;
    totalAiOpens += src.opens;
    totalAiMessages += src.messages;
    totalAiSuggestions += src.suggestions;
  }

  // Fallback totals from featureAggMap when reading legacy v1 snapshots without aiBySourcePage
  if (aiSourceAggMap.size === 0) {
    totalAiClicks =
      (featureAggMap.get('ai_bubble_click')?.count ?? 0) +
      (featureAggMap.get('ai_leaderboard_digest_click')?.count ?? 0) +
      (featureAggMap.get('ai_player_scout_open')?.count ?? 0) +
      (featureAggMap.get('ai_comment_assist_open')?.count ?? 0);
    totalAiOpens = featureAggMap.get('ai_chat_open')?.count ?? 0;
    totalAiMessages = featureAggMap.get('ai_message_send')?.count ?? 0;
    totalAiSuggestions =
      (featureAggMap.get('ai_suggestion_use')?.count ?? 0) +
      (featureAggMap.get('ai_comment_assist_pick')?.count ?? 0);
    for (const evtName of [
      'ai_bubble_click',
      'ai_chat_open',
      'ai_message_send',
      'ai_suggestion_use',
      'ai_leaderboard_digest_click',
      'ai_player_scout_open',
      'ai_comment_assist_open',
      'ai_comment_assist_pick',
    ]) {
      for (const id of featureAggMap.get(evtName)?.actorSet ?? []) {
        aiAllActorSet.add(id);
      }
    }
  }

  const shareBase =
    totalAiClicks > 0
      ? totalAiClicks
      : totalAiOpens > 0
        ? totalAiOpens
        : totalAiMessages + totalAiSuggestions;

  const bySourcePage: AnalyticsAiSourcePageItem[] = Array.from(aiSourceAggMap.entries())
    .map(([page, src]) => {
      const numerator =
        totalAiClicks > 0
          ? src.clicks
          : totalAiOpens > 0
            ? src.opens
            : src.messages + src.suggestions;
      return {
        page,
        label: getAiSourcePageLabel(page),
        clicks: src.clicks,
        opens: src.opens,
        messages: src.messages,
        suggestions: src.suggestions,
        users: src.actorSet.size,
        shareRate: shareBase > 0 ? clampRate(numerator / shareBase) : 0,
      };
    })
    .sort(
      (a, b) =>
        b.clicks - a.clicks ||
        b.opens - a.opens ||
        b.messages - a.messages ||
        b.users - a.users ||
        a.page.localeCompare(b.page),
    );

  const aiMembers: AnalyticsAiMemberItem[] = Array.from(aiMemberAggMap.entries())
    .map(([memberKey, agg]) => {
      const byPage = buildSortedAiMemberPages(agg.aiByPage);
      let mClicks = 0;
      let mOpens = 0;
      let mMessages = 0;
      let mSuggestions = 0;
      for (const p of byPage) {
        mClicks += p.clicks;
        mOpens += p.opens;
        mMessages += p.messages;
        mSuggestions += p.suggestions;
      }
      const display = resolveMemberDisplay(agg.isAnonymous, agg.userId, agg.role, memberProfiles);
      return {
        memberKey,
        isAnonymous: agg.isAnonymous,
        ...(agg.userId ? { userId: agg.userId } : {}),
        ...(agg.isAnonymous ? { anonymousDevices: agg.deviceSet.size } : {}),
        ...display,
        clicks: mClicks,
        opens: mOpens,
        messages: mMessages,
        suggestions: mSuggestions,
        totalActions: mClicks + mOpens + mMessages + mSuggestions,
        byPage,
      };
    })
    .sort(
      (a, b) =>
        b.clicks - a.clicks ||
        b.messages - a.messages ||
        b.opens - a.opens ||
        b.totalActions - a.totalActions ||
        a.nickname.localeCompare(b.nickname, 'zh-CN'),
    );

  const aiScout: AnalyticsAiScoutBreakdown = {
    summary: {
      clicks: totalAiClicks,
      opens: totalAiOpens,
      messages: totalAiMessages,
      suggestions: totalAiSuggestions,
      users: aiAllActorSet.size,
      anonymousDevices: aiAnonDeviceSet.size,
      penetrationRate: activeDenominator > 0 ? clampRate(aiAllActorSet.size / activeDenominator) : 0,
    },
    bySourcePage,
    members: aiMembers,
  };

  const readSceneMetric = (eventName: string) => {
    const agg = featureAggMap.get(eventName);
    return {
      count: agg?.count ?? 0,
      users: agg?.actorSet.size ?? 0,
    };
  };
  const playerScout = readSceneMetric('ai_player_scout_open');
  const commentAssistOpen = readSceneMetric('ai_comment_assist_open');
  const commentAssistPick = readSceneMetric('ai_comment_assist_pick');
  const leaderboardDigest = readSceneMetric('ai_leaderboard_digest_click');
  const leaderboardAward = readSceneMetric('leaderboard_award_click');

  const aiScenes: AnalyticsAiSceneStats = {
    playerScoutOpens: playerScout.count,
    playerScoutUsers: playerScout.users,
    commentAssistOpens: commentAssistOpen.count,
    commentAssistUsers: commentAssistOpen.users,
    commentAssistPicks: commentAssistPick.count,
    commentAssistPickUsers: commentAssistPick.users,
    leaderboardDigestClicks: leaderboardDigest.count,
    leaderboardDigestUsers: leaderboardDigest.users,
    leaderboardAwardClicks: leaderboardAward.count,
    leaderboardAwardUsers: leaderboardAward.users,
  };

  return {
    trackingEnabled,
    period,
    offset,
    periodKey: target.key,
    periodLabel: target.label,
    role,
    activeDenominator,
    clicks,
    features,
    modules,
    aiScout,
    likeSurfaces,
    aiScenes,
  };
}

export function buildMembersAnalytics(
  input: BuildTrackAnalyticsInput,
): AnalyticsMembersResponse {
  const {
    snapshots,
    period,
    offset,
    role,
    trackingEnabled,
    nowMs = Date.now(),
    memberProfiles,
  } = input;
  const target = shiftShanghaiPeriod(period, offset, nowMs);
  const periodSnapshots = filterSnapshotsByPeriod(snapshots, period, target.parts);

  const memberAggMap = new Map<
    string,
    {
      isAnonymous: boolean;
      userId?: string;
      role: TrackRole;
      deviceSet: Set<string>;
      pv: number;
      sessionCount: number;
      totalDurationMs: number;
      durationCount: number;
      clickCount: number;
      featureCount: number;
      pages: Map<string, MemberPageDayBucket>;
      clicks: Map<string, number>;
      features: Map<string, number>;
      aiByPage: Map<string, MemberAiPageDayBucket>;
    }
  >();

  for (const snap of periodSnapshots) {
    for (const bucket of getMatchingRoleBuckets(snap, role)) {
      for (const [rawMemberKey, memberBucket] of Object.entries(bucket.members ?? {})) {
        const isAnonymous = Boolean(memberBucket.isAnonymous || !memberBucket.userId);
        const memberKey = isAnonymous ? 'anonymous' : rawMemberKey;

        let agg = memberAggMap.get(memberKey);
        if (!agg) {
          agg = {
            isAnonymous,
            ...(isAnonymous ? {} : { userId: memberBucket.userId }),
            role: memberBucket.role,
            deviceSet: new Set<string>(),
            pv: 0,
            sessionCount: 0,
            totalDurationMs: 0,
            durationCount: 0,
            clickCount: 0,
            featureCount: 0,
            pages: new Map<string, MemberPageDayBucket>(),
            clicks: new Map<string, number>(),
            features: new Map<string, number>(),
            aiByPage: new Map<string, MemberAiPageDayBucket>(),
          };
          memberAggMap.set(memberKey, agg);
        }

        for (const devId of memberBucket.deviceIds ?? []) {
          agg.deviceSet.add(devId);
        }
        agg.pv += memberBucket.pv;
        agg.sessionCount += memberBucket.sessionCount;
        agg.totalDurationMs += memberBucket.totalDurationMs;
        agg.durationCount += memberBucket.durationCount;
        agg.clickCount += memberBucket.clickCount;
        agg.featureCount += memberBucket.featureCount;

        for (const [pageKey, pStat] of Object.entries(memberBucket.pages ?? {})) {
          if (isAdminPage(pageKey)) continue;
          const cur =
            agg.pages.get(pageKey) ?? { pv: 0, totalDurationMs: 0, durationCount: 0 };
          cur.pv += pStat.pv;
          cur.totalDurationMs += pStat.totalDurationMs;
          cur.durationCount += pStat.durationCount;
          agg.pages.set(pageKey, cur);
        }

        for (const [eventKey, count] of Object.entries(memberBucket.clicks ?? {})) {
          if (count <= 0) continue;
          agg.clicks.set(eventKey, (agg.clicks.get(eventKey) ?? 0) + count);
        }

        for (const [eventKey, count] of Object.entries(memberBucket.features ?? {})) {
          if (count <= 0) continue;
          agg.features.set(eventKey, (agg.features.get(eventKey) ?? 0) + count);
        }

        for (const [pageKey, aiStat] of Object.entries(memberBucket.aiByPage ?? {})) {
          if (isAdminPage(pageKey)) continue;
          const cur =
            agg.aiByPage.get(pageKey) ?? { clicks: 0, opens: 0, messages: 0, suggestions: 0 };
          cur.clicks += aiStat.clicks;
          cur.opens += aiStat.opens;
          cur.messages += aiStat.messages;
          cur.suggestions += aiStat.suggestions;
          agg.aiByPage.set(pageKey, cur);
        }
      }
    }
  }

  let loggedInUsers = 0;
  let anonymousDevices = 0;
  let totalPv = 0;
  let totalFeatureCount = 0;
  let aiActiveUsers = 0;

  const members: AnalyticsMemberItem[] = Array.from(memberAggMap.entries())
    .map(([memberKey, agg]) => {
      const display = resolveMemberDisplay(agg.isAnonymous, agg.userId, agg.role, memberProfiles);
      const aiByPage = buildSortedAiMemberPages(agg.aiByPage);

      let aiClicks = 0;
      let aiOpens = 0;
      let aiMessages = 0;
      let aiSuggestions = 0;
      for (const p of aiByPage) {
        aiClicks += p.clicks;
        aiOpens += p.opens;
        aiMessages += p.messages;
        aiSuggestions += p.suggestions;
      }

      const topPages: AnalyticsMemberPageItem[] = Array.from(agg.pages.entries())
        .map(([page, pStat]) => ({
          page,
          label: getPageLabel(page),
          pageType: getPageType(page),
          pv: pStat.pv,
          totalDurationMs: pStat.totalDurationMs,
          avgDurationMs:
            pStat.durationCount > 0 ? Math.round(pStat.totalDurationMs / pStat.durationCount) : 0,
        }))
        .filter((p) => p.pv > 0 || p.totalDurationMs > 0)
        .sort((a, b) => b.pv - a.pv || b.totalDurationMs - a.totalDurationMs || a.page.localeCompare(b.page))
        .slice(0, 12);

      const featureList: AnalyticsMemberFeatureItem[] = [];
      for (const [eventKey, count] of agg.features.entries()) {
        const def = getEventDef(eventKey);
        if (!def) continue;
        featureList.push({
          event: eventKey,
          label: def.label,
          category: def.category,
          module: def.module,
          count,
        });
      }
      for (const [eventKey, count] of agg.clicks.entries()) {
        const def = getEventDef(eventKey);
        if (!def) continue;
        featureList.push({
          event: eventKey,
          label: def.label,
          category: def.category,
          module: def.module,
          count,
        });
      }
      const topFeatures = featureList
        .sort((a, b) => b.count - a.count || a.event.localeCompare(b.event))
        .slice(0, 15);

      if (agg.isAnonymous) {
        anonymousDevices += agg.deviceSet.size;
      } else {
        loggedInUsers += 1;
      }
      totalPv += agg.pv;
      totalFeatureCount += agg.featureCount;
      if (aiClicks + aiOpens + aiMessages + aiSuggestions > 0) {
        aiActiveUsers += agg.isAnonymous ? Math.max(1, agg.deviceSet.size) : 1;
      }

      const avgDurationMs =
        agg.durationCount > 0 ? Math.round(agg.totalDurationMs / agg.durationCount) : 0;

      return {
        memberKey,
        isAnonymous: agg.isAnonymous,
        ...(agg.userId ? { userId: agg.userId } : {}),
        ...(agg.isAnonymous ? { anonymousDevices: agg.deviceSet.size } : {}),
        ...display,
        pv: agg.pv,
        sessionCount: agg.sessionCount,
        totalDurationMs: agg.totalDurationMs,
        avgDurationMs,
        clickCount: agg.clickCount,
        featureCount: agg.featureCount,
        aiClicks,
        aiOpens,
        aiMessages,
        aiSuggestions,
        aiByPage,
        topPages,
        topFeatures,
      };
    })
    .sort((a, b) => {
      const scoreA = a.pv + a.featureCount * 2 + a.clickCount;
      const scoreB = b.pv + b.featureCount * 2 + b.clickCount;
      return (
        scoreB - scoreA ||
        b.pv - a.pv ||
        b.featureCount - a.featureCount ||
        a.nickname.localeCompare(b.nickname, 'zh-CN')
      );
    });

  const totalActiveActors = loggedInUsers + anonymousDevices;
  const avgPvPerMember =
    totalActiveActors > 0 ? Math.round((totalPv / totalActiveActors) * 10) / 10 : 0;
  const avgFeaturesPerMember =
    totalActiveActors > 0 ? Math.round((totalFeatureCount / totalActiveActors) * 10) / 10 : 0;

  return {
    trackingEnabled,
    period,
    offset,
    periodKey: target.key,
    periodLabel: target.label,
    role,
    summary: {
      loggedInUsers,
      anonymousDevices,
      totalActiveActors,
      totalPv,
      totalFeatureCount,
      aiActiveUsers,
      avgPvPerMember,
      avgFeaturesPerMember,
    },
    members,
  };
}

export function buildRetentionAnalytics(
  input: BuildTrackAnalyticsInput,
): AnalyticsRetentionResponse {
  const { snapshots, period, offset, role, trackingEnabled, nowMs = Date.now() } = input;
  const target = shiftShanghaiPeriod(period, offset, nowMs);
  const todayDateKey = getShanghaiDateParts(nowMs).dateKey;

  // Build active device set lookup across ALL snapshots by dateKey so look-forward crosses period boundaries
  const activeDevicesByDate = new Map<string, Set<string>>();
  const newDevicesByPeriodDate = new Map<string, Set<string>>();

  for (const snap of snapshots) {
    let activeSet = activeDevicesByDate.get(snap.dateKey);
    if (!activeSet) {
      activeSet = new Set<string>();
      activeDevicesByDate.set(snap.dateKey, activeSet);
    }

    const inPeriod = isDateKeyInPeriod(snap.dateKey, period, target.parts);
    let cohortSet = inPeriod ? newDevicesByPeriodDate.get(snap.dateKey) : undefined;
    if (inPeriod && !cohortSet) {
      cohortSet = new Set<string>();
      newDevicesByPeriodDate.set(snap.dateKey, cohortSet);
    }

    for (const bucket of getMatchingRoleBuckets(snap, role)) {
      for (const id of bucket.deviceIds) {
        activeSet.add(id);
      }
      if (cohortSet) {
        for (const id of bucket.newDeviceIds) {
          cohortSet.add(id);
        }
      }
    }
  }

  const cohorts: AnalyticsRetentionCohortRow[] = [];
  const sortedDates = Array.from(newDevicesByPeriodDate.keys()).sort((a, b) => a.localeCompare(b));

  for (const dateKey of sortedDates) {
    const cohortDevices = newDevicesByPeriodDate.get(dateKey)!;
    const cohortSize = cohortDevices.size;
    if (cohortSize === 0) continue;

    const computeHorizon = (days: number): { retained: number; rate: number } | null => {
      const targetDateKey = addDaysToDateKey(dateKey, days);
      if (targetDateKey > todayDateKey) {
        return null;
      }
      const activeOnTarget = activeDevicesByDate.get(targetDateKey);
      if (!activeOnTarget || activeOnTarget.size === 0) {
        return { retained: 0, rate: 0 };
      }
      let retained = 0;
      for (const deviceId of cohortDevices) {
        if (activeOnTarget.has(deviceId)) {
          retained += 1;
        }
      }
      return {
        retained,
        rate: clampRate(retained / cohortSize),
      };
    };

    cohorts.push({
      dateKey,
      cohortSize,
      d1: computeHorizon(1),
      d7: computeHorizon(7),
      d30: computeHorizon(30),
    });
  }

  const calcWeightedAvg = (
    pick: (row: AnalyticsRetentionCohortRow) => { retained: number; rate: number } | null,
  ): number | null => {
    let retainedSum = 0;
    let cohortSum = 0;
    for (const row of cohorts) {
      const cell = pick(row);
      if (!cell) continue;
      retainedSum += cell.retained;
      cohortSum += row.cohortSize;
    }
    if (cohortSum === 0) return null;
    return clampRate(retainedSum / cohortSum);
  };

  const totalNewDevices = cohorts.reduce((sum, row) => sum + row.cohortSize, 0);

  return {
    trackingEnabled,
    period,
    offset,
    periodKey: target.key,
    periodLabel: target.label,
    role,
    summary: {
      avgD1Rate: calcWeightedAvg((r) => r.d1),
      avgD7Rate: calcWeightedAvg((r) => r.d7),
      avgD30Rate: calcWeightedAvg((r) => r.d30),
      totalCohorts: cohorts.length,
      totalNewDevices,
    },
    cohorts,
  };
}

function normalizeOs(rawOs: string): { key: string; label: string } {
  const val = rawOs.trim().toLowerCase();
  if (/ios|iphone|ipad|ipod/.test(val)) {
    return { key: 'ios', label: 'iOS' };
  }
  if (/android|harmony|openharmony/.test(val)) {
    return { key: 'android', label: 'Android' };
  }
  return { key: 'desktop', label: '桌面' };
}

const BROWSER_LABELS: Record<string, string> = {
  wechat: '微信浏览器',
  qq: 'QQ 浏览器',
  'in-app': 'App 内置浏览器',
  safari: 'Safari',
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  samsung: '三星浏览器',
  huawei: '华为浏览器',
  xiaomi: '小米浏览器',
  oppo: 'OPPO 浏览器',
  vivo: 'vivo 浏览器',
  quark: '夸克浏览器',
  uc: 'UC 浏览器',
  other: '其他浏览器',
};

function normalizeBrowser(rawBrowser: string): { key: string; label: string } {
  const val = rawBrowser.trim().toLowerCase();
  if (val && Object.prototype.hasOwnProperty.call(BROWSER_LABELS, val)) {
    return { key: val, label: BROWSER_LABELS[val] };
  }
  return { key: 'other', label: BROWSER_LABELS.other };
}

function classifyViewport(rawViewport: string): { key: string; label: string } {
  const trimmed = rawViewport.trim();
  if (trimmed === '≤375px' || trimmed === '<=375px' || trimmed === '<=375') {
    return { key: '<=375', label: '≤375px' };
  }
  if (trimmed === '376-414px' || trimmed === '376-414') {
    return { key: '376-414', label: '376-414px' };
  }
  if (trimmed === '415-480px' || trimmed === '415-480') {
    return { key: '415-480', label: '415-480px' };
  }
  if (trimmed === '>480px' || trimmed === '>480') {
    return { key: '>480', label: '>480px' };
  }

  const widthMatch = /^(\d{2,5})(?:\D|$)/.exec(trimmed);
  if (!widthMatch) {
    return { key: 'unknown', label: '未知' };
  }
  const width = Number(widthMatch[1]);
  if (!Number.isFinite(width) || width <= 0) {
    return { key: 'unknown', label: '未知' };
  }
  if (width <= 375) return { key: '<=375', label: '≤375px' };
  if (width <= 414) return { key: '376-414', label: '376-414px' };
  if (width <= 480) return { key: '415-480', label: '415-480px' };
  return { key: '>480', label: '>480px' };
}

export function buildEnvAnalytics(
  input: BuildTrackAnalyticsInput,
): AnalyticsEnvResponse {
  const { snapshots, period, offset, role, trackingEnabled, nowMs = Date.now() } = input;
  const target = shiftShanghaiPeriod(period, offset, nowMs);
  const periodSnapshots = filterSnapshotsByPeriod(snapshots, period, target.parts)
    .slice()
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  const mergedDeviceEnvs = new Map<string, DeviceEnvRecord>();
  for (const snap of periodSnapshots) {
    for (const bucket of getMatchingRoleBuckets(snap, role)) {
      for (const [deviceId, env] of Object.entries(bucket.deviceEnvs ?? {})) {
        if (!deviceId) continue;
        mergedDeviceEnvs.set(deviceId, env);
      }
    }
  }

  const totalDevices = mergedDeviceEnvs.size;
  if (totalDevices === 0) {
    return {
      trackingEnabled,
      period,
      offset,
      periodKey: target.key,
      periodLabel: target.label,
      role,
      totalDevices: 0,
      standalone: [],
      os: [],
      wechat: [],
      browsers: [],
      viewports: [],
    };
  }

  let standaloneTrue = 0;
  let standaloneFalse = 0;
  let wechatTrue = 0;
  let wechatFalse = 0;
  const osCounts = new Map<string, number>([
    ['ios', 0],
    ['android', 0],
    ['desktop', 0],
  ]);
  const browserCounts = new Map<string, { label: string; count: number }>();
  const viewportCounts = new Map<string, number>([
    ['<=375', 0],
    ['376-414', 0],
    ['415-480', 0],
    ['>480', 0],
  ]);

  for (const env of mergedDeviceEnvs.values()) {
    if (env.standalone) standaloneTrue += 1;
    else standaloneFalse += 1;

    if (env.in_wechat) wechatTrue += 1;
    else wechatFalse += 1;

    const osNorm = normalizeOs(env.os || '');
    osCounts.set(osNorm.key, (osCounts.get(osNorm.key) ?? 0) + 1);

    const browserNorm = normalizeBrowser(env.browser || '');
    const existingBrowser = browserCounts.get(browserNorm.key);
    if (existingBrowser) {
      existingBrowser.count += 1;
    } else {
      browserCounts.set(browserNorm.key, { label: browserNorm.label, count: 1 });
    }

    const vpNorm = classifyViewport(env.viewport || '');
    viewportCounts.set(vpNorm.key, (viewportCounts.get(vpNorm.key) ?? 0) + 1);
  }

  const standalone: AnalyticsDistributionItem[] = [
    {
      key: 'standalone',
      label: 'PWA独立模式',
      count: standaloneTrue,
      percent: calcPercent(standaloneTrue, totalDevices),
    },
    {
      key: 'browser',
      label: '浏览器',
      count: standaloneFalse,
      percent: calcPercent(standaloneFalse, totalDevices),
    },
  ];

  const os: AnalyticsDistributionItem[] = [
    {
      key: 'ios',
      label: 'iOS',
      count: osCounts.get('ios') ?? 0,
      percent: calcPercent(osCounts.get('ios') ?? 0, totalDevices),
    },
    {
      key: 'android',
      label: 'Android',
      count: osCounts.get('android') ?? 0,
      percent: calcPercent(osCounts.get('android') ?? 0, totalDevices),
    },
    {
      key: 'desktop',
      label: '桌面',
      count: osCounts.get('desktop') ?? 0,
      percent: calcPercent(osCounts.get('desktop') ?? 0, totalDevices),
    },
  ];

  const wechat: AnalyticsDistributionItem[] = [
    {
      key: 'wechat',
      label: '微信内置',
      count: wechatTrue,
      percent: calcPercent(wechatTrue, totalDevices),
    },
    {
      key: 'non_wechat',
      label: '非微信',
      count: wechatFalse,
      percent: calcPercent(wechatFalse, totalDevices),
    },
  ];

  const browsers: AnalyticsDistributionItem[] = Array.from(browserCounts.entries())
    .map(([key, info]) => ({
      key,
      label: info.label,
      count: info.count,
      percent: calcPercent(info.count, totalDevices),
    }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

  const viewports: AnalyticsDistributionItem[] = [
    {
      key: '<=375',
      label: '≤375px',
      count: viewportCounts.get('<=375') ?? 0,
      percent: calcPercent(viewportCounts.get('<=375') ?? 0, totalDevices),
    },
    {
      key: '376-414',
      label: '376-414px',
      count: viewportCounts.get('376-414') ?? 0,
      percent: calcPercent(viewportCounts.get('376-414') ?? 0, totalDevices),
    },
    {
      key: '415-480',
      label: '415-480px',
      count: viewportCounts.get('415-480') ?? 0,
      percent: calcPercent(viewportCounts.get('415-480') ?? 0, totalDevices),
    },
    {
      key: '>480',
      label: '>480px',
      count: viewportCounts.get('>480') ?? 0,
      percent: calcPercent(viewportCounts.get('>480') ?? 0, totalDevices),
    },
  ];

  const unknownVpCount = viewportCounts.get('unknown') ?? 0;
  if (unknownVpCount > 0) {
    viewports.push({
      key: 'unknown',
      label: '未知',
      count: unknownVpCount,
      percent: calcPercent(unknownVpCount, totalDevices),
    });
  }

  return {
    trackingEnabled,
    period,
    offset,
    periodKey: target.key,
    periodLabel: target.label,
    role,
    totalDevices,
    standalone,
    os,
    wechat,
    browsers,
    viewports,
  };
}
