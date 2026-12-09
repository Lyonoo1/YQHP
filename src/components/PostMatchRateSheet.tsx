import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Star } from 'lucide-react';
import { api } from '../lib/api';
import type { ShowToastFn } from '../lib/toast';
import { usePageView } from '../lib/track';
import { getRoomTeams, isRosterUser, starsToHupuScore } from '../shared/scoring';
import type {
  BootstrapResponse,
  MatchRoom,
  PlayerSummary,
  PublicPlayer,
} from '../shared/types';
import { BottomSheetModal } from './BottomSheetModal';
import { PlayerAvatar } from './PlayerAvatar';
import { HupuInlineStarRater } from './StarRating';

interface PostMatchRateSheetProps {
  room: MatchRoom | null;
  players: PlayerSummary[];
  currentUser: PublicPlayer | null;
  onClose: () => void;
  onSelectPlayer: (playerId: string) => void;
  onDataUpdate: (next: BootstrapResponse) => void;
  onToast: ShowToastFn;
  onRequireAuth?: () => void;
  dismissDisabled?: boolean;
}

interface RateableMember {
  userId: string;
  teamLabel: string;
  teamTone: string;
  player: PlayerSummary;
}

export const PostMatchRateSheet: React.FC<PostMatchRateSheetProps> = ({
  room,
  players,
  currentUser,
  onClose,
  onSelectPlayer,
  onDataUpdate,
  onToast,
  onRequireAuth,
  dismissDisabled = false,
}) => {
  const [submittingPlayerId, setSubmittingPlayerId] = useState<string | null>(null);
  const [optimisticStarsByPlayer, setOptimisticStarsByPlayer] = useState<
    Record<string, number | null>
  >({});

  useEffect(() => {
    setOptimisticStarsByPlayer({});
    setSubmittingPlayerId(null);
  }, [room?.id]);

  const playersById = useMemo(
    () => new Map(players.filter(isRosterUser).map((p) => [p.id, p])),
    [players],
  );

  const members = useMemo<RateableMember[]>(() => {
    if (!room) return [];
    const seen = new Set<string>();
    const list: RateableMember[] = [];

    const pushMember = (
      userId: string | undefined,
      teamLabel: string,
      teamTone: string,
    ) => {
      if (!userId || seen.has(userId)) return;
      if (currentUser && userId === currentUser.id) return;
      const summary = playersById.get(userId);
      if (!summary) return; // Exclude spectators & hidden/deleted accounts
      seen.add(userId);
      list.push({ userId, teamLabel, teamTone, player: summary });
    };

    for (const team of getRoomTeams(room)) {
      for (const slot of team.members) {
        if (slot) pushMember(slot.userId, team.label, team.theme.badge);
      }
    }
    for (const slot of room.bench) {
      pushMember(slot.userId, '替补', 'text-[#4B5563] bg-[#F3F4F6]');
    }

    return list;
  }, [room, playersById, currentUser]);

  usePageView('sheet_postmatch_rate', {
    pageType: 'sheet',
    active: Boolean(room),
    props: room ? { room_id: room.id } : undefined,
  });

  if (!room) return null;

  const getSavedMatchStars = (userId: string): number | null => {
    const val = room.myMatchRatings?.[userId];
    return typeof val === 'number' && Number.isFinite(val) ? val : null;
  };

  const getDisplayStars = (userId: string): number | null =>
    userId in optimisticStarsByPlayer
      ? optimisticStarsByPlayer[userId]
      : getSavedMatchStars(userId);

  const ratedCount = members.filter((m) => getDisplayStars(m.userId) !== null).length;

  const handleUndoRate = async (
    roomId: string,
    target: PlayerSummary,
    prevStars: number | null,
  ) => {
    setSubmittingPlayerId(target.id);
    setOptimisticStarsByPlayer((prev) => ({ ...prev, [target.id]: prevStars }));
    try {
      const next =
        prevStars !== null
          ? await api.ratePlayer(target.id, prevStars, undefined, false, roomId)
          : await api.deletePlayerRating(target.id, roomId);
      onDataUpdate(next);
      onToast(
        prevStars !== null
          ? `已撤销，恢复对 ${target.nickname} 的本场 ${starsToHupuScore(prevStars)} 分`
          : `已撤销对 ${target.nickname} 的本场打分`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '撤销失败，请稍后重试');
    } finally {
      setOptimisticStarsByPlayer((prev) => {
        if (!(target.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[target.id];
        return copy;
      });
      setSubmittingPlayerId(null);
    }
  };

  const handleRate = async (target: PlayerSummary, stars: number) => {
    if (!currentUser) return;
    const activeRoomId = room.id;
    const prevStars = getSavedMatchStars(target.id);
    setOptimisticStarsByPlayer((prev) => ({ ...prev, [target.id]: stars }));
    setSubmittingPlayerId(target.id);
    try {
      const next = await api.ratePlayer(target.id, stars, undefined, false, activeRoomId);
      onDataUpdate(next);
      const score = starsToHupuScore(stars);
      onToast(
        prevStars !== null
          ? `已更新对 ${target.nickname} 的本场评分为 ${score} 分`
          : `已给 ${target.nickname} 打出本场 ${score} 分`,
        {
          actionLabel: '撤销',
          onAction: () => {
            void handleUndoRate(activeRoomId, target, prevStars);
          },
        },
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '打分失败，请稍后重试');
    } finally {
      setOptimisticStarsByPlayer((prev) => {
        if (!(target.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[target.id];
        return copy;
      });
      setSubmittingPlayerId(null);
    }
  };

  return (
    <BottomSheetModal
      ariaLabel={`给「${room.title}」本场球友打分`}
      onClose={onClose}
      dismissDisabled={dismissDisabled}
      zIndexClass="z-[52]"
      panelClassName="w-full max-w-[480px] max-h-[84dvh] bg-[#F4F5F7] rounded-t-3xl sm:rounded-2xl pt-2.5 pb-[max(1.25rem,calc(env(safe-area-inset-bottom,0px)+0.75rem))] shadow-2xl flex flex-col overflow-hidden"
    >
      {/* Header */}
      <div
        data-sheet-drag-zone="true"
        className="px-4 pb-3 flex items-center justify-between gap-2 shrink-0 cursor-grab active:cursor-grabbing touch-none select-none"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Star className="w-4 h-4 text-[#C60100] fill-[#C60100] shrink-0" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#141518] truncate">给本场球友打分</h2>
          </div>
          <p className="text-[11px] text-[#6B7280] mt-0.5 truncate tabular-nums">
            {room.title} · 本场已评 {ratedCount}/{members.length} 人
            {members.length > 0 && ratedCount === members.length ? ' · 已评完' : ''}
          </p>
        </div>
      </div>

      {/* Member List */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 space-y-2 app-scroll">
        {members.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#E6E8EC] py-10 px-4 text-center text-xs text-[#6B7280]">
            本场暂无其他可打分球友
          </div>
        ) : (
          members.map(({ userId, teamLabel, teamTone, player }) => {
            const busy = submittingPlayerId === userId;
            const displayStars = getDisplayStars(userId);
            return (
              <div
                key={userId}
                data-testid={`post-match-rate-row-${userId}`}
                className="bg-white rounded-2xl border border-[#E6E8EC] px-3.5 py-2.5 flex items-center justify-between gap-2.5"
              >
                <button
                  type="button"
                  onClick={() => onSelectPlayer(userId)}
                  aria-label={`查看 ${player.nickname} 主页`}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
                >
                  <PlayerAvatar
                    nickname={player.nickname}
                    jerseyNumber={player.jerseyNumber}
                    avatarBg={player.avatarBg}
                    avatarPreset={player.avatarPreset}
                    role={player.role}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-bold text-[#141518] group-hover:text-[#C60100] truncate transition-colors">
                        {player.nickname}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none shrink-0 ${teamTone}`}
                      >
                        {teamLabel}
                      </span>
                      <ChevronRight
                        className="w-3.5 h-3.5 text-[#C4C9D2] group-hover:text-[#C60100] shrink-0"
                        aria-hidden="true"
                      />
                    </div>
                    <p className="text-[11px] text-[#6B7280] mt-0.5 tabular-nums">
                      {displayStars !== null
                        ? `本场已评 ${starsToHupuScore(displayStars)} 分`
                        : '点击星星打分'}
                    </p>
                  </div>
                </button>

                <div className="shrink-0">
                  <HupuInlineStarRater
                    value={displayStars}
                    onCommit={(stars) => handleRate(player, stars)}
                    disabled={busy}
                    onRequireAuth={!currentUser ? onRequireAuth : undefined}
                  />
                </div>
              </div>
            );
          })
        )}
      </div>
    </BottomSheetModal>
  );
};
