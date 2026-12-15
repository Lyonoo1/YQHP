import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Sunrise, Trophy } from 'lucide-react';
import {
  derivePlayerCardMeta,
  derivePlayerRoomStatusMap,
  derivePlayerStyleTitleMap,
  deriveUnratedCardPromptMap,
  getUnratedCardPrompt,
  type PlayerCardMetaItem,
  type PlayerCardMetaTone,
  type PlayerStyleTitle,
} from '../shared/hotCommentTags';
import {
  filterRatingFeedPlayers,
  getRatingQuickFilterLabel,
  getTodayBasketballPlayerIds,
  type RatingQuickFilter,
} from '../lib/ratingFeedFilter';
import {
  getMsUntilSummaryDigestBannerCutoff,
  isSummaryDigestBannerVisibleNow,
} from '../lib/summaryDigestBanner';
import { track } from '../lib/track';
import { isRosterUser } from '../shared/scoring';
import type {
  CommentRecord,
  MatchRoom,
  PlayerSummary,
  SummaryDigestRecord,
} from '../shared/types';
import { DefaultCommentAvatar, PlayerAvatar } from './PlayerAvatar';
import { HupuInlineStarRater, StarDisplay } from './StarRating';
import {
  useWaterDropPullToRefresh,
  WaterDropRefreshIndicator,
} from './WaterDropPullToRefresh';

interface RatingFeedViewProps {
  players: PlayerSummary[];
  commentsByPlayer?: Record<string, CommentRecord[]>;
  rooms?: MatchRoom[];
  roomHistory?: MatchRoom[];
  onlineCount?: number;
  currentUserId?: string | null;
  currentDate: string;
  query: string;
  quickFilter?: RatingQuickFilter | null;
  pinnedPlayerIds?: ReadonlySet<string>;
  onClearQuery: () => void;
  onClearQuickFilter?: () => void;
  onSelectPlayer: (playerId: string) => void;
  onQuickRate: (player: PlayerSummary, stars: number) => void;
  onOpenCommentComposer: (player: PlayerSummary) => void;
  onRequireAuth: () => void;
  onViewActivity: (playerId: string) => void;
  ratingPlayerId?: string | null;
  optimisticStarsByPlayer?: Record<string, number>;
  styleTitleByPlayer?: Record<string, PlayerStyleTitle | null>;
  promptPackVersion?: number;
  installBanner?: React.ReactNode;
  latestSummaryDigest?: SummaryDigestRecord | null;
  onOpenSummaryDigest?: (digest: SummaryDigestRecord) => void;
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  onRefresh?: () => Promise<boolean | void> | boolean | void;
  refreshDisabled?: boolean;
  footer?: React.ReactNode;
}

function readDigestDismissed(digestId: string | undefined): boolean {
  if (!digestId) return false;
  try {
    return window.localStorage.getItem(`yqhp_dismissed_digest_${digestId}`) === '1';
  } catch {
    return false;
  }
}

function writeDigestDismissed(digestId: string): void {
  try {
    window.localStorage.setItem(`yqhp_dismissed_digest_${digestId}`, '1');
  } catch {
    // Ignore storage write errors in restricted browsing modes
  }
}

const STYLE_TITLE_TONE_CLASSES: Record<'elite' | 'hype' | 'roast', string> = {
  elite: 'bg-[#FDF0F0] text-[#D13438]',
  hype: 'bg-[#FFF3E8] text-[#C85A17]',
  roast: 'bg-[#F3F4F6] text-[#5B6270]',
};

const META_TONE_CLASSES: Record<PlayerCardMetaTone, string> = {
  live: 'text-[#C60100] font-medium',
  upcoming: 'text-[#D97706] font-medium',
  recent: 'text-[#0F766E] font-medium',
  default: 'text-[#86868B]',
};

/**
 * 单行动态元信息行：按容器可用宽度完整展示能放下的前 N 项，
 * 放不下的项整项隐藏，绝不出现半截文字或悬空分隔点。
 */
