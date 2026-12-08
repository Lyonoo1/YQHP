import { getShanghaiDateParts, shiftShanghaiPeriod } from './aiAnalytics';
import {
  getEventDef,
  getPageLabel,
  getPageType,
  matchesRoleFilter,
  TRACK_MODULE_LABELS,
  type TrackEvent,
  type TrackEventModule,
  type TrackPeriod,
  type TrackRole,
  type TrackRoleFilter,
} from './trackEvents';
import type {
  AnalyticsDistributionItem,
  AnalyticsEnvResponse,
  AnalyticsFeatureItem,
  AnalyticsFeatureModuleGroup,
  AnalyticsFeaturesResponse,
  AnalyticsOverviewResponse,
  AnalyticsOverviewTrendPoint,
  AnalyticsPageItem,
  AnalyticsPagesResponse,
  AnalyticsRetentionCohortRow,
  AnalyticsRetentionResponse,
} from './types';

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
}

export interface DailyAnalyticsSnapshot {
  version: 1;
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
  includeAdminPages?: boolean;
  nowMs?: number;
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
    const deviceEnvs: Record<string, DeviceEnvRecord> = {};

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

    for (const evt of roleEvents) {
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

      const page = typeof evt.page === 'string' ? evt.page.trim() : '';

      if (evt.event === 'page_view') {
        pv += 1;
        if (page) {
          const p = ensurePage(page);
          p.pv += 1;
          if (deviceId) {
            p.deviceIdSet.add(deviceId);
          }
          const referrer = typeof evt.referrer_page === 'string' ? evt.referrer_page.trim() : '';
          if (referrer && referrer !== page) {
            p.referrers[referrer] = (p.referrers[referrer] ?? 0) + 1;
          }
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
        }
        continue;
      }

      const def = getEventDef(evt.event);
      if (!def) continue;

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
    };
  }

  return {
    version: 1,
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

function isAdminPageKey(pageKey: string): boolean {
  return getPageType(pageKey) === 'admin';
}

function aggregateRoleBucketsMetrics(
  snapshots: DailyAnalyticsSnapshot[],
  roleFilter: TrackRoleFilter,
  includeAdminPages = true,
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
      if (includeAdminPages) {
        pv += bucket.pv;
        totalDurationMs += bucket.totalDurationMs;
      } else {
        let adminPv = 0;
        let adminDurationMs = 0;
        for (const [pageKey, pageBucket] of Object.entries(bucket.pages ?? {})) {
          if (isAdminPageKey(pageKey)) {
            adminPv += pageBucket.pv;
            adminDurationMs += pageBucket.totalDurationMs;
          }
        }
        pv += Math.max(0, bucket.pv - adminPv);
        totalDurationMs += Math.max(0, bucket.totalDurationMs - adminDurationMs);
      }
      sessionCount += bucket.sessionCount;
      bounceSessionCount += bucket.bounceSessionCount;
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
  const {
    snapshots,
    period,
    offset,
    role,
    trackingEnabled,
    includeAdminPages = true,
    nowMs = Date.now(),
  } = input;
  const target = shiftShanghaiPeriod(period, offset, nowMs);
  const periodSnapshots = filterSnapshotsByPeriod(snapshots, period, target.parts);
  const agg = aggregateRoleBucketsMetrics(periodSnapshots, role, includeAdminPages);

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
    const pointAgg = aggregateRoleBucketsMetrics(bucketSnaps, role, includeAdminPages);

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
  const {
    snapshots,
    period,
    offset,
    role,
    trackingEnabled,
    includeAdminPages = true,
    nowMs = Date.now(),
  } = input;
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
      if (includeAdminPages) {
        totalPv += bucket.pv;
        for (const id of bucket.deviceIds) totalDeviceSet.add(id);
      }

      for (const [pageKey, pageBucket] of Object.entries(bucket.pages ?? {})) {
        if (!includeAdminPages && isAdminPageKey(pageKey)) {
          continue;
        }
        if (!includeAdminPages) {
          totalPv += pageBucket.pv;
          for (const id of pageBucket.deviceIds) totalDeviceSet.add(id);
        }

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
        for (const id of pageBucket.deviceIds) agg.deviceSet.add(id);
        agg.totalDurationMs += pageBucket.totalDurationMs;
        agg.durationCount += pageBucket.durationCount;
        agg.entrySessions += pageBucket.entrySessions;
        agg.bounceSessions += pageBucket.bounceSessions;

        for (const [refPage, count] of Object.entries(pageBucket.referrers ?? {})) {
          if (!includeAdminPages && isAdminPageKey(refPage)) {
            continue;
          }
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

export function buildFeaturesAnalytics(
  input: BuildTrackAnalyticsInput,
): AnalyticsFeaturesResponse {
  const { snapshots, period, offset, role, trackingEnabled, nowMs = Date.now() } = input;
  const target = shiftShanghaiPeriod(period, offset, nowMs);
  const periodSnapshots = filterSnapshotsByPeriod(snapshots, period, target.parts);

  const activeActorSet = new Set<string>();
  const clickAggMap = new Map<string, { count: number; actorSet: Set<string> }>();
  const featureAggMap = new Map<string, { count: number; actorSet: Set<string> }>();

  for (const snap of periodSnapshots) {
    for (const bucket of getMatchingRoleBuckets(snap, role)) {
      for (const id of bucket.actorIds) activeActorSet.add(id);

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
