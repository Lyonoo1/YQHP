import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import {
  derivePlayerCardMeta,
  derivePlayerRoomStatusMap,
  derivePlayerStyleTitleMap,
  getUnratedCardPrompt,
  type PlayerCardMetaItem,
  type PlayerCardMetaTone,
  type PlayerStyleTitle,
} from '../shared/hotCommentTags';
import { isRosterUser } from '../shared/scoring';
import type { CommentRecord, MatchRoom, PlayerSummary } from '../shared/types';
import { DefaultCommentAvatar, PlayerAvatar } from './PlayerAvatar';
import { HupuInlineStarRater, StarDisplay } from './StarRating';

const COURT_BANNER_URL = `${import.meta.env.BASE_URL}src/assets/images/nba_finals_arena_banner_1795752012511.jpg`;

interface RatingFeedViewProps {
  players: PlayerSummary[];
  commentsByPlayer?: Record<string, CommentRecord[]>;
  rooms?: MatchRoom[];
  roomHistory?: MatchRoom[];
  currentUserId?: string | null;
  currentDate: string;
  countdownText: string;
  query: string;
  onClearQuery: () => void;
  onSelectPlayer: (playerId: string) => void;
  onQuickRate: (player: PlayerSummary, stars: number) => void;
  onOpenCommentComposer: (player: PlayerSummary) => void;
  onShareTopComment: (player: PlayerSummary) => void;
  onRequireAuth: () => void;
  onViewActivity: (playerId: string) => void;
  ratingPlayerId?: string | null;
  optimisticStarsByPlayer?: Record<string, number>;
  styleTitleByPlayer?: Record<string, PlayerStyleTitle | null>;
  promptPackVersion?: number;
  installBanner?: React.ReactNode;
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
  currentUserId,
  currentDate,
  countdownText,
  query,
  onClearQuery,
  onSelectPlayer,
  onQuickRate,
  onOpenCommentComposer,
  onShareTopComment,
  onRequireAuth,
  onViewActivity,
  ratingPlayerId,
  optimisticStarsByPlayer,
  styleTitleByPlayer,
  promptPackVersion,
  installBanner,
}) => {
  const [bannerFailed, setBannerFailed] = useState(false);
  const lastStarZoneInteractAtRef = useRef(0);

  const markStarZoneInteract = () => {
    lastStarZoneInteractAtRef.current = Date.now();
  };

  const handleCardClick = (e: React.MouseEvent<HTMLElement>, playerId: string) => {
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

  const totalRatingsToday = useMemo(
    () => rosterPlayers.reduce((acc, p) => acc + p.ratingCount, 0),
    [rosterPlayers],
  );
  const totalCommentsToday = useMemo(
    () => rosterPlayers.reduce((acc, p) => acc + p.commentCount, 0),
    [rosterPlayers],
  );

  const trimmedQuery = query.trim();

  const filteredPlayers = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    const list = q
      ? rosterPlayers.filter(
          (p) =>
            p.nickname.toLowerCase().includes(q) ||
            p.account.toLowerCase().includes(q) ||
            p.jerseyNumber.includes(q),
        )
      : rosterPlayers;

    return [...list].sort((a, b) => {
      if (b.heatScore !== a.heatScore) return b.heatScore - a.heatScore;
      return a.account.localeCompare(b.account);
    });
  }, [rosterPlayers, trimmedQuery]);

  return (
    <div className="pb-4">
      {/* Lightweight Add-to-Home-Screen Nudge Strip at the very top of RatingFeedView */}
      {!trimmedQuery && installBanner}

      {/* Compact Arena Hero Strip */}
      {!trimmedQuery ? (
        <section className="relative h-[74px] bg-[#141518] overflow-hidden mb-3">
          {!bannerFailed && (
            <img
              src={COURT_BANNER_URL}
              alt="NBA总决赛氛围篮球场馆"
              referrerPolicy="no-referrer"
              onError={() => setBannerFailed(true)}
              className="w-full h-full object-cover object-center opacity-80"
            />
          )}
          <div
            className="absolute inset-0 bg-gradient-to-b from-[#111317]/75 via-[#111317]/45 to-[#111317]/92"
            aria-hidden="true"
          />
          <div className="absolute inset-0 px-4 py-2 flex flex-col justify-between text-white">
            <div className="flex items-center justify-between text-[10.5px] text-white/80">
              <span className="tabular-nums font-medium">{currentDate} 赛后打分</span>
              <span className="tabular-nums">周一0点清零 {countdownText}</span>
            </div>

            <div className="flex items-baseline justify-between gap-2">
              <h1 className="text-[16px] font-bold tracking-tight leading-tight">
                今日球手赛后打分
              </h1>
              <p className="text-[11px] text-white/85 tabular-nums whitespace-nowrap shrink-0">
                {rosterPlayers.length}人 · {totalRatingsToday}评 · {totalCommentsToday}热评
              </p>
            </div>
          </div>
        </section>
      ) : (
        <div className="px-3.5 pt-2.5 pb-1.5 flex items-center justify-between text-xs text-[#6B7280]">
          <span className="tabular-nums">
            搜索「<strong className="text-[#141518]">{trimmedQuery}</strong>」共找到{' '}
            {filteredPlayers.length} 位球手
          </span>
          <button
            type="button"
            onClick={onClearQuery}
            className="text-[#C60100] font-semibold hover:underline"
          >
            清空
          </button>
        </div>
      )}

      {/* 100% Hupu-Precision Player Cards (8px crisp card radius, 4px quote radius, star zone isolated from detail nav) */}
      <section aria-label="园区球员打分列表" className="px-3 space-y-2.5">
        {filteredPlayers.length === 0 ? (
          <div className="bg-white rounded-[8px] border border-[#EFEFF2] py-12 text-center">
            <p className="text-sm font-medium text-[#4B5563]">没有找到匹配的球手</p>
            <p className="text-xs text-[#9CA3AF] mt-1">
              可尝试搜索其他昵称或注册新账号加入名单
            </p>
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
              ? getUnratedCardPrompt(player.id, currentDate)
              : null;
            const metaItems = derivePlayerCardMeta(player, roomStatusByPlayer[player.id]);

            return (
              <article
                key={player.id}
                data-testid={`player-card-${player.id}`}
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

                {/* Bottom Area: Hupu-Precision Warm Cream Quote Strip with subtle top-left “ watermark + right share icon */}
                {player.topComment ? (
                  <div className="mt-[10px] flex items-center justify-between gap-2.5">
                    <div className="min-w-0 flex-1 flex items-center">
                      <span className="relative inline-flex items-center max-w-full min-h-[28px] py-[5px] pl-[15px] pr-[10px] rounded-[3px] bg-[#FDF6EE] text-left overflow-hidden transition-colors">
                        <svg
                          viewBox="0 0 24 18"
                          fill="none"
                          aria-hidden="true"
                          className="pointer-events-none select-none absolute left-[2px] top-[2px] w-[15px] h-[11px] text-[#EDD8C5]"
                        >
                          <path
                            d="M9.7 2.2C6.8 3.2 4.9 5.5 4.4 8.6C5.1 8.2 5.9 8 6.7 8C8.9 8 10.6 9.7 10.6 11.9C10.6 14.2 8.8 16 6.4 16C3.6 16 1.5 13.7 1.5 10.4C1.5 5.6 4.4 2.1 8.8 0.8L9.7 2.2ZM21.3 2.2C18.4 3.2 16.5 5.5 16 8.6C16.7 8.2 17.5 8 18.3 8C20.5 8 22.2 9.7 22.2 11.9C22.2 14.2 20.4 16 18 16C15.2 16 13.1 13.7 13.1 10.4C13.1 5.6 16 2.1 20.4 0.8L21.3 2.2Z"
                            fill="currentColor"
                          />
                        </svg>
                        <span className="relative z-[1] text-[13px] font-normal text-[#896A55] leading-[1.35] truncate block min-w-0">
                          {player.topComment.content}
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid={`share-top-comment-${player.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onShareTopComment(player);
                      }}
                      aria-label={`分享 ${player.nickname} 的亮回复海报`}
                      className="w-7 h-7 -mr-1 rounded-[5px] text-[#8E8E93] hover:text-[#1D1D1F] hover:bg-[#F5F5F7] active:scale-95 flex items-center justify-center shrink-0 transition-all"
                    >
                      <ExternalLink className="w-[15px] h-[15px] stroke-[1.65]" aria-hidden="true" />
                    </button>
                  </div>
                ) : hasNoComments ? (
                  <div className="mt-[12px]">
                    <button
                      type="button"
                      data-testid={`unrated-prompt-${player.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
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
    </div>
  );
};