const SingleLineMetaRow: React.FC<{ items: PlayerCardMetaItem[] }> = ({ items }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const [visibleCount, setVisibleCount] = useState(items.length);

  const itemsSignature = items.map((item) => `${item.tone ?? 'default'}:${item.text}`).join('|');

  useLayoutEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;

    const recalc = () => {
      const containerRect = container.getBoundingClientRect();
      const maxWidth = containerRect.width || container.clientWidth;
      if (maxWidth <= 0) return;

      const measureRect = measure.getBoundingClientRect();
      const children = measure.children;
      let fitCount = 0;
      for (let i = 0; i < children.length; i += 1) {
        const el = children[i] as HTMLElement;
        const rect = el.getBoundingClientRect();
        const rightEdge =
          rect.width > 0 ? rect.right - measureRect.left : el.offsetLeft + el.offsetWidth;
        if (rightEdge <= maxWidth + 0.5) {
          fitCount = i + 1;
        } else {
          break;
        }
      }
      const nextCount = Math.max(1, fitCount);
      setVisibleCount((prev) => (prev === nextCount ? prev : nextCount));
    };

    recalc();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(recalc);
    observer.observe(container);
    return () => observer.disconnect();
  }, [itemsSignature]);

  const displayedItems = items.slice(0, visibleCount);

  return (
    <div
      ref={containerRef}
      className="relative w-full min-w-0 overflow-hidden text-[11.5px] font-normal text-[#86868B] leading-[1.3] tabular-nums"
    >
      {/* 隐形全量测量层：精确测量每一项（含前置分隔符）的真实渲染宽度 */}
      <div
        ref={measureRef}
        aria-hidden="true"
        className="invisible pointer-events-none select-none absolute left-0 top-0 inline-flex flex-nowrap items-center whitespace-nowrap"
      >
        {items.map((item, idx) => (
          <span
            key={`m-${idx}-${item.text}`}
            className="inline-flex shrink-0 items-center whitespace-nowrap"
          >
            {idx > 0 && <span className="mx-1">·</span>}
            <span className={META_TONE_CLASSES[item.tone ?? 'default']}>{item.text}</span>
          </span>
        ))}
      </div>

      {/* 实际可见单行 */}
      <p className="flex flex-nowrap items-center whitespace-nowrap min-w-0">
        {displayedItems.map((item, idx) => (
          <span
            key={`${idx}-${item.text}`}
            className="inline-flex shrink-0 items-center whitespace-nowrap"
          >
            {idx > 0 && (
              <span aria-hidden="true" className="mx-1 text-[#86868B]">
                ·
              </span>
            )}
            <span className={META_TONE_CLASSES[item.tone ?? 'default']}>{item.text}</span>
          </span>
        ))}
      </p>
    </div>
  );
};

export const RatingFeedView: React.FC<RatingFeedViewProps> = ({
  players,
  commentsByPlayer,
  rooms,
  roomHistory,
  onlineCount,
  currentUserId,
  currentDate,
  query,
  quickFilter = null,
  pinnedPlayerIds,
  onClearQuery,
  onClearQuickFilter,
  onSelectPlayer,
  onQuickRate,
  onOpenCommentComposer,
  onRequireAuth,
  onViewActivity,
  ratingPlayerId,
  optimisticStarsByPlayer,
  styleTitleByPlayer,
  promptPackVersion,
  installBanner,
  latestSummaryDigest = null,
  onOpenSummaryDigest,
  scrollContainerRef,
  onRefresh,
  refreshDisabled = false,
  footer,
}) => {
  const [dismissedDigestId, setDismissedDigestId] = useState<string | null>(() =>
    readDigestDismissed(latestSummaryDigest?.id) ? (latestSummaryDigest?.id ?? null) : null,
  );
  const [withinSummaryBannerWindow, setWithinSummaryBannerWindow] = useState<boolean>(() =>
    isSummaryDigestBannerVisibleNow(),
  );
  useEffect(() => {
    if (!latestSummaryDigest?.id) {
      setDismissedDigestId(null);
      return;
    }
    setDismissedDigestId(
      readDigestDismissed(latestSummaryDigest.id) ? latestSummaryDigest.id : null,
    );
  }, [latestSummaryDigest?.id]);

  useEffect(() => {
    if (!latestSummaryDigest?.id) return;
    let timer: number | null = null;

    const syncBannerWindow = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      const visible = isSummaryDigestBannerVisibleNow();
      setWithinSummaryBannerWindow(visible);
      if (!visible) return;
      const msUntilCutoff = getMsUntilSummaryDigestBannerCutoff();
      if (msUntilCutoff !== null) {
        timer = window.setTimeout(() => {
          setWithinSummaryBannerWindow(isSummaryDigestBannerVisibleNow());
        }, msUntilCutoff + 50);
      }
    };

    syncBannerWindow();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncBannerWindow();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', syncBannerWindow);

    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', syncBannerWindow);
    };
  }, [latestSummaryDigest?.id]);

  const handleDismissSummaryDigest = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!latestSummaryDigest) return;
    writeDigestDismissed(latestSummaryDigest.id);
    setDismissedDigestId(latestSummaryDigest.id);
  };

  const lastStarZoneInteractAtRef = useRef(0);
  const {
    phase: pullPhase,
    pullDistance,
    isDragging: isPullDragging,
    shouldSuppressClick,
  } = useWaterDropPullToRefresh({
    scrollContainerRef,
    onRefresh,
    disabled: refreshDisabled,
  });

  const markStarZoneInteract = () => {
    lastStarZoneInteractAtRef.current = Date.now();
  };

  const handleCardClick = (e: React.MouseEvent<HTMLElement>, playerId: string) => {
    if (shouldSuppressClick()) {
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-rating-hotspot="true"]')) {
      return;
    }
    if (Date.now() - lastStarZoneInteractAtRef.current < 450) {
      return;
    }
    onSelectPlayer(playerId);
  };

  const rosterPlayers = useMemo(() => players.filter(isRosterUser), [players]);

  const roomStatusByPlayer = useMemo(
    () => derivePlayerRoomStatusMap(rooms, roomHistory, currentDate),
    [rooms, roomHistory, currentDate],
  );

  const resolvedStyleTitleByPlayer = useMemo(
    () =>
      styleTitleByPlayer ??
      derivePlayerStyleTitleMap(rosterPlayers, commentsByPlayer, currentDate),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [styleTitleByPlayer, rosterPlayers, commentsByPlayer, currentDate, promptPackVersion],
  );

  const unratedPromptByPlayer = useMemo(
    () =>
      deriveUnratedCardPromptMap(
        rosterPlayers.map((p) => p.id),
        currentDate,
      ),
    [rosterPlayers, currentDate],
  );

  const totalRatingsToday = useMemo(
    () => rosterPlayers.reduce((acc, p) => acc + p.ratingCount, 0),
    [rosterPlayers],
  );
  const totalCommentsToday = useMemo(
    () => rosterPlayers.reduce((acc, p) => acc + p.commentCount, 0),
    [rosterPlayers],
  );

  const trimmedQuery = query.trim();
  const hasActiveFilter = Boolean(trimmedQuery || quickFilter);
  const showSummaryCard = Boolean(
    !hasActiveFilter &&
      latestSummaryDigest &&
      withinSummaryBannerWindow &&
      dismissedDigestId !== latestSummaryDigest.id,
  );
  const activeQuickFilterLabel = quickFilter ? getRatingQuickFilterLabel(quickFilter) : '';

  const todayBasketballPlayerIds = useMemo(
    () => getTodayBasketballPlayerIds(rooms ?? [], roomHistory ?? [], currentDate),
    [rooms, roomHistory, currentDate],
  );

  const filteredPlayers = useMemo(
    () =>
      filterRatingFeedPlayers({
        players: rosterPlayers,
        query: trimmedQuery,
        quickFilter,
        currentUserId: currentUserId ?? null,
        todayBasketballPlayerIds,
        pinnedPlayerIds,
      }),
    [
      rosterPlayers,
      trimmedQuery,
      quickFilter,
      currentUserId,
      todayBasketballPlayerIds,
      pinnedPlayerIds,
    ],
  );

  const shortDate = currentDate.length >= 10 ? currentDate.slice(5) : currentDate;
  const displayOnlineCount = Math.max(1, onlineCount ?? 1);

  const handleClearAllFilters = () => {
    onClearQuery();
    onClearQuickFilter?.();
  };

  return (
    <div className="min-h-full flex flex-col">
      {/* Plan Option 3 (Faithful & Compact): Velvet Crimson Tactical Header + Straight Edge, scrollable up & zero pull-down gap */}
      {!hasActiveFilter ? (
        <section
          aria-label="本周评分概览"
          className="relative z-[3] shrink-0 -mt-[1px] pt-[1px] text-white select-none"
        >
          {/* Upward solid #C60100 curtain extending above the banner so rubber-banding never reveals a gap */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-full h-[500px] bg-[#C60100]"
          />

          {/* Pure solid #C60100 matching fixed header identically */}
          <div className="relative overflow-hidden bg-[#C60100]">
            {/* Clean minimalist white basketball half-court tactical lines on the right */}
            <svg
              viewBox="0 0 190 76"
              preserveAspectRatio="xMaxYMid slice"
              fill="none"
              aria-hidden="true"
              className="pointer-events-none select-none absolute right-0 top-1/2 -translate-y-1/2 h-[48px] w-[140px] opacity-[0.13]"
            >
              {/* Three-point arc */}
              <path
                d="M190 5 H142 A46 46 0 0 0 142 71 H190"
                stroke="#FFFFFF"
                strokeWidth="1.35"
              />
              {/* Paint / key box */}
              <rect
                x="124"
                y="19"
                width="66"
                height="38"
                stroke="#FFFFFF"
                strokeWidth="1.25"
              />
              {/* Free-throw circle */}
              <path
                d="M124 19 A19 19 0 0 0 124 57"
                stroke="#FFFFFF"
                strokeWidth="1.25"
              />
              <path
                d="M124 19 A19 19 0 0 1 124 57"
                stroke="#FFFFFF"
                strokeWidth="1.25"
                strokeDasharray="3 3"
              />
              {/* Restricted area & rim */}
              <path
                d="M177 28 A10 10 0 0 0 177 48"
                stroke="#FFFFFF"
                strokeWidth="1.2"
              />
              <line x1="182" y1="30" x2="182" y2="46" stroke="#FFFFFF" strokeWidth="1.4" />
              <circle cx="176" cy="38" r="3.8" stroke="#FFFFFF" strokeWidth="1.25" />
              <line x1="179.8" y1="38" x2="182" y2="38" stroke="#FFFFFF" strokeWidth="1.25" />
            </svg>

            {/* Ultra-compact single-line editorial summary (~34px height, crisp straight bottom edge) */}
            <div className="relative z-[1] px-4 pt-[4px] pb-[10px] flex items-baseline justify-between gap-1.5">
              <h1 className="text-[15px] font-bold tracking-[-0.015em] leading-[1.25] text-white whitespace-nowrap shrink-0">
                本周评分
              </h1>
              <p
                data-testid="rating-feed-status-bar"
                className="min-w-0 flex items-center justify-end gap-[3px] sm:gap-1 text-[10.5px] sm:text-[11px] font-medium text-white/85 tabular-nums leading-none whitespace-nowrap overflow-hidden"
              >
                <span className="shrink-0">{shortDate}</span>
                <span aria-hidden="true" className="text-white/45">
                  ·
                </span>
                <span className="shrink-0">{displayOnlineCount}在线</span>
                <span aria-hidden="true" className="text-white/45">
                  ·
                </span>
                <span className="shrink-0">{rosterPlayers.length}人</span>
                <span aria-hidden="true" className="text-white/45">
                  ·
                </span>
                <span className="shrink-0">{totalRatingsToday}评</span>
                <span aria-hidden="true" className="text-white/45">
                  ·
                </span>
                <span className="truncate">{totalCommentsToday}热评</span>
              </p>
            </div>
          </div>
        </section>
      ) : (
        <div
          data-testid="rating-feed-active-filter-bar"
          className="shrink-0 px-3.5 pt-2.5 pb-1.5 flex items-center justify-between gap-2 text-xs text-[#6B7280] bg-[#F5F5F7]"
        >
          <span className="tabular-nums truncate min-w-0">
            {quickFilter && !trimmedQuery ? (
              <>
                筛选「<strong className="text-[#141518]">{activeQuickFilterLabel}</strong>」共{' '}
                {filteredPlayers.length} 位球手
              </>
            ) : quickFilter && trimmedQuery ? (
              <>
                筛选「<strong className="text-[#141518]">{activeQuickFilterLabel}</strong>」·「
                <strong className="text-[#141518]">{trimmedQuery}</strong>」共{' '}
                {filteredPlayers.length} 位球手
              </>
            ) : (
              <>
                搜索「<strong className="text-[#141518]">{trimmedQuery}</strong>」共找到{' '}
                {filteredPlayers.length} 位球手
              </>
            )}
          </span>
          <button
            type="button"
            data-testid="rating-feed-clear-filter-btn"
            onClick={handleClearAllFilters}
            className="text-[#C60100] font-semibold hover:underline shrink-0"
          >
            清空
          </button>
        </div>
      )}

      {/* 下拉刷新容器：严格从「本周评分」红底区域下方开始下拉并呈现水滴效果 */}
      <div className="relative flex-1 flex flex-col bg-[#F5F5F7]">
        <WaterDropRefreshIndicator
          phase={pullPhase}
          pullDistance={pullDistance}
          isDragging={isPullDragging}
          hasRedEdge={!hasActiveFilter}
        />

        {/* Clean Straight-Edge Opaque Feed Tray */}
        <div
          data-testid="rating-feed-tray"
          className={`relative z-[2] flex-1 flex flex-col bg-[#F5F5F7] pb-2.5 ${
            !hasActiveFilter ? 'pt-2.5' : 'pt-1'
          } ${isPullDragging ? 'select-none' : ''}`}
          style={{
            transform:
              pullDistance > 0.5 ? `translate3d(0, ${pullDistance}px, 0)` : 'translate3d(0, 0, 0)',
            transition: isPullDragging
              ? 'none'
              : 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
            willChange: pullDistance > 0.5 || isPullDragging ? 'transform' : undefined,
          }}
        >
        {/* Lightweight Add-to-Home-Screen Nudge Card */}
        {!hasActiveFilter && installBanner && (
          <div className="mx-3 mb-2.5 rounded-[8px] overflow-hidden border border-[#EBEBED] shadow-[0_1px_2px_rgba(0,0,0,0.02)] [&>div]:border-b-0">
            {installBanner}
          </div>
        )}

        {/* 06:00 AM Daily / Weekly Summary Digest Morning Report Card */}
        {showSummaryCard && latestSummaryDigest && (
          <div className="mx-3 mb-2.5">
            <div
              role="button"
              tabIndex={0}
              data-testid="rating-feed-summary-digest-card"
              onClick={() => onOpenSummaryDigest?.(latestSummaryDigest)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpenSummaryDigest?.(latestSummaryDigest);
                }
              }}
              className="w-full rounded-[8px] bg-white border border-[#EBEBED] shadow-[0_1px_2px_rgba(0,0,0,0.02)] px-3 py-2.5 flex items-center gap-2.5 text-left transition-colors hover:bg-[#FAFAFC] active:bg-[#F3F4F6] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C60100]/30"
            >
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                  latestSummaryDigest.kind === 'weekly'
                    ? 'bg-[#FEF3C7] text-[#D97706]'
                    : 'bg-[#FFF3E8] text-[#C85A17]'
                }`}
              >
                {latestSummaryDigest.kind === 'weekly' ? (
                  <Trophy className="w-4 h-4" strokeWidth={2.1} aria-hidden="true" />
                ) : (
                  <Sunrise className="w-4 h-4" strokeWidth={2.1} aria-hidden="true" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`px-1.5 py-[1px] rounded text-[10.5px] font-semibold leading-snug shrink-0 ${
                      latestSummaryDigest.kind === 'weekly'
                        ? 'bg-[#FEF3C7] text-[#B45309]'
                        : 'bg-[#FEF0F0] text-[#C60100]'
                    }`}
                  >
                    {latestSummaryDigest.kind === 'weekly' ? '上周周报' : '昨日早报'}
                  </span>
                  <span className="text-[11px] text-[#86868B] tabular-nums truncate">
                    {latestSummaryDigest.rangeLabel} · {latestSummaryDigest.totalRatings}评
                  </span>
                </div>
                <p className="mt-0.5 text-[12.5px] text-[#141518] font-medium leading-snug truncate">
                  {latestSummaryDigest.aiLeadIn}
                </p>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <span className="inline-flex items-center text-[12px] font-semibold text-[#C60100] leading-none">
                  查看
                  <ChevronRight className="w-3.5 h-3.5 -ml-0.5" aria-hidden="true" />
                </span>
                <span aria-hidden="true" className="w-px h-3 bg-[#E5E5EA] mx-0.5" />
                <button
                  type="button"
                  data-testid="rating-feed-summary-digest-dismiss"
                  onClick={handleDismissSummaryDigest}
                  className="min-h-[36px] px-1.5 -my-1.5 rounded text-[11.5px] text-[#8E8E93] hover:text-[#4B5563] active:bg-black/[0.04] transition-colors cursor-pointer"
                >
                  收起
                </button>
              </div>
            </div>
          </div>
        )}

      {/* 100% Hupu-Precision Player Cards (8px crisp card radius, 4px quote radius, star zone isolated from detail nav) */}
      <section aria-label="园区球员打分列表" className="px-3 space-y-2.5">
        {filteredPlayers.length === 0 ? (
          <div className="bg-white rounded-[8px] border border-[#EFEFF2] py-12 px-4 text-center">
            <p className="text-sm font-medium text-[#4B5563]">
              {quickFilter ? `「${activeQuickFilterLabel}」暂无符合条件的球手` : '没有找到匹配的球手'}
            </p>
            <p className="text-xs text-[#9CA3AF] mt-1">
              {quickFilter
                ? '可以清空筛选查看全部在册球手'
                : '可尝试搜索其他昵称或注册新账号加入名单'}
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleClearAllFilters}
                className="mt-3 px-3.5 py-1.5 rounded-full bg-[#FEF0F0] text-[#C60100] text-xs font-semibold hover:bg-[#FDE2E2] transition-colors"
              >
                查看全部球手
              </button>
            )}
          </div>
        ) : (
          filteredPlayers.map((player) => {
            const isSelfCard = Boolean(currentUserId && player.id === currentUserId);
            const displayMyStars =
              optimisticStarsByPlayer && optimisticStarsByPlayer[player.id] !== undefined
                ? optimisticStarsByPlayer[player.id]
                : player.myStars;
            const styleTitle = resolvedStyleTitleByPlayer[player.id] ?? null;
            const hasNoComments = player.commentCount === 0 && !player.topComment;
            const unratedPrompt = hasNoComments
              ? (unratedPromptByPlayer[player.id] ?? getUnratedCardPrompt(player.id, currentDate))
              : null;
            const metaItems = derivePlayerCardMeta(player, roomStatusByPlayer[player.id]);

            return (
              <article
                key={player.id}
                data-testid={`player-card-${player.id}`}
                data-track="click_player_card"
                onClick={(e) => handleCardClick(e, player.id)}
                className="rating-card-root w-full bg-white rounded-[8px] border border-[#EBEBED] shadow-[0_1px_2px_rgba(0,0,0,0.02)] px-[14px] pt-[14px] pb-[13px] cursor-pointer transition-all hover:shadow-[0_3px_10px_rgba(0,0,0,0.045)] active:bg-[#FAFAFC]"
              >
                {/* Top Block: Left 60x64 Portrait | Right 2-Row Grid so Row 2 Meta extends into the space under the 5 stars */}
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onViewActivity(player.id);
                    }}
                    aria-label={`查看 ${player.nickname} 的个人活动记录`}
                    className="shrink-0 rounded-[6px] hover:ring-2 hover:ring-[#C60100]/30 active:scale-95 transition-all focus-visible:outline-2 focus-visible:outline-[#C60100]"
                  >
                    <PlayerAvatar
                      nickname={player.nickname}
                      jerseyNumber={player.jerseyNumber}
                      avatarBg={player.avatarBg}
                      avatarPreset={player.avatarPreset}
                      role={player.role}
                      shape="card"
                    />
                  </button>

                  <div className="min-w-0 flex-1">
                    {/* Row 1: Nickname + Jersey | Flush 5 Plump Stars */}
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (Date.now() - lastStarZoneInteractAtRef.current < 450) return;
                          onSelectPlayer(player.id);
                        }}
                        aria-label={`查看并评价 ${player.nickname}，当前评分 ${
                          player.averageScore !== null
                            ? `${player.averageScore.toFixed(1)}分`
                            : '暂无评分'
                        }`}
                        className="flex items-baseline gap-1.5 min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-[#C60100] rounded-sm"
                      >
                        <span className="text-[14px] font-semibold tracking-[-0.01em] text-[#1D1D1F] truncate leading-[1.25]">
                          {player.nickname}
                        </span>
                        <span className="text-[11px] font-normal text-[#AEAEB2] tabular-nums whitespace-nowrap shrink-0">
                          #{player.jerseyNumber}
                        </span>
                      </button>

                      <div
                        data-rating-hotspot="true"
                        onPointerDownCapture={markStarZoneInteract}
                        onPointerUpCapture={markStarZoneInteract}
                        onClick={(e) => {
                          e.stopPropagation();
                          markStarZoneInteract();
                        }}
                        className="shrink-0 -mx-1.5 -my-1.5 px-1.5 py-1.5 cursor-default"
                      >
                        {!isSelfCard ? (
                          <HupuInlineStarRater
                            value={displayMyStars}
                            onCommit={(stars) => onQuickRate(player, stars)}
                            disabled={ratingPlayerId === player.id}
                            onRequireAuth={!currentUserId ? onRequireAuth : undefined}
                            size="sm"
                            tone="red"
                            stopPropagation
                          />
                        ) : (
                          <div className="h-[23px] flex items-center">
                            <StarDisplay score={player.averageScore} size="xs" tone="red" blurUnlit />
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Row 2: Single-Line Dynamic Meta + Style Title | Normal-Weight Score + Count */}
                    <div className="mt-[1px] flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 flex flex-col items-start">
                        <SingleLineMetaRow items={metaItems} />

                        {styleTitle && (
                          <span
                            className={`mt-[5px] inline-flex items-center px-1.5 py-[2.5px] rounded-[3px] text-[10.5px] font-medium leading-none whitespace-nowrap shrink-0 ${
                              STYLE_TITLE_TONE_CLASSES[styleTitle.tone]
                            }`}
                          >
                            {styleTitle.label}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-col items-end shrink-0 pointer-events-none select-none">
                        <span
                          className={`text-[22px] font-medium leading-[1.08] tracking-[-0.02em] tabular-nums whitespace-nowrap ${
                            player.averageScore !== null ? 'text-[#C60100]' : 'text-[#C7C7CC]'
                          }`}
                        >
                          {player.averageScore !== null ? player.averageScore.toFixed(1) : '--'}
                        </span>
                        <span className="mt-[3px] text-[10.5px] font-normal text-[#86868B] leading-none tabular-nums whitespace-nowrap">
                          {player.ratingCount}次评分
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Bottom Area: Hupu-Precision Warm Cream Quote Strip */}
                {player.topComment ? (
                  <div className="mt-[10px] flex items-center">
                    <span className="relative inline-flex items-center gap-1.5 max-w-full min-h-[28px] py-[5px] pl-[15px] pr-[10px] rounded-[3px] bg-gradient-to-r from-[#FDF5ED] to-[#FEF9F4] text-left overflow-hidden transition-colors">
                      <svg
                        viewBox="0 0 24 18"
                        fill="none"
                        aria-hidden="true"
                        className="pointer-events-none select-none absolute left-[2px] top-[2px] w-[15px] h-[11px] text-[#F5E6DA]"
                      >
                        <path
                          d="M9.7 2.2C6.8 3.2 4.9 5.5 4.4 8.6C5.1 8.2 5.9 8 6.7 8C8.9 8 10.6 9.7 10.6 11.9C10.6 14.2 8.8 16 6.4 16C3.6 16 1.5 13.7 1.5 10.4C1.5 5.6 4.4 2.1 8.8 0.8L9.7 2.2ZM21.3 2.2C18.4 3.2 16.5 5.5 16 8.6C16.7 8.2 17.5 8 18.3 8C20.5 8 22.2 9.7 22.2 11.9C22.2 14.2 20.4 16 18 16C15.2 16 13.1 13.7 13.1 10.4C13.1 5.6 16 2.1 20.4 0.8L21.3 2.2Z"
                          fill="currentColor"
                        />
                      </svg>
                      {player.topComment.content.trim().length > 0 ? (
                        <span className="relative z-[1] text-[13px] font-normal text-[#AB6A4D] leading-[1.35] truncate block min-w-0">
                          {player.topComment.content}
                        </span>
                      ) : (
                        <span className="relative z-[1] text-[13px] font-normal text-[#AB6A4D] leading-[1.35] truncate block min-w-0">
                          分享了现场图片
                        </span>
                      )}
                      {(player.topComment.imageCount ?? 0) > 0 && (
                        <span className="relative z-[1] shrink-0 text-[10.5px] font-semibold text-[#C66A3D] bg-[#F8E4D3]/90 px-1.5 py-[1px] rounded-[3px] leading-[1.3] tabular-nums">
                          {(player.topComment.imageCount ?? 0) > 1
                            ? `图×${player.topComment.imageCount}`
                            : '图片'}
                        </span>
                      )}
                    </span>
                  </div>
                ) : hasNoComments ? (
                  <div className="mt-[12px]">
                    <button
                      type="button"
                      data-testid={`unrated-prompt-${player.id}`}
                      data-track="click_quick_comment_open"
                      onClick={(e) => {
                        e.stopPropagation();
                        track('rating_prompt_use', { player_id: player.id });
                        onOpenCommentComposer(player);
                      }}
                      className="w-full flex items-center gap-2 text-left group active:scale-[0.995] transition-transform"
                    >
                      <DefaultCommentAvatar className="w-[26px] h-[26px]" />
                      <span className="flex-1 min-w-0 h-[32px] px-3 rounded-[4px] bg-[#F5F5F7] group-hover:bg-[#ECECEF] flex items-center transition-colors">
                        <span className="text-[12px] font-normal text-[#86868B] truncate block w-full">
                          {unratedPrompt}
                        </span>
                      </span>
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })
        )}
      </section>
        {footer}
        </div>
      </div>
    </div>
  );
};
